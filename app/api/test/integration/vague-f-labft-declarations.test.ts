import { afterAll, describe, expect, it } from 'vitest';
import * as alertes from '../../src/conformite/alertes.js';
import * as declarations from '../../src/conformite/declarations.js';
import { requete, sql } from '../../src/db.js';
import * as doc from '../../src/documents/documents.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs, saisie } from './operations.js';
import { depotEssai, FICHIERS } from './pieces.js';

/** Compte en XAF d'un client non exposé, sans alerte ni opération récente. */
async function compteCalme(tx: sql.Transaction, sauf: number[] = []) {
  const r = await requete(tx).input('sauf', sql.NVarChar(sql.MAX), JSON.stringify(sauf)).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ct.id_client AS INT) AS idClient
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    WHERE ct.statut = N'OPERATIONNEL'
      AND ct.id_client NOT IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@sauf))
      AND NOT EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = ct.id_client AND (k.ppe = 1 OR k.proche_ppe = 1))
      AND NOT EXISTS (SELECT 1 FROM conformite.alerte a WHERE a.id_client = ct.id_client)
      AND NOT EXISTS (SELECT 1 FROM tenue.compte_titre c2 JOIN tenue.operation o ON o.id_compte_titre = c2.id
                      WHERE c2.id_client = ct.id_client AND o.date_operation >= '2026-11-06')
      AND EXISTS (SELECT 1 FROM tenue.mouvement_especes me WHERE me.id_compte_especes = ce.id)
      AND (SELECT COUNT(*) FROM tenue.compte_titre c3 WHERE c3.id_client = ct.id_client) = 1
    ORDER BY ct.id`);
  const c = r.recordset[0] as { idCompteTitre: number; idClient: number } | undefined;
  if (!c) throw new Error('Aucun compte calme pour l’essai.');
  return c;
}

async function validerTout(tx: sql.Transaction, idOperation: number, valideurs: Map<string, Auteur>) {
  for (let i = 0; i < 5; i++) {
    const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
      SELECT TOP (1) role_validateur AS role FROM tenue.etape_validation WHERE id_operation = @op AND statut = N'EN_ATTENTE' ORDER BY niveau`);
    const role = r.recordset[0]?.role as string | undefined;
    if (!role) return;
    if (!valideurs.has(role)) valideurs.set(role, (await porteurs(tx, role, 1))[0]!);
    await mvt.validerMouvement(tx, valideurs.get(role)!, lecteurDe(valideurs.get(role)!), idOperation);
  }
}

/** Alerte « seuil déclaratif » levée sur un apport de 7,5 M XAF d'un client calme. */
async function alerteSeuil(tx: sql.Transaction, bo: Auteur, valideurs: Map<string, Auteur>, sauf: number[] = []) {
  await requete(tx).query(`
    UPDATE conformite.scenario_alerte SET date_debut = '2026-11-01' WHERE date_debut > '2026-11-01';
    UPDATE conformite.scenario_alerte SET actif = 0 WHERE code = N'LABFT_REACTIVATION_DORMANT';`);
  const compte = await compteCalme(tx, sauf);
  const op = await mvt.saisirMouvement(tx, bo, lecteurDe(bo), saisie(compte.idCompteTitre, 'APL', 7_500_000), null);
  await validerTout(tx, op.id, valideurs);
  const r = await requete(tx).input('c', sql.BigInt, compte.idClient)
    .query(`SELECT CAST(id AS INT) AS id FROM conformite.alerte WHERE id_client = @c ORDER BY id`);
  return { idAlerte: r.recordset[0]!.id as number, idClient: compte.idClient, numero: op.numero };
}

const declarationDe = async (tx: sql.Transaction, idAlerte: number) => {
  const r = await requete(tx).input('a', sql.BigInt, idAlerte).query(`
    SELECT CAST(id AS INT) AS id, reference, statut FROM conformite.declaration_soupcon WHERE id_alerte = @a ORDER BY id`);
  return r.recordset as { id: number; reference: string; statut: string }[];
};

const EXPOSE = 'Apport en espèces de 7 500 000 XAF sans justification de l’origine des fonds ; '
  + 'le client n’a pas répondu à deux demandes de pièces.\nSon activité déclarée ne justifie pas ce montant.';

describe.skipIf(!baseDisponible)('vague F — LAB-FT : pièces du dossier d’alerte et déclaration de soupçon (EXF-240, EXF-242)', { timeout: 120_000 }, () => {
  const depot = depotEssai();
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('pièces versées au dossier d’alerte, confidentielles à la conformité', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [c1, c2] = await porteurs(tx, 'CONFORMITE', 2);
      const { idAlerte } = await alerteSeuil(tx, bo!, new Map());

      const piece = await alertes.verserPiece(tx, c1!, depot, idAlerte, { nomFichier: 'releve.pdf', observations: 'Relevé bancaire fourni' }, FICHIERS.pdf);
      expect(piece).toMatchObject({ statut: 'EN_ANALYSE', nom: 'releve.pdf' });
      expect(await code(alertes.verserPiece(tx, c2!, depot, idAlerte, { nomFichier: 'autre.pdf', observations: null }, FICHIERS.pdf)))
        .toBe('ALERTE_AFFECTEE_AILLEURS');
      expect(await code(alertes.verserPiece(tx, c1!, depot, idAlerte, { nomFichier: 'faux.pdf', observations: null }, FICHIERS.png)))
        .toBeTruthy();

      const f = await alertes.fiche(tx, lecteurDe(c1!), idAlerte);
      expect(f.alerte).toMatchObject({ statut: 'EN_ANALYSE', idAffecte: c1!.id });
      expect(f.dossier.map((x) => [x.action, x.nomDocument ?? null])).toEqual([
        ['AFFECTATION', null], ['PIECE', 'releve.pdf'],
      ]);
      expect(f.declaration).toBeNull();

      const lu = await doc.lireFichierConfidentiel(tx, c2!, depot, piece.idDocument);
      expect(lu.contenu.equals(FICHIERS.pdf)).toBe(true);
      // Hors des routes de la conformité, la pièce n'existe pas (pas d'alerte au client : tipping-off).
      expect(await code(doc.lireFichier(tx, bo!, lecteurDe(bo!), depot, piece.idDocument))).toBeTruthy();

      await alertes.decider(tx, c1!, idAlerte, 'CLASSEMENT', 'Relevé conforme, épargne justifiée');
      expect(await code(alertes.verserPiece(tx, c1!, depot, idAlerte, { nomFichier: 'tard.pdf', observations: null }, FICHIERS.pdf)))
        .toBe('ALERTE_CLOSE');
    }));

  it('déclaration : brouillon à la décision, rédaction, fiche, transmission archivée, réouverture', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [c1, c2] = await porteurs(tx, 'CONFORMITE', 2);
      const l = lecteurDe(c1!);
      const { idAlerte, idClient, numero } = await alerteSeuil(tx, bo!, new Map());

      const d = await declarations.declarer(tx, c1!, idAlerte, 'Soupçon : origine des fonds inexpliquée');
      expect(d).toMatchObject({ statut: 'DECLAREE' });
      expect(d.reference).toMatch(/^DS-\d{4}-\d{6}$/);
      expect((await alertes.fiche(tx, l, idAlerte)).declaration).toMatchObject({ id: d.idDeclaration, statut: 'BROUILLON' });

      const liste = await declarations.lister(tx, l, { page: 1, statut: 'BROUILLON', recherche: d.reference });
      expect(liste.lignes.map((x) => x.id)).toEqual([d.idDeclaration]);
      const f0 = await declarations.fiche(tx, l, d.idDeclaration);
      expect(f0.declaration).toMatchObject({ statut: 'BROUILLON', autorite: 'ANIF', idClient, expose: 'Soupçon : origine des fonds inexpliquée' });
      expect(f0.operations.map((o) => o.numero)).toContain(numero);

      expect(await code(declarations.transmettre(tx, c1!, l, depot, d.idDeclaration, '2026-12-01'))).toBe('EXPOSE_INSUFFISANT');
      await declarations.rediger(tx, c2!, l, d.idDeclaration, EXPOSE);
      const projet = await declarations.apercu(tx, l, d.idDeclaration);
      expect(projet.nom).toBe(`${d.reference}_projet.pdf`);
      expect(projet.contenu.subarray(0, 5).toString()).toBe('%PDF-');
      expect(await code(declarations.transmettre(tx, c1!, l, depot, d.idDeclaration, '2999-01-01'))).toBe('DATE_FUTURE');

      const t = await declarations.transmettre(tx, c1!, l, depot, d.idDeclaration, '2026-12-01');
      expect(t).toMatchObject({ statut: 'TRANSMISE' });
      const archive = await doc.lireFichierConfidentiel(tx, c2!, depot, t.idDocument);
      expect(archive.nom).toBe(`${d.reference}.pdf`);
      expect(await code(declarations.rediger(tx, c1!, l, d.idDeclaration, `${EXPOSE} Complément.`))).toBe('DECLARATION_FIGEE');
      expect(await code(declarations.annuler(tx, c1!, l, d.idDeclaration, 'Erreur de saisie du dossier'))).toBe('DECLARATION_FIGEE');

      const accuse = await declarations.verserPiece(tx, c2!, l, depot, d.idDeclaration, { nomFichier: 'accuse-anif.pdf', observations: 'Accusé de réception' }, FICHIERS.pdf);
      const f = await declarations.fiche(tx, l, d.idDeclaration);
      expect(f.declaration).toMatchObject({ statut: 'TRANSMISE', dateDeclaration: '2026-12-01', idDocument: t.idDocument });
      expect(f.pieces.map((p) => p.id)).toEqual([t.idDocument, accuse.id]);
      const dossier = (await alertes.fiche(tx, l, idAlerte)).dossier;
      expect(dossier.at(-1)).toMatchObject({ action: 'PIECE', idDocument: t.idDocument, nomDocument: `${d.reference}.pdf` });

      // La réouverture laisse la déclaration transmise ; une seconde déclaration sur la même alerte est refusée.
      expect(await declarations.rouvrirAlerte(tx, c1!, idAlerte, 'Nouvel apport du même client signalé')).toMatchObject({ statut: 'EN_ANALYSE' });
      expect((await declarationDe(tx, idAlerte)).map((x) => x.statut)).toEqual(['TRANSMISE']);
      expect(await code(declarations.declarer(tx, c1!, idAlerte, 'Nouvelle déclaration du même fait'))).toBe('DECLARATION_EXISTANTE');
      expect((await alertes.fiche(tx, l, idAlerte)).alerte.statut).toBe('EN_ANALYSE');
    }));

  it('annulation d’un brouillon et réouverture : l’alerte repart en analyse, le brouillon est annulé', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [c1] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(c1!);
      const { idAlerte } = await alerteSeuil(tx, bo!, new Map());

      const d1 = await declarations.declarer(tx, c1!, idAlerte, 'Soupçon à confirmer par pièces');
      expect(await declarations.annuler(tx, c1!, l, d1.idDeclaration, 'Pièces reçues entre-temps')).toMatchObject({ statut: 'ANNULEE' });
      expect((await alertes.fiche(tx, l, idAlerte)).alerte.statut).toBe('EN_ANALYSE');
      expect(await code(declarations.verserPiece(tx, c1!, l, depot, d1.idDeclaration, { nomFichier: 'x.pdf', observations: null }, FICHIERS.pdf)))
        .toBe('DECLARATION_FIGEE');

      const d2 = await declarations.declarer(tx, c1!, idAlerte, 'Pièces non probantes après examen');
      expect(d2.reference).not.toBe(d1.reference);
      await declarations.rouvrirAlerte(tx, c1!, idAlerte, 'Le client a rappelé avec un justificatif');
      expect((await declarationDe(tx, idAlerte)).map((x) => x.statut)).toEqual(['ANNULEE', 'ANNULEE']);
      expect((await declarations.fiche(tx, l, d2.idDeclaration)).declaration.expose).toContain('[Annulée] Alerte rouverte');

      const avant = await declarations.compteurs(tx);
      expect(avant.ANNULEE).toBeGreaterThanOrEqual(2);
    }));
});
