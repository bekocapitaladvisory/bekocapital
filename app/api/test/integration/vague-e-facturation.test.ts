import { afterAll, describe, expect, it } from 'vitest';
import * as facturation from '../../src/compta/facturation.js';
import { requete, sql } from '../../src/db.js';
import { ETATS } from '../../src/reporting/etats.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, mouvementEspeces, pieceDe } from './fixtures-evenements.js';
import { code, lecteurDe, porteurs } from './operations.js';

const DEBUT = '2026-11-01';
const FIN = '2026-11-13';

/** Deux comptes clients opérationnels, de préférence sans titres ; le disponible du second est ramené à zéro. */
async function comptesVierges(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP (2) CAST(ct.id AS INT) AS idCompteTitre, CAST(ce.id AS INT) AS idCompteEspeces, ct.numero,
           ISNULL(se.montant_disponible, 0) AS disponible
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte AND cc.code = N'CLT'
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ct.statut = N'OPERATIONNEL' AND ct.compte_personnel = 0
    ORDER BY CASE WHEN EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_compte_titre = ct.id) THEN 1 ELSE 0 END, ct.id`);
  const comptes = r.recordset as { idCompteTitre: number; idCompteEspeces: number; numero: string; disponible: number }[];
  const b = comptes[1]!;
  if (Number(b.disponible) > 0) await mouvementEspeces(tx, b.idCompteTitre, b.idCompteEspeces, 'DEBIT', Number(b.disponible), '2026-11-14');
  return comptes;
}

/** Action cotée, facturable, avec un cours validé avant la période. */
async function actionCotee(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP (1) CAST(ti.id AS INT) AS id FROM referentiel.titre ti
    WHERE ti.type_titre = N'ACT' AND ti.est_cote = 1 AND ti.est_facture = 1 AND (ti.date_fin IS NULL OR ti.date_fin > '2026-12-31')
      AND EXISTS (SELECT 1 FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                  WHERE co.id_titre = ti.id AND co.valide = 1 AND co.cours_cloture > 0 AND s.date_seance <= '2026-10-30')
    ORDER BY ti.id`);
  return r.recordset[0]!.id as number;
}

async function bareme(tx: sql.Transaction, idCompteTitre: number, rubrique: string, taux: number) {
  await requete(tx).input('ct', sql.BigInt, idCompteTitre).input('r', sql.NVarChar(64), rubrique).input('t', sql.Decimal(12, 6), taux).query(`
    INSERT INTO referentiel.bareme_frais (niveau, id_compte_titre, id_type_commission, taux, periodicite, date_debut, cree_par)
    SELECT N'COMPTE', @ct, id, @t, N'ANNUELLE', '${DEBUT}', N'essai' FROM referentiel.type_commission WHERE code = @r`);
}

/** Jeu d'essai : grille au niveau du compte et TVA à 19,25 % dès le 1er novembre, une action dans chaque compte. */
async function preparer(tx: sql.Transaction) {
  const [a, b] = await comptesVierges(tx);
  const titre = await actionCotee(tx);
  await requete(tx).query(`
    INSERT INTO referentiel.taux_fiscal (code_taxe, taux, date_debut, date_fin, cree_par)
    VALUES (N'TVA', 19.25, '${DEBUT}', '2026-11-16', N'essai')`);
  for (const c of [a!, b!]) {
    await bareme(tx, c.idCompteTitre, 'COM_CONSERVATION', 36.5);
    await bareme(tx, c.idCompteTitre, 'COM_VALORISATION', 18.25);
    await bareme(tx, c.idCompteTitre, 'COM_GSM', 36.5);
    await entreeTitres(tx, c.idCompteTitre, titre, 1000, 1, '2026-11-02');
  }
  await requete(tx).input('ct', sql.BigInt, b!.idCompteTitre).query(`
    UPDATE tenue.compte_titre SET mode_gestion = N'GESTION_PRIVEE' WHERE id = @ct;
    UPDATE tenue.compte_titre SET mode_gestion = N'GESTION_LIBRE' WHERE id <> @ct AND mode_gestion = N'GESTION_PRIVEE'
      AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_compte_titre = tenue.compte_titre.id)`);
  return { a: a!, b: b!, titre };
}

async function lignesDuJour(tx: sql.Transaction, idCompteTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CONVERT(CHAR(10), s.date_seance, 23) AS d,
           CONVERT(CHAR(10), (SELECT MAX(p.date_seance) FROM tenue.seance p WHERE p.date_seance < s.date_seance), 23) AS precedente,
           dj.valorisation, dj.droit_garde AS dg, dj.comval AS cv, dj.gestion AS ge, dj.tva, dj.montant_total AS total,
           CAST(dj.id_facture AS INT) AS idFacture
    FROM compta.droit_garde_journalier dj JOIN tenue.seance s ON s.id = dj.id_seance
    WHERE dj.id_compte_titre = @ct ORDER BY s.date_seance`);
  return r.recordset.map((x) => ({
    ...x, valorisation: Number(x.valorisation), dg: Number(x.dg), cv: Number(x.cv), ge: Number(x.ge), tva: Number(x.tva), total: Number(x.total),
  })) as { d: string; precedente: string; valorisation: number; dg: number; cv: number; ge: number; tva: number; total: number; idFacture: number | null }[];
}

const jours = (de: string, a: string) => Math.round((Date.parse(a) - Date.parse(de)) / 86_400_000);
const somme = (v: number[]) => v.reduce((s, x) => s + x, 0);

describe.skipIf(!baseDisponible)('vague E — facturation des droits de garde', () => {
  afterAll(() => fermerPool());

  it('droits quotidiens au prorata des jours, exonération, campagne, prélèvement et pièce ; facture à régler prélevée ensuite', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = lecteurDe(mo!);
      const { a, b, titre } = await preparer(tx);

      // Le compte B ne paie pas la commission DCU ; l'auteur ne valide pas sa propre exonération.
      expect(await code(facturation.saisirExoneration(tx, bo!, {
        typeCible: 'COMPTE_TITRE', idCompteTitre: b.idCompteTitre, idGroupeClient: null, idTitre: null, codeRubrique: null,
        dateDebut: DEBUT, dateFin: null, motif: 'Cible incomplète pour essai',
      }))).toBe('CIBLE_INCOMPLETE');
      expect(titre).toBeGreaterThan(0);
      const exo = await facturation.saisirExoneration(tx, bo!, {
        typeCible: 'COMPTE', idCompteTitre: b.idCompteTitre, idGroupeClient: null, idTitre: null, codeRubrique: 'COM_VALORISATION',
        dateDebut: DEBUT, dateFin: null, motif: 'Convention signée avec le client',
      });
      expect(await code(facturation.deciderExoneration(tx, bo!, exo.id, 'VALIDER', null))).toBe('VALIDATION_INTERDITE');
      await facturation.deciderExoneration(tx, mo!, exo.id, 'VALIDER', null);

      expect(await code(facturation.creer(tx, bo!, { debut: DEBUT, fin: '2026-11-16' }))).toBe('PERIODE_NON_CLOSE');
      const campagne = await facturation.creer(tx, bo!, { debut: DEBUT, fin: FIN });
      expect(campagne.rattrapage.seances).toBeGreaterThan(5);
      expect(await code(facturation.creer(tx, bo!, { debut: '2026-11-10', fin: FIN }))).toBe('PERIODE_FACTUREE');

      // A : 36,5 % et 18,25 % l'an, soit 0,1 % et 0,05 % de la valorisation par jour écoulé ; pas de gestion sous mandat.
      const la = await lignesDuJour(tx, a.idCompteTitre);
      expect(la.length).toBeGreaterThan(5);
      for (const x of la) {
        const n = jours(x.precedente, x.d);
        expect(x.dg).toBeCloseTo(x.valorisation * 0.001 * n, 5);
        expect(x.cv).toBeCloseTo(x.valorisation * 0.0005 * n, 5);
        expect(x.ge).toBe(0);
        expect(x.tva).toBeCloseTo((x.dg + x.cv) * 0.1925, 5);
      }
      // B : gestion sous mandat, sans commission DCU.
      const lb = await lignesDuJour(tx, b.idCompteTitre);
      expect(lb.every((x) => x.cv === 0 && x.ge > 0)).toBe(true);

      const f = await facturation.fiche(tx, l, campagne.id);
      const fa = f.factures.find((x) => x.idCompteTitre === a.idCompteTitre)!;
      const fb = f.factures.find((x) => x.idCompteTitre === b.idCompteTitre)!;
      const htA = Math.round(somme(la.map((x) => x.dg))) + Math.round(somme(la.map((x) => x.cv)));
      expect(fa).toMatchObject({ statut: 'EN_ATTENTE', ht: htA });
      expect(fa.lignes.map((x) => (x as { code: string }).code).sort()).toEqual(['COM_CONSERVATION', 'COM_VALORISATION']);
      expect(fb.lignes.map((x) => (x as { code: string }).code).sort()).toEqual(['COM_CONSERVATION', 'COM_GSM']);
      expect(f.validation.possible).not.toBeNull();

      // Une facture écartée sort des totaux, puis y revient.
      const ecartee = await facturation.exclure(tx, bo!, fb.id, true);
      expect(ecartee.ttc).toBe(campagne.ttc - fb.ttc);
      expect((await facturation.exclure(tx, bo!, fb.id, false)).ttc).toBe(campagne.ttc);

      // Seul A a de quoi payer.
      await mouvementEspeces(tx, a.idCompteTitre, a.idCompteEspeces, 'CREDIT', 10_000_000, '2026-11-14');
      expect(await code(facturation.valider(tx, bo!, campagne.id))).toBe('VALIDATION_INTERDITE');
      const v = await facturation.valider(tx, mo!, campagne.id);
      expect(v).toMatchObject({ statut: 'VALIDEE', reglees: expect.any(Number) });

      const apres = await facturation.fiche(tx, l, campagne.id);
      const reglee = apres.factures.find((x) => x.idCompteTitre === a.idCompteTitre)!;
      const aRegler = apres.factures.find((x) => x.idCompteTitre === b.idCompteTitre)!;
      expect(reglee).toMatchObject({ statut: 'REGLEE', modeReglement: 'PRE' });
      expect(reglee.numero as string).toMatch(/^FAC-2026-\d{6}$/);
      expect(aRegler.statut).toBe('VALIDEE');
      expect((await lignesDuJour(tx, a.idCompteTitre)).every((x) => x.idFacture === reglee.id)).toBe(true);

      const op = await requete(tx).input('ref', sql.NVarChar(64), reglee.numero as string).query(`
        SELECT CAST(o.id AS INT) AS id FROM tenue.operation o JOIN referentiel.type_operation t ON t.id = o.id_type_operation
        WHERE t.code = N'FAC_REG' AND o.reference = @ref`);
      const dg = (reglee.lignes as { code: string; ht: number }[]).find((x) => x.code === 'COM_CONSERVATION')!.ht;
      const cv = (reglee.lignes as { code: string; ht: number }[]).find((x) => x.code === 'COM_VALORISATION')!.ht;
      expect(await pieceDe(tx, op.recordset[0]!.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ compte: '47310000', debit: reglee.ttc }),
        expect.objectContaining({ compte: '52111000', credit: cv }),
        expect.objectContaining({ compte: '44320000', credit: reglee.tva }),
      ]));
      expect((await pieceDe(tx, op.recordset[0]!.id)).find((x) => x.credit === dg)?.compte).toMatch(/^706[12]0030$/);

      // B : refus motivé, puis prélèvement une fois la provision versée.
      expect(await code(facturation.prelever(tx, bo!, aRegler.id))).toBe('PROVISION_INSUFFISANTE');
      await mouvementEspeces(tx, b.idCompteTitre, b.idCompteEspeces, 'CREDIT', 10_000_000, '2026-11-14');
      expect((await facturation.prelever(tx, bo!, aRegler.id)).statut).toBe('REGLEE');
      expect(await code(facturation.prelever(tx, bo!, aRegler.id))).toBe('FACTURE_NON_A_REGLER');

      // Une séance dont les droits sont facturés ne se rouvre plus.
      const derniere = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.seance WHERE date_seance = '${FIN}'`);
      expect(await code(facturation.oublierDroitsGarde(tx, derniere.recordset[0]!.id))).toBe('DROITS_GARDE_FACTURES');
    }), 180_000);

  it('rejet puis annulation par l’auteur : la période redevient facturable ; sans droit, rien à facturer', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      expect(await code(facturation.creer(tx, bo!, { debut: '2026-10-01', fin: '2026-10-31' }))).toBe('AUCUN_DROIT');

      await preparer(tx);
      const c = await facturation.creer(tx, bo!, { debut: DEBUT, fin: FIN });
      await facturation.rejeter(tx, mo!, c.id, 'Grille à confirmer par la direction');
      expect(await code(facturation.annuler(tx, bo2!, c.id, 'Campagne à refaire'))).toBe('ACTION_INTERDITE');
      expect((await facturation.recalculer(tx, bo!, c.id)).ttc).toBe(c.ttc);
      await facturation.annuler(tx, bo!, c.id, 'Campagne à refaire');
      expect((await facturation.compteurs(tx)).ANNULEE).toBeGreaterThan(0);
      expect((await facturation.creer(tx, bo!, { debut: DEBUT, fin: FIN })).ttc).toBe(c.ttc);
      expect((await facturation.journalier(tx)).nonFacture.total).toBeGreaterThan(0);
    }), 180_000);

  it('avoirs : imputé sur une facture à régler, soldant une facture, remboursé sur une facture réglée ; validé par un autre', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = { ...lecteurDe(mo!), voitSensibles: true };
      const { a, b } = await preparer(tx);
      if (Number(a.disponible) > 0) await mouvementEspeces(tx, a.idCompteTitre, a.idCompteEspeces, 'DEBIT', Number(a.disponible), '2026-11-14');
      const campagne = await facturation.creer(tx, bo!, { debut: DEBUT, fin: FIN });
      await facturation.valider(tx, mo!, campagne.id);
      const f = await facturation.fiche(tx, l, campagne.id);
      const fa = f.factures.find((x) => x.idCompteTitre === a.idCompteTitre)!;
      const fb = f.factures.find((x) => x.idCompteTitre === b.idCompteTitre)!;
      expect([fa.statut, fb.statut]).toEqual(['VALIDEE', 'VALIDEE']);
      const garde = (x: typeof fb) => (x.lignes as { code: string; ht: number }[]).find((y) => y.code === 'COM_CONSERVATION')!.ht;

      // B, à régler : avoir partiel sur les droits de garde, imputé ; l'auteur ne le valide pas.
      expect(await code(facturation.saisirAvoir(tx, bo!, fb.id, { lignes: [{ code: 'COM_CONSERVATION', ht: garde(fb) + 1 }], motif: 'Erreur de valorisation' })))
        .toBe('AVOIR_EXCESSIF');
      const partiel = Math.floor(garde(fb) / 2);
      const av1 = await facturation.saisirAvoir(tx, bo!, fb.id, { lignes: [{ code: 'COM_CONSERVATION', ht: partiel }], motif: 'Erreur de valorisation' });
      expect(av1).toMatchObject({ statut: 'EN_ATTENTE', ht: partiel, tva: Math.round(partiel * 0.1925) });
      expect(await code(facturation.saisirAvoir(tx, bo!, fb.id, { lignes: null, motif: 'Second avoir simultané' }))).toBe('AVOIR_EN_ATTENTE');
      expect(await code(facturation.deciderAvoir(tx, bo!, av1.id, 'VALIDER', null))).toBe('VALIDATION_INTERDITE');
      const v1 = await facturation.deciderAvoir(tx, mo!, av1.id, 'VALIDER', null);
      expect(v1).toMatchObject({ statut: 'REGLEE', issue: 'IMPUTE', operation: null });
      expect(v1.numero).toMatch(/^AVF-2026-\d{6}$/);
      const aRegler = await facturation.listerFactures(tx, l, { etat: 'A_REGLER', page: 1 });
      expect(aRegler.lignes.find((x) => x.id === fb.id)).toMatchObject({ avoirs: av1.ttc, avoirEnAttente: false });

      // Un avoir annulé ne compte plus ; B est ensuite prélevé de son solde seulement.
      const av2 = await facturation.saisirAvoir(tx, bo!, fb.id, { lignes: null, motif: 'Saisie à reprendre' });
      await facturation.deciderAvoir(tx, bo!, av2.id, 'ANNULER', 'Saisie en double, annulée');
      expect((await facturation.listerAvoirs(tx, l, { statut: 'ANNULEE', page: 1 })).lignes.map((x) => x.id)).toContain(av2.id);
      await mouvementEspeces(tx, b.idCompteTitre, b.idCompteEspeces, 'CREDIT', 10_000_000, '2026-11-14');
      const prelevement = await facturation.prelever(tx, bo!, fb.id);
      const net = await requete(tx).input('n', sql.NVarChar(64), prelevement.operation).query(`SELECT montant_net AS m FROM tenue.operation WHERE numero = @n`);
      expect(Number(net.recordset[0]!.m)).toBe(fb.ttc - av1.ttc);

      // B, réglée : le reste est remboursé sur le compte espèces, avec sa pièce ; la facture n'a plus rien à créditer.
      const av3 = await facturation.saisirAvoir(tx, bo!, fb.id, { lignes: null, motif: 'Client exonéré par la direction' });
      expect(av3.ttc).toBe(fb.ttc - av1.ttc);
      const v3 = await facturation.deciderAvoir(tx, mo!, av3.id, 'VALIDER', null);
      expect(v3).toMatchObject({ issue: 'REMBOURSE', ttc: av3.ttc });
      const op = await requete(tx).input('n', sql.NVarChar(64), v3.operation).query(`
        SELECT CAST(o.id AS INT) AS id, (SELECT SUM(m.montant) FROM tenue.mouvement_especes m WHERE m.id_operation = o.id AND m.sens = N'CREDIT') AS credit
        FROM tenue.operation o WHERE o.numero = @n`);
      expect(Number(op.recordset[0]!.credit)).toBe(av3.ttc);
      expect(await pieceDe(tx, op.recordset[0]!.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ compte: '47310000', credit: av3.ttc }),
        expect.objectContaining({ compte: '44320000', debit: av3.tva }),
      ]));
      expect(await code(facturation.saisirAvoir(tx, bo!, fb.id, { lignes: null, motif: 'Avoir de trop sur la facture' }))).toBe('FACTURE_SOLDEE');

      // A, à régler : un avoir total l'annule ; elle ne se prélève plus mais reste éditable, comme l'avoir.
      const av4 = await facturation.saisirAvoir(tx, bo!, fa.id, { lignes: null, motif: 'Compte facturé par erreur' });
      expect(await facturation.deciderAvoir(tx, mo!, av4.id, 'VALIDER', null)).toMatchObject({ issue: 'FACTURE_ANNULEE' });
      expect(await code(facturation.prelever(tx, bo!, fa.id))).toBe('FACTURE_NON_A_REGLER');
      const v4 = (await facturation.listerAvoirs(tx, l, { statut: 'REGLEE', page: 1 })).lignes.find((x) => x.id === av4.id)!;
      expect(v4).toMatchObject({ facture: fa.numero, statutFacture: 'ANNULEE', ttc: fa.ttc });
      const pdf = await ETATS.DROIT_DE_GARDE_FACTURE_CLIENT!.produire(tx, l, { Numero: v4.numero as string });
      expect(pdf.document.titre).toBe('Avoir sur facture');
      expect(pdf.nomFichier).toBe(`avoir-${v4.numero as string}.pdf`);
      expect((await ETATS.DROIT_DE_GARDE_FACTURE_CLIENT!.produire(tx, l, { Numero: fa.numero as string })).document.titre).toBe('Facture de droits de garde');
      expect((await facturation.compteurs(tx)).AVOIRS).toBe(0);
    }), 180_000);
});
