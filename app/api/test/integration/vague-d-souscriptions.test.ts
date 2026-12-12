import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as adjudications from '../../src/marche/adjudications.js';
import * as souscriptions from '../../src/marche/souscriptions.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, equilibre, grilleEnVigueur, position } from './marche.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';

/** Titre actif, non échu, sans souscription ouverte ; une obligation a son tableau validé (coupon couru). */
async function titreLibre(tx: sql.Transaction, type: 'ACT' | 'OBL') {
  const r = await requete(tx).input('type', sql.NVarChar(8), type).query(`
    SELECT TOP (1) CAST(ti.id AS INT) AS id, ti.code FROM referentiel.titre ti
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    WHERE ti.type_titre = @type AND ti.statut = N'ACTIF' AND ISNULL(ob.echue, 0) = 0
      AND COALESCE(ob.date_echeance, ti.date_fin, '2099-12-31') > '2027-06-01'
      AND NOT EXISTS (SELECT 1 FROM marche.souscription s WHERE s.id_titre = ti.id AND s.statut = N'EN_ATTENTE')
      AND (@type = N'ACT' OR EXISTS (SELECT 1 FROM referentiel.titre_tableau_amortissement a WHERE a.id_titre = ti.id AND a.statut = N'VALIDE'))
    ORDER BY ti.code`);
  return r.recordset[0] as { id: number; code: string };
}

async function reserve(tx: sql.Transaction, origine: string, id: number) {
  const r = await requete(tx).input('o', sql.NVarChar(64), origine).input('id', sql.BigInt, id).query(`
    SELECT ISNULL(SUM(montant_bloque), 0) AS m FROM tenue.blocage_especes WHERE type_origine = @o AND id_origine = @id AND actif = 1`);
  return Number(r.recordset[0]!.m);
}

const ligne = (idCompteTitre: number, quantite: number, o: Partial<souscriptions.SaisieLigne> = {}): souscriptions.SaisieLigne => ({
  idCompteTitre, quantite, prix: null, tauxDecote: null, tauxSurcote: null, tauxPrecompte: null, tauxDecoteMarche: null,
  interetsCourus: null, sansFluxFinancier: false, ...o,
});

describe.skipIf(!baseDisponible)('vague D — marché primaire : souscriptions, introductions, adjudications', () => {
  afterAll(() => fermerPool());

  it('souscription avec décote : calcul, réservation, quatre yeux, dénouement et pièce SC_SOUS ; clôture puis ALR-054', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 2_000_000, s.d);
      const titre = await titreLibre(tx, 'ACT');
      const avant = await soldeEspeces(tx, c.idCompteEspeces);

      const ouv = await souscriptions.ouvrir(tx, bo!, { idTitre: titre.id, prixUnitaire: 10_000, dateValeur: s.d, libelle: null });
      expect(await code(souscriptions.ouvrir(tx, bo!, { idTitre: titre.id, prixUnitaire: 10_000, dateValeur: s.d, libelle: null })))
        .toBe('SOUSCRIPTION_DEJA_OUVERTE');

      // 100 × 10 000 = 1 000 000 ; décote client 1 % = 10 000, décote marché 2 % = 20 000 → marge 10 000.
      // Commission action 0,5 % de 990 000 = 4 950 ; TVA 19,25 % = 953 ; net = 990 000 + 5 903 = 995 903.
      const saisie = ligne(c.idCompteTitre, 100, { tauxDecote: 1, tauxDecoteMarche: 2 });
      const est = await souscriptions.estimer(tx, lecteurDe(bo!), ouv.id, saisie);
      expect(est).toMatchObject({ brut: 1_000_000, decote: 10_000, montantSouscription: 990_000, netMarche: 980_000, marge: 10_000, net: 995_903 });
      expect(await code(souscriptions.estimer(tx, lecteurDe(bo!), ouv.id, { ...saisie, tauxDecoteMarche: 0.5 }))).toBe('MARGE_NEGATIVE');

      const l = await souscriptions.saisirLigne(tx, bo!, lecteurDe(bo!), ouv.id, saisie);
      expect(l.numero).toMatch(/^SOL-/);
      expect(await reserve(tx, 'SOUSCRIPTION_LIGNE', l.id)).toBe(995_903);

      expect((await erreurMetier(souscriptions.validerLigne(tx, bo!, lecteurDe(bo!), l.id)))?.alerte).toBe('ALR-011');
      expect(await souscriptions.validerLigne(tx, mo!, lecteurDe(mo!), l.id)).toMatchObject({ statut: 'VALIDEE' });
      expect(await reserve(tx, 'SOUSCRIPTION_LIGNE', l.id)).toBe(0);
      expect(await position(tx, c.idCompteTitre, titre.id)).toMatchObject({ quantite: 100, cmp: 9_900 });
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(avant - 995_903);

      const p = await equilibre(tx, l.idOperation);
      expect([p.debit, p.credit]).toEqual([995_903, 995_903]);
      expect(p.lignes.find((x) => x.compte === '52111000')).toMatchObject({ credit: 980_000 });
      expect(p.lignes.filter((x) => x.compte === '70610020').reduce((t, x) => t + x.credit, 0)).toBe(4_950 + 10_000);
      expect(p.lignes.find((x) => x.compte === '44320000')).toMatchObject({ credit: 953 });

      const a = await souscriptions.avis(tx, lecteurDe(bo!), l.id);
      expect(a.ligne).toMatchObject({ statut: 'VALIDEE', net: 995_903 });

      // RGM-040 : une souscription clôturée ne reçoit plus rien.
      await souscriptions.cloturer(tx, bo!, ouv.id);
      expect((await erreurMetier(souscriptions.saisirLigne(tx, bo!, lecteurDe(bo!), ouv.id, ligne(c.idCompteTitre, 1))))?.alerte).toBe('ALR-054');
    }));

  it('introduction en bourse : allocation au prorata et au plus fort reliquat ; souscription sans flux financier', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const comptes = [
        await compteStandard(tx, 3_000_000, s.d, 0),
        await compteStandard(tx, 3_000_000, s.d, 1),
        await compteStandard(tx, 3_000_000, s.d, 2),
      ];
      const titre = await titreLibre(tx, 'ACT');
      const ouv = await souscriptions.ouvrir(tx, bo!, { idTitre: titre.id, prixUnitaire: 5_000, dateValeur: s.d, libelle: 'Introduction' });
      const demandes = [100, 50, 30];
      const lignes = [];
      for (const [i, q] of demandes.entries()) lignes.push(await souscriptions.saisirLigne(tx, bo!, lecteurDe(bo!), ouv.id, ligne(comptes[i]!.idCompteTitre, q)));

      // 100 offerts pour 180 demandés : 55,56 → 55 ; 27,78 → 28 ; 16,67 → 17 (reliquats servis aux plus forts).
      const r = await souscriptions.allouer(tx, bo!, lecteurDe(bo!), ouv.id, 100);
      expect(r).toMatchObject({ demande: 180, offerte: 100, servies: 3, annulees: 0 });
      const fiche = await souscriptions.fiche(tx, lecteurDe(bo!), ouv.id);
      const servies = lignes.map((x) => fiche.lignes.find((y) => y.id === x.id)!.quantite);
      expect(servies).toEqual([55, 28, 17]);
      const servie = fiche.lignes.find((y) => y.id === lignes[0]!.id)!;
      expect(await reserve(tx, 'SOUSCRIPTION_LIGNE', lignes[0]!.id)).toBe(servie.net);

      // Sans flux financier : seuls les titres passent, ni frais ni espèces ni pièce.
      const sf = await souscriptions.saisirLigne(tx, bo!, lecteurDe(bo!), ouv.id, ligne(comptes[0]!.idCompteTitre, 10, { sansFluxFinancier: true }));
      expect(sf.net).toBe(50_000);
      const soldeAvant = await soldeEspeces(tx, comptes[0]!.idCompteEspeces);
      await souscriptions.validerLigne(tx, mo!, lecteurDe(mo!), sf.id);
      expect(await soldeEspeces(tx, comptes[0]!.idCompteEspeces)).toBe(soldeAvant);
      expect((await position(tx, comptes[0]!.idCompteTitre, titre.id)).quantite).toBe(10);
      expect((await equilibre(tx, sf.idOperation)).lignes).toEqual([]);
    }));

  it('import FLX-018 : ligne acceptée, ligne rejetée (ALR-129), fichier rejoué refusé (ALR-131)', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteStandard(tx, 2_000_000, s.d);
      const titre = await titreLibre(tx, 'ACT');
      const ouv = await souscriptions.ouvrir(tx, bo!, { idTitre: titre.id, prixUnitaire: 1_000, dateValeur: s.d, libelle: null });
      const fichier = {
        nomFichier: 'souscriptions.csv',
        contenu: ['souscription;compte;quantite;prix;taux_decote', `${ouv.numero};${c.numero};200;;`, `${ouv.numero};INCONNU-999;10;;`].join('\n'),
      };
      const r = await souscriptions.importerLignes(tx, bo!, fichier);
      expect(r).toMatchObject({ statut: 'PARTIEL', lignes: 2, acceptees: 1, rejetees: 1 });
      const alerte = await requete(tx).input('ref', sql.NVarChar(200), `%${r.reference}%`).query(`
        SELECT COUNT(*) AS n FROM securite.evenement_audit
        WHERE action = N'ALERTE_DECLENCHEE' AND detail LIKE N'%ALR-129%' AND detail LIKE @ref`);
      expect(Number(alerte.recordset[0]!.n)).toBe(1);
      const fiche = await souscriptions.fiche(tx, lecteurDe(bo!), ouv.id);
      expect(fiche.lignes.map((x) => x.quantite)).toEqual([200]);
      expect((await erreurMetier(souscriptions.importerLignes(tx, bo!, fichier)))?.alerte).toBe('ALR-131');
    }));

  it('adjudication : soumissions réservées, transmission, résultats importés, service en souscriptions, non-servi libéré', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const a1 = await compteStandard(tx, 20_000_000, s.d, 0);
      const a2 = await compteStandard(tx, 20_000_000, s.d, 1);
      const titre = await titreLibre(tx, 'OBL');

      const adj = await adjudications.creer(tx, bo!, { idTitre: titre.id, dateAdjudication: s.d, montantAnnonce: 1_000_000_000 });
      const s1 = await adjudications.soumettre(tx, bo!, lecteurDe(bo!), adj.id, { idCompteTitre: a1.idCompteTitre, montantSoumis: 5_000_000, prixSoumis: 9_900 });
      const s2 = await adjudications.soumettre(tx, bo!, lecteurDe(bo!), adj.id, { idCompteTitre: a2.idCompteTitre, montantSoumis: 3_000_000, prixSoumis: 9_800 });
      expect(await reserve(tx, 'ADJUDICATION_SOUMISSION', s1.id)).toBe(5_000_000);

      const t = await adjudications.transmettre(tx, bo!, adj.id);
      expect(t.fichier.contenu.split('\n')).toHaveLength(3);
      expect(await code(adjudications.soumettre(tx, bo!, lecteurDe(bo!), adj.id, { idCompteTitre: a1.idCompteTitre, montantSoumis: 1, prixSoumis: null })))
        .toBe('ADJUDICATION_FERMEE');

      // Le premier compte est servi de 400 titres à 9 900 ; le second n'est pas servi.
      const res = await adjudications.importerResultats(tx, bo!, adj.id, {
        nomFichier: 'resultats.csv', contenu: ['compte;quantite_servie;prix_servi', `${a1.numero};400;9900`, `${a2.numero};0;`].join('\n'),
      });
      expect(res).toMatchObject({ acceptees: 2, rejetees: 0 });

      const servi = await adjudications.servir(tx, bo!, adj.id, { dateValeur: s.d });
      expect(servi).toMatchObject({ statut: 'SERVIE', lignes: 1, nonServies: 1 });
      expect(await reserve(tx, 'ADJUDICATION_SOUMISSION', s1.id)).toBe(0);
      expect(await reserve(tx, 'ADJUDICATION_SOUMISSION', s2.id)).toBe(0);
      const f = await adjudications.fiche(tx, lecteurDe(bo!), adj.id);
      const l1 = f.soumissions.find((x) => x.id === s1.id)!;
      expect(l1).toMatchObject({ quantiteServie: 400, statutLigne: 'EN_ATTENTE' });
      const ligneServie = await souscriptions.ficheLigne(tx, lecteurDe(bo!), l1.idLigne!, bo!.login);
      expect(ligneServie.ligne).toMatchObject({ quantite: 400, prix: 9_900, brut: 3_960_000 });
      expect(await reserve(tx, 'SOUSCRIPTION_LIGNE', l1.idLigne!)).toBe(ligneServie.ligne.net);
    }));
});
