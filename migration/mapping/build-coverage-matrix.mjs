#!/usr/bin/env node
/**
 * Coverage matrix for the BEKO data model v2.
 *
 * Single source of truth: docs/MODELE_DONNEES_V2.md (table list, CDC object map,
 * Atlantis tables not kept). This script parses it and cross-checks it against:
 *   - the harvest JSON captures      (migration/output/form-harvest/manual/_ui_*.json)
 *   - the Atlantis catalogue exports (migration/output/inventory-by-rows.txt, all-columns.txt,
 *     written by migration/run-inventory.sh)
 *
 * It writes four CSV files to migration/output/mapping/ and exits with code 1
 * if any harvested field or non-empty Atlantis table has no destination.
 *
 * The "v1" column of the document (garder / étendre / nouveau) records how each table relates to the
 * first DDL (40 tables, removed from the repository on 23 Nov 2026). It is kept as history: only its
 * values are checked here.
 *
 * Usage: node migration/mapping/build-coverage-matrix.mjs
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = resolve(HERE, '..');
const DOC = resolve(MIGRATION, '..', 'docs', 'MODELE_DONNEES_V2.md');
const HARVEST_DIR = join(MIGRATION, 'output', 'form-harvest', 'manual');
const OUT_DIR = join(MIGRATION, 'output', 'mapping');

const errors = [];
const warnings = [];

// ---------------------------------------------------------------------------
// 1. Parse the model document
// ---------------------------------------------------------------------------

const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
const unTick = (s) => s.replace(/`/g, '').trim();
const atlantisName = (s) => {
  const n = s.replace(/[*_`]/g, '').trim();
  return n.includes('.') ? n : `dbo.${n}`;
};

const catalogue = new Map(); // 'schema.table' -> row
const replacedV1 = new Map(); // v1 table -> replacement text
const cdcObjects = []; // { objet, tables[] }
const notKept = new Map(); // 'schema.Table' -> { lignes, decision, motif }

let section = '';
for (const line of readFileSync(DOC, 'utf8').split('\n')) {
  const h = line.match(/^#{2,3}\s+(\d+(?:\.\d+)?)/);
  if (h) {
    section = h[1];
    continue;
  }
  if (!line.startsWith('|') || /^\|\s*-{3}/.test(line)) continue;
  const c = cells(line);

  if (section === '5.19') {
    if (c[0].startsWith('`')) replacedV1.set(unTick(c[0]), unTick(c[1]));
  } else if (section.startsWith('5.')) {
    if (!c[0].startsWith('`')) continue;
    if (c.length !== 7) {
      errors.push(`§${section}: la ligne ${c[0]} a ${c.length} cellules au lieu de 7`);
      continue;
    }
    const name = unTick(c[0]);
    if (catalogue.has(name)) errors.push(`Table en double dans le document : ${name}`);
    catalogue.set(name, {
      name,
      schema: name.split('.')[0],
      role: c[1],
      colonnes: c[2],
      cdc: c[3] === '—' ? '' : c[3],
      atlantis: c[4] === '—' ? [] : c[4].split(',').map(atlantisName),
      lot: c[5],
      v1: c[6],
    });
  } else if (section === '6') {
    if (c[0] === 'Objet du CDC') continue;
    cdcObjects.push({ objet: c[0], tables: c[1].split(',').map(unTick) });
  } else if (section === '7') {
    if (c[0] === 'Table Atlantis' || c.length !== 4) continue;
    notKept.set(atlantisName(c[0]), { lignes: Number(c[1]), decision: c[2], motif: c[3] });
  }
}

// ---------------------------------------------------------------------------
// 2. Atlantis catalogue
// ---------------------------------------------------------------------------

const inventory = new Map(); // 'schema.Table' -> rows (all 566 tables)
for (const line of readFileSync(join(MIGRATION, 'output', 'inventory-by-rows.txt'), 'utf8').split('\n')) {
  const p = line.trim().split('|');
  if (p.length === 3 && /^\d+$/.test(p[2])) inventory.set(`${p[0]}.${p[1]}`, Number(p[2]));
}
const columnCount = new Map(); // non-empty tables only
for (const line of readFileSync(join(MIGRATION, 'output', 'all-columns.txt'), 'utf8').split('\n')) {
  const p = line.trim().split('|');
  if (p.length === 8 && /^\d+$/.test(p[2])) {
    const k = `${p[0]}.${p[1]}`;
    columnCount.set(k, (columnCount.get(k) ?? 0) + 1);
  }
}

const atlantisTargets = new Map(); // 'schema.Table' -> [beko tables]
for (const t of catalogue.values()) {
  for (const a of t.atlantis) {
    if (!inventory.has(a)) errors.push(`${t.name} : table Atlantis inconnue « ${a} »`);
    if (!atlantisTargets.has(a)) atlantisTargets.set(a, []);
    atlantisTargets.get(a).push(t.name);
  }
}
for (const [a, d] of notKept) {
  if (!inventory.has(a)) errors.push(`§7 : table Atlantis inconnue « ${a} »`);
  else if (inventory.get(a) !== d.lignes)
    errors.push(`§7 : ${a} indique ${d.lignes} lignes, l'inventaire en compte ${inventory.get(a)}`);
  if (atlantisTargets.has(a)) errors.push(`${a} est à la fois reprise (§5) et non reprise (§7)`);
}
const nonEmpty = [...inventory].filter(([, n]) => n > 0).map(([k]) => k);
const atlantisUncovered = nonEmpty.filter((a) => !atlantisTargets.has(a) && !notKept.has(a));
for (const a of atlantisUncovered) errors.push(`Table Atlantis non vide sans destination : ${a} (${inventory.get(a)} lignes)`);

// ---------------------------------------------------------------------------
// 3. Lot and v1 status of each table (values only: the v1 DDL is no longer in the repository)
// ---------------------------------------------------------------------------

for (const t of catalogue.values()) {
  if (!['garder', 'étendre', 'nouveau'].includes(t.v1)) errors.push(`${t.name} : statut v1 invalide « ${t.v1} »`);
  if (!/^L[0-6]$/.test(t.lot)) errors.push(`${t.name} : lot invalide « ${t.lot} »`);
}
for (const [t, par] of replacedV1) if (catalogue.has(t)) errors.push(`§5.19 : ${t} est dite remplacée par ${par} mais figure encore au §5`);
for (const o of cdcObjects)
  for (const t of o.tables) if (!catalogue.has(t)) errors.push(`§6 « ${o.objet} » cite une table absente du §5 : ${t}`);

// ---------------------------------------------------------------------------
// 4. Harvest field rules
// ---------------------------------------------------------------------------
// Nature of a field:
//   STOCKE     entered by the user and stored in the target table
//   CALCULE    computed by the engine, then stored in the target table
//   AFFICHAGE  read from another table for display; not stored on this object
//   FILTRE     search criterion
//   TECHNIQUE  confirmation / UI-only input, no column
//   HORS_CDC   Atlantis screen with no requirement in the CDC (decision D6)
//
// An override is [regex on the field key, target table, nature, note, readOnlyOnly].
// The field key is the input id (or name / ng-model), falling back to the label.

const SOLDE = /^(solde|solde-.*|montant-disponible|SoldeApres|SoldeDisponibleApres)$/i;
const FRAIS =
  /^(taux|Taux)(FraisCourtage|TOB|Tob|CSS|IRVM|Irvm|CommissionBrvm|CommissionDcbr|ComSGI|Bourse|Dcbr)$|^(Frais(Courtage|Tob|TOB|CSS|IRVM|Sgi)|Commission(Bourse|Dcbr|Brvm|Sgi)|MontantTob|MontantComSGI|fraisTob|montant-frais-(dcbr|sgi))$/;

/** Applied to every capture flagged `op: true`, after the capture's own overrides. */
const OPERATION_OVERRIDES = [
  [SOLDE, 'tenue.solde_especes', 'AFFICHAGE', 'Solde et disponible lus dans le cache'],
  [/^quantite-disponible$/i, 'tenue.position', 'AFFICHAGE', 'Quantité disponible lue dans la position'],
  [/^(LibelleTitre|Symbole|LibelleFcp)$/, 'referentiel.titre', 'AFFICHAGE', 'Libellé du titre choisi', true],
  [/^(libelleCompte|client-compte|Nom|PreNom)$/, 'referentiel.tiers', 'AFFICHAGE', 'Nom du titulaire', true],
  [/^ValeurNominale?$/, 'referentiel.titre', 'AFFICHAGE', 'Valeur nominale du titre choisi', true],
  [/^TauxInterets$/, 'referentiel.titre_obligataire', 'AFFICHAGE', 'Taux du titre choisi', true],
  [/^(DateDernierCoupon|NombreJourInterets)$/, 'referentiel.titre_echeancier', 'AFFICHAGE', 'Déduit de l’échéancier du titre', true],
  [/^(Intermediaire|LibelleBanque)$/, 'referentiel.societe', 'AFFICHAGE', 'Société ou banque liée', true],
  [FRAIS, 'tenue.operation_frais', null, 'Une ligne par nature de frais (RGM-115)'],
  [/^(montantTotalFrais|total-frais|TotalFrais)$/, 'tenue.operation', 'CALCULE', 'total_frais'],
  [/^password$/, '', 'TECHNIQUE', 'Mot de passe opération : contrôle, pas une colonne'],
];

const CLIENT_IDENTIFICATION = [
  [/^(TypeClient|categorie-client|Zone|Resident|PaysResidence|Commercial|Commerciaux)$/, 'referentiel.client', 'STOCKE'],
  [/^(Adresse|CodePostal|AdresseGeographique|AdresseProfessionnelle|Ville|Commune|Quartier)$/, 'referentiel.tiers_adresse', 'STOCKE'],
  [/^(Mobile0\d|TelFixe0\d|Fax|Email|Email0\d)$/, 'referentiel.tiers_contact', 'STOCKE'],
  [/PieceIdentite/, 'referentiel.piece_identite', 'STOCKE'],
  [/^(Photo|Signature)$/, 'referentiel.document', 'STOCKE', 'Photo et signature rangées dans la table documentaire'],
  [/^(ModeMiseEnRelation|ModaliteEntreeRelation|DateEntreeRelation)$/, 'referentiel.client_kyc', 'STOCKE'],
];
const COMPTE_INFOS = [
  [/^NumeroCompteEspeces$/, 'tenue.compte_especes', 'STOCKE'],
  [/^(Nom|PreNom)$/, 'referentiel.tiers', 'AFFICHAGE', 'Nom du titulaire', true],
  [/^(date-demande|MontantOuverture)$/, 'tenue.demande_ouverture_compte', 'STOCKE'],
];
const RULES = [
  // --- Administration -----------------------------------------------------
  {
    route: 'admin/gestion-de-compte-utilisateur',
    table: 'securite.utilisateur',
    over: [
      [/^(mdp-confirm|mdpOp-confirm|ChangePassword|ChangePasswordOperation)$/, '', 'TECHNIQUE', 'Confirmation ou case de saisie, pas une colonne'],
      [/^(mdp|mdpOp)$/, 'securite.utilisateur', 'STOCKE', 'Stocké sous forme d’empreinte, jamais en clair'],
      [/^Photo$/, 'referentiel.document', 'STOCKE'],
    ],
  },
  { route: 'admin/profil-utilisateur', table: 'securite.profil' },

  // --- Paramétrages ---------------------------------------------------------
  { route: 'sgi/apporteurs-affaires', table: 'referentiel.apporteur_affaires' },
  { route: 'sgi/societes', table: 'referentiel.societe', over: [[/^EstCoche$/, 'referentiel.societe_role', 'STOCKE', 'Rôles cochés de la société']] },
  { route: 'sgi/marches-boursiers', table: 'referentiel.marche' },
  { route: 'sgi/groupe-client', table: 'referentiel.groupe_client' },
  {
    route: 'sgi/cotation',
    title: /Devise/,
    table: 'referentiel.cours_change',
    over: [[/^(CodeIso|Libelle)(Source|Destination)$/, 'referentiel.devise', 'AFFICHAGE', 'Devise choisie']],
  },
  {
    route: 'sgi/cotation',
    title: /Valeur Liquidative/,
    table: 'referentiel.valeur_liquidative',
    over: [[/^(Symbole|LibelleTitre)$/, 'referentiel.titre', 'AFFICHAGE', 'Fonds choisi']],
  },
  {
    route: 'sgi/cotation',
    table: 'referentiel.cours_titre',
    over: [[/^(Symbole|LibelleTitre)$/, 'referentiel.titre', 'AFFICHAGE', 'Titre choisi']],
  },
  { route: 'sgi/identification-sgi', title: /Barème Tarifaire/, table: 'referentiel.groupe_client' },
  { route: 'sgi/identification-sgi', title: /Personnel/, table: 'referentiel.personnel' },
  { route: 'sgi/identification-sgi', title: /alertes/i, table: 'referentiel.configuration_alerte' },
  { route: 'sgi/identification-sgi', title: /Règles/, table: 'referentiel.regle_gestion' },
  {
    route: 'sgi/identification-sgi',
    title: /Nouveau/,
    table: 'referentiel.etablissement',
    over: [[/^(CodeIso|LibelleDevise)$/, 'referentiel.devise', 'AFFICHAGE', 'Devise système']],
  },
  { route: 'sgi/identification-sgi', has: /^CompteBancaire$/, table: 'referentiel.compte_bancaire_etablissement' },
  { route: 'sgi/identification-sgi', table: 'referentiel.agence', note: 'Formulaire sans titre : onglet Agences, à confirmer' },
  { route: 'sgi/instruments-financiers', title: /^Obligation/, table: 'referentiel.titre_obligataire', over: [[/^(marche-boursier|depositaire|code|code-isin|libelle|ConservationDcbr|valeur-nominale|DateInsertion|DateDeCotation)$/, 'referentiel.titre', 'STOCKE']] },
  { route: 'sgi/instruments-financiers', title: /Bon/, table: 'referentiel.titre_bon', over: [[/^(marche-boursier|depositaire|code|code-isin|libelle|valeur-nominale|ConservationDcbr)$/, 'referentiel.titre', 'STOCKE']] },
  { route: 'sgi/instruments-financiers', title: /FCP/, table: 'referentiel.titre_opcvm', over: [[/^(marche|code|code-isin|libelle)$/, 'referentiel.titre', 'STOCKE']] },
  { route: 'sgi/instruments-financiers', title: /^DAT/, table: 'referentiel.titre_dat', over: [[/^(Symbole|libelle|ValeurNominale)$/, 'referentiel.titre', 'STOCKE'], [/^Facturer/, 'referentiel.titre', 'STOCKE']] },
  { route: 'sgi/instruments-financiers', title: /Emission/, table: 'referentiel.titre_emission', over: [[/^LibelleTitre$/, 'referentiel.titre', 'AFFICHAGE', 'Titre choisi']] },
  { route: 'sgi/instruments-financiers', title: /Emetteur/, table: 'referentiel.societe', note: 'Société avec le rôle émetteur (referentiel.emetteur)' },
  { route: 'sgi/instruments-financiers', table: 'referentiel.titre', note: 'Action ou droit : tous les champs sont sur le titre' },
  { route: 'sgi/parametres-generaux', title: /jour feri/i, table: 'referentiel.jour_ferie' },
  { route: 'sgi/parametres-generaux', title: /devise/i, table: 'referentiel.devise' },
  { route: 'sgi/parametres-generaux', title: /ville/i, table: 'referentiel.localite' },
  { route: 'sgi/parametres-generaux', title: /KYC Document|Type de Document/, table: 'referentiel.type_document' },
  { route: 'sgi/parametres-generaux', title: /Nature de Compte/, table: 'referentiel.categorie_compte' },
  { route: 'sgi/parametres-generaux', title: /Séquence Compte/, table: 'referentiel.sequence_numerotation' },
  { route: 'sgi/parametres-generaux', title: /Segment Client/, table: 'referentiel.segment_client' },
  { route: 'sgi/parametres-generaux', title: /Type de Client/, table: 'referentiel.type_client' },
  { route: 'sgi/parametres-generaux', title: /intervenants|créance/, table: '', kind: 'HORS_CDC', note: 'Paramètre du module Titrisation, absent du CDC (décision D6)' },
  { route: 'sgi/parametres-generaux', table: 'referentiel.liste_valeur', note: 'Liste simple' },

  // --- Clients et comptes ---------------------------------------------------
  {
    route: 'sgi/demande-compte',
    tab: /Barème/,
    table: 'referentiel.bareme_frais',
    note: 'Barème de niveau compte',
    over: [[/^(Groupe|mode-gestion)$/, 'tenue.compte_titre', 'STOCKE']],
  },
  { route: 'sgi/demande-compte', title: /Physique/, tab: /Identification/, table: 'referentiel.client_personne_physique', over: CLIENT_IDENTIFICATION },
  { route: 'sgi/demande-compte', title: /Morale/, tab: /Identification/, table: 'referentiel.client_personne_morale', over: CLIENT_IDENTIFICATION },
  {
    route: 'sgi/demande-compte',
    tab: /Financi/,
    table: 'referentiel.client_situation_financiere',
    over: [[/^(Banque|CompteBancaire)$/, 'tenue.compte_bancaire_client', 'STOCKE']],
  },
  {
    route: 'sgi/demande-compte',
    tab: /LAB-FT/,
    table: 'referentiel.client_kyc',
    over: [
      [/^LectureTermeConvention$/, 'tenue.compte_titre', 'STOCKE'],
      [/^nationalite$/, 'referentiel.client_personne_morale', 'STOCKE'],
    ],
  },
  { route: 'sgi/demande-compte', tab: /Profession/, table: 'referentiel.client_profession' },
  { route: 'sgi/demande-compte', tab: /Informations du Compte/, table: 'tenue.compte_titre', over: COMPTE_INFOS },
  {
    route: 'sgi/demande-compte',
    tab: /Bancaires/,
    table: 'tenue.compte_bancaire_client',
    over: [[/^(ModeEpargne|MontantEpargne)$/, 'referentiel.client_situation_financiere', 'STOCKE']],
  },
  { route: 'sgi/demande-compte', tab: /Mémo/, table: 'referentiel.client' },
  {
    route: 'sgi/demande-compte',
    tab: /Profil D/,
    table: 'tenue.compte_profil_investissement',
    over: [[/^TypePlacement$/, 'tenue.compte_profil_placement', 'STOCKE']],
  },
  {
    route: 'sgi/document-client',
    table: 'referentiel.document',
    over: [[/^libelleCompte$/, 'referentiel.tiers', 'AFFICHAGE', 'Nom du titulaire']],
  },

  // --- Opérations sur espèces ----------------------------------------------
  {
    route: 'sgi/mouvements',
    table: 'tenue.operation',
    op: true,
    over: [
      [/^(mode-paiement|banque|OrigineFond)$/, 'tenue.operation_reglement', 'STOCKE'],
      [/^(montant|Debit|Credit)$/, 'tenue.mouvement_especes', 'STOCKE', 'Montant du mouvement créé à la validation'],
    ],
  },
  {
    route: 'sgi/transfert-compte',
    table: 'tenue.virement_interne',
    op: true,
    over: [[/^(NumeroCompteBeneficiaire|Montant|Frais)$/, 'tenue.virement_interne_ligne', 'STOCKE']],
  },

  // --- Marché -----------------------------------------------------------------
  { route: 'sgi/souscription', title: /Importation/, table: 'echange.lot_import' },
  { route: 'sgi/souscription', title: /Ouvrir/, table: 'marche.souscription' },
  {
    route: 'sgi/souscription',
    table: 'marche.souscription_ligne',
    op: true,
    over: [
      [/^(TauxSgi|FraisSgi|TauxTob)$/, 'tenue.operation_frais', null, 'Commission SDB et TVA'],
      [/^TauxDecoteSgi$/, 'marche.souscription_ligne', 'CALCULE'],
    ],
  },
  { route: /^sgi\/(negociation|ordres)$/, title: /Groupé/, table: 'marche.ordre_groupe', op: true },
  {
    route: 'sgi/ordres',
    table: 'marche.ordre',
    op: true,
    over: [
      [/^(tauxFraisCourtage|FraisTraitementOrdre)$/, 'marche.ordre', 'STOCKE', 'Saisi sur l’ordre'],
      [FRAIS, 'tenue.operation_frais', 'CALCULE', 'Estimation à la saisie ; stocké par nature à l’exécution'],
      [/^(CouponCouru|TauxObligation|QuantiteExecutee)$/, 'marche.ordre', 'CALCULE'],
    ],
  },
  {
    route: 'sgi/transaction-dossier',
    table: 'marche.transaction_dossier',
    op: true,
    over: [
      [/^(Quantite|PrixUnitaire|Montant|Cours|MontantBrute|MontantTotalCedant|MontantTotalAcquereur)$/, 'marche.transaction_dossier_ligne', null],
      [/^(tauxFraisCourtage|tauxTob|tauxBourse|tauxDcbr|CommissionSgi|fraisTob|CommissionBrvm|CommissionDcbr)$/, 'tenue.operation_frais', null, 'Une ligne par nature de frais (RGM-115, RGM-117)'],
    ],
  },
  { route: /^sgi\/transactions-(gre-a-gre|marche-monetaire|marche-titre-prive)$/, table: 'marche.transaction_titre', op: true },
  {
    route: 'sgi/transferts',
    table: 'marche.transfert_titre',
    op: true,
    over: [
      [/^(quantite-transfert|cours-transfert|ReferenceDcbr|Valorisation)$/, 'marche.transfert_titre_ligne', null],
      [/^montant-frais-(dcbr|sgi)$/, 'marche.transfert_titre_ligne', 'STOCKE', 'Frais par ligne de titre'],
    ],
  },
  {
    route: 'sgi/nantissement',
    table: 'marche.nantissement',
    op: true,
    over: [[/^(select-box-not-only-titre|Quantite|Cours|Valorisation)$/, 'marche.nantissement_ligne', null]],
  },
  {
    route: 'sgi/placement-dat',
    title: /Remboursement/,
    table: 'marche.placement_dat_remboursement',
    op: true,
    over: [
      [/^Montant$/, 'marche.placement_dat', 'AFFICHAGE', 'Montant du placement remboursé'],
      [/^(TauxIrvm|FraisIRVM)$/, 'marche.placement_dat_remboursement', 'STOCKE', 'Retenue IRCM ; aussi une ligne de frais de l\'opération'],
    ],
  },
  {
    route: 'sgi/placement-dat',
    table: 'marche.placement_dat',
    op: true,
    over: [[/^TauxIrvm$/, 'marche.placement_dat', 'STOCKE', 'Taux IRCM convenu à la souscription']],
  },

  // --- Applications collectives ---------------------------------------------
  {
    route: 'sgi/evenement-valeur',
    table: 'tenue.evenement_valeur',
    op: true,
    over: [[/^fichier$/, 'echange.lot_import', 'STOCKE', 'Fichier importé']],
  },
  { route: 'sgi/facturation', title: /^$/, table: 'compta.droit_garde_journalier', kind: 'FILTRE', note: 'Critères de recherche du calcul des droits de garde' },
  { route: 'sgi/facturation', table: 'compta.campagne_facturation', op: true },

  // --- OPCVM ------------------------------------------------------------------
  {
    route: 'sgi/souscription-rachat',
    table: 'gestion.ordre_souscription_rachat',
    op: true,
    over: [
      [/^(NombrePartFond|DateDerniereVL|derniere-vl)$/, 'referentiel.valeur_liquidative', 'AFFICHAGE', 'Dernière valeur liquidative et parts détenues'],
      [/^(TauxComSGI|TauxTob|MontantComSGI|MontantTob)$/, 'tenue.operation_frais', null, 'Commission SDB et TVA'],
    ],
  },

  // --- LAB-FT -----------------------------------------------------------------
  { route: 'sgi/interdiction-opere-labft', table: 'conformite.interdiction_operation' },
  { route: 'sgi/surveillance-client-labft', table: 'conformite.client_surveillance' },
  { route: 'sgi/parametres-labft', title: /pays|fonction/, table: 'conformite.element_risque' },
  {
    route: 'sgi/parametres-labft',
    title: /inhabituelles/,
    table: 'conformite.scenario_alerte',
    over: [[/^client-compte$/, 'referentiel.tiers', 'AFFICHAGE', 'Nom du titulaire']],
  },
  { route: 'sgi/parametres-labft', title: /sanction/, table: 'conformite.liste_sanction_entree' },

  // --- Hors CDC ---------------------------------------------------------------
  { route: 'sgi/titrisation-operation', table: '', kind: 'HORS_CDC', note: 'Module Titrisation, absent du CDC (décision D6)' },
];

const matches = (pattern, value) => (pattern instanceof RegExp ? pattern.test(value) : pattern === value);

function findRule(ctx, keys) {
  return RULES.find(
    (r) =>
      matches(r.route, ctx.route) &&
      (!r.title || r.title.test(ctx.title)) &&
      (!r.tab || r.tab.test(ctx.tab)) &&
      (!r.has || keys.some((k) => r.has.test(k))),
  );
}

function classify(rule, key, readOnly) {
  const lists = [rule.over ?? [], rule.op ? OPERATION_OVERRIDES : []];
  for (const list of lists) {
    for (const [re, table, nature, note, roOnly] of list) {
      if (roOnly && !readOnly) continue;
      if (re.test(key)) return { table, nature: nature ?? (readOnly ? 'CALCULE' : 'STOCKE'), note: note ?? '' };
    }
  }
  const nature = rule.kind ?? (readOnly && rule.op ? 'CALCULE' : 'STOCKE');
  return { table: rule.table, nature, note: rule.note ?? '' };
}

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').replace(/^[*\s:]+|[*\s:]+$/g, '');

const fieldRows = [];
const perTable = new Map(); // beko table -> { fields, routes:Set }
const natureCount = {};
const captures = readdirSync(HARVEST_DIR).filter((f) => f.startsWith('_ui_') && f.endsWith('.json')).sort();

for (const file of captures) {
  const d = JSON.parse(readFileSync(join(HARVEST_DIR, file), 'utf8'));
  const c = d.context ?? {};
  const ctx = { route: (c.hashPath ?? '').replace(/^\/ui\//, ''), title: c.formTitle ?? '', tab: c.formTab ?? '' };
  const fields = (d.fields ?? []).map((f) => ({
    key: f.id || f.name || (f.ngModel ?? '').split('.').pop() || clean(f.label),
    label: clean(f.label),
    tag: f.tag ?? '',
    readOnly: Boolean(f.readOnly || f.disabled),
  }));
  if (fields.length === 0) continue;
  const rule = findRule(ctx, fields.map((f) => f.key));
  if (!rule) {
    errors.push(`Capture sans règle : ${file} (${ctx.route} | ${ctx.title} | ${ctx.tab})`);
    continue;
  }
  for (const f of fields) {
    const r = classify(rule, f.key, f.readOnly);
    if (r.table && !catalogue.has(r.table)) errors.push(`Règle vers une table absente du §5 : ${r.table} (${file}, champ ${f.key})`);
    if (!r.table && !['TECHNIQUE', 'HORS_CDC'].includes(r.nature)) errors.push(`Champ sans destination : ${file}, champ ${f.key}`);
    natureCount[r.nature] = (natureCount[r.nature] ?? 0) + 1;
    if (r.table && ['STOCKE', 'CALCULE'].includes(r.nature)) {
      if (!perTable.has(r.table)) perTable.set(r.table, { fields: 0, routes: new Set() });
      const p = perTable.get(r.table);
      p.fields += 1;
      p.routes.add(ctx.route);
    }
    fieldRows.push([file, ctx.route, ctx.title, ctx.tab, f.key, f.label, f.tag, f.readOnly ? 'oui' : 'non', r.table, r.nature, r.note]);
  }
}

// ---------------------------------------------------------------------------
// 5. Screenshot PDF per module
// ---------------------------------------------------------------------------

const PDF = [
  [/^tenue\.seance/, 'PRINT SCREEN SEANCE.pdf'],
  [/^compta\.(campagne|facture|droit_garde|exoneration)|^tenue\.evenement_valeur/, 'print screen application collective et facturation.pdf'],
  [/^compta\./, 'PRINT SCREEN COMPTABILITE.pdf'],
  [/^conformite\./, 'PRINT SCREEN LAB FT.pdf'],
  [/^reporting\.mail/, 'PRINT SCREEN MAILING.pdf'],
  [/^reporting\./, 'PRINT SCREEN REPORTING.pdf ; PRINT SCREEN REPORTING VF.pdf'],
  [/^securite\./, 'PRINT SCREEN ADMINISTRATION.pdf'],
  [/^gestion\./, 'PRINT SCREEN PASSIF OPCVM.pdf'],
  [/^tenue\.(compte|demande)|^referentiel\.(tiers|client|piece|intervenant|document)/, 'CAPTURE OUVERTURE COMPTE TITRE ET ETUDE DE COMPTE.pdf'],
  [/^tenue\.|^marche\.|^valorisation\.simulation|^echange\.lot_import/, 'CAPTURE ECRAN OPERATION ET SES SOUS MENUS.pdf'],
  [/^referentiel\./, 'print screen parametrage version complete.pdf'],
];
const pdfFor = (t) => (PDF.find(([re]) => re.test(t)) ?? [null, ''])[1];

// ---------------------------------------------------------------------------
// 6. Write CSV files
// ---------------------------------------------------------------------------

const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(',')).join('\n') + '\n';
mkdirSync(OUT_DIR, { recursive: true });

writeFileSync(
  join(OUT_DIR, 'COUVERTURE_TABLES_V2.csv'),
  csv([
    ['schema', 'table', 'role', 'cdc', 'lot', 'statut_v1', 'sources_atlantis', 'lignes_atlantis', 'champs_harvest', 'formulaires_harvest', 'pdf_captures'],
    ...[...catalogue.values()].map((t) => [
      t.schema,
      t.name,
      t.role,
      t.cdc,
      t.lot,
      t.v1,
      t.atlantis.map((a) => `${a} (${inventory.get(a) ?? '?'})`).join(' ; '),
      t.atlantis.reduce((s, a) => s + (inventory.get(a) ?? 0), 0),
      perTable.get(t.name)?.fields ?? 0,
      [...(perTable.get(t.name)?.routes ?? [])].join(' ; '),
      pdfFor(t.name),
    ]),
  ]),
);

writeFileSync(
  join(OUT_DIR, 'COUVERTURE_CHAMPS_HARVEST.csv'),
  csv([['source_file', 'route', 'form_title', 'form_tab', 'champ', 'libelle', 'tag', 'lecture_seule', 'table_beko', 'nature', 'note'], ...fieldRows]),
);

writeFileSync(
  join(OUT_DIR, 'COUVERTURE_TABLES_ATLANTIS.csv'),
  csv([
    ['schema', 'table', 'lignes', 'colonnes', 'decision', 'tables_beko', 'motif'],
    ...nonEmpty
      .sort((a, b) => inventory.get(b) - inventory.get(a))
      .map((a) => {
        const [schema, table] = a.split('.');
        const nk = notKept.get(a);
        return [schema, table, inventory.get(a), columnCount.get(a) ?? '', nk ? nk.decision : atlantisTargets.has(a) ? 'Repris' : 'SANS DESTINATION', (atlantisTargets.get(a) ?? []).join(' ; '), nk?.motif ?? ''];
      }),
  ]),
);

writeFileSync(join(OUT_DIR, 'COUVERTURE_OBJETS_CDC.csv'), csv([['objet_cdc', 'tables_beko'], ...cdcObjects.map((o) => [o.objet, o.tables.join(' ; ')])]));

// ---------------------------------------------------------------------------
// 7. Report
// ---------------------------------------------------------------------------

const count = (pred) => [...catalogue.values()].filter(pred).length;
const bySchema = {};
for (const t of catalogue.values()) bySchema[t.schema] = (bySchema[t.schema] ?? 0) + 1;
const byLot = {};
for (const t of catalogue.values()) byLot[t.lot] = (byLot[t.lot] ?? 0) + 1;
const decisions = {};
for (const a of nonEmpty) {
  const k = notKept.get(a)?.decision ?? (atlantisTargets.has(a) ? 'Repris' : 'SANS DESTINATION');
  decisions[k] = (decisions[k] ?? 0) + 1;
}
const noEvidence = [...catalogue.values()].filter((t) => t.atlantis.length === 0 && !perTable.has(t.name) && t.schema !== 'staging');

console.log(`Tables BEKO v2 : ${catalogue.size} (garder ${count((t) => t.v1 === 'garder')}, étendre ${count((t) => t.v1 === 'étendre')}, nouveau ${count((t) => t.v1 === 'nouveau')})`);
console.log(`  par schéma : ${Object.entries(bySchema).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`  par lot    : ${Object.entries(byLot).sort().map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`Tables v1 remplacées (§5.19) : ${replacedV1.size}`);
console.log(`Objets CDC (EXD-030) : ${cdcObjects.length}`);
console.log(`Tables Atlantis non vides : ${nonEmpty.length} -> ${Object.entries(decisions).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`Champs harvest : ${fieldRows.length} sur ${captures.length} captures -> ${Object.entries(natureCount).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`Tables BEKO alimentées par au moins un champ harvest : ${perTable.size}`);
console.log(`Tables BEKO fondées sur le CDC seul (ni source Atlantis ni champ harvest) : ${noEvidence.length}`);
for (const t of noEvidence) console.log(`  - ${t.name} (${t.cdc || 'sans référence'})`);
for (const w of warnings) console.warn(`ATTENTION : ${w}`);
if (errors.length) {
  console.error(`\n${errors.length} erreur(s) :`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\nCouverture complète : aucune table ni aucun champ sans destination.');
