import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { TAILLE_PAGE } from '../administration/journal.js';
import { contient } from '../noyau/recherche.js';
import { decouper, historique, jour, lireTout } from './lecture.js';
import { avecLecteur, clientVisible, compteVisible, type Lecteur } from './visibilite.js';

export interface FiltreClients {
  page: number;
  recherche?: string;
  statut?: string;
  typePersonne?: 'PP' | 'PM';
}

export interface ClientResume {
  id: number;
  numero: string;
  nom: string;
  typePersonne: 'PP' | 'PM';
  typeClient: string | null;
  statut: string;
  ppe: boolean;
  comptes: string | null;
  soldeEspeces: number;
}

export async function listerClients(ex: Executant, l: Lecteur, f: FiltreClients) {
  const r = await avecLecteur(requete(ex), l)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('statut', sql.NVarChar(32), f.statut ?? null)
    .input('type', sql.NVarChar(2), f.typePersonne ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(c.id AS INT) AS id, c.numero_client AS numero, t.nom_ou_raison_sociale AS nom, t.type_tiers AS typePersonne,
             tc.libelle AS typeClient, c.statut, CAST(ISNULL(k.ppe, 0) AS BIT) AS ppe,
             (SELECT STRING_AGG(ct.numero, N', ') WITHIN GROUP (ORDER BY ct.numero)
              FROM tenue.compte_titre ct WHERE ct.id_client = c.id) AS comptes,
             ISNULL((SELECT SUM(se.solde) FROM tenue.compte_titre ct
                     JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
                     WHERE ct.id_client = c.id), 0) AS soldeEspeces
      FROM referentiel.client c
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN referentiel.type_client tc ON tc.id = c.id_type_client
      LEFT JOIN referentiel.client_kyc k ON k.id_client = c.id
      WHERE ${clientVisible('c')}
        AND (@statut IS NULL OR c.statut = @statut)
        AND (@type IS NULL OR t.type_tiers = @type)
        AND (@motif IS NULL OR c.numero_client LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id
                        AND (ct.numero LIKE @motif ESCAPE N'\\' OR ct.ancien_numero LIKE @motif ESCAPE N'\\'))
             OR EXISTS (SELECT 1 FROM referentiel.piece_identite pi WHERE pi.id_tiers = c.id_tiers AND pi.numero LIKE @motif ESCAPE N'\\'))
      ORDER BY t.nom_ou_raison_sociale, c.id
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset as ClientResume[]);
}

export async function statutsClient(ex: Executant): Promise<string[]> {
  const r = await requete(ex).query(`SELECT DISTINCT statut FROM referentiel.client ORDER BY statut`);
  return r.recordset.map((s) => s.statut as string);
}

/** Identifiant interne du client, après contrôle de visibilité : 404 aussi pour un client masqué. */
async function idTiersVisible(ex: Executant, l: Lecteur, id: number): Promise<number> {
  const r = await avecLecteur(requete(ex), l)
    .input('id', sql.BigInt, id)
    .query(`SELECT CAST(c.id_tiers AS INT) AS idTiers FROM referentiel.client c WHERE c.id = @id AND ${clientVisible('c')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'CLIENT_INCONNU', 'Client introuvable.');
  return r.recordset[0]!.idTiers as number;
}

export async function ficheClient(ex: Executant, l: Lecteur, id: number) {
  const idTiers = await idTiersVisible(ex, l, id);
  const lectures = {
    entete: `
      SELECT CAST(c.id AS INT) AS id, c.numero_client AS numero, t.nom_ou_raison_sociale AS nom, t.type_tiers AS typePersonne,
             tc.libelle AS typeClient, c.categorie_client AS categorie, gc.libelle AS groupe, c.zone, c.resident,
             p.libelle AS paysResidence, uc.login AS commercial, c.statut, c.memo, c.cree_le AS creeLe
      FROM referentiel.client c
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN referentiel.type_client tc ON tc.id = c.id_type_client
      LEFT JOIN referentiel.groupe_client gc ON gc.id = c.id_groupe_client
      LEFT JOIN referentiel.pays p ON p.id = c.id_pays_residence
      LEFT JOIN securite.utilisateur uc ON uc.id = c.id_commercial
      WHERE c.id = @id`,
    personnePhysique: `
      SELECT civilite, nom, prenom, nom_jeune_fille AS nomJeuneFille, ${jour('date_naissance', 'dateNaissance')},
             lieu_naissance AS lieuNaissance, nationalite, situation_matrimoniale AS situationMatrimoniale,
             regime_matrimonial AS regimeMatrimonial, nombre_enfants AS nombreEnfants, niu, langue
      FROM referentiel.client_personne_physique WHERE id_tiers = @tiers`,
    personneMorale: `
      SELECT raison_sociale AS raisonSociale, forme_juridique AS formeJuridique, rccm,
             numero_contribuable AS numeroContribuable, niu, ${jour('date_creation', 'dateCreation')}, nationalite
      FROM referentiel.client_personne_morale WHERE id_tiers = @tiers`,
    adresses: `
      SELECT a.type_adresse AS type, a.adresse, a.code_postal AS codePostal, lo.libelle AS localite, p.libelle AS pays
      FROM referentiel.tiers_adresse a
      LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
      LEFT JOIN referentiel.pays p ON p.id = a.id_pays
      WHERE a.id_tiers = @tiers ORDER BY a.type_adresse, a.id`,
    contacts: `
      SELECT type_contact AS type, valeur, principal FROM referentiel.tiers_contact
      WHERE id_tiers = @tiers ORDER BY principal DESC, rang, id`,
    pieces: `
      SELECT type_piece AS type, numero, ${jour('date_delivrance', 'dateDelivrance')}, ${jour('date_expiration', 'dateExpiration')},
             etablie_par AS etabliePar, statut
      FROM referentiel.piece_identite WHERE id_tiers = @tiers ORDER BY date_expiration DESC, id DESC`,
    profession: `
      SELECT type_profession AS typeProfession, profession, secteur_activite AS secteur, fonction, employeur
      FROM referentiel.client_profession WHERE id_client = @id`,
    kyc: `
      SELECT k.ppe, k.fonction_ppe AS fonctionPpe, k.proche_ppe AS prochePpe, k.deja_sanctionne AS dejaSanctionne,
             k.categorie_fatca AS categorieFatca, k.mode_entree_relation AS modeEntreeRelation,
             ${jour('k.date_entree_relation', 'dateEntreeRelation')}, ${jour('k.date_maj_kyc', 'dateMajKyc')},
             pp.libelle AS paysProvenanceFonds, sf.origine_fonds AS origineFonds, sf.tranche_revenu AS trancheRevenu
      FROM referentiel.client c
      LEFT JOIN referentiel.client_kyc k ON k.id_client = c.id
      LEFT JOIN referentiel.pays pp ON pp.id = k.id_pays_provenance_fonds
      LEFT JOIN referentiel.client_situation_financiere sf ON sf.id_client = c.id
      WHERE c.id = @id AND (k.id IS NOT NULL OR sf.id IS NOT NULL)`,
    comptes: `
      SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.type_compte AS typeCompte, cc.libelle AS categorie,
             ct.statut, ${jour('ct.date_ouverture', 'dateOuverture')}, ct.compte_sensible AS sensible, ct.mode_gestion AS modeGestion,
             ISNULL((SELECT SUM(se.solde) FROM tenue.compte_especes ce
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id), 0) AS soldeEspeces,
             (SELECT COUNT(*) FROM tenue.position po WHERE po.id_compte_titre = ct.id AND po.quantite <> 0) AS lignesTitres
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      WHERE ct.id_client = @id AND ${compteVisible('ct')}
      ORDER BY ct.numero`,
    intervenants: `
      SELECT i.role, t.nom_ou_raison_sociale AS nom, ct.numero AS compte, i.pourcentage_detention AS pourcentage,
             ${jour('i.date_debut', 'dateDebut')}, ${jour('i.date_fin', 'dateFin')}
      FROM referentiel.intervenant i
      JOIN referentiel.tiers t ON t.id = i.id_tiers
      LEFT JOIN tenue.compte_titre ct ON ct.id = i.id_compte_titre
      WHERE i.id_client = @id OR ct.id_client = @id
      ORDER BY i.role, t.nom_ou_raison_sociale`,
  };
  const lignes = await lireTout(ex, (r) => avecLecteur(r, l).input('id', sql.BigInt, id).input('tiers', sql.BigInt, idTiers), lectures);
  const un = (nom: keyof typeof lectures) => lignes[nom][0] ?? null;
  return {
    ...lignes.entete[0]!,
    personnePhysique: un('personnePhysique'),
    personneMorale: un('personneMorale'),
    adresses: lignes.adresses,
    contacts: lignes.contacts,
    pieces: lignes.pieces,
    profession: un('profession'),
    kyc: un('kyc'),
    comptes: lignes.comptes,
    intervenants: lignes.intervenants,
  };
}

/** Modifications de la fiche : client, tiers et tables rattachées, comptes et demandes d'ouverture. */
export async function historiqueClient(ex: Executant, l: Lecteur, id: number, page: number) {
  await idTiersVisible(ex, l, id);
  return historique(ex, page, (r) => r.input('id', sql.BigInt, id), `
    SELECT N'referentiel.client', c.id FROM referentiel.client c WHERE c.id = @id
    UNION ALL SELECT N'referentiel.tiers', c.id_tiers FROM referentiel.client c WHERE c.id = @id
    UNION ALL SELECT N'referentiel.client_personne_physique', c.id_tiers FROM referentiel.client c WHERE c.id = @id
    UNION ALL SELECT N'referentiel.client_personne_morale', c.id_tiers FROM referentiel.client c WHERE c.id = @id
    UNION ALL SELECT N'referentiel.tiers_adresse', x.id FROM referentiel.tiers_adresse x JOIN referentiel.client c ON c.id_tiers = x.id_tiers WHERE c.id = @id
    UNION ALL SELECT N'referentiel.tiers_contact', x.id FROM referentiel.tiers_contact x JOIN referentiel.client c ON c.id_tiers = x.id_tiers WHERE c.id = @id
    UNION ALL SELECT N'referentiel.piece_identite', x.id FROM referentiel.piece_identite x JOIN referentiel.client c ON c.id_tiers = x.id_tiers WHERE c.id = @id
    UNION ALL SELECT N'referentiel.client_kyc', x.id FROM referentiel.client_kyc x WHERE x.id_client = @id
    UNION ALL SELECT N'referentiel.client_profession', x.id FROM referentiel.client_profession x WHERE x.id_client = @id
    UNION ALL SELECT N'referentiel.client_situation_financiere', x.id FROM referentiel.client_situation_financiere x WHERE x.id_client = @id
    UNION ALL SELECT N'referentiel.document', x.id FROM referentiel.document x JOIN referentiel.client c
      ON (x.type_entite = N'CLIENT' AND x.id_entite = c.id) OR (x.type_entite = N'TIERS' AND x.id_entite = c.id_tiers) WHERE c.id = @id
    UNION ALL SELECT N'tenue.demande_ouverture_compte', x.id FROM tenue.demande_ouverture_compte x WHERE x.id_client = @id
    UNION ALL SELECT N'tenue.compte_titre', x.id FROM tenue.compte_titre x WHERE x.id_client = @id
    UNION ALL SELECT N'tenue.compte_especes', ce.id FROM tenue.compte_especes ce JOIN tenue.compte_titre x ON x.id = ce.id_compte_titre WHERE x.id_client = @id
    UNION ALL SELECT N'tenue.compte_bancaire_client', cb.id FROM tenue.compte_bancaire_client cb JOIN tenue.compte_titre x ON x.id = cb.id_compte_titre WHERE x.id_client = @id`);
}
