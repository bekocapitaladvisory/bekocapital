import { inflateRawSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { valeurDe } from '../../src/reporting/export.js';
import * as mailing from '../../src/reporting/mailing.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, entreeTitres, seance } from './fixtures-evenements.js';
import { code, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const depot = depotEssai();

/** Parties d'une archive zip, décompressées : de quoi relire un classeur sans bibliothèque. */
function parties(zip: Buffer) {
  const r = new Map<string, string>();
  let i = 0;
  while (zip.readUInt32LE(i) === 0x04034b50) {
    const taille = zip.readUInt32LE(i + 18);
    const nom = zip.subarray(i + 30, i + 30 + zip.readUInt16LE(i + 26)).toString('utf8');
    const debut = i + 30 + zip.readUInt16LE(i + 26) + zip.readUInt16LE(i + 28);
    r.set(nom, inflateRawSync(zip.subarray(debut, debut + taille)).toString('utf8'));
    i = debut + taille;
  }
  return r;
}

describe.skipIf(!baseDisponible)('vague E — relevés : export Excel et CSV, édition en masse, mode d’envoi (EXF-262, RGM-077)', { timeout: 120_000 }, () => {
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('les montants et les dates du PDF redeviennent des valeurs ; un code à zéros de tête reste du texte', () => {
    expect(valeurDe('1 234 567,89 XAF')).toBe(1234567.89);
    expect(valeurDe('-12,5 %')).toBe(-12.5);
    expect(valeurDe('100 000')).toBe(100000);
    expect(valeurDe('0,25')).toBe(0.25);
    expect(valeurDe('26/05/2026')).toEqual({ date: '2026-05-26' });
    expect(valeurDe('00000036')).toBe('00000036');
    expect(valeurDe('CCPP000035')).toBe('CCPP000035');
  });

  it('export, édition en masse puis recueil à imprimer, refus attendus ; diffusion selon le mode d’envoi des avis', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const comptes = await comptesOperationnels(tx, 2);
      const titre = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.titre WHERE statut = N'ACTIF' AND type_titre = N'ACT' ORDER BY id`);
      await entreeTitres(tx, comptes[0]!.idCompteTitre, Number(titre.recordset[0]!.id), 40, 12_500, s.d);
      const params = { NumeroCompte: comptes[0]!.numero, Date: s.d };

      // Excel : un vrai classeur, une feuille, la quantité écrite comme nombre.
      const xlsx = await biblio.exporter(tx, bo!, l, 'PORTEFEUILLE_TITRE_SITUATION', params, 'xlsx');
      expect(xlsx.nom).toMatch(/\.xlsx$/);
      expect(xlsx.contenu.subarray(0, 2).toString()).toBe('PK');
      const p = parties(xlsx.contenu);
      expect([...p.keys()]).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']));
      expect(p.get('xl/worksheets/sheet1.xml')).toMatch(/<c r="[A-Z]+\d+" s="[25]"><v>40<\/v><\/c>/);

      // CSV : lisible par Excel en français.
      const csv = await biblio.exporter(tx, bo!, l, 'PORTEFEUILLE_TITRE_SITUATION', params, 'csv');
      const texte = csv.contenu.toString('utf8');
      expect(texte.startsWith('\uFEFF')).toBe(true);
      expect(texte).toContain(';');
      expect(texte).toContain(comptes[0]!.numero);

      // Édition en masse : un état par compte, archivé ; puis un recueil des deux.
      expect(await code(biblio.editerEnMasse(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', { Date: s.d }, { comptes: [comptes[0]!.numero, 'INCONNU-0'] })))
        .toBe('COMPTE_INCONNU');
      expect(await code(biblio.editerEnMasse(tx, bo!, l, depot, 'RESUME_SEANCE', { Date: s.d }, { comptes: [comptes[0]!.numero] }))).toBe('ETAT_SANS_COMPTE');
      expect(await code(biblio.editerEnMasse(tx, bo!, l, depot, 'AVIS_DEBIT_CREDIT', { Numero: 'X-1' }, { comptes: [comptes[0]!.numero] }))).toBe('UNE_SEULE_PIECE');

      const masse = await biblio.editerEnMasse(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', { Date: s.d }, { comptes: comptes.map((c) => c.numero) });
      expect(masse.editees.map((e) => e.compte).sort()).toEqual(comptes.map((c) => c.numero).sort());
      expect(masse.ecartes).toEqual([]);
      const archivees = await biblio.listerEditions(tx, l, { code: 'PORTEFEUILLE_TITRE_SITUATION', critere: { nom: 'NumeroCompte', valeur: comptes[1]!.numero } });
      expect(archivees.map((e) => e.id)).toContain(masse.editees.find((e) => e.compte === comptes[1]!.numero)!.id);

      // Un compte sans matière est écarté avec sa raison, sans arrêter les autres.
      const avis = await biblio.editerEnMasse(tx, bo!, l, depot, 'AVIS_MOUVEMENT', { Date: s.d }, { comptes: comptes.map((c) => c.numero) })
        .catch((e: { code: string }) => e.code);
      if (typeof avis !== 'string') {
        expect(avis.editees.map((e) => e.compte)).toContain(comptes[0]!.numero);
        expect(avis.editees.length + avis.ecartes.length).toBe(2);
        for (const e of avis.ecartes) expect(e.code).toBe('AUCUN_MOUVEMENT');
      } else {
        expect(avis).toBe('ETAT_INACTIF');
      }

      const recueil = await biblio.assemblerEditions(tx, bo!, l, depot, masse.editees.map((e) => e.id));
      const doc = await PDFDocument.load(recueil.contenu);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
      expect(await code(biblio.assemblerEditions(tx, bo!, l, depot, [])) ).toBe('AUCUNE_EDITION');

      // RGM-077 : un compte qui reçoit ses avis par l'extranet n'a pas d'état joint par courriel ; un message sans état lui parvient.
      await requete(tx).input('ct', sql.BigInt, comptes[1]!.idCompteTitre).query(`
        DECLARE @t BIGINT = (SELECT cl.id_tiers FROM tenue.compte_titre ct JOIN referentiel.client cl ON cl.id = ct.id_client WHERE ct.id = @ct);
        IF NOT EXISTS (SELECT 1 FROM referentiel.tiers_contact WHERE id_tiers = @t AND type_contact = N'EMAIL')
          INSERT INTO referentiel.tiers_contact (id_tiers, type_contact, valeur, rang, principal, cree_par) VALUES (@t, N'EMAIL', N'client@essai.invalid', 1, 1, N'essai');
        UPDATE tenue.compte_titre SET mode_envoi_avis = N'EXTRANET' WHERE id = @ct;`);
      const cible = { comptes: comptes.map((c) => c.numero) };
      const avecEtat = await mailing.resoudreDestinataires(tx, l, cible, { avecEtat: true });
      expect(avecEtat.retenus.map((x) => x.numero)).not.toContain(comptes[1]!.numero);
      expect(avecEtat.autreMode).toEqual([expect.objectContaining({ numero: comptes[1]!.numero, mode: 'Extranet' })]);
      const sansEtat = await mailing.resoudreDestinataires(tx, l, cible);
      expect(sansEtat.retenus.map((x) => x.numero)).toContain(comptes[1]!.numero);
      expect(await code(mailing.programmer(tx, bo!, l, {
        type: 'DIFFUSION', codeEtat: 'PORTEFEUILLE_TITRE_SITUATION', parametres: { Date: s.d }, objet: 'Relevé {NumeroCompte}', cible: { comptes: [comptes[1]!.numero] },
      }))).toBe('AUCUN_DESTINATAIRE');
    }));
});
