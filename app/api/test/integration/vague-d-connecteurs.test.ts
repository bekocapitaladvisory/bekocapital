import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as connecteurs from '../../src/echange/connecteurs.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance } from './fixtures-evenements.js';
import { compteStandard } from './marche.js';
import { code, lecteurDe, porteurs } from './operations.js';

const alertes = async (tx: sql.Transaction, alerte: string, cle: string, valeur: string) => Number((await requete(tx).query(`
  SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE action = N'ALERTE_DECLENCHEE' AND JSON_VALUE(detail, '$.alerte') = N'${alerte}'
    AND JSON_VALUE(detail, '$.${cle}') = N'${valeur}'`)).recordset[0]!.n);

describe.skipIf(!baseDisponible)('vague D — connecteurs (cours, espèces, dépositaire)', () => {
  afterAll(() => fermerPool());

  it('import des cours FLX-007 : ligne inconnue rejetée, source IMPORT, variation anormale signalée (ALR-078)', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const t = (await requete(tx).query(`
        SELECT TOP (1) ti.code, CAST(ti.id AS INT) AS id,
               (SELECT TOP 1 c.cours_cloture FROM referentiel.cours_titre c JOIN tenue.seance x ON x.id = c.id_seance
                WHERE c.id_titre = ti.id AND c.valide = 1 AND c.cours_cloture > 0 AND c.id_seance <> ${s.id} ORDER BY x.date_seance DESC) AS precedent
        FROM referentiel.titre ti WHERE ti.statut = N'ACTIF' AND ti.est_cote = 1
          AND EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.valide = 1 AND c.cours_cloture > 0 AND c.id_seance <> ${s.id})
        ORDER BY ti.code`)).recordset[0] as { code: string; id: number; precedent: number };
      const nouveau = Math.round(Number(t.precedent) * 1.5);
      const contenu = `code_titre;cours_ouverture;cours_haut;cours_bas;cours_cloture\n${t.code};;;;${nouveau}\nINCONNU-XYZ;;;;1000\n`;
      const r = await connecteurs.importerCours(tx, bo!, { nomFichier: 'cours.csv', contenu });
      expect(r).toMatchObject({ statut: 'PARTIEL', acceptees: 1, rejetees: 1 });
      expect(r.anormaux.map((x) => x.titre)).toEqual([t.code]);
      const c = await requete(tx).input('t', sql.BigInt, t.id).input('s', sql.BigInt, s.id).query(`
        SELECT cours_cloture AS c, source, valide FROM referentiel.cours_titre WHERE id_titre = @t AND id_seance = @s`);
      expect(c.recordset[0]).toMatchObject({ source: 'IMPORT', valide: false });
      expect(Number(c.recordset[0]!.c)).toBe(nouveau);
      expect(await alertes(tx, 'ALR-078', 'lot', r.reference)).toBe(1);
    }));

  it('import des mouvements FLX-017 : mouvement en attente canal IMPORT, pièce en double écartée', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteStandard(tx, 0, s.d, 0);
      const contenu = [
        'compte;type_mouvement;montant;mode_reglement;numero_piece;libelle',
        `${c.numero};APL;150000;ESP;REC-IMP-1;Versement importé`,
        `${c.numero};APL;150000;ESP;REC-IMP-1;Versement importé (doublon)`,
        `${c.numero};APL;abc;ESP;REC-IMP-2;Montant illisible`,
      ].join('\n');
      const r = await connecteurs.importerEspeces(tx, bo!, lecteurDe(bo!), { nomFichier: 'especes.csv', contenu });
      expect(r).toMatchObject({ acceptees: 1, doublons: 1, rejetees: 1, statut: 'PARTIEL' });
      const op = await requete(tx).input('lot', sql.BigInt, r.idLot).query(`
        SELECT statut, canal, montant_net AS m FROM tenue.operation WHERE id_lot_import = @lot`);
      expect(op.recordset).toHaveLength(1);
      expect(op.recordset[0]).toMatchObject({ statut: 'EN_ATTENTE', canal: 'IMPORT' });
    }));

  it('relevé du dépositaire FLX-010 : concordant, écart, non identifié ; rapprochement → suspens et ALR-075', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteStandard(tx, 0, s.d, 0);
      const titres = (await requete(tx).query(`
        SELECT TOP (2) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND est_cote = 1 ORDER BY code`)).recordset as { id: number; code: string }[];
      const pos = async (id: number) => Number((await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('t', sql.BigInt, id).query(`
        SELECT ISNULL((SELECT quantite FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t), 0) AS q`)).recordset[0]!.q);
      await entreeTitres(tx, c.idCompteTitre, titres[0]!.id, 10, 1_000, '2026-06-01');
      const q0 = await pos(titres[0]!.id);
      const q1 = await pos(titres[1]!.id);
      const contenu = [
        'compte_depositaire;titulaire;code_isin;symbole;libelle_titre;quantite',
        `${c.numero};Client;;${titres[0]!.code};;${q0}`,
        `${c.numero};Client;;${titres[1]!.code};;${q1 + 5}`,
        `999999999;Inconnu;;${titres[0]!.code};;12`,
      ].join('\n');
      const depositaire = (await connecteurs.depositaires(tx))[0]!.id;
      const r = await connecteurs.importerReleve(tx, bo!, { fichier: { nomFichier: 'releve.csv', contenu }, idSociete: depositaire, dateReleve: s.d, libelle: null });
      expect(r).toMatchObject({ acceptees: 3, concordants: 1, ecarts: 1, nonIdentifies: 1 });

      const rap = await connecteurs.rapprocher(tx, bo!, r.idReleve);
      expect(rap.suspens).toBe(1);
      const f = await connecteurs.ficheReleve(tx, r.idReleve);
      expect(f.lignes.find((x) => x.statut === 'ECART')).toMatchObject({ ecart: 5 });
      expect(f.lignes.find((x) => x.statut === 'ECART')!.idSuspens).not.toBeNull();
      expect(await alertes(tx, 'ALR-075', 'releve', rap.reference)).toBe(1);
      expect(await code(connecteurs.rapprocher(tx, bo!, r.idReleve))).toBe('RELEVE_DEJA_RAPPROCHE');
    }));
});
