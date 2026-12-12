import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour, lireTout, type Ligne } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';

/**
 * Documents édités depuis le dossier du compte (EXF-135) : avis d'ouverture, convention de compte titres, convention
 * de mandat de gestion, attestation de compte titres. L'API rassemble les données à la date d'édition ; la mise en
 * page et le texte des articles sont dans l'application web. Chaque tirage est inscrit à l'historique du compte :
 * le premier est l'original, les suivants des duplicatas.
 */

export const MODELES = ['AVIS_OUVERTURE', 'CONVENTION_COMPTE', 'CONVENTION_MANDAT', 'ATTESTATION_COMPTE'] as const;
export type Modele = (typeof MODELES)[number];

const REGLES: Record<Modele, { action: string; prefixe: string }> = {
  AVIS_OUVERTURE: { action: 'AVIS_OUVERTURE_EDITE', prefixe: 'AVO' },
  CONVENTION_COMPTE: { action: 'CONVENTION_COMPTE_EDITEE', prefixe: 'CCT' },
  CONVENTION_MANDAT: { action: 'CONVENTION_MANDAT_EDITEE', prefixe: 'CMG' },
  ATTESTATION_COMPTE: { action: 'ATTESTATION_COMPTE_EDITEE', prefixe: 'ATC' },
};

/** Modes de gestion où la société décide des opérations (RGM-023) : la convention de mandat s'y applique. */
export const MODES_MANDAT = ['GESTION_SOUS_MANDAT', 'GESTION_PRIVEE'];

export const libelle = (domaine: string, expression: string) => `COALESCE((SELECT TOP (1) lv.libelle FROM referentiel.liste_valeur lv
  WHERE lv.code_domaine = N'${domaine}' AND lv.code = ${expression}), ${expression})`;

const texte = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const nombre = (v: unknown) => (v == null ? null : Number(v));

const NIVEAUX = ['COMPTE', 'GROUPE', 'STANDARD'] as const;

/** Barème applicable au compte, commission par commission : celui du compte, à défaut du groupe, à défaut le standard. */
function tarifs(lignes: Ligne[]) {
  const parCode = new Map<string, Ligne[]>();
  for (const x of lignes) parCode.set(x.code as string, [...(parCode.get(x.code as string) ?? []), x]);
  return [...parCode.values()].map((toutes) => {
    const niveau = NIVEAUX.find((n) => toutes.some((x) => x.niveau === n))!;
    const retenues = toutes.filter((x) => x.niveau === niveau);
    return {
      code: retenues[0]!.code as string,
      libelle: retenues[0]!.libelle as string,
      niveau,
      periodicite: texte(retenues[0]!.periodicite),
      tranches: retenues.map((x) => ({
        montantMin: nombre(x.montantMin), montantMax: nombre(x.montantMax), taux: nombre(x.taux),
        frais: nombre(x.frais), fraisMin: nombre(x.fraisMin), fraisMax: nombre(x.fraisMax),
      })),
    };
  });
}

/**
 * Données d'un document ; avec un tireur, le tirage est inscrit à l'historique du compte. Pièce, intervenants et
 * barème sont lus au jour donné, par défaut celui de l'édition.
 */
export async function documentCompte(ex: Executant, tireur: Auteur | null, l: Lecteur, idCompte: number, modele: Modele, jourEdition?: string) {
  const regle = REGLES[modele];
  const aujourdhui = jourEdition ?? jourDe(new Date());
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, idCompte).input('action', sql.NVarChar(64), regle.action).query(`
    SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.statut, ct.type_compte AS typeCompte,
           ${libelle('TYPE_COMPTE', 'ct.type_compte')} AS typeCompteLibelle, cc.libelle AS categorie,
           ct.mode_gestion AS modeGestion, ${libelle('MODE_GESTION', 'ct.mode_gestion')} AS modeGestionLibelle,
           ${libelle('MODE_DETENTION', 'ct.mode_detention')} AS modeDetention, ct.numero_convention AS numeroConvention,
           ct.code_devise AS devise, ct.compte_personnel AS comptePersonnel, ct.mode_envoi_avis AS modeEnvoiAvis,
           ${jour('ct.date_ouverture', 'dateOuverture')}, ${jour('ct.date_cloture', 'dateCloture')},
           ag.libelle AS agence, LTRIM(CONCAT(ug.prenom, N' ', ug.nom)) AS gestionnaire, ug.fonction AS fonctionGestionnaire,
           ug.email AS emailGestionnaire, ug.telephone AS telephoneGestionnaire,
           (SELECT TOP (1) ce.numero FROM tenue.compte_especes ce WHERE ce.id_compte_titre = ct.id ORDER BY ce.id) AS compteEspeces,
           CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, CAST(t.id AS INT) AS idTiers, t.type_tiers AS typePersonne,
           t.nom_ou_raison_sociale AS titulaire, CAST(COALESCE(ct.id_groupe_client, c.id_groupe_client) AS INT) AS idGroupe,
           ${libelle('CIVILITE', 'pp.civilite')} AS civilite, pp.nom, pp.prenom, ${jour('pp.date_naissance', 'dateNaissance')},
           pp.lieu_naissance AS lieuNaissance, COALESCE(np.libelle, pp.nationalite, nm.libelle, pm.nationalite) AS nationalite,
           COALESCE(pp.niu, pm.niu) AS niu, ${libelle('FORME_JURIDIQUE', 'pm.forme_juridique')} AS formeJuridique, pm.rccm,
           o.numero AS demande, ${jour('o.valide_le', 'valideLe')},
           m.numero_convention AS conventionMandat, ${jour('m.date_debut', 'debutMandat')},
           ${libelle('PROFIL_INVESTISSEMENT', 'm.profil_investissement')} AS profilMandat,
           (SELECT COUNT(*) FROM securite.evenement_audit j
            WHERE j.entite = N'tenue.compte_titre' AND j.id_entite = ct.id AND j.action = @action) AS tirages
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.agence ag ON ag.id = ct.id_agence
    LEFT JOIN securite.utilisateur ug ON ug.id = ct.id_gestionnaire
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN referentiel.client_personne_physique pp ON pp.id_tiers = t.id
    LEFT JOIN referentiel.client_personne_morale pm ON pm.id_tiers = t.id
    LEFT JOIN referentiel.pays np ON np.code_alpha2 = pp.nationalite
    LEFT JOIN referentiel.pays nm ON nm.code_alpha2 = pm.nationalite
    OUTER APPLY (SELECT TOP (1) d.numero_demande AS numero, d.valide_le FROM tenue.demande_ouverture_compte d
                 WHERE d.id_compte_titre = ct.id ORDER BY d.id DESC) o
    OUTER APPLY (SELECT TOP (1) x.numero_convention, x.date_debut, x.profil_investissement FROM gestion.mandat x
                 WHERE x.id_compte_titre = ct.id AND x.statut <> N'RESILIE') m
    WHERE ct.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  if (modele === 'CONVENTION_MANDAT' && !MODES_MANDAT.includes(x.modeGestion)) {
    throw new ErreurMetier(409, 'MANDAT_SANS_OBJET', 'La convention de mandat ne s’édite que pour un compte géré sous mandat.');
  }
  if (modele === 'ATTESTATION_COMPTE' && x.statut === 'CLOTURE') {
    throw new ErreurMetier(409, 'COMPTE_CLOTURE', 'Le compte est clôturé : éditez son attestation de clôture.');
  }

  const lignes = await lireTout(
    ex,
    (q) => q.input('id', sql.BigInt, idCompte).input('tiers', sql.BigInt, x.idTiers ?? 0).input('client', sql.BigInt, x.idClient ?? 0)
      .input('groupe', sql.BigInt, x.idGroupe ?? null).input('jour', sql.Date, aujourdhui),
    {
      adresses: `
        SELECT a.type_adresse AS type, a.adresse, a.code_postal AS codePostal, lo.libelle AS localite, pa.libelle AS pays
        FROM referentiel.tiers_adresse a
        LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
        LEFT JOIN referentiel.pays pa ON pa.id = a.id_pays
        WHERE a.id_tiers = @tiers
        ORDER BY CASE a.type_adresse WHEN N'POSTALE' THEN 0 WHEN N'GEOGRAPHIQUE' THEN 1 ELSE 2 END, a.id`,
      contacts: `
        SELECT type_contact AS type, valeur FROM referentiel.tiers_contact
        WHERE id_tiers = @tiers ORDER BY principal DESC, rang, id`,
      pieces: `
        SELECT TOP (1) ${libelle('TYPE_PIECE_IDENTITE', 'type_piece')} AS type, numero,
               ${jour('date_delivrance', 'dateDelivrance')}, ${jour('date_expiration', 'dateExpiration')}, etablie_par AS etabliePar
        FROM referentiel.piece_identite WHERE id_tiers = @tiers
        ORDER BY CASE WHEN date_expiration IS NULL OR date_expiration >= @jour THEN 0 ELSE 1 END, date_expiration DESC, id DESC`,
      intervenants: `
        SELECT i.role, t.nom_ou_raison_sociale AS nom, i.pourcentage_detention AS pourcentage, i.pouvoir
        FROM referentiel.intervenant i
        JOIN referentiel.tiers t ON t.id = i.id_tiers
        WHERE (i.id_compte_titre = @id OR (i.id_compte_titre IS NULL AND i.id_client = @client))
          AND (i.date_fin IS NULL OR i.date_fin >= @jour)
        ORDER BY i.role, t.nom_ou_raison_sociale`,
      bancaires: `
        SELECT COALESCE(so.sigle, so.raison_sociale) AS banque, cb.agence_bancaire AS agence, cb.numero_compte AS numero, cb.iban
        FROM tenue.compte_bancaire_client cb
        LEFT JOIN referentiel.societe so ON so.id = cb.id_societe
        WHERE cb.id_compte_titre = @id AND cb.actif = 1
        ORDER BY cb.id`,
      profil: `
        SELECT TOP (1) CAST(p.id AS INT) AS id, ${jour('p.date_evaluation', 'dateEvaluation')},
               ${libelle('PROFIL_INVESTISSEMENT', 'p.profil_resultat')} AS profil,
               ${libelle('HORIZON_PLACEMENT', 'p.horizon_placement')} AS horizon,
               ${libelle('AVERSION_RISQUE', 'p.aversion_risque')} AS aversionRisque,
               ${libelle('OBJECTIF_INVESTISSEMENT', 'p.objectif_investissement')} AS objectif,
               ${libelle('NIVEAU_CONNAISSANCE', 'p.niveau_connaissance')} AS connaissance,
               (SELECT STRING_AGG(COALESCE(lv.libelle, pl.type_placement), N', ')
                FROM tenue.compte_profil_placement pl
                LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_PLACEMENT' AND lv.code = pl.type_placement
                WHERE pl.id_compte_profil_investissement = p.id) AS placements
        FROM tenue.compte_profil_investissement p
        WHERE p.id_compte_titre = @id
        ORDER BY p.date_evaluation DESC, p.id DESC`,
      tarifs: `
        SELECT tc.code, tc.libelle, b.niveau, b.taux, b.frais, b.frais_min AS fraisMin, b.frais_max AS fraisMax,
               b.montant_min AS montantMin, b.montant_max AS montantMax, b.periodicite
        FROM referentiel.bareme_frais b
        JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission
        WHERE b.statut = N'ACTIF' AND b.date_debut <= @jour AND (b.date_fin IS NULL OR b.date_fin >= @jour)
          AND (b.niveau = N'STANDARD' OR (b.niveau = N'GROUPE' AND b.id_groupe_client = @groupe)
               OR (b.niveau = N'COMPTE' AND b.id_compte_titre = @id))
        ORDER BY tc.libelle, ISNULL(b.montant_min, 0)`,
      positions: `
        SELECT ti.code, ti.code_isin AS isin, ti.libelle, ${libelle('TYPE_TITRE', 'ti.type_titre')} AS typeTitre,
               ti.valeur_nominale AS nominal, po.quantite, po.quantite_nantie AS nantie
        FROM tenue.position po
        JOIN referentiel.titre ti ON ti.id = po.id_titre
        WHERE po.id_compte_titre = @id AND po.quantite <> 0
        ORDER BY ti.type_titre, ti.libelle`,
    },
  );

  const exemplaire = Number(x.tirages) + 1;
  if (tireur) {
    await auditer(ex, {
      idUtilisateur: tireur.id, idConnexion: tireur.idConnexion, action: regle.action,
      entite: 'tenue.compte_titre', idEntite: idCompte, detail: { compte: x.numero, modele, exemplaire },
    });
  }
  const contact = (types: string[]) => texte(lignes.contacts.find((c) => types.includes(c.type as string))?.valeur);
  const p = lignes.profil[0];

  return {
    modele,
    reference: `${regle.prefixe}-${x.numero}-${String(exemplaire).padStart(2, '0')}`,
    dateEdition: aujourdhui,
    exemplaire,
    duplicata: exemplaire > 1,
    compte: {
      id: x.id as number, numero: x.numero as string, intitule: texte(x.intitule), statut: x.statut as string,
      typeCompte: texte(x.typeCompteLibelle) ?? texte(x.typeCompte), categorie: x.categorie as string,
      modeGestion: texte(x.modeGestion), modeGestionLibelle: texte(x.modeGestionLibelle), modeDetention: texte(x.modeDetention),
      numeroConvention: texte(x.numeroConvention), devise: x.devise as string, comptePersonnel: Boolean(x.comptePersonnel),
      modeEnvoiAvis: texte(x.modeEnvoiAvis), dateOuverture: texte(x.dateOuverture), dateCloture: texte(x.dateCloture),
      compteEspeces: texte(x.compteEspeces), agence: texte(x.agence), demande: texte(x.demande),
    },
    gestionnaire: texte(x.gestionnaire)
      ? { nom: texte(x.gestionnaire)!, fonction: texte(x.fonctionGestionnaire), email: texte(x.emailGestionnaire), telephone: texte(x.telephoneGestionnaire) }
      : null,
    titulaire: {
      numeroClient: texte(x.numeroClient), typePersonne: (x.typePersonne as 'PP' | 'PM' | null) ?? null, nom: texte(x.titulaire),
      civilite: texte(x.civilite), prenom: texte(x.prenom), nomFamille: texte(x.nom), dateNaissance: texte(x.dateNaissance),
      lieuNaissance: texte(x.lieuNaissance), nationalite: texte(x.nationalite), niu: texte(x.niu),
      formeJuridique: texte(x.formeJuridique), rccm: texte(x.rccm),
      adresses: lignes.adresses.map((a) => ({
        type: a.type as string,
        lignes: [texte(a.adresse), [texte(a.codePostal), texte(a.localite)].filter(Boolean).join(' ') || null, texte(a.pays)]
          .filter((v): v is string => Boolean(v)),
      })).filter((a) => a.lignes.length),
      telephone: contact(['MOBILE', 'FIXE', 'TELEPHONE']),
      email: contact(['EMAIL']),
      piece: lignes.pieces[0]
        ? {
            type: texte(lignes.pieces[0].type), numero: texte(lignes.pieces[0].numero),
            dateDelivrance: texte(lignes.pieces[0].dateDelivrance), dateExpiration: texte(lignes.pieces[0].dateExpiration),
            etabliePar: texte(lignes.pieces[0].etabliePar),
          }
        : null,
    },
    intervenants: lignes.intervenants.map((i) => ({
      role: i.role as string, nom: i.nom as string, pourcentage: nombre(i.pourcentage), pouvoir: texte(i.pouvoir),
    })),
    bancaires: lignes.bancaires.map((b) => ({
      banque: texte(b.banque), agence: texte(b.agence), numero: texte(b.numero), iban: texte(b.iban),
    })),
    profil: p
      ? {
          dateEvaluation: texte(p.dateEvaluation), profil: texte(p.profil), horizon: texte(p.horizon),
          aversionRisque: texte(p.aversionRisque), objectif: texte(p.objectif), connaissance: texte(p.connaissance),
          placements: texte(p.placements),
        }
      : null,
    mandat: { convention: texte(x.conventionMandat), debut: texte(x.debutMandat), profil: texte(x.profilMandat) },
    tarifs: tarifs(lignes.tarifs),
    positions: lignes.positions.map((q) => ({
      code: q.code as string, isin: texte(q.isin), libelle: q.libelle as string, typeTitre: texte(q.typeTitre),
      nominal: nombre(q.nominal), quantite: Number(q.quantite), nantie: Number(q.nantie ?? 0),
    })),
  };
}

export type DocumentCompte = Awaited<ReturnType<typeof documentCompte>>;
