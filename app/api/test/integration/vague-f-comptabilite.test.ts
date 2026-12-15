import { inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import * as compta from '../../src/compta/comptabilite.js';
import { requete, sql } from '../../src/db.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

async function idDe(tx: sql.Transaction, table: string, colonne: string, valeur: string) {
  const r = await requete(tx).input('v', sql.NVarChar(64), valeur).query(`SELECT CAST(id AS INT) AS id FROM ${table} WHERE ${colonne} = @v`);
  return r.recordset[0]!.id as number;
}

/** Contenu XML de la feuille d'un classeur écrit par noyau/xlsx.ts (entrées zip à tailles connues). */
function feuilleXlsx(classeur: Buffer) {
  let i = 0;
  while (classeur.readUInt32LE(i) === 0x04034b50) {
    const taille = classeur.readUInt32LE(i + 18);
    const longueurNom = classeur.readUInt16LE(i + 26);
    const nom = classeur.subarray(i + 30, i + 30 + longueurNom).toString('utf8');
    const debut = i + 30 + longueurNom;
    if (nom === 'xl/worksheets/sheet1.xml') return inflateRawSync(classeur.subarray(debut, debut + taille)).toString('utf8');
    i = debut + taille;
  }
  throw new Error('Feuille absente');
}

describe.skipIf(!baseDisponible)('Vague F — module comptable (EXF-250, EXF-251)', () => {
  afterAll(fermerPool);

  it('pièce manuelle : brouillon, quatre yeux, numéro ECR à la validation, contre-passation', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a, b] = await porteurs(tx, 'COMPTABILITE', 2);
      const od = await idDe(tx, 'compta.journal', 'code', 'OD');
      const tiers = await idDe(tx, 'compta.compte_general', 'numero', '47310000');
      const banque = await idDe(tx, 'compta.compte_general', 'numero', '52111000');
      const saisie = (montant: number) => ({
        idJournal: od, dateEcriture: '2026-11-20', libelle: 'Régularisation d’essai', numeroPiece: 'PJ-1', reference: null,
        lignes: [
          { idCompteGeneral: banque, debit: 1500, credit: 0, libelle: null },
          { idCompteGeneral: tiers, debit: 0, credit: montant, libelle: 'Client' },
        ],
      });

      const p = await compta.creerPiece(tx, a!, saisie(1000));
      expect(p.numero).toMatch(/^BRO-2026-\d{6}$/);
      expect(p.equilibree).toBe(false);
      expect(await code(compta.validerPiece(tx, b!, p.id))).toBe('PIECE_DESEQUILIBREE');
      expect(await code(compta.modifierPiece(tx, b!, p.id, saisie(1500)))).toBe('PIECE_D_UN_AUTRE');
      expect((await compta.modifierPiece(tx, a!, p.id, saisie(1500))).equilibree).toBe(true);
      expect(await code(compta.validerPiece(tx, a!, p.id))).toBe('VALIDEUR_AUTEUR');

      const v = await compta.validerPiece(tx, b!, p.id);
      expect(v.numero).toMatch(/^ECR-2026-\d{6}$/);
      const fiche = await compta.fichePiece(tx, lecteurDe(b!), p.id);
      expect(fiche.piece).toMatchObject({ statut: 'VALIDEE', origine: 'MANUELLE', debit: 1500, credit: 1500, ecart: 0, journal: 'OD' });
      expect(fiche.lignes.map((l) => [l.compte, l.debit, l.credit])).toEqual([['52111000', 1500, 0], ['47310000', 0, 1500]]);
      expect(await code(compta.supprimerPiece(tx, a!, p.id))).toBe('PIECE_VALIDEE');

      const cp = await compta.contrePasserPiece(tx, a!, p.id, { dateEcriture: '2026-11-21', motif: 'Erreur de compte bancaire' });
      const ficheCp = await compta.fichePiece(tx, lecteurDe(a!), cp.id);
      expect(ficheCp.piece).toMatchObject({ statut: 'BROUILLON', contrepassee: v.numero, reference: v.numero });
      expect(ficheCp.lignes.map((l) => [l.compte, l.debit, l.credit])).toEqual([['52111000', 0, 1500], ['47310000', 1500, 0]]);
      expect(await code(compta.contrePasserPiece(tx, a!, p.id, { dateEcriture: '2026-11-21', motif: 'Deuxième tentative' }))).toBe('DEJA_CONTREPASSEE');
      expect((await compta.fichePiece(tx, lecteurDe(a!), p.id)).piece.contrepasseePar).toBe(cp.numero);

      const operation = await requete(tx).query(`SELECT TOP 1 CAST(id AS INT) AS id FROM compta.ecriture_entete WHERE origine = N'OPERATION'`);
      expect(await code(compta.contrePasserPiece(tx, a!, operation.recordset[0]!.id, { dateEcriture: '2026-11-21', motif: 'Pièce d’une opération' })))
        .toBe('PIECE_D_OPERATION');

      await compta.supprimerPiece(tx, a!, cp.id);
      expect(await code(compta.fichePiece(tx, lecteurDe(a!), cp.id))).toBe('PIECE_INCONNUE');
      const brouillons = await compta.listerPieces(tx, { statut: 'BROUILLON', page: 1 });
      expect(brouillons.lignes.some((x) => x.id === cp.id)).toBe(false);
      const parCompte = await compta.listerPieces(tx, { compte: '5211', debut: '2026-11-20', fin: '2026-11-20', page: 1 });
      expect(parCompte.lignes.map((x) => x.numero)).toContain(v.numero);
    });
  });

  it('périodes : clôture dans l’ordre, sans brouillon ni séance ouverte ; réouverture motivée de la dernière', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a] = await porteurs(tx, 'COMPTABILITE', 1);
      const periodes = await compta.listerPeriodes(tx, 2026);
      const id = (m: number) => periodes.find((p) => p.periode === m)!.id as number;

      const mars = await erreurMetier(compta.cloturerPeriode(tx, a!, id(3)));
      expect(mars?.code).toBe('CLOTURE_IMPOSSIBLE');
      expect(mars?.details?.join(' ')).toContain('dans l’ordre');

      const od = await idDe(tx, 'compta.journal', 'code', 'OD');
      const compte = await idDe(tx, 'compta.compte_general', 'numero', '47310000');
      const brouillon = await compta.creerPiece(tx, a!, {
        idJournal: od, dateEcriture: '2026-01-15', libelle: 'Brouillon de janvier', numeroPiece: null, reference: null,
        lignes: [{ idCompteGeneral: compte, debit: 10, credit: 0, libelle: null }],
      });
      expect((await erreurMetier(compta.cloturerPeriode(tx, a!, id(1))))?.details?.join(' ')).toContain('brouillon');
      await compta.supprimerPiece(tx, a!, brouillon.id);

      expect(await compta.cloturerPeriode(tx, a!, id(1))).toMatchObject({ periode: '01/2026', statut: 'CLOTUREE' });
      expect(await code(compta.creerPiece(tx, a!, {
        idJournal: od, dateEcriture: '2026-01-20', libelle: 'Trop tard', numeroPiece: null, reference: null,
        lignes: [{ idCompteGeneral: compte, debit: 10, credit: 0, libelle: null }],
      }))).toBe('PERIODE_COMPTABLE_FERMEE');
      await compta.cloturerPeriode(tx, a!, id(2));
      expect(await code(compta.rouvrirPeriode(tx, a!, id(1), 'Écriture oubliée en janvier'))).toBe('REOUVERTURE_IMPOSSIBLE');
      expect(await compta.rouvrirPeriode(tx, a!, id(2), 'Écriture oubliée en février')).toMatchObject({ statut: 'OUVERTE' });

      const seance = await requete(tx).query(`SELECT TOP 1 CONVERT(CHAR(10), date_seance, 23) AS d FROM tenue.seance WHERE statut = N'OUVERTE'`);
      if (seance.recordset.length) {
        const mois = Number((seance.recordset[0]!.d as string).slice(5, 7));
        for (let m = 2; m < mois; m++) await compta.cloturerPeriode(tx, a!, id(m));
        const refus = await erreurMetier(compta.cloturerPeriode(tx, a!, id(mois)));
        expect(refus?.details?.join(' ')).toContain('séance');
      }
      const dernier = Math.max(...(await compta.options(tx)).exercices);
      expect(await code(compta.ouvrirExercice(tx, a!, dernier + 2))).toBe('EXERCICE_NON_CONSECUTIF');
      expect(await compta.ouvrirExercice(tx, a!, dernier + 1)).toEqual({ exercice: dernier + 1, periodes: 12 });
      const nouvelles = await compta.listerPeriodes(tx, dernier + 1);
      expect([nouvelles[0]!.debut, nouvelles[11]!.fin]).toEqual([`${dernier + 1}-01-01`, `${dernier + 1}-12-31`]);
    });
  });

  it('schémas : version datée, remplacement avant usage, refus avant la dernière pièce produite', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a] = await porteurs(tx, 'COMPTABILITE', 1);
      const manquants = await compta.typesSansSchema(tx);
      const type = manquants.find((t) => t.code === 'CLO') ?? manquants[0]!;
      const od = await idDe(tx, 'compta.journal', 'code', 'OD');
      const client = await idDe(tx, 'compta.compte_general', 'numero', '47310000');
      const tva = await idDe(tx, 'compta.compte_general', 'numero', '44320000');
      const produit = (await requete(tx).query(`
        SELECT TOP 1 CAST(id AS INT) AS id FROM compta.compte_general WHERE numero LIKE N'706%' AND type_compte = N'DETAIL' AND actif = 1 ORDER BY numero`))
        .recordset[0]!.id as number;
      const version = (dateDebut: string) => ({
        idTypeOperation: type.id, libelle: `Écriture ${type.code}`, idJournal: od, dateDebut,
        lignes: [
          { idCompteGeneral: client, idCompteNonResident: null, sens: 'DEBIT' as const, composante: 'PRINCIPAL' as const, libelle: null },
          { idCompteGeneral: produit, idCompteNonResident: null, sens: 'CREDIT' as const, composante: 'COMMISSION' as const, libelle: null },
          { idCompteGeneral: tva, idCompteNonResident: null, sens: 'CREDIT' as const, composante: 'TVA' as const, libelle: null },
        ],
      });

      const v1 = await compta.enregistrerVersionSchema(tx, a!, version('2026-12-01'));
      expect(v1).toMatchObject({ code: `SC_${type.code}`, remplacee: false });
      expect((await compta.typesSansSchema(tx)).some((t) => t.id === type.id)).toBe(false);
      expect((await compta.enregistrerVersionSchema(tx, a!, version('2026-12-01'))).remplacee).toBe(true);
      const v2 = await compta.enregistrerVersionSchema(tx, a!, version('2026-12-15'));
      expect(v2.id).not.toBe(v1.id);
      const historique = (await compta.listerSchemas(tx, { recherche: type.code, historique: true })).filter((s) => s.idTypeOperation === type.id);
      expect(historique.map((s) => [s.dateDebut, s.dateFin])).toEqual([['2026-12-15', null], ['2026-12-01', '2026-12-14']]);
      expect(historique[0]!.lignes).toHaveLength(3);
      expect(await code(compta.enregistrerVersionSchema(tx, a!, version('2026-12-10')))).toBe('VERSION_ANTERIEURE');
      expect(await code(compta.enregistrerVersionSchema(tx, a!, { ...version('2026-12-20'), lignes: version('2026-12-20').lignes.slice(1) })))
        .toBe('SCHEMA_INCOMPLET');

      const utilise = await requete(tx).query(`
        SELECT TOP 1 CAST(o.id_type_operation AS INT) AS id, CONVERT(CHAR(10), e.date_ecriture, 23) AS d
        FROM compta.ecriture_entete e JOIN tenue.operation o ON o.id = e.id_operation
        JOIN referentiel.type_operation t ON t.id = o.id_type_operation AND t.genere_ecriture = 1
        ORDER BY e.date_ecriture DESC`);
      if (utilise.recordset.length) {
        const x = utilise.recordset[0] as { id: number; d: string };
        expect(await code(compta.enregistrerVersionSchema(tx, a!, { ...version(x.d), idTypeOperation: x.id }))).toBe('SCHEMA_DEJA_UTILISE');
      }
    });
  });

  it('export Sage : lot préparé puis validé par un second utilisateur, pièces figées, fichier Excel archivé', async () => {
    const depot = depotEssai();
    try {
      await dansTransactionAnnulee(async (tx) => {
        const [a, b] = await porteurs(tx, 'COMPTABILITE', 2);
        const od = await idDe(tx, 'compta.journal', 'code', 'OD');
        const tiers = await idDe(tx, 'compta.compte_general', 'numero', '47310000');
        const banque = await idDe(tx, 'compta.compte_general', 'numero', '52111000');
        const p = await compta.creerPiece(tx, a!, {
          idJournal: od, dateEcriture: '2026-11-18', libelle: 'Frais bancaires de novembre à reclasser vers le bon compte', numeroPiece: null,
          reference: 'REF-ESSAI', lignes: [
            { idCompteGeneral: tiers, debit: 2500.5, credit: 0, libelle: null },
            { idCompteGeneral: banque, debit: 0, credit: 2500.5, libelle: null },
          ],
        });
        const { numero } = await compta.validerPiece(tx, b!, p.id);

        const apercu = await compta.apercuExport(tx, '2026-11-01', '2026-11-30');
        expect(apercu.pieces).toBeGreaterThanOrEqual(1);
        expect(apercu.debit).toBe(apercu.credit);
        expect(apercu.desequilibrees).toEqual([]);

        const lot = await compta.creerLot(tx, a!, { debut: '2026-11-01', fin: '2026-11-30', libelle: 'Novembre' });
        expect(lot.numero).toMatch(/^EXP-2026-\d{6}$/);
        expect(await code(compta.creerLot(tx, b!, { debut: '2026-12-01', fin: '2026-12-31', libelle: null }))).toBe('LOT_EN_ATTENTE');
        expect(await code(compta.fichierLot(tx, a!, depot, lot.id))).toBe('FICHIER_ABSENT');
        expect(await code(compta.validerLot(tx, a!, depot, lot.id))).toBe('VALIDEUR_AUTEUR');

        const v = await compta.validerLot(tx, b!, depot, lot.id);
        expect(v.pieces).toBe(apercu.pieces);
        expect((await compta.fichePiece(tx, lecteurDe(a!), p.id)).piece).toMatchObject({ statut: 'EXPORTEE', export: lot.numero });
        expect(await code(compta.contrePasserPiece(tx, a!, p.id, { dateEcriture: '2026-11-30', motif: 'Exportée, se corrige quand même' })))
          .toBe('AUCUNE_ERREUR');

        const fiche = await compta.ficheLot(tx, lot.id);
        expect(fiche.lot).toMatchObject({ statut: 'VALIDE', validePar: b!.login, fichier: `${lot.numero}.xlsx` });
        expect(fiche.totaux.debit).toBe(fiche.totaux.credit);

        const f = await compta.fichierLot(tx, a!, depot, lot.id);
        const xml = feuilleXlsx(f.contenu);
        expect(xml).toContain('Code journal');
        expect(xml).toContain(numero.replace(/-/g, ''));
        expect(xml).toContain('>Frais bancaires de novembre à recla<');
        expect(xml).toContain('<v>2500.5</v>');

        const annule = await compta.annulerLot(tx, a!, lot.id, 'Fichier refusé par Sage à l’import');
        expect(annule.liberees).toBe(v.pieces);
        expect((await compta.fichePiece(tx, lecteurDe(a!), p.id)).piece).toMatchObject({ statut: 'VALIDEE', export: null });
        expect((await compta.ficheLot(tx, lot.id)).lot.motifAnnulation).toBe('Fichier refusé par Sage à l’import');
      });
    } finally {
      depot.vider();
    }
  });

  it('contrôles : souscriptions sans flux exemptées, compteurs, listes et paramétrage', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a] = await porteurs(tx, 'COMPTABILITE', 1);
      const c = await compta.controles(tx);
      for (const o of c.operationsSansEcriture as { typeOperation: string; exemption: string | null; idOperation: number }[]) {
        const sansFlux = await requete(tx).input('o', sql.BigInt, o.idOperation)
          .query(`SELECT 1 AS ok FROM marche.souscription_ligne WHERE id_operation = @o AND sans_flux_financier = 1`);
        expect(Boolean(o.exemption)).toBe(sansFlux.recordset.length > 0);
      }
      const n = await compta.compteurs(tx);
      expect(n.operationsSansEcriture).toBe((c.operationsSansEcriture as { exemption: string | null }[]).filter((o) => !o.exemption).length);
      expect(n.desequilibrees).toBe(c.desequilibrees.length);

      const options = await compta.options(tx);
      expect(options.journaux.length).toBeGreaterThan(0);
      expect(options.exercices).toContain(2026);
      const trouves = (await compta.listerComptes(tx, { recherche: '4731', inactifs: false, page: 1 })).lignes;
      expect(trouves.every((x) => String(x.numero).startsWith('4731'))).toBe(true);
      expect(trouves.find((x) => x.numero === '47310000')).toMatchObject({ typeCompte: 'DETAIL' });

      const total = (await requete(tx).query(`SELECT TOP 1 CAST(id AS INT) AS id, numero FROM compta.compte_general WHERE numero = N'4731'`)).recordset[0] as
        { id: number; numero: string } | undefined;
      const nouveau = await compta.enregistrerCompte(tx, a!, null, {
        numero: '47319999', libelle: 'Compte d’essai', abrege: null, idCompteRattache: total?.id ?? null, natureCompte: null, typeCompte: 'DETAIL', actif: true,
      });
      expect(await code(compta.enregistrerCompte(tx, a!, null, {
        numero: '47319999', libelle: 'Doublon', abrege: null, idCompteRattache: null, natureCompte: null, typeCompte: 'DETAIL', actif: true,
      }))).toBe('COMPTE_EXISTANT');
      const utilise = await idDe(tx, 'compta.compte_general', 'numero', '47310000');
      expect(await code(compta.enregistrerCompte(tx, a!, utilise, {
        numero: '47310001', libelle: 'Renuméroté', abrege: null, idCompteRattache: null, natureCompte: null, typeCompte: 'DETAIL', actif: true,
      }))).toBe('COMPTE_UTILISE');
      expect(nouveau.numero).toBe('47319999');

      expect(await code(compta.enregistrerJournal(tx, a!, null, { code: 'TROPLONG', libelle: 'Essai', typeJournal: 'OPERATIONS_DIVERSES', idCompteContrepartie: null })))
        .toBe('CODE_TROP_LONG');
      const uba = (await compta.listerJournaux(tx)).find((j) => j.code === 'UBA') as { idCompteContrepartie: number } | undefined;
      if (uba) {
        expect(await code(compta.enregistrerJournal(tx, a!, null, { code: 'ESS', libelle: 'Essai', typeJournal: 'BANQUE', idCompteContrepartie: uba.idCompteContrepartie })))
          .toBe('CONTREPARTIE_PRISE');
      }
    });
  });
});
