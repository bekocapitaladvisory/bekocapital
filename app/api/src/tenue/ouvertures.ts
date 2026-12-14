import { z } from 'zod';
import { TAILLE_PAGE } from '../administration/journal.js';
import { exigerFiltrageLeve, filtrerEntreeEnRelation } from '../conformite/filtrage.js';
import { requete, sql, type Executant } from '../db.js';
import { listerExigences, piecesExigees, piecesManquantes, typesDocument } from '../documents/documents.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { dateIso, identifiant, optionnel } from '../http/schemas.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { clore, notifier } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour, lireTout } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { inserer, mettreAJour, tracerModification, verifierListe, type Colonnes } from '../referentiel/ecriture.js';
import { auditer, historiser } from '../securite/depot.js';

/**
 * Ouverture de compte (EXF-120 à EXF-124, RGM-020 à RGM-023). Le back office saisit une demande pour une personne
 * physique, une personne morale ou un client existant ; la demande porte le compte proposé. Elle est envoyée en
 * validation une fois le dossier complet (RGM-020), étudiée (avis favorable, ajournement ou rejet), puis validée :
 * le compte titres et son compte espèces sont alors créés et numérotés (RGM-021) et apparaissent dans l'espace client
 * (RGM-022). Chaque étape est faite par une autre personne que celle qui a saisi ou envoyé la demande.
 */

export const MODES = ['PP', 'PM', 'EXISTANT'] as const;
export type Mode = (typeof MODES)[number];
export const ONGLETS = ['EN_ATTENTE', 'EN_VALIDATION', 'ETUDIEE', 'AJOURNEE', 'REJETEE', 'ACCEPTEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];
export const AVIS = ['FAVORABLE', 'AJOURNE', 'DEFAVORABLE'] as const;
export type Avis = (typeof AVIS)[number];

const TABLE = 'tenue.demande_ouverture_compte';
const MODIFIABLES = ['EN_ATTENTE', 'AJOURNEE'];
const DROIT_ETUDIER = 'COMPTE.OUVERTURE.ETUDIER';
const DROIT_VALIDER = 'COMPTE.OUVERTURE.VALIDER';
const GESTION_SOUS_MANDAT = 'GESTION_SOUS_MANDAT';
const COMMISSIONS = { tauxCourtage: 'COM_COURTAGE_ACTION', tauxDroitGarde: 'COM_CONSERVATION', tauxGestion: 'COM_GSM' } as const;

// ---------------------------------------------------------------------------------------------------------------
// Saisie

const code = optionnel(64);
const id = identifiant.nullish().transform((v) => v ?? null);
const date = dateIso.nullish().transform((v) => v ?? null);
const taux = z.number().min(0).max(100).nullish().transform((v) => v ?? null);

const physique = z.object({
  civilite: code, nom: z.string().trim().min(1).max(350), prenom: optionnel(350), dateNaissance: date,
  lieuNaissance: optionnel(255), nationalite: optionnel(3), situationMatrimoniale: code, niu: optionnel(64),
});
const morale = z.object({
  raisonSociale: z.string().trim().min(1).max(512), formeJuridique: code, rccm: optionnel(64),
  numeroContribuable: optionnel(64), niu: optionnel(64), dateCreation: date, nationalite: optionnel(3),
});
const client = z.object({
  idTypeClient: id, categorieClient: code,
  physique: physique.nullish().transform((v) => v ?? null),
  morale: morale.nullish().transform((v) => v ?? null),
  adresse: optionnel(512), idPays: id,
  telephone: optionnel(64),
  email: z.string().trim().email().max(255).nullish().or(z.literal('')).transform((v) => v || null),
  piece: z.object({ type: code, numero: optionnel(64), dateDelivrance: date, dateExpiration: date, etabliePar: optionnel(255) })
    .nullish().transform((v) => v ?? null),
  ppe: z.boolean().default(false), fonctionPpe: optionnel(255), prochePpe: z.boolean().default(false),
  origineFonds: code, trancheRevenu: code, typeProfession: code, profession: code, employeur: optionnel(255), secteurActivite: code,
});
const compte = z.object({
  intitule: optionnel(512), typeCompte: code, idCategorieCompte: id, idAgence: id, idGroupeClient: id, modeGestion: code,
  idGestionnaire: id, idApporteur: id, comptePersonnel: z.boolean().default(false), compteSensible: z.boolean().default(false),
  numeroConvention: optionnel(50), modeEnvoiAvis: code, langueCorrespondance: code,
  origineFonds: code,
  montantOuverture: z.number().min(0).nullish().transform((v) => v ?? null), observation: optionnel(2000),
});
const banque = z.object({
  idBanque: identifiant, agence: optionnel(255), numeroCompte: z.string().trim().min(5).max(64), iban: optionnel(34),
});
const profil = z.object({
  niveauConnaissance: code, horizonPlacement: code, aversionRisque: code, objectifInvestissement: code, tranchePatrimoine: code,
  typesPlacement: z.array(z.string().trim().min(1).max(64)).max(10).default([]), profilResultat: code,
});

export const saisieOuverture = z.object({
  mode: z.enum(MODES),
  idClient: id,
  client: client.nullish().transform((v) => v ?? null),
  compte: compte.prefault({}),
  comptesBancaires: z.array(banque).max(5).default([]),
  profil: profil.prefault({}),
  bareme: z.object({ tauxCourtage: taux, tauxDroitGarde: taux, tauxGestion: taux }).prefault({}),
}).superRefine((s, ctx) => {
  if (s.mode === 'EXISTANT' && !s.idClient) ctx.addIssue({ code: 'custom', path: ['idClient'], message: 'Choisissez le client.' });
  if (s.mode === 'PP' && !s.client?.physique) ctx.addIssue({ code: 'custom', path: ['client', 'physique', 'nom'], message: 'Le nom est obligatoire.' });
  if (s.mode === 'PM' && !s.client?.morale) {
    ctx.addIssue({ code: 'custom', path: ['client', 'morale', 'raisonSociale'], message: 'La raison sociale est obligatoire.' });
  }
});
export type SaisieOuverture = z.infer<typeof saisieOuverture>;
type ClientSaisi = NonNullable<SaisieOuverture['client']>;

/** Instant UTC au format que SQL Server convertit en DATETIME2. */
const maintenant = () => new Date().toISOString().slice(0, 23);

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance n’est ouverte : le compte ne peut pas être ouvert (RGM-015).'));
  return s;
}

/** Compteur sans année (numéro de client, numéro de compte) ; créé à la première demande, à partir des numéros repris. */
async function compteur(ex: Executant, code: string, initial: string, auteur: Auteur): Promise<number> {
  const r = await requete(ex).input('code', sql.NVarChar(64), code).input('auteur', sql.NVarChar(128), auteur.login).query(`
    DECLARE @r TABLE (valeur BIGINT);
    UPDATE referentiel.sequence_numerotation WITH (UPDLOCK, HOLDLOCK)
    SET derniere_valeur = derniere_valeur + 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    OUTPUT inserted.derniere_valeur INTO @r
    WHERE code = @code AND annee IS NULL AND type_personne IS NULL AND mois IS NULL;
    IF NOT EXISTS (SELECT 1 FROM @r)
      INSERT INTO referentiel.sequence_numerotation (code, derniere_valeur, cree_par)
      OUTPUT inserted.derniere_valeur INTO @r
      VALUES (@code, ISNULL((${initial}), 0) + 1, @auteur);
    SELECT valeur FROM @r;`);
  return Number(r.recordset[0]!.valeur);
}

async function existe(ex: Executant, requeteSql: string, valeur: number | null, code: string, message: string) {
  if (valeur == null) return;
  const r = await requete(ex).input('v', sql.BigInt, valeur).query(requeteSql);
  if (!r.recordset.length) throw new ErreurMetier(400, code, message);
}

/** Références de la saisie : chaque code de liste et chaque identifiant désigne une ligne existante. */
async function controlerReferences(ex: Executant, s: SaisieOuverture) {
  const c = s.client;
  if (c) {
    await existe(ex, `SELECT 1 AS ok FROM referentiel.type_client WHERE id = @v`, c.idTypeClient, 'TYPE_CLIENT_INCONNU', 'Type de client inconnu.');
    await existe(ex, `SELECT 1 AS ok FROM referentiel.pays WHERE id = @v`, c.idPays, 'PAYS_INCONNU', 'Pays inconnu.');
    const listes: [string, string | null | undefined, string][] = [
      ['CATEGORIE_CLIENT', c.categorieClient, 'Catégorie de client'], ['CIVILITE', c.physique?.civilite, 'Civilité'],
      ['SITUATION_MATRIMONIALE', c.physique?.situationMatrimoniale, 'Situation matrimoniale'],
      ['FORME_JURIDIQUE', c.morale?.formeJuridique, 'Forme juridique'], ['TYPE_PIECE_IDENTITE', c.piece?.type, 'Type de pièce'],
      ['ORIGINE_FONDS', c.origineFonds, 'Origine des fonds'], ['TRANCHE_REVENU', c.trancheRevenu, 'Tranche de revenu'],
      ['TYPE_PROFESSION', c.typeProfession, 'Type de profession'], ['PROFESSION', c.profession, 'Profession'],
      ['SECTEUR_ACTIVITE', c.secteurActivite, 'Secteur d’activité'],
    ];
    for (const [domaine, valeur, champ] of listes) await verifierListe(ex, domaine, valeur, champ);
  }
  const k = s.compte;
  await existe(ex, `SELECT 1 AS ok FROM referentiel.categorie_compte WHERE id = @v`, k.idCategorieCompte, 'CATEGORIE_INCONNUE', 'Nature de compte inconnue.');
  await existe(ex, `SELECT 1 AS ok FROM referentiel.agence WHERE id = @v AND actif = 1`, k.idAgence, 'AGENCE_INCONNUE', 'Agence inconnue ou inactive.');
  await existe(ex, `SELECT 1 AS ok FROM referentiel.groupe_client WHERE id = @v`, k.idGroupeClient, 'GROUPE_INCONNU', 'Groupe de clients inconnu.');
  await existe(ex, `SELECT 1 AS ok FROM securite.utilisateur WHERE id = @v AND actif = 1 AND est_gestionnaire = 1`, k.idGestionnaire,
    'GESTIONNAIRE_INCONNU', 'Gestionnaire inconnu : choisissez un utilisateur actif désigné gestionnaire.');
  await existe(ex, `SELECT 1 AS ok FROM referentiel.apporteur_affaires WHERE id = @v AND actif = 1`, k.idApporteur,
    'APPORTEUR_INCONNU', 'Apporteur d’affaires inconnu ou inactif.');
  for (const [domaine, valeur, champ] of [
    ['TYPE_COMPTE', k.typeCompte, 'Type de compte'], ['MODE_GESTION', k.modeGestion, 'Mode de gestion'],
    ['MODE_RECEPTION', k.modeEnvoiAvis, 'Envoi des avis'], ['LANGUE', k.langueCorrespondance, 'Langue'],
    ['ORIGINE_FONDS', k.origineFonds, 'Origine des fonds du compte'],
  ] as const) await verifierListe(ex, domaine, valeur, champ);
  for (const b of s.comptesBancaires) {
    await existe(ex, `SELECT 1 AS ok FROM referentiel.societe_role WHERE id_societe = @v AND role = N'BANQUE'`, b.idBanque,
      'BANQUE_INCONNUE', 'Banque inconnue : choisissez une société de type Banque.');
  }
  const p = s.profil;
  for (const [domaine, valeur, champ] of [
    ['NIVEAU_CONNAISSANCE', p.niveauConnaissance, 'Connaissance des marchés'], ['HORIZON_PLACEMENT', p.horizonPlacement, 'Horizon'],
    ['AVERSION_RISQUE', p.aversionRisque, 'Aversion au risque'], ['OBJECTIF_INVESTISSEMENT', p.objectifInvestissement, 'Objectif'],
    ['TRANCHE_PATRIMOINE', p.tranchePatrimoine, 'Patrimoine'], ['PROFIL_INVESTISSEMENT', p.profilResultat, 'Profil retenu'],
  ] as const) await verifierListe(ex, domaine, valeur, champ);
  for (const t of p.typesPlacement) await verifierListe(ex, 'TYPE_PLACEMENT', t, 'Placement');
}

// ---------------------------------------------------------------------------------------------------------------
// Écriture du client (personne physique ou morale) créé par la demande

type Trace = { table: string; id: number; avant: Colonnes; apres: Colonnes; changees: string[] };

async function idDe(ex: Executant, requeteSql: string, cle: number): Promise<number | null> {
  const r = await requete(ex).input('k', sql.BigInt, cle).query(requeteSql);
  return r.recordset.length ? Number(r.recordset[0]!.id) : null;
}

/** Met à jour la ligne si elle existe, la crée sinon (pas de ligne vide) ; inscrit le changement dans `traces`. */
async function poser(
  tx: sql.Transaction, auteur: Auteur, table: string, cle: 'id' | 'id_tiers', existant: number | null,
  valeurs: Colonnes, traces: Trace[], rattachement: Colonnes = {},
): Promise<number | null> {
  if (existant != null) {
    const r = await mettreAJour(tx, table, cle, existant, valeurs, auteur);
    if (r) traces.push({ table, id: existant, avant: r.avant, apres: valeurs, changees: r.changees });
    return existant;
  }
  if (Object.values(valeurs).every((v) => v == null || v === false)) return null;
  const ligne = { ...rattachement, ...valeurs };
  const nouveau = await inserer(tx, table, ligne, auteur, cle === 'id');
  const idLigne = cle === 'id' ? nouveau : Number(rattachement[cle]);
  traces.push({ table, id: idLigne, avant: {}, apres: ligne, changees: Object.keys(ligne).filter((k) => ligne[k] != null) });
  return idLigne;
}

const nomComplet = (mode: 'PP' | 'PM', c: ClientSaisi) =>
  mode === 'PP' ? [c.physique!.nom, c.physique!.prenom].filter(Boolean).join(' ').toUpperCase() : c.morale!.raisonSociale.toUpperCase();

async function ecrireClient(tx: sql.Transaction, auteur: Auteur, idClient: number | null, mode: 'PP' | 'PM', c: ClientSaisi, traces: Trace[]) {
  const type = c.idTypeClient == null ? null : (await requete(tx).input('t', sql.BigInt, c.idTypeClient).query(`
    SELECT type_personne, zone, resident, CAST(id_pays_residence AS INT) AS pays FROM referentiel.type_client WHERE id = @t`)).recordset[0];
  if (type?.type_personne && type.type_personne !== mode) {
    throw new ErreurMetier(400, 'TYPE_CLIENT_INCOMPATIBLE', mode === 'PP' ? 'Ce type de client est réservé aux personnes morales.' : 'Ce type de client est réservé aux personnes physiques.');
  }
  let idTiers: number;
  if (idClient == null) {
    const n = await compteur(tx, 'CLIENT', `SELECT MAX(TRY_CAST(numero_client AS BIGINT)) FROM referentiel.client`, auteur);
    const numero = String(n).padStart(8, '0');
    idTiers = (await poser(tx, auteur, 'referentiel.tiers', 'id', null,
      { code: numero, type_tiers: mode, nom_ou_raison_sociale: nomComplet(mode, c) }, traces))!;
    idClient = (await poser(tx, auteur, 'referentiel.client', 'id', null, {
      id_tiers: idTiers, numero_client: numero, id_type_client: c.idTypeClient, categorie_client: c.categorieClient,
      zone: type?.zone ?? null, resident: type?.resident ?? null, id_pays_residence: type?.pays ?? null, statut: 'PROSPECT',
    }, traces))!;
  } else {
    idTiers = (await requete(tx).input('c', sql.BigInt, idClient).query(`SELECT CAST(id_tiers AS INT) AS t FROM referentiel.client WHERE id = @c`))
      .recordset[0]!.t as number;
    await poser(tx, auteur, 'referentiel.tiers', 'id', idTiers, { nom_ou_raison_sociale: nomComplet(mode, c) }, traces);
    await poser(tx, auteur, 'referentiel.client', 'id', idClient, {
      id_type_client: c.idTypeClient, categorie_client: c.categorieClient,
      zone: type?.zone ?? null, resident: type?.resident ?? null, id_pays_residence: type?.pays ?? null,
    }, traces);
  }

  if (mode === 'PP') {
    const p = c.physique!;
    await poser(tx, auteur, 'referentiel.client_personne_physique', 'id_tiers',
      await idDe(tx, `SELECT id_tiers AS id FROM referentiel.client_personne_physique WHERE id_tiers = @k`, idTiers), {
        civilite: p.civilite, nom: p.nom.toUpperCase(), prenom: p.prenom, date_naissance: p.dateNaissance, lieu_naissance: p.lieuNaissance,
        nationalite: p.nationalite, situation_matrimoniale: p.situationMatrimoniale, niu: p.niu,
      }, traces, { id_tiers: idTiers });
  } else {
    const m = c.morale!;
    await poser(tx, auteur, 'referentiel.client_personne_morale', 'id_tiers',
      await idDe(tx, `SELECT id_tiers AS id FROM referentiel.client_personne_morale WHERE id_tiers = @k`, idTiers), {
        raison_sociale: m.raisonSociale.toUpperCase(), forme_juridique: m.formeJuridique, rccm: m.rccm,
        numero_contribuable: m.numeroContribuable, niu: m.niu, date_creation: m.dateCreation, nationalite: m.nationalite,
      }, traces, { id_tiers: idTiers });
  }
  await poser(tx, auteur, 'referentiel.tiers_adresse', 'id',
    await idDe(tx, `SELECT TOP (1) id FROM referentiel.tiers_adresse WHERE id_tiers = @k AND type_adresse = N'GEOGRAPHIQUE' ORDER BY id`, idTiers),
    { adresse: c.adresse, id_pays: c.idPays }, traces, { id_tiers: idTiers, type_adresse: 'GEOGRAPHIQUE' });
  for (const [type, valeur] of [['MOBILE', c.telephone], ['EMAIL', c.email]] as const) {
    const existant = await idDe(tx, `SELECT TOP (1) id FROM referentiel.tiers_contact WHERE id_tiers = @k AND type_contact = N'${type}'
                                     ORDER BY principal DESC, id`, idTiers);
    if (valeur) await poser(tx, auteur, 'referentiel.tiers_contact', 'id', existant, { valeur }, traces, { id_tiers: idTiers, type_contact: type, principal: true });
  }
  if (c.piece) {
    await poser(tx, auteur, 'referentiel.piece_identite', 'id',
      await idDe(tx, `SELECT TOP (1) id FROM referentiel.piece_identite WHERE id_tiers = @k ORDER BY id DESC`, idTiers), {
        type_piece: c.piece.type, numero: c.piece.numero, date_delivrance: c.piece.dateDelivrance,
        date_expiration: c.piece.dateExpiration, etablie_par: c.piece.etabliePar,
      }, traces, { id_tiers: idTiers });
  }
  await poser(tx, auteur, 'referentiel.client_kyc', 'id',
    await idDe(tx, `SELECT id FROM referentiel.client_kyc WHERE id_client = @k`, idClient),
    { ppe: c.ppe, fonction_ppe: c.ppe ? c.fonctionPpe : null, proche_ppe: c.prochePpe, date_maj_kyc: jourDe(new Date()) },
    traces, { id_client: idClient });
  await poser(tx, auteur, 'referentiel.client_profession', 'id',
    await idDe(tx, `SELECT id FROM referentiel.client_profession WHERE id_client = @k`, idClient),
    { type_profession: c.typeProfession, profession: c.profession, employeur: c.employeur, secteur_activite: c.secteurActivite },
    traces, { id_client: idClient });
  await poser(tx, auteur, 'referentiel.client_situation_financiere', 'id',
    await idDe(tx, `SELECT id FROM referentiel.client_situation_financiere WHERE id_client = @k`, idClient),
    { origine_fonds: c.origineFonds, tranche_revenu: c.trancheRevenu }, traces, { id_client: idClient });
  return idClient;
}

const colonnesDemande = (s: SaisieOuverture): Colonnes => ({
  mode_creation: s.mode,
  intitule: s.compte.intitule, type_compte: s.compte.typeCompte, id_categorie_compte: s.compte.idCategorieCompte,
  id_agence: s.compte.idAgence, id_groupe_client: s.compte.idGroupeClient, mode_gestion: s.compte.modeGestion,
  id_gestionnaire: s.compte.idGestionnaire, id_apporteur_affaires: s.compte.idApporteur,
  compte_personnel: s.compte.comptePersonnel, compte_sensible: s.compte.compteSensible,
  numero_convention: s.compte.numeroConvention, mode_envoi_avis: s.compte.modeEnvoiAvis, langue_correspondance: s.compte.langueCorrespondance,
  origine_fonds: s.compte.origineFonds,
  montant_ouverture: s.compte.montantOuverture, observation: s.compte.observation,
  taux_courtage: s.bareme.tauxCourtage, taux_droit_garde: s.compte.comptePersonnel ? 0 : s.bareme.tauxDroitGarde, taux_gestion: s.bareme.tauxGestion,
  profil_investissement: JSON.stringify(s.profil),
  comptes_bancaires: JSON.stringify(s.comptesBancaires),
});

// ---------------------------------------------------------------------------------------------------------------
// Lecture

interface Entete {
  id: number; numero: string; dateDemande: string; statut: string; mode: Mode | null; idClient: number; numeroClient: string;
  nomClient: string; typePersonne: 'PP' | 'PM'; statutClient: string; saisiPar: string; saisiLe: string;
  idEnvoyePar: number | null; envoyePar: string | null; envoyeLe: string | null; validePar: string | null; valideLe: string | null;
  idCompteTitre: number | null; compte: string | null; atlantis: boolean;
}

const ENTETE = `
  SELECT CAST(d.id AS INT) AS id, d.numero_demande AS numero, ${jour('d.date_demande', 'dateDemande')}, d.statut,
         d.mode_creation AS mode, CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, t.nom_ou_raison_sociale AS nomClient,
         t.type_tiers AS typePersonne, c.statut AS statutClient, d.cree_par AS saisiPar, CONVERT(CHAR(19), d.cree_le, 126) AS saisiLe,
         CAST(d.envoye_par AS INT) AS idEnvoyePar, ue.login AS envoyePar, CONVERT(CHAR(19), d.envoye_le, 126) AS envoyeLe,
         uv.login AS validePar, CONVERT(CHAR(19), d.valide_le, 126) AS valideLe,
         CAST(d.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte,
         CAST(IIF(d.legacy_id_atlantis IS NULL, 0, 1) AS BIT) AS atlantis
  FROM tenue.demande_ouverture_compte d
  JOIN referentiel.client c ON c.id = d.id_client
  JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN securite.utilisateur ue ON ue.id = d.envoye_par
  LEFT JOIN securite.utilisateur uv ON uv.id = d.valide_par
  LEFT JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre`;

async function lireEntete(ex: Executant, l: Lecteur, idDemande: number, verrou = false): Promise<Entete> {
  if (verrou) await requete(ex).input('id', sql.BigInt, idDemande).query(`SELECT id FROM ${TABLE} WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, idDemande).query(`
    ${ENTETE} WHERE d.id = @id AND ${compteVisible('d')}`);
  const e = r.recordset[0] as Entete | undefined;
  if (!e) throw new ErreurMetier(404, 'DEMANDE_INCONNUE', 'Demande d’ouverture introuvable.');
  return e;
}

const nombreOuNull = (v: unknown) => (v == null ? null : Number(v));
const json = <T>(v: unknown, defaut: T): T => {
  if (typeof v !== 'string' || !v) return defaut;
  try { return JSON.parse(v) as T; } catch { return defaut; }
};

/** Saisie telle qu'elle se relit : le formulaire se rouvre sur elle, et le contrôle du dossier la parcourt. */
async function lireSaisie(ex: Executant, e: Entete): Promise<SaisieOuverture> {
  const lignes = await lireTout(ex, (r) => r.input('d', sql.BigInt, e.id).input('c', sql.BigInt, e.idClient), {
    demande: `SELECT * FROM ${TABLE} WHERE id = @d`,
    client: `
      SELECT CAST(c.id_type_client AS INT) AS idTypeClient, c.categorie_client AS categorieClient, CAST(c.id_tiers AS INT) AS idTiers
      FROM referentiel.client c WHERE c.id = @c`,
    physique: `
      SELECT pp.civilite, pp.nom, pp.prenom, ${jour('pp.date_naissance', 'dateNaissance')}, pp.lieu_naissance AS lieuNaissance,
             pp.nationalite, pp.situation_matrimoniale AS situationMatrimoniale, pp.niu
      FROM referentiel.client c JOIN referentiel.client_personne_physique pp ON pp.id_tiers = c.id_tiers WHERE c.id = @c`,
    morale: `
      SELECT pm.raison_sociale AS raisonSociale, pm.forme_juridique AS formeJuridique, pm.rccm, pm.numero_contribuable AS numeroContribuable,
             pm.niu, ${jour('pm.date_creation', 'dateCreation')}, pm.nationalite
      FROM referentiel.client c JOIN referentiel.client_personne_morale pm ON pm.id_tiers = c.id_tiers WHERE c.id = @c`,
    adresse: `
      SELECT TOP (1) a.adresse, CAST(a.id_pays AS INT) AS idPays FROM referentiel.client c
      JOIN referentiel.tiers_adresse a ON a.id_tiers = c.id_tiers WHERE c.id = @c
      ORDER BY CASE a.type_adresse WHEN N'GEOGRAPHIQUE' THEN 0 ELSE 1 END, a.id`,
    contacts: `
      SELECT x.type_contact AS type, x.valeur FROM referentiel.client c
      JOIN referentiel.tiers_contact x ON x.id_tiers = c.id_tiers WHERE c.id = @c ORDER BY x.principal DESC, x.id`,
    piece: `
      SELECT TOP (1) p.type_piece AS type, p.numero, ${jour('p.date_delivrance', 'dateDelivrance')}, ${jour('p.date_expiration', 'dateExpiration')},
             p.etablie_par AS etabliePar
      FROM referentiel.client c JOIN referentiel.piece_identite p ON p.id_tiers = c.id_tiers WHERE c.id = @c
      ORDER BY p.date_expiration DESC, p.id DESC`,
    kyc: `
      SELECT k.ppe, k.fonction_ppe AS fonctionPpe, k.proche_ppe AS prochePpe, sf.origine_fonds AS origineFonds, sf.tranche_revenu AS trancheRevenu,
             pr.type_profession AS typeProfession, pr.profession, pr.employeur, pr.secteur_activite AS secteurActivite
      FROM referentiel.client c
      LEFT JOIN referentiel.client_kyc k ON k.id_client = c.id
      LEFT JOIN referentiel.client_situation_financiere sf ON sf.id_client = c.id
      LEFT JOIN referentiel.client_profession pr ON pr.id_client = c.id
      WHERE c.id = @c`,
  });
  const d = lignes.demande[0]!;
  const cl = lignes.client[0]!;
  const k = lignes.kyc[0] ?? {};
  const contact = (type: string) => (lignes.contacts.find((x) => x.type === type)?.valeur as string | undefined) ?? null;
  const pp = lignes.physique[0];
  const pm = lignes.morale[0];
  return {
    mode: (d.mode_creation as Mode | null) ?? 'EXISTANT',
    idClient: e.idClient,
    client: {
      idTypeClient: (cl.idTypeClient as number | null) ?? null,
      categorieClient: (cl.categorieClient as string | null) ?? null,
      physique: pp ? (pp as NonNullable<ClientSaisi['physique']>) : null,
      morale: pm ? (pm as NonNullable<ClientSaisi['morale']>) : null,
      adresse: (lignes.adresse[0]?.adresse as string | null) ?? null,
      idPays: (lignes.adresse[0]?.idPays as number | null) ?? null,
      telephone: contact('MOBILE') ?? contact('FIXE'),
      email: contact('EMAIL'),
      piece: (lignes.piece[0] as ClientSaisi['piece']) ?? null,
      ppe: Boolean(k.ppe), fonctionPpe: (k.fonctionPpe as string | null) ?? null, prochePpe: Boolean(k.prochePpe),
      origineFonds: (k.origineFonds as string | null) ?? null, trancheRevenu: (k.trancheRevenu as string | null) ?? null,
      typeProfession: (k.typeProfession as string | null) ?? null, profession: (k.profession as string | null) ?? null,
      employeur: (k.employeur as string | null) ?? null, secteurActivite: (k.secteurActivite as string | null) ?? null,
    },
    compte: {
      intitule: (d.intitule as string | null) ?? null, typeCompte: (d.type_compte as string | null) ?? null,
      idCategorieCompte: nombreOuNull(d.id_categorie_compte), idAgence: nombreOuNull(d.id_agence),
      idGroupeClient: nombreOuNull(d.id_groupe_client), modeGestion: (d.mode_gestion as string | null) ?? null,
      idGestionnaire: nombreOuNull(d.id_gestionnaire), idApporteur: nombreOuNull(d.id_apporteur_affaires),
      comptePersonnel: Boolean(d.compte_personnel), compteSensible: Boolean(d.compte_sensible),
      numeroConvention: (d.numero_convention as string | null) ?? null, modeEnvoiAvis: (d.mode_envoi_avis as string | null) ?? null,
      langueCorrespondance: (d.langue_correspondance as string | null) ?? null,
      origineFonds: (d.origine_fonds as string | null) ?? null,
      montantOuverture: nombreOuNull(d.montant_ouverture), observation: (d.observation as string | null) ?? null,
    },
    comptesBancaires: json(d.comptes_bancaires, [] as SaisieOuverture['comptesBancaires']),
    profil: json(d.profil_investissement, {} as Partial<SaisieOuverture['profil']>) as SaisieOuverture['profil'],
    bareme: { tauxCourtage: nombreOuNull(d.taux_courtage), tauxDroitGarde: nombreOuNull(d.taux_droit_garde), tauxGestion: nombreOuNull(d.taux_gestion) },
  };
}

/** Ce qui manque au dossier pour être envoyé, étudié favorablement ou validé (RGM-020). Vide : dossier complet. */
export function manquants(s: SaisieOuverture, typePersonne: 'PP' | 'PM', aujourdhui: string): string[] {
  const m: string[] = [];
  const c = s.client;
  if (!c?.idTypeClient) m.push('Type de client');
  if (typePersonne === 'PP') {
    const p = c?.physique;
    if (!p?.nom) m.push('Nom');
    if (!p?.prenom) m.push('Prénom');
    if (!p?.dateNaissance) m.push('Date de naissance');
    if (!p?.nationalite) m.push('Nationalité');
    if (!c?.piece?.type || !c.piece.numero || !c.piece.dateExpiration) m.push('Pièce d’identité : type, numéro et date d’expiration');
    else if (c.piece.dateExpiration < aujourdhui) m.push(`Pièce d’identité expirée le ${c.piece.dateExpiration.split('-').reverse().join('/')}`);
  } else {
    const p = c?.morale;
    if (!p?.raisonSociale) m.push('Raison sociale');
    if (!p?.formeJuridique) m.push('Forme juridique');
    if (!p?.rccm) m.push('N° RCCM');
  }
  if (!c?.adresse || !c.idPays) m.push('Adresse et pays');
  if (!c?.telephone && !c?.email) m.push('Téléphone ou e-mail');
  if (c?.ppe && !c.fonctionPpe) m.push('Fonction exercée par la personne politiquement exposée');

  const k = s.compte;
  if (!k.origineFonds && !c?.origineFonds) m.push('Origine des fonds');
  if (!k.intitule) m.push('Intitulé du compte');
  if (!k.typeCompte) m.push('Type de compte');
  else if ((k.typeCompte === 'PERSONNE_MORALE') !== (typePersonne === 'PM')) {
    m.push(typePersonne === 'PM' ? 'Type de compte : « Titre Personne Morale » pour une personne morale' : 'Type de compte : « Titre Personne Morale » est réservé aux personnes morales');
  }
  if (!k.idCategorieCompte) m.push('Nature du compte');
  if (!k.idGroupeClient) m.push('Groupe client');
  if (!k.modeGestion) m.push('Mode de gestion');
  else if (k.modeGestion === GESTION_SOUS_MANDAT && !k.numeroConvention) m.push('N° de convention de mandat (gestion sous mandat)');
  if (!s.profil.profilResultat) m.push('Profil d’investissement retenu');
  return m;
}

/** Saisie incomplète et pièces exigées absentes ou expirées (RGM-020, RGM-025) : le dossier complet n'en a aucune. */
async function dossier(ex: Executant, e: Entete, s: SaisieOuverture, aujourdhui: string) {
  const pieces = await piecesExigees(ex, { typePersonne: e.typePersonne, typesCompte: s.compte.typeCompte ? [s.compte.typeCompte] : [], idClient: e.idClient }, aujourdhui);
  return { pieces, manquants: [...manquants(s, e.typePersonne, aujourdhui), ...piecesManquantes(pieces)] };
}

async function lireAvis(ex: Executant, idDemande: number) {
  const r = await requete(ex).input('d', sql.BigInt, idDemande).query(`
    SELECT a.niveau, a.avis, a.observation, CAST(a.rendu_par AS INT) AS idPar, u.login AS par,
           LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS nomPar, CONVERT(CHAR(19), a.rendu_le, 126) AS le
    FROM tenue.demande_ouverture_avis a
    JOIN securite.utilisateur u ON u.id = a.rendu_par
    WHERE a.id_demande = @d ORDER BY a.niveau`);
  return r.recordset as { niveau: number; avis: Avis; observation: string | null; idPar: number; par: string; nomPar: string; le: string }[];
}

/** Pourquoi l'utilisateur ne peut pas faire l'étape (quatre yeux) ; null s'il le peut. */
function refusQuatreYeux(e: Entete, auteur: Auteur, avis: { idPar: number; avis: Avis }[], etape: 'ETUDE' | 'VALIDATION'): string | null {
  if (e.saisiPar === auteur.login) return 'Vous avez saisi cette demande : une autre personne doit l’étudier et la valider.';
  if (e.idEnvoyePar != null && e.idEnvoyePar === auteur.id) return 'Vous avez envoyé cette demande en validation : une autre personne doit l’étudier et la valider.';
  if (etape === 'VALIDATION' && avis.some((a) => a.avis === 'FAVORABLE' && a.idPar === auteur.id)) {
    return 'Vous avez étudié cette demande : une autre personne doit la valider.';
  }
  return null;
}

/** Refus des quatre yeux ; celui de l'auteur ou de l'expéditeur de la demande est une tentative d'auto-validation (ALR-011). */
function refuserQuatreYeux(e: Entete, auteur: Auteur, refus: string | null) {
  if (!refus) return;
  const erreur = new ErreurMetier(403, 'VALIDATION_INTERDITE', refus);
  throw e.saisiPar === auteur.login || e.idEnvoyePar === auteur.id ? refusAlerte('ALR-011', erreur) : erreur;
}

const PORTEE_DEMANDE = (e: Entete, auteur: Auteur) =>
  ({ sauf: auteur.id, compte: { table: 'tenue.demande_ouverture_compte' as const, id: e.id } });

/** Notifications de la demande (EXF-310) : à étudier, à valider, puis son sort pour celui qui l'a saisie. */
async function annoncerDemande(
  tx: sql.Transaction, auteur: Auteur, e: Entete, quoi: 'ETUDE' | 'VALIDATION' | 'AJOURNEE' | 'REJETEE' | 'ACCEPTEE', detail?: string,
) {
  await clore(tx, 'DEMANDE_OUVERTURE', e.id);
  const client = `${e.nomClient} (client ${e.numeroClient})`;
  const envoi = { objet: 'DEMANDE_OUVERTURE' as const, id: e.id };
  if (quoi === 'ETUDE' || quoi === 'VALIDATION') {
    await notifier(tx, { droit: quoi === 'ETUDE' ? DROIT_ETUDIER : DROIT_VALIDER }, {
      ...envoi, nature: 'A_TRAITER',
      titre: `${quoi === 'ETUDE' ? 'À étudier' : 'À valider'} : ouverture de compte ${e.numero}`,
      message: quoi === 'VALIDATION' ? `${client} · avis favorable de la conformité` : client,
    }, PORTEE_DEMANDE(e, auteur), auteur.login);
    return;
  }
  const titres = { AJOURNEE: 'Ajournée', REJETEE: 'Rejetée', ACCEPTEE: 'Compte ouvert' };
  await notifier(tx, { login: e.saisiPar }, {
    ...envoi, nature: 'INFORMATION',
    titre: `${titres[quoi]} : ouverture de compte ${e.numero}`,
    message: quoi === 'ACCEPTEE' ? `${client} · compte ${detail}` : `${client} · motif : ${detail ?? '—'}`,
  }, { sauf: auteur.id }, auteur.login);
}

export async function ficheDemande(ex: Executant, auteur: Auteur, l: Lecteur, idDemande: number) {
  const e = await lireEntete(ex, l, idDemande);
  const saisie = await lireSaisie(ex, e);
  const avis = await lireAvis(ex, e.id);
  const { pieces, manquants: m } = await dossier(ex, e, saisie, jourDe(new Date()));
  return {
    demande: e,
    saisie,
    avis,
    manquants: m,
    pieces,
    refus: {
      etude: e.statut === 'EN_VALIDATION' ? refusQuatreYeux(e, auteur, avis, 'ETUDE') : null,
      validation: e.statut === 'ETUDIEE' ? refusQuatreYeux(e, auteur, avis, 'VALIDATION') : null,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Listes

export async function listerDemandes(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      DECLARE @jour DATE = COALESCE((SELECT date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(GETDATE() AS DATE));
      SELECT CAST(d.id AS INT) AS id, d.numero_demande AS numero, ${jour('d.date_demande', 'dateDemande')}, d.statut,
             d.mode_creation AS mode, CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, t.nom_ou_raison_sociale AS client,
             t.type_tiers AS typePersonne, tc.libelle AS typeClient, d.type_compte AS typeCompte, d.intitule,
             d.taux_courtage AS tauxCourtage, d.taux_droit_garde AS tauxDroitGarde, d.taux_gestion AS tauxGestion,
             d.mode_gestion AS modeGestion,
             (SELECT TOP (1) x.valeur FROM referentiel.tiers_contact x WHERE x.id_tiers = t.id AND x.type_contact IN (N'MOBILE', N'FIXE')
              ORDER BY x.principal DESC, x.id) AS telephone,
             (SELECT TOP (1) x.valeur FROM referentiel.tiers_contact x WHERE x.id_tiers = t.id AND x.type_contact = N'EMAIL'
              ORDER BY x.principal DESC, x.id) AS email,
             ct.numero AS compte, CAST(d.id_compte_titre AS INT) AS idCompteTitre, d.cree_par AS saisiPar,
             CAST(IIF(d.legacy_id_atlantis IS NULL, 0, 1) AS BIT) AS atlantis,
             (SELECT TOP (1) a.observation FROM tenue.demande_ouverture_avis a WHERE a.id_demande = d.id ORDER BY a.niveau DESC) AS dernierAvis
      FROM tenue.demande_ouverture_compte d
      JOIN referentiel.client c ON c.id = d.id_client
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN referentiel.type_client tc ON tc.id = c.id_type_client
      LEFT JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
      WHERE ${compteVisible('d')} AND d.statut = @onglet
        AND (@motif IS NULL OR d.numero_demande LIKE @motif ESCAPE N'\\' OR c.numero_client LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR d.intitule LIKE @motif ESCAPE N'\\'
             OR ct.numero LIKE @motif ESCAPE N'\\')
      ORDER BY d.date_demande DESC, d.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({
    ...x,
    tauxCourtage: nombreOuNull(x.tauxCourtage),
    tauxDroitGarde: nombreOuNull(x.tauxDroitGarde),
    tauxGestion: nombreOuNull(x.tauxGestion),
  })));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT d.statut AS cle, COUNT(*) AS n FROM tenue.demande_ouverture_compte d WHERE ${compteVisible('d')} GROUP BY d.statut`);
  const n = (cle: string) => Number(r.recordset.find((x) => x.cle === cle)?.n ?? 0);
  return Object.fromEntries(ONGLETS.map((o) => [o, n(o)])) as Record<Onglet, number>;
}

/** Clients pour une ouverture « personne déjà cliente » : actifs ou en prospection, visibles du lecteur. */
export async function clientsCandidats(ex: Executant, l: Lecteur, recherche?: string) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP (20) CAST(c.id AS INT) AS id, c.numero_client AS numero, t.nom_ou_raison_sociale AS nom, t.type_tiers AS typePersonne,
           c.statut, (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.id_client = c.id) AS comptes
    FROM referentiel.client c
    JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ${clientVisible('c')} AND c.statut IN (N'ACTIF', N'PROSPECT')
      AND (@motif IS NULL OR c.numero_client LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
           OR EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ct.numero LIKE @motif ESCAPE N'\\'))
    ORDER BY t.nom_ou_raison_sociale`);
  return r.recordset as { id: number; numero: string; nom: string; typePersonne: 'PP' | 'PM'; statut: string; comptes: number }[];
}

const DOMAINES = [
  'CIVILITE', 'SITUATION_MATRIMONIALE', 'FORME_JURIDIQUE', 'TYPE_PIECE_IDENTITE', 'CATEGORIE_CLIENT', 'ORIGINE_FONDS', 'TRANCHE_REVENU',
  'TYPE_PROFESSION', 'PROFESSION', 'SECTEUR_ACTIVITE', 'TYPE_COMPTE', 'MODE_GESTION', 'MODE_RECEPTION', 'LANGUE',
  'NIVEAU_CONNAISSANCE', 'HORIZON_PLACEMENT', 'AVERSION_RISQUE', 'OBJECTIF_INVESTISSEMENT', 'TRANCHE_PATRIMOINE',
  'TYPE_PLACEMENT', 'PROFIL_INVESTISSEMENT',
] as const;

/** Valeurs proposées par le formulaire, et les taux qui s'appliqueraient sans taux propre (groupe, sinon standard). */
export async function options(ex: Executant) {
  const lignes = await lireTout(ex, (r) => r.input('jour', sql.Date, jourDe(new Date())), {
    typesClient: `SELECT CAST(id AS INT) AS id, code, libelle, type_personne AS typePersonne FROM referentiel.type_client ORDER BY id`,
    categoriesCompte: `SELECT CAST(id AS INT) AS id, code, libelle, prefixe FROM referentiel.categorie_compte ORDER BY id`,
    groupes: `SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.groupe_client ORDER BY id`,
    agences: `SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.agence WHERE actif = 1 ORDER BY libelle`,
    gestionnaires: `
      SELECT CAST(id AS INT) AS id, LTRIM(CONCAT(prenom, N' ', nom)) AS libelle, login FROM securite.utilisateur
      WHERE actif = 1 AND est_gestionnaire = 1 ORDER BY nom, prenom`,
    apporteurs: `
      SELECT CAST(id AS INT) AS id, LTRIM(CONCAT(nom, N' ', prenom)) AS libelle FROM referentiel.apporteur_affaires WHERE actif = 1 ORDER BY nom`,
    banques: `
      SELECT CAST(s.id AS INT) AS id, s.code, COALESCE(s.sigle, s.raison_sociale) AS libelle FROM referentiel.societe s
      WHERE s.actif = 1 AND EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE')
      ORDER BY COALESCE(s.sigle, s.raison_sociale)`,
    pays: `SELECT CAST(id AS INT) AS id, code_alpha2 AS code, libelle FROM referentiel.pays ORDER BY libelle`,
    listes: `
      SELECT code_domaine AS domaine, code, libelle FROM referentiel.liste_valeur
      WHERE actif = 1 AND code_domaine IN (${DOMAINES.map((d) => `N'${d}'`).join(', ')}) ORDER BY code_domaine, ordre, libelle`,
    taux: `
      SELECT tc.code, b.niveau, CAST(b.id_groupe_client AS INT) AS idGroupe, b.taux FROM referentiel.bareme_frais b
      JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission
      WHERE tc.code IN (${Object.values(COMMISSIONS).map((c) => `N'${c}'`).join(', ')}) AND b.statut = N'ACTIF'
        AND b.niveau IN (N'STANDARD', N'GROUPE') AND b.date_debut <= @jour AND (b.date_fin IS NULL OR b.date_fin >= @jour)
        AND (b.montant_min IS NULL OR b.montant_min = 0)`,
  });
  const listes: Record<string, { code: string; libelle: string }[]> = Object.fromEntries(DOMAINES.map((d) => [d, []]));
  for (const x of lignes.listes) listes[x.domaine as string]!.push({ code: x.code as string, libelle: x.libelle as string });
  const taux = (champ: keyof typeof COMMISSIONS, idGroupe: number | null) => {
    const ligne = (niveau: string) => lignes.taux.find((t) => t.code === COMMISSIONS[champ] && t.niveau === niveau && (niveau === 'STANDARD' || t.idGroupe === idGroupe));
    const v = (idGroupe != null ? ligne('GROUPE') : undefined) ?? ligne('STANDARD');
    return v ? Number(v.taux) : null;
  };
  const tauxDe = (idGroupe: number | null) => ({
    tauxCourtage: taux('tauxCourtage', idGroupe), tauxDroitGarde: taux('tauxDroitGarde', idGroupe), tauxGestion: taux('tauxGestion', idGroupe),
  });
  return {
    ...Object.fromEntries(Object.entries(lignes).filter(([k]) => k !== 'listes' && k !== 'taux')),
    listes,
    tauxApplicables: { standard: tauxDe(null), groupes: Object.fromEntries(lignes.groupes.map((g) => [g.id, tauxDe(g.id as number)])) },
    typesDocument: await typesDocument(ex),
    piecesExigees: (await listerExigences(ex)).filter((x) => x.obligatoire && x.typeActif)
      .map(({ idTypeDocument, typeDocument, typePersonne, typeCompte }) => ({ idTypeDocument, typeDocument, typePersonne, typeCompte })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie, modification, envoi, étude, validation, annulation

async function typePersonneDuClient(ex: Executant, l: Lecteur, idClient: number) {
  const r = await avecLecteur(requete(ex), l).input('c', sql.BigInt, idClient).query(`
    SELECT t.type_tiers AS typePersonne, c.statut FROM referentiel.client c JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE c.id = @c AND ${clientVisible('c')}`);
  const x = r.recordset[0] as { typePersonne: 'PP' | 'PM'; statut: string } | undefined;
  if (!x) throw new ErreurMetier(404, 'CLIENT_INCONNU', 'Client introuvable.');
  if (!['ACTIF', 'PROSPECT'].includes(x.statut)) {
    throw new ErreurMetier(409, 'CLIENT_INACTIF', 'Ce client est inactif : un compte ne peut lui être ouvert qu’après sa réactivation.');
  }
  return x.typePersonne;
}

export async function creer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieOuverture) {
  exigerUtilisateur(auteur);
  await controlerReferences(tx, s);
  const traces: Trace[] = [];
  let idClient: number;
  if (s.mode === 'EXISTANT') {
    await typePersonneDuClient(tx, l, s.idClient!);
    idClient = s.idClient!;
  } else {
    idClient = await ecrireClient(tx, auteur, null, s.mode, s.client!, traces);
  }
  const aujourdhui = jourDe(new Date());
  const numero = await prochainNumero(tx, 'OUV', Number(aujourdhui.slice(0, 4)), auteur.login);
  const valeurs: Colonnes = { numero_demande: numero, date_demande: aujourdhui, id_client: idClient, statut: 'EN_ATTENTE', ...colonnesDemande(s) };
  const idDemande = await inserer(tx, TABLE, valeurs, auteur);
  traces.push({ table: TABLE, id: idDemande, avant: {}, apres: valeurs, changees: Object.keys(valeurs).filter((k) => valeurs[k] != null) });
  await tracerModification(tx, auteur, 'OUVERTURE_DEMANDEE', TABLE, idDemande, traces, { numero, mode: s.mode });
  return { id: idDemande, numero };
}

export async function modifier(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idDemande: number, s: SaisieOuverture) {
  exigerUtilisateur(auteur);
  const e = await lireEntete(tx, l, idDemande, true);
  if (!MODIFIABLES.includes(e.statut)) {
    throw new ErreurMetier(409, 'DEMANDE_NON_MODIFIABLE', 'Seule une demande en saisie ou ajournée se modifie.');
  }
  const modeActuel: Mode = e.mode ?? 'EXISTANT';
  if (s.mode !== modeActuel) throw new ErreurMetier(400, 'MODE_FIXE', 'Le mode de création d’une demande ne change pas : annulez-la et saisissez-en une autre.');
  if (s.mode === 'EXISTANT' && s.idClient !== e.idClient) throw new ErreurMetier(400, 'CLIENT_FIXE', 'Le client d’une demande ne change pas.');
  await controlerReferences(tx, s);
  const traces: Trace[] = [];
  if (s.mode !== 'EXISTANT') {
    if (e.statutClient !== 'PROSPECT') {
      throw new ErreurMetier(409, 'CLIENT_ACTIF', 'Ce client a déjà un compte ouvert : sa fiche ne se modifie plus depuis une demande.');
    }
    await ecrireClient(tx, auteur, e.idClient, s.mode, s.client!, traces);
  }
  const valeurs = colonnesDemande(s);
  const r = await mettreAJour(tx, TABLE, 'id', e.id, valeurs, auteur);
  if (r) traces.push({ table: TABLE, id: e.id, avant: r.avant, apres: valeurs, changees: r.changees });
  await tracerModification(tx, auteur, 'OUVERTURE_MODIFIEE', TABLE, e.id, traces, { numero: e.numero });
  return { id: e.id, numero: e.numero };
}

async function changerStatut(tx: sql.Transaction, auteur: Auteur, e: Entete, action: string, valeurs: Colonnes, detail: Record<string, unknown> = {}) {
  const r = await mettreAJour(tx, TABLE, 'id', e.id, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action, entite: TABLE, idEntite: e.id, idConnexion: auteur.idConnexion,
    detail: { numero: e.numero, ...detail },
  });
  if (r) {
    const garder = (o: Colonnes) => Object.fromEntries(r.changees.map((c) => [c, o[c] ?? null]));
    await historiser(tx, idEv, TABLE, e.id, garder(r.avant), garder(valeurs));
  }
  return idEv;
}

async function exigerComplet(ex: Executant, e: Entete) {
  const { manquants: m } = await dossier(ex, e, await lireSaisie(ex, e), jourDe(new Date()));
  if (m.length) throw refusAlerte('ALR-095', new ErreurMetier(422, 'DOSSIER_INCOMPLET', `Dossier incomplet (RGM-020) : ${m.join(' ; ')}.`, m));
}

export async function envoyer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idDemande: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEntete(tx, l, idDemande, true);
  if (!MODIFIABLES.includes(e.statut)) throw new ErreurMetier(409, 'DEMANDE_NON_MODIFIABLE', 'Seule une demande en saisie ou ajournée s’envoie en validation.');
  await exigerComplet(tx, e);
  await filtrerEntreeEnRelation(tx, auteur, e.idClient);
  await changerStatut(tx, auteur, e, 'OUVERTURE_ENVOYEE', { statut: 'EN_VALIDATION', envoye_par: idUtilisateur, envoye_le: maintenant() });
  await annoncerDemande(tx, auteur, e, 'ETUDE');
  return { id: e.id, numero: e.numero, statut: 'EN_VALIDATION' };
}

/** « Envoyer tous en validation » (EXF-121) : les demandes en saisie complètes partent, les autres restent avec ce qui leur manque. */
export async function envoyerTout(tx: sql.Transaction, auteur: Auteur, l: Lecteur) {
  exigerUtilisateur(auteur);
  const r = await avecLecteur(requete(tx), l).query(`
    SELECT CAST(d.id AS INT) AS id FROM tenue.demande_ouverture_compte d WHERE d.statut = N'EN_ATTENTE' AND ${compteVisible('d')} ORDER BY d.id`);
  const envoyees: string[] = [];
  const incompletes: { numero: string; manquants: string[] }[] = [];
  for (const { id: idDemande } of r.recordset as { id: number }[]) {
    const e = await lireEntete(tx, l, idDemande, true);
    const { manquants: m } = await dossier(tx, e, await lireSaisie(tx, e), jourDe(new Date()));
    if (m.length) {
      incompletes.push({ numero: e.numero, manquants: m });
      continue;
    }
    await envoyer(tx, auteur, l, idDemande);
    envoyees.push(e.numero);
  }
  return { envoyees, incompletes };
}

/**
 * Avis sur une demande (EXF-124). En étude (droit d'étudier) : favorable, ajournement ou rejet. Étudiée (droit de valider) :
 * le valideur peut encore l'ajourner ou la rejeter au lieu de la valider. Ajournement et rejet sont motivés.
 */
export async function donnerAvis(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, droits: readonly string[], idDemande: number, avis: Avis, observation: string | null,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEntete(tx, l, idDemande, true);
  const etape = e.statut === 'EN_VALIDATION' ? 'ETUDE' : e.statut === 'ETUDIEE' ? 'VALIDATION' : null;
  if (!etape) throw new ErreurMetier(409, 'DEMANDE_NON_A_ETUDIER', 'Cette demande n’attend ni étude ni validation.');
  if (etape === 'ETUDE' && !droits.includes(DROIT_ETUDIER)) throw new ErreurMetier(403, 'ACCES_REFUSE', 'L’étude des demandes demande le droit d’étudier.');
  if (etape === 'VALIDATION') {
    if (!droits.includes(DROIT_VALIDER)) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Une demande étudiée se décide avec le droit de valider.');
    if (avis === 'FAVORABLE') throw new ErreurMetier(400, 'VALIDER_LA_DEMANDE', 'Une demande étudiée se valide : utilisez « Valider la demande ».');
  }
  const precedents = await lireAvis(tx, e.id);
  refuserQuatreYeux(e, auteur, refusQuatreYeux(e, auteur, precedents, etape));
  if (avis !== 'FAVORABLE' && (!observation || observation.length < 10)) {
    throw new ErreurMetier(400, 'MOTIF_REQUIS', 'Un ajournement ou un rejet se motive (10 caractères au moins).');
  }
  if (avis === 'FAVORABLE') {
    await exigerComplet(tx, e);
    await exigerFiltrageLeve(tx, e.idClient);
  }
  const niveau = (precedents.at(-1)?.niveau ?? 0) + 1;
  await requete(tx).input('d', sql.BigInt, e.id).input('n', sql.TinyInt, niveau).input('a', sql.NVarChar(32), avis)
    .input('o', sql.NVarChar(sql.MAX), observation).input('u', sql.BigInt, idUtilisateur).query(`
      INSERT INTO tenue.demande_ouverture_avis (id_demande, niveau, avis, observation, rendu_par) VALUES (@d, @n, @a, @o, @u)`);
  const statut = avis === 'FAVORABLE' ? 'ETUDIEE' : avis === 'AJOURNE' ? 'AJOURNEE' : 'REJETEE';
  await changerStatut(tx, auteur, e, `OUVERTURE_${statut}`, { statut }, { avis, observation });
  await annoncerDemande(tx, auteur, e, statut === 'ETUDIEE' ? 'VALIDATION' : statut, observation ?? undefined);
  return { id: e.id, numero: e.numero, statut };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idDemande: number) {
  exigerUtilisateur(auteur);
  const e = await lireEntete(tx, l, idDemande, true);
  if (!MODIFIABLES.includes(e.statut)) throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Seule une demande en saisie ou ajournée s’annule.');
  await changerStatut(tx, auteur, e, 'OUVERTURE_ANNULEE', { statut: 'ANNULEE' });
  await clore(tx, 'DEMANDE_OUVERTURE', e.id);
  return { id: e.id, numero: e.numero, statut: 'ANNULEE' };
}

/** Numéro du compte (RGM-021) : préfixe de la nature, PP ou PM, compteur commun à six chiffres, suffixe éventuel. */
async function numeroCompte(tx: sql.Transaction, auteur: Auteur, idCategorie: number, typePersonne: 'PP' | 'PM') {
  const c = (await requete(tx).input('c', sql.BigInt, idCategorie).query(`
    SELECT prefixe, suffixe, longueur FROM referentiel.categorie_compte WHERE id = @c`)).recordset[0]!;
  for (;;) {
    const n = await compteur(tx, 'COMPTE_TITRE',
      `SELECT MAX(TRY_CAST(SUBSTRING(numero, 5, 20) AS BIGINT)) FROM tenue.compte_titre`, auteur);
    const numero = `${c.prefixe ?? ''}${typePersonne}${String(n).padStart(Number(c.longueur ?? 6), '0')}${c.suffixe ?? ''}`;
    const pris = await requete(tx).input('n', sql.NVarChar(50), numero).query(`
      SELECT 1 AS ok FROM tenue.compte_titre WHERE numero = @n UNION ALL SELECT 1 FROM tenue.compte_especes WHERE numero = @n`);
    if (!pris.recordset.length) return numero;
  }
}

/** Validation (EXF-121, RGM-021 à RGM-023) : le compte titres, son compte espèces, son profil, ses RIB et ses taux sont créés. */
export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idDemande: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const e = await lireEntete(tx, l, idDemande, true);
  if (e.statut !== 'ETUDIEE') throw new ErreurMetier(409, 'DEMANDE_NON_ETUDIEE', 'Seule une demande étudiée avec un avis favorable se valide.');
  refuserQuatreYeux(e, auteur, refusQuatreYeux(e, auteur, await lireAvis(tx, e.id), 'VALIDATION'));
  await typePersonneDuClient(tx, l, e.idClient);
  const s = await lireSaisie(tx, e);
  const { manquants: m } = await dossier(tx, e, s, seance.dateSeance);
  if (m.length) throw refusAlerte('ALR-095', new ErreurMetier(422, 'DOSSIER_INCOMPLET', `Dossier incomplet (RGM-020) : ${m.join(' ; ')}.`, m));
  await exigerFiltrageLeve(tx, e.idClient);

  const k = s.compte;
  const numero = await numeroCompte(tx, auteur, k.idCategorieCompte!, e.typePersonne);
  const compteTitre: Colonnes = {
    numero, intitule: k.intitule, id_client: e.idClient, type_compte: k.typeCompte, id_categorie_compte: k.idCategorieCompte,
    id_agence: k.idAgence, id_groupe_client: k.idGroupeClient, mode_gestion: k.modeGestion, id_gestionnaire: k.idGestionnaire,
    id_apporteur_affaires: k.idApporteur, compte_personnel: k.comptePersonnel, compte_sensible: k.compteSensible,
    numero_convention: k.numeroConvention, mode_envoi_avis: k.modeEnvoiAvis, langue_correspondance: k.langueCorrespondance,
    code_devise: 'XAF', statut: 'OPERATIONNEL', date_ouverture: seance.dateSeance,
  };
  const idCompte = await inserer(tx, 'tenue.compte_titre', compteTitre, auteur);
  const idEspeces = await inserer(tx, 'tenue.compte_especes', { numero, id_compte_titre: idCompte, code_devise: 'XAF', statut: 'OPERATIONNEL' }, auteur);
  await inserer(tx, 'tenue.compte_changement_statut', {
    id_compte_titre: idCompte, statut_avant: null, statut_apres: 'OPERATIONNEL', date_effet: seance.dateSeance,
    motif: `Ouverture du compte (demande ${e.numero})`,
  }, auteur);

  const p = s.profil;
  const idProfil = await inserer(tx, 'tenue.compte_profil_investissement', {
    id_compte_titre: idCompte, date_evaluation: seance.dateSeance, niveau_connaissance: p.niveauConnaissance,
    horizon_placement: p.horizonPlacement, aversion_risque: p.aversionRisque, objectif_investissement: p.objectifInvestissement,
    tranche_patrimoine: p.tranchePatrimoine, tranche_revenu: s.client?.trancheRevenu ?? null, profil_resultat: p.profilResultat,
  }, auteur);
  for (const t of new Set(p.typesPlacement ?? [])) {
    await inserer(tx, 'tenue.compte_profil_placement', { id_compte_profil_investissement: idProfil, type_placement: t }, auteur);
  }
  const origine = k.origineFonds ?? s.client?.origineFonds;
  if (origine) await inserer(tx, 'tenue.compte_origine_fonds', { id_compte_titre: idCompte, origine_fonds: origine }, auteur);
  for (const b of s.comptesBancaires) {
    await inserer(tx, 'tenue.compte_bancaire_client', {
      id_compte_titre: idCompte, id_societe: b.idBanque, agence_bancaire: b.agence, numero_compte: b.numeroCompte, iban: b.iban, actif: true,
    }, auteur);
  }
  const taux = { ...s.bareme, tauxDroitGarde: k.comptePersonnel ? 0 : s.bareme.tauxDroitGarde };
  for (const [champ, commission] of Object.entries(COMMISSIONS) as [keyof typeof COMMISSIONS, string][]) {
    const t = taux[champ];
    if (t == null) continue;
    const ref = (await requete(tx).input('c', sql.NVarChar(64), commission).input('j', sql.Date, seance.dateSeance).query(`
      SELECT CAST(tc.id AS INT) AS id,
             (SELECT TOP (1) b.periodicite FROM referentiel.bareme_frais b WHERE b.id_type_commission = tc.id AND b.niveau = N'STANDARD'
              AND b.date_debut <= @j AND (b.date_fin IS NULL OR b.date_fin >= @j) ORDER BY b.date_debut DESC) AS periodicite
      FROM referentiel.type_commission tc WHERE tc.code = @c`)).recordset[0];
    if (!ref) continue;
    await inserer(tx, 'referentiel.bareme_frais', {
      niveau: 'COMPTE', id_compte_titre: idCompte, id_type_commission: ref.id, taux: t, periodicite: ref.periodicite ?? null,
      date_debut: seance.dateSeance, date_fin: null, statut: 'ACTIF',
    }, auteur);
  }

  const idEvCompte = await auditer(tx, {
    idUtilisateur, action: 'COMPTE_OUVERT', entite: 'tenue.compte_titre', idEntite: idCompte, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { compte: numero, demande: e.numero },
  });
  await historiser(tx, idEvCompte, 'tenue.compte_titre', idCompte, {}, compteTitre);
  await historiser(tx, idEvCompte, 'tenue.compte_especes', idEspeces, {}, { numero, statut: 'OPERATIONNEL' });
  if (e.statutClient === 'PROSPECT') {
    const r = await mettreAJour(tx, 'referentiel.client', 'id', e.idClient, { statut: 'ACTIF' }, auteur);
    if (r?.changees.length) await historiser(tx, idEvCompte, 'referentiel.client', e.idClient, { statut: 'PROSPECT' }, { statut: 'ACTIF' });
  }
  await changerStatut(tx, auteur, e, 'OUVERTURE_VALIDEE', {
    statut: 'ACCEPTEE', id_compte_titre: idCompte, valide_par: idUtilisateur, valide_le: maintenant(),
  }, { compte: numero });
  await annoncerDemande(tx, auteur, e, 'ACCEPTEE', numero);
  return { id: e.id, numero: e.numero, statut: 'ACCEPTEE', idCompteTitre: idCompte, compte: numero };
}
