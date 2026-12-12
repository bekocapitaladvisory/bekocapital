import type { Config } from '../config.js';
import type { Pool } from '../db.js';
import { ErreurMetier, identifiantsIncorrects } from '../erreurs.js';
import * as depot from './depot.js';
import { calculerEmpreinte, verifierEmpreinte, verifierLeurre } from './empreinte.js';
import { adresseAutorisee } from './plages.js';
import { ecartsPolitique, estVerrouille, motDePasseExpire } from './politique.js';

export interface SessionOuverte {
  idConnexion: number;
  idUtilisateur: number;
  login: string;
  /** Vrai tant que l'utilisateur doit changer son mot de passe : seul ce changement est permis. */
  restreinte: boolean;
}

export async function seConnecter(
  pool: Pool,
  config: Config,
  login: string,
  motDePasse: string,
  adresseIp: string,
): Promise<SessionOuverte> {
  const maintenant = new Date();
  const utilisateur = await depot.utilisateurParLogin(pool, login);
  const idUtilisateur = utilisateur?.id ?? null;

  if (config.CONTROLE_PLAGES_ADRESSES === 'actif' && !adresseAutorisee(adresseIp, await depot.plagesActives(pool))) {
    await depot.enregistrerConnexion(pool, idUtilisateur, adresseIp, 'ADRESSE_NON_AUTORISEE');
    throw new ErreurMetier(403, 'ADRESSE_NON_AUTORISEE', 'Connexion refusée depuis ce poste.');
  }
  if (!utilisateur) {
    await verifierLeurre(motDePasse);
    await depot.enregistrerConnexion(pool, null, adresseIp, 'LOGIN_INCONNU');
    throw identifiantsIncorrects();
  }
  if (!depot.estDansValidite(utilisateur, maintenant)) {
    await verifierLeurre(motDePasse);
    await depot.enregistrerConnexion(pool, utilisateur.id, adresseIp, 'INACTIF');
    throw identifiantsIncorrects();
  }

  const politique = await depot.politiqueActive(pool);
  const etat = async () => ({
    echecs: await depot.echecsRecents(pool, utilisateur.id),
    dureeVerrouillageMinutes: utilisateur.dureeVerrouillage,
  });
  const verrouille = () =>
    new ErreurMetier(423, 'COMPTE_VERROUILLE', 'Compte verrouillé. Demandez un mot de passe provisoire à l’administrateur.');

  if (estVerrouille(await etat(), politique, maintenant)) {
    await depot.enregistrerConnexion(pool, utilisateur.id, adresseIp, 'VERROUILLE');
    throw verrouille();
  }
  if (!utilisateur.empreinte) {
    await verifierLeurre(motDePasse);
    await depot.enregistrerConnexion(pool, utilisateur.id, adresseIp, 'SANS_MOT_DE_PASSE');
    throw identifiantsIncorrects();
  }
  if (!(await verifierEmpreinte(utilisateur.empreinte, motDePasse))) {
    await depot.enregistrerConnexion(pool, utilisateur.id, adresseIp, 'ECHEC_MOT_DE_PASSE');
    if (estVerrouille(await etat(), politique, new Date())) {
      await depot.auditer(pool, { idUtilisateur: utilisateur.id, action: 'COMPTE_VERROUILLE', entite: 'securite.utilisateur', idEntite: utilisateur.id });
      throw verrouille();
    }
    throw identifiantsIncorrects();
  }

  const idConnexion = await depot.enregistrerConnexion(pool, utilisateur.id, adresseIp, 'SUCCES');
  const expire = motDePasseExpire(await depot.dernierChangementMotDePasse(pool, utilisateur.id), politique, maintenant);
  await depot.auditer(pool, {
    idUtilisateur: utilisateur.id,
    action: 'CONNEXION',
    idConnexion,
    detail: expire ? { motDePasseExpire: true } : undefined,
  });
  return { idConnexion, idUtilisateur: utilisateur.id, login: utilisateur.login, restreinte: utilisateur.doitChanger || expire };
}

export async function changerMotDePasse(
  pool: Pool,
  idUtilisateur: number,
  idConnexion: number,
  ancien: string,
  nouveau: string,
): Promise<void> {
  const utilisateur = await depot.utilisateurParId(pool, idUtilisateur);
  if (!utilisateur?.empreinte || !(await verifierEmpreinte(utilisateur.empreinte, ancien))) {
    throw new ErreurMetier(400, 'ANCIEN_MOT_DE_PASSE_INCORRECT', 'Le mot de passe actuel est incorrect.');
  }
  const politique = await depot.politiqueActive(pool);
  const ecarts = ecartsPolitique(nouveau, politique);
  if (ecarts.length) {
    throw new ErreurMetier(400, 'POLITIQUE_NON_RESPECTEE', 'Le nouveau mot de passe ne respecte pas la politique.', ecarts);
  }
  const anciens = [utilisateur.empreinte, ...(await depot.empreintesRecentes(pool, idUtilisateur, politique.historique ?? 0))];
  for (const empreinte of anciens) {
    if (await verifierEmpreinte(empreinte, nouveau)) {
      throw new ErreurMetier(400, 'MOT_DE_PASSE_DEJA_UTILISE', `Choisissez un mot de passe différent des ${politique.historique ?? 1} derniers.`);
    }
  }
  await depot.definirMotDePasse(pool, idUtilisateur, await calculerEmpreinte(nouveau), false, utilisateur.login, {
    idUtilisateur,
    action: 'CHANGEMENT_MOT_DE_PASSE',
    entite: 'securite.utilisateur',
    idEntite: idUtilisateur,
    idConnexion,
  });
}
