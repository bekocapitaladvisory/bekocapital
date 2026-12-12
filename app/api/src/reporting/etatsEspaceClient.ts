import { requete, sql } from '../db.js';
import { libelle } from '../editions/documentsCompte.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { valoriserPositions } from '../portefeuille/photographie.js';
import { avecLecteur, compteVisible } from '../portefeuille/visibilite.js';
import { n, PERIODICITES, s, tableau, type Etat } from './etatsClients.js';
import { dateFr, nombre, type LigneTableau } from './pdf.js';

/**
 * Éditions transverses du panneau « États clients et comptes » de l'espace client (EXF-128) qui manquaient à la
 * bibliothèque : liste des comptes titre, dossiers incomplets, barème standard, portefeuilles clients, comptes
 * n'atteignant pas la provision. Situation des comptes espèces et comptes dormants existaient déjà.
 */

const somme = (lignes: Record<string, unknown>[], k: string) => lignes.reduce((t, x) => t + Number(x[k] ?? 0), 0);

const listeComptesTitre: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT ct.numero, COALESCE(t.nom_ou_raison_sociale, ct.intitule) AS titulaire, c.numero_client AS client,
             ${libelle('TYPE_COMPTE', 'ct.type_compte')} AS type, cc.libelle AS categorie, ${libelle('MODE_GESTION', 'ct.mode_gestion')} AS gestion,
             ct.statut, ${jour('ct.date_ouverture', 'ouverture')},
             g.libelle AS groupe
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN referentiel.groupe_client g ON g.id = COALESCE(ct.id_groupe_client, c.id_groupe_client)
      WHERE ${compteVisible('ct')}
      ORDER BY ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.titulaire), s(x.client), s(x.type), s(x.categorie), s(x.gestion), s(x.groupe), s(x.statut), dateFr(s(x.ouverture))],
    }));
    const parStatut = new Map<string, number>();
    for (const x of r.recordset) parStatut.set(x.statut, (parStatut.get(x.statut) ?? 0) + 1);
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes`, '', '', '', '', '', '', ''], style: 'total' });
    return tableau(
      'Liste des comptes titre',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.1 }, { titre: 'Titulaire', largeur: 2.6 }, { titre: 'Client', largeur: 0.9 }, { titre: 'Type', largeur: 0.8 },
        { titre: 'Catégorie', largeur: 1.6 }, { titre: 'Gestion', largeur: 0.8 }, { titre: 'Groupe', largeur: 1.2 }, { titre: 'Statut', largeur: 1 },
        { titre: 'Ouverture', largeur: 0.9 },
      ],
      lignes,
      'liste-comptes-titre.pdf',
      {},
      [...parStatut].map(([k, v]) => `${k} : ${nombre(v)}`).join(' · ') || undefined,
    );
  },
};

/** Pièces exigées absentes ou expirées (RGM-025), client par client, comme sur le dossier client (EXF-134). */
const dossiersIncomplets: Etat = {
  async produire(ex, l) {
    const aujourdhui = jourDe(new Date());
    const r = await avecLecteur(requete(ex), l).input('jour', sql.Date, aujourdhui).query(`
      WITH clients AS (
        SELECT c.id, c.id_tiers, c.numero_client AS numero, t.nom_ou_raison_sociale AS nom, t.type_tiers AS tp
        FROM referentiel.client c JOIN referentiel.tiers t ON t.id = c.id_tiers
        WHERE EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ct.statut <> N'CLOTURE' AND ${compteVisible('ct')})
      ),
      exigees AS (
        SELECT DISTINCT cl.id AS idClient, td.id AS idType, td.libelle
        FROM clients cl
        JOIN referentiel.type_document_exigence x ON x.obligatoire = 1 AND (x.type_personne IS NULL OR x.type_personne = cl.tp)
          AND (x.type_compte IS NULL OR EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = cl.id AND ct.type_compte = x.type_compte))
        JOIN referentiel.type_document td ON td.id = x.id_type_document AND td.actif = 1
      )
      SELECT cl.numero, cl.nom, e.libelle, ${jour('d.date_fin_validite', 'fin')}
      FROM exigees e JOIN clients cl ON cl.id = e.idClient
      OUTER APPLY (SELECT TOP (1) doc.id, doc.date_fin_validite FROM referentiel.document doc
                   WHERE doc.id_type_document = e.idType AND doc.retire_le IS NULL
                     AND ((doc.type_entite = N'CLIENT' AND doc.id_entite = cl.id)
                       OR (doc.type_entite = N'TIERS' AND doc.id_entite = cl.id_tiers)
                       OR (doc.type_entite = N'COMPTE_TITRE' AND doc.id_entite IN (SELECT id FROM tenue.compte_titre WHERE id_client = cl.id))
                       OR (doc.type_entite = N'DEMANDE_OUVERTURE' AND doc.id_entite IN (SELECT id FROM tenue.demande_ouverture_compte WHERE id_client = cl.id)))
                   ORDER BY IIF(doc.date_fin_validite IS NULL OR doc.date_fin_validite >= @jour, 0, 1), doc.cree_le DESC, doc.id DESC) d
      WHERE d.id IS NULL OR d.date_fin_validite < @jour
      UNION ALL
      SELECT cl.numero, cl.nom, N'Pièce d''identité', ${jour('p.expiration', 'fin')}
      FROM clients cl
      OUTER APPLY (SELECT MAX(pi.date_expiration) AS expiration, COUNT(*) AS nb FROM referentiel.piece_identite pi WHERE pi.id_tiers = cl.id_tiers) p
      WHERE cl.tp = N'PP' AND (p.nb = 0 OR p.expiration < @jour)
      ORDER BY 2, 3`);
    const parClient = new Map<string, { nom: string; manques: string[]; expirees: string[] }>();
    for (const x of r.recordset) {
      const c = parClient.get(x.numero) ?? { nom: x.nom, manques: [] as string[], expirees: [] as string[] };
      if (x.fin) c.expirees.push(`${x.libelle} (${dateFr(x.fin)})`);
      else c.manques.push(x.libelle);
      parClient.set(x.numero, c);
    }
    const lignes: LigneTableau[] = [...parClient].map(([numero, c]) => ({
      cellules: [numero, c.nom, c.manques.join(', ') || '—', c.expirees.join(', ') || '—'],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} dossiers incomplets`, '', ''], style: 'total' });
    return tableau(
      'Dossiers incomplets par client',
      `Pièces exigées absentes ou expirées · au ${dateFr(aujourdhui)}`,
      [{ titre: 'Client', largeur: 0.9 }, { titre: 'Nom', largeur: 2.2 }, { titre: 'Pièces manquantes', largeur: 3 }, { titre: 'Pièces expirées', largeur: 3 }],
      lignes,
      'dossiers-incomplets.pdf',
      {},
      'Pièces exigées selon le paramétrage (RGM-025) : une pièce compte si elle est rattachée au tiers, au client, à l’un de ses comptes ou à l’une de ses demandes d’ouverture. Clients ayant au moins un compte non clôturé.',
    );
  },
};

const baremeStandard: Etat = {
  async produire(ex) {
    const aujourdhui = jourDe(new Date());
    const r = await requete(ex).input('jour', sql.Date, aujourdhui).query(`
      SELECT tc.code, tc.libelle, b.periodicite, b.montant_min AS mini, b.montant_max AS maxi, b.taux, b.frais, b.frais_min AS fraisMin, b.frais_max AS fraisMax
      FROM referentiel.bareme_frais b
      JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission
      WHERE b.niveau = N'STANDARD' AND b.statut = N'ACTIF' AND b.date_debut <= @jour AND (b.date_fin IS NULL OR b.date_fin >= @jour)
      ORDER BY tc.libelle, ISNULL(b.montant_min, 0)`);
    let precedent = '';
    const lignes: LigneTableau[] = r.recordset.map((x) => {
      const premiere = x.code !== precedent;
      precedent = x.code;
      const tranche = x.mini == null && x.maxi == null ? 'Toute assiette'
        : x.maxi == null ? `Au-delà de ${n(x.mini)}` : `${n(x.mini ?? 0)} à ${n(x.maxi)}`;
      return {
        cellules: [
          premiere ? s(x.libelle) : '', premiere ? PERIODICITES[x.periodicite] ?? s(x.periodicite) : '', tranche, x.taux == null ? '—' : `${n(x.taux, 4)} %`,
          x.frais == null ? '—' : n(x.frais, 2), x.fraisMin == null ? '—' : n(x.fraisMin, 2), x.fraisMax == null ? '—' : n(x.fraisMax, 2),
        ],
      };
    });
    return tableau(
      'Barème tarifaire standard',
      `En vigueur au ${dateFr(aujourdhui)}`,
      [
        { titre: 'Commission', largeur: 2.6 }, { titre: 'Périodicité', largeur: 1.1 }, { titre: 'Tranche', largeur: 1.8 },
        { titre: 'Taux', largeur: 0.9, align: 'droite' }, { titre: 'Forfait', largeur: 0.9, align: 'droite' },
        { titre: 'Minimum', largeur: 0.9, align: 'droite' }, { titre: 'Maximum', largeur: 0.9, align: 'droite' },
      ],
      lignes,
      'bareme-standard.pdf',
      {},
      'Un barème de groupe ou propre au compte prime sur le barème standard pour la commission qu’il couvre.',
    );
  },
};

/** Valorisation de chaque portefeuille non clôturé, aux mêmes prix que l'espace client (EXF-130). */
const portefeuillesClients: Etat = {
  async produire(ex, l) {
    const aujourdhui = jourDe(new Date());
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT CAST(ct.id AS INT) AS id, ct.numero, COALESCE(t.nom_ou_raison_sociale, ct.intitule) AS titulaire,
             ${libelle('MODE_GESTION', 'ct.mode_gestion')} AS gestion,
             ISNULL((SELECT SUM(se.solde) FROM tenue.compte_especes ce
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id), 0) AS especes
      FROM tenue.compte_titre ct
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.statut <> N'CLOTURE' AND ${compteVisible('ct')}
      ORDER BY ct.numero`);
    const positions = await valoriserPositions(ex, aujourdhui);
    const titres = new Map<number, { lignes: number; valeur: number }>();
    for (const p of positions) {
      const t = titres.get(p.idCompteTitre) ?? { lignes: 0, valeur: 0 };
      t.lignes += 1;
      t.valeur += p.valorisation;
      titres.set(p.idCompteTitre, t);
    }
    const comptes = r.recordset
      .map((x) => ({ ...x, especes: Number(x.especes), lignes: titres.get(x.id)?.lignes ?? 0, titres: titres.get(x.id)?.valeur ?? 0 }))
      .filter((x) => x.lignes || x.especes)
      .map((x) => ({ ...x, total: x.titres + x.especes }));
    const lignes: LigneTableau[] = comptes.map((x) => ({
      cellules: [s(x.numero), s(x.titulaire), s(x.gestion), n(x.lignes), n(x.titres), n(x.especes), n(x.total)],
    }));
    if (lignes.length) {
      lignes.push({
        cellules: ['TOTAL', `${nombre(lignes.length)} portefeuilles`, '', n(somme(comptes, 'lignes')), n(somme(comptes, 'titres')),
          n(somme(comptes, 'especes')), n(somme(comptes, 'total'))],
        style: 'total',
      });
    }
    return tableau(
      'Liste des portefeuilles clients',
      `Valorisation au ${dateFr(aujourdhui)}`,
      [
        { titre: 'Compte', largeur: 1.1 }, { titre: 'Titulaire', largeur: 2.8 }, { titre: 'Gestion', largeur: 0.8 },
        { titre: 'Lignes', largeur: 0.6, align: 'droite' }, { titre: 'Titres', largeur: 1.4, align: 'droite' },
        { titre: 'Espèces', largeur: 1.4, align: 'droite' }, { titre: 'Valorisation globale', largeur: 1.5, align: 'droite' },
      ],
      lignes,
      'portefeuilles-clients.pdf',
      {},
      'Titres au dernier cours validé, à défaut au prix de souscription ou au nominal, coupon couru compris ; comptes non clôturés ayant des titres ou des espèces.',
    );
  },
};

/**
 * Comptes dont le disponible, découvert autorisé compris, est négatif : les engagements dépassent les espèces
 * (ACC-002). Les débits en attente sont déjà réservés et ne se comptent pas deux fois.
 */
const comptesSousProvision: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT ct.numero, COALESCE(t.nom_ou_raison_sociale, ct.intitule) AS titulaire, x.solde, x.bloque, x.disponible, x.decouvert,
             x.disponible + x.decouvert AS provision
      FROM tenue.compte_titre ct
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      CROSS APPLY (
        SELECT ISNULL(SUM(se.solde), 0) AS solde, ISNULL(SUM(se.montant_bloque), 0) AS bloque, ISNULL(SUM(se.montant_disponible), 0) AS disponible,
               ISNULL(SUM(CASE WHEN ce.decouvert_autorise = 1 THEN ISNULL(ce.montant_decouvert, 0) ELSE 0 END), 0) AS decouvert
        FROM tenue.compte_especes ce LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
        WHERE ce.id_compte_titre = ct.id) x
      WHERE ct.statut <> N'CLOTURE' AND ${compteVisible('ct')} AND x.disponible + x.decouvert < 0
      ORDER BY x.disponible + x.decouvert, ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.titulaire), n(x.solde), n(x.bloque), n(x.disponible), n(x.decouvert), n(x.provision), n(-x.provision)],
    }));
    if (lignes.length) {
      lignes.push({
        cellules: ['TOTAL', `${nombre(lignes.length)} comptes`, n(somme(r.recordset, 'solde')), n(somme(r.recordset, 'bloque')),
          n(somme(r.recordset, 'disponible')), n(somme(r.recordset, 'decouvert')), n(somme(r.recordset, 'provision')), n(-somme(r.recordset, 'provision'))],
        style: 'total',
      });
    }
    return tableau(
      'Comptes n’atteignant pas la provision',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.1 }, { titre: 'Titulaire', largeur: 2.6 }, { titre: 'Solde', largeur: 1.2, align: 'droite' },
        { titre: 'Bloqué', largeur: 1.1, align: 'droite' }, { titre: 'Disponible', largeur: 1.2, align: 'droite' },
        { titre: 'Découvert autorisé', largeur: 1.2, align: 'droite' }, { titre: 'Provision', largeur: 1.2, align: 'droite' },
        { titre: 'À couvrir', largeur: 1.2, align: 'droite' },
      ],
      lignes,
      'comptes-sous-provision.pdf',
      {},
      'Provision : disponible (solde moins espèces bloquées ou réservées par les opérations en cours) augmenté du découvert autorisé.',
    );
  },
};

export const ETATS_ESPACE_CLIENT: Record<string, Etat> = {
  LISTE_COMPTES_TITRE: listeComptesTitre,
  DOSSIERS_INCOMPLETS: dossiersIncomplets,
  BAREME_STANDARD: baremeStandard,
  PORTEFEUILLES_CLIENTS: portefeuillesClients,
  COMPTES_SOUS_PROVISION: comptesSousProvision,
};
