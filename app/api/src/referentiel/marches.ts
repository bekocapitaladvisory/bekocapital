import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer } from '../securite/depot.js';
import { inserer, mettreAJour, tracerModification, versColonnes, type Correspondance } from './ecriture.js';

// Marchés boursiers (EXF-291, EXF-296) : référentiel ouvert, un marché s'ajoute par paramétrage.
const TABLE = 'referentiel.marche';

const MARCHE: Correspondance = {
  code: 'code', libelle: 'libelle', zone: 'zone', codeDevise: 'code_devise', idCalendrier: 'id_calendrier', actif: 'actif',
};

export type SaisieMarche = {
  code: string;
  libelle: string;
  zone: string | null;
  codeDevise: string;
  idCalendrier: number | null;
  actif?: boolean;
};

export async function listerMarches(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(m.id AS INT) AS id, m.code, m.libelle, m.zone, m.code_devise AS codeDevise,
           CAST(m.id_calendrier AS INT) AS idCalendrier, c.libelle AS calendrier, m.actif,
           (SELECT COUNT(*) FROM referentiel.titre t WHERE t.id_marche = m.id) AS titres,
           (SELECT COUNT(*) FROM referentiel.titre t WHERE t.id_marche = m.id AND t.statut = N'ACTIF') AS titresActifs
    FROM referentiel.marche m
    LEFT JOIN referentiel.calendrier c ON c.id = m.id_calendrier
    ORDER BY m.actif DESC, m.libelle`);
  return r.recordset.map((m) => ({ ...m, actif: Boolean(m.actif) }));
}

/** Listes de la fiche : devises actives et calendriers de jours ouvrés (EXF-295). */
export async function optionsMarche(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code_iso AS code, libelle FROM referentiel.devise WHERE actif = 1 ORDER BY devise_systeme DESC, code_iso;
    SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.calendrier ORDER BY libelle;`);
  const [devises, calendriers] = r.recordsets as Record<string, unknown>[][];
  return { devises, calendriers };
}

async function controler(ex: Executant, m: SaisieMarche, id: number | null) {
  const r = await requete(ex)
    .input('code', sql.NVarChar(32), m.code)
    .input('id', sql.BigInt, id)
    .input('dev', sql.NVarChar(3), m.codeDevise)
    .input('cal', sql.BigInt, m.idCalendrier).query(`
      SELECT CASE WHEN EXISTS (SELECT 1 FROM referentiel.marche WITH (UPDLOCK, HOLDLOCK)
                               WHERE code = @code AND (@id IS NULL OR id <> @id)) THEN 1 ELSE 0 END AS doublon,
             CASE WHEN EXISTS (SELECT 1 FROM referentiel.devise WHERE code_iso = @dev) THEN 1 ELSE 0 END AS dev,
             CASE WHEN @cal IS NULL OR EXISTS (SELECT 1 FROM referentiel.calendrier WHERE id = @cal) THEN 1 ELSE 0 END AS cal`);
  const ok = r.recordset[0]!;
  if (ok.doublon) throw new ErreurMetier(409, 'CODE_MARCHE_EXISTANT', 'Ce code de marché est déjà utilisé.');
  if (!ok.dev) throw new ErreurMetier(400, 'DEVISE_INCONNUE', 'Devise inconnue.');
  if (!ok.cal) throw new ErreurMetier(400, 'CALENDRIER_INCONNU', 'Calendrier introuvable.');
}

export async function creerMarche(tx: sql.Transaction, auteur: Auteur, m: SaisieMarche) {
  await controler(tx, m, null);
  const valeurs = versColonnes({ ...m, actif: true }, MARCHE);
  const id = await inserer(tx, TABLE, valeurs, auteur);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'MARCHE_CREE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion, detail: valeurs,
  });
  return { id };
}

/**
 * Modification d'un marché. Un marché n'est jamais supprimé : il porte des titres et l'historique des opérations ;
 * le désactiver le retire des listes de saisie des nouveaux titres.
 */
export async function modifierMarche(tx: sql.Transaction, auteur: Auteur, id: number, m: SaisieMarche & { actif: boolean }) {
  await controler(tx, m, id);
  const valeurs = versColonnes(m, MARCHE);
  const maj = await mettreAJour(tx, TABLE, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'MARCHE_INCONNU', 'Marché introuvable.');
  const action = !maj.changees.includes('actif') ? 'MARCHE_MODIFIE' : m.actif ? 'MARCHE_ACTIVE' : 'MARCHE_DESACTIVE';
  await tracerModification(tx, auteur, action, TABLE, id, [{ table: TABLE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }]);
}
