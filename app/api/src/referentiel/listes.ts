import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, versColonnes, type Correspondance } from './ecriture.js';

/**
 * Listes de valeurs administrables (EXF-293, EXF-294). Les fiches stockent le code d'une valeur : il ne change jamais
 * après création, et une valeur ne se supprime pas, elle se désactive (elle reste lisible sur les fiches qui la portent).
 */
const TABLE = 'referentiel.liste_valeur';

/** Thèmes de l'écran, dans l'ordre d'affichage ; un domaine absent d'ici va dans « Autres listes ». */
export const THEMES: { theme: string; domaines: string[] }[] = [
  {
    theme: 'Clients et comptes',
    domaines: ['CATEGORIE_CLIENT', 'CIVILITE', 'TYPE_COMPTE', 'ETAT_COMPTE', 'MODE_GESTION', 'LANGUE', 'TYPE_PIECE_IDENTITE',
      'LIEN_PARENTE', 'SITUATION_MATRIMONIALE', 'REGIME_MATRIMONIAL', 'FORME_JURIDIQUE', 'MODE_RECEPTION', 'ZONE'],
  },
  { theme: 'Situation professionnelle', domaines: ['TYPE_PROFESSION', 'PROFESSION', 'SECTEUR_ACTIVITE'] },
  {
    theme: 'Profil d’investissement',
    domaines: ['PROFIL_INVESTISSEMENT', 'NIVEAU_CONNAISSANCE', 'AVERSION_RISQUE', 'HORIZON_PLACEMENT', 'OBJECTIF_INVESTISSEMENT',
      'NIVEAU_RENDEMENT', 'TYPE_PLACEMENT', 'TRANCHE_REVENU', 'TRANCHE_PATRIMOINE', 'TRANCHE_CHIFFRE_AFFAIRES', 'TRANCHE_INVESTISSEMENT'],
  },
  { theme: 'LAB-FT et KYC', domaines: ['ORIGINE_FONDS', 'CRITERE_RISQUE_LABFT', 'TYPE_ALERTE_LABFT', 'TYPE_SCENARIO_ALERTE'] },
  {
    theme: 'Titres et sociétés',
    domaines: ['TYPE_TITRE', 'CATEGORIE_TITRE', 'MODE_AMORTISSEMENT', 'PERIODICITE', 'TYPE_FONDS', 'TYPE_SOCIETE',
      'MODE_DETENTION', 'NIVEAU_SEGREGATION', 'TYPE_COURBE'],
  },
  { theme: 'Ordres et opérations', domaines: ['SENS_ORDRE', 'TYPE_ORDRE', 'VALIDITE_ORDRE', 'MODE_REGLEMENT', 'TYPE_TRANSFERT'] },
  { theme: 'Comptabilité', domaines: ['CATEGORIE_COMPTABLE_TITRE', 'NATURE_COMPTE_GENERAL'] },
  {
    theme: 'Alertes et traitements',
    domaines: ['TYPE_ALERTE', 'FAMILLE_ALERTE', 'NATURE_ALERTE', 'CRITICITE_ALERTE', 'PRIORITE_FLUX', 'DOMAINE_ETAT',
      'RESUME_SEANCE_RUBRIQUE', 'RESUME_SEANCE_LIGNE'],
  },
];

/**
 * Domaines dont l'application interprète les codes (calcul, moteur de règles, états) : leurs valeurs se renomment et
 * se réordonnent, mais on n'en ajoute ni n'en désactive sans développement.
 */
export const DOMAINES_VERROUILLES = new Set([
  'TYPE_TITRE', 'MODE_AMORTISSEMENT', 'PERIODICITE', 'SENS_ORDRE', 'ETAT_COMPTE', 'NATURE_COMPTE_GENERAL',
  'TYPE_ALERTE_LABFT', 'TYPE_SCENARIO_ALERTE', 'FAMILLE_ALERTE', 'NATURE_ALERTE', 'CRITICITE_ALERTE', 'PRIORITE_FLUX',
  'DOMAINE_ETAT', 'RESUME_SEANCE_RUBRIQUE', 'RESUME_SEANCE_LIGNE',
]);

const VALEUR: Correspondance = {
  libelle: 'libelle', ordre: 'ordre', actif: 'actif', typePersonne: 'type_personne', valeurNumerique: 'valeur_numerique',
  codeRegulateur: 'code_regulateur', dateDebut: 'date_debut', dateFin: 'date_fin',
};

export type SaisieValeur = {
  libelle: string;
  ordre: number | null;
  typePersonne: 'PP' | 'PM' | null;
  valeurNumerique: number | null;
  codeRegulateur: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  actif?: boolean;
};

const themeDe = (domaine: string) => THEMES.find((t) => t.domaines.includes(domaine))?.theme ?? 'Autres listes';

export async function listerDomaines(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT d.code_domaine AS code, d.libelle,
           (SELECT COUNT(*) FROM referentiel.liste_valeur v WHERE v.code_domaine = d.code_domaine) AS valeurs,
           (SELECT COUNT(*) FROM referentiel.liste_valeur v WHERE v.code_domaine = d.code_domaine AND v.actif = 1) AS actives
    FROM referentiel.liste_domaine d`);
  const rang = (code: string) => {
    const t = THEMES.findIndex((x) => x.domaines.includes(code));
    return t < 0 ? [THEMES.length, 0] : [t, THEMES[t]!.domaines.indexOf(code)];
  };
  return r.recordset
    .map((d) => ({
      code: d.code as string, libelle: d.libelle as string, theme: themeDe(d.code as string),
      verrouille: DOMAINES_VERROUILLES.has(d.code as string), valeurs: Number(d.valeurs), actives: Number(d.actives),
    }))
    .sort((a, b) => {
      const [ta, ia] = rang(a.code);
      const [tb, ib] = rang(b.code);
      return ta! - tb! || ia! - ib! || a.libelle.localeCompare(b.libelle, 'fr');
    });
}

const versValeur = (r: Record<string, unknown>) => ({
  id: Number(r.id),
  code: r.code as string,
  ...depuisLigne(r, VALEUR),
  actif: Boolean(r.actif),
  valeurNumerique: r.valeur_numerique == null ? null : Number(r.valeur_numerique),
  atlantis: r.legacy_id_atlantis != null,
});

export async function listerValeurs(ex: Executant, domaine: string) {
  const d = await requete(ex).input('d', sql.NVarChar(64), domaine).query(`SELECT 1 AS ok FROM referentiel.liste_domaine WHERE code_domaine = @d`);
  if (!d.recordset.length) throw new ErreurMetier(404, 'LISTE_INCONNUE', 'Liste introuvable.');
  const r = await requete(ex).input('d', sql.NVarChar(64), domaine).query(`
    SELECT id, code, ${Object.values(VALEUR).join(', ')}, legacy_id_atlantis
    FROM referentiel.liste_valeur WHERE code_domaine = @d ORDER BY actif DESC, COALESCE(ordre, 2147483647), libelle`);
  return r.recordset.map(versValeur);
}

function controler(v: SaisieValeur) {
  if (v.dateDebut && v.dateFin && v.dateFin < v.dateDebut) {
    throw new ErreurMetier(400, 'PERIODE_INCOHERENTE', 'La date de fin précède la date de début.');
  }
}

export async function creerValeur(tx: sql.Transaction, auteur: Auteur, domaine: string, code: string, v: SaisieValeur) {
  if (DOMAINES_VERROUILLES.has(domaine)) {
    throw new ErreurMetier(409, 'LISTE_VERROUILLEE', 'Cette liste est interprétée par l’application : on n’y ajoute pas de valeur.');
  }
  controler(v);
  const r = await requete(tx).input('d', sql.NVarChar(64), domaine).input('c', sql.NVarChar(64), code).query(`
    SELECT (SELECT COUNT(*) FROM referentiel.liste_domaine WHERE code_domaine = @d) AS domaine,
           (SELECT COUNT(*) FROM referentiel.liste_valeur WITH (UPDLOCK, HOLDLOCK) WHERE code_domaine = @d AND code = @c) AS doublon`);
  if (!r.recordset[0]!.domaine) throw new ErreurMetier(404, 'LISTE_INCONNUE', 'Liste introuvable.');
  if (r.recordset[0]!.doublon) throw new ErreurMetier(409, 'CODE_EXISTANT', `Le code ${code} existe déjà dans cette liste.`);
  const valeurs = { code_domaine: domaine, code, ...versColonnes({ ...v, actif: true }, VALEUR) };
  const id = await inserer(tx, TABLE, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'LISTE_VALEUR_CREEE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { domaine, code, libelle: v.libelle },
  });
  await historiser(tx, idEv, TABLE, id, {}, valeurs);
  return id;
}

export async function modifierValeur(tx: sql.Transaction, auteur: Auteur, id: number, v: SaisieValeur & { actif: boolean }) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT code_domaine, code, actif FROM referentiel.liste_valeur WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'VALEUR_INCONNUE', 'Valeur introuvable.');
  const { code_domaine: domaine, code, actif } = r.recordset[0]! as { code_domaine: string; code: string; actif: boolean };
  if (DOMAINES_VERROUILLES.has(domaine) && Boolean(actif) !== v.actif) {
    throw new ErreurMetier(409, 'LISTE_VERROUILLEE', 'Cette liste est interprétée par l’application : ses valeurs ne se désactivent pas.');
  }
  controler(v);
  const valeurs = versColonnes(v, VALEUR);
  const maj = (await mettreAJour(tx, TABLE, 'id', id, valeurs, auteur))!;
  const action = !maj.changees.includes('actif') ? 'LISTE_VALEUR_MODIFIEE' : v.actif ? 'LISTE_VALEUR_ACTIVEE' : 'LISTE_VALEUR_DESACTIVEE';
  await tracerModification(tx, auteur, action, TABLE, id, [{ table: TABLE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }],
    { domaine, code });
}
