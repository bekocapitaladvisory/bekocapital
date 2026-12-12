import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { documentCompte } from '../../src/editions/documentsCompte.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

async function erreur(promesse: Promise<unknown>) {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return null;
}

/** Compte dont aucun document n'a encore été tiré : les numéros d'exemplaire attendus partent de 1. */
async function compte(tx: sql.Transaction, condition: string) {
  const r = await requete(tx).query(`
    SELECT TOP 1 CAST(ct.id AS INT) AS id, ct.numero FROM tenue.compte_titre ct
    WHERE ct.compte_sensible = 0 AND ct.id_client IS NOT NULL AND ${condition}
      AND NOT EXISTS (SELECT 1 FROM securite.evenement_audit e
                      WHERE e.entite = N'tenue.compte_titre' AND e.id_entite = ct.id AND e.action LIKE N'%_EDITE%')
    ORDER BY ct.id`);
  if (!r.recordset.length) throw new Error(`Aucun compte pour l’essai (${condition}).`);
  return r.recordset[0] as { id: number; numero: string };
}

describe.skipIf(!baseDisponible)('vague C — documents édités du compte (EXF-135)', () => {
  afterAll(() => fermerPool());

  it('avis et convention : titulaire, barème résolu, tirages original puis duplicata', () =>
    dansTransactionAnnulee(async (tx) => {
      const id = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const l: Lecteur = { idUtilisateur: id, voitSensibles: false };
      const c = await compte(tx, `ct.statut = N'OPERATIONNEL'
        AND EXISTS (SELECT 1 FROM tenue.position p WHERE p.id_compte_titre = ct.id AND p.quantite <> 0)`);

      const avis = await documentCompte(tx, null, l, c.id, 'AVIS_OUVERTURE');
      expect(avis).toMatchObject({ modele: 'AVIS_OUVERTURE', exemplaire: 1, duplicata: false, reference: `AVO-${c.numero}-01` });
      expect(avis.compte.numero).toBe(c.numero);
      expect(avis.titulaire.nom).toBeTruthy();
      expect(avis.positions.length).toBeGreaterThan(0);

      // Un taux propre au compte l'emporte sur ceux du groupe et du standard.
      const courtage = avis.tarifs.find((t) => t.code === 'COM_COURTAGE_ACTION');
      expect(courtage).toBeDefined();
      await requete(tx).input('c', sql.BigInt, c.id).query(`
        INSERT INTO referentiel.bareme_frais (niveau, id_compte_titre, id_type_commission, taux, date_debut, statut, cree_par)
        SELECT N'COMPTE', @c, tc.id, 0.25, DATEADD(DAY, -1, CAST(GETDATE() AS DATE)), N'ACTIF', N'essai'
        FROM referentiel.type_commission tc WHERE tc.code = N'COM_COURTAGE_ACTION'`);
      const negocie = (await documentCompte(tx, null, l, c.id, 'CONVENTION_COMPTE')).tarifs.find((t) => t.code === 'COM_COURTAGE_ACTION');
      expect(negocie).toMatchObject({ niveau: 'COMPTE', tranches: [{ taux: 0.25 }] });

      // L'aperçu ne compte pas ; le tirage s'inscrit à l'historique du compte.
      await documentCompte(tx, { id, login: 'essai' }, l, c.id, 'CONVENTION_COMPTE');
      const second = await documentCompte(tx, null, l, c.id, 'CONVENTION_COMPTE');
      expect(second).toMatchObject({ exemplaire: 2, duplicata: true, reference: `CCT-${c.numero}-02` });
      expect((await documentCompte(tx, null, l, c.id, 'AVIS_OUVERTURE')).exemplaire).toBe(1);
      const trace = await requete(tx).input('c', sql.BigInt, c.id).query(`
        SELECT action, JSON_VALUE(detail, '$.exemplaire') AS exemplaire FROM securite.evenement_audit
        WHERE entite = N'tenue.compte_titre' AND id_entite = @c AND action = N'CONVENTION_COMPTE_EDITEE'`);
      expect(trace.recordset).toEqual([{ action: 'CONVENTION_COMPTE_EDITEE', exemplaire: '1' }]);
    }));

  it('convention de mandat réservée aux comptes gérés sous mandat ; attestation refusée sur compte clôturé', () =>
    dansTransactionAnnulee(async (tx) => {
      const id = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const l: Lecteur = { idUtilisateur: id, voitSensibles: false };
      const libre = await compte(tx, `ct.statut = N'OPERATIONNEL' AND ct.mode_gestion = N'GESTION_LIBRE'`);
      expect(await erreur(documentCompte(tx, null, l, libre.id, 'CONVENTION_MANDAT'))).toBe('MANDAT_SANS_OBJET');

      const gere = await compte(tx, `ct.statut = N'OPERATIONNEL' AND ct.mode_gestion IN (N'GESTION_SOUS_MANDAT', N'GESTION_PRIVEE')`);
      const mandat = await documentCompte(tx, null, l, gere.id, 'CONVENTION_MANDAT');
      expect(mandat.reference).toBe(`CMG-${gere.numero}-01`);

      const clos = await compte(tx, `ct.statut = N'CLOTURE'`);
      expect(await erreur(documentCompte(tx, null, l, clos.id, 'ATTESTATION_COMPTE'))).toBe('COMPTE_CLOTURE');
      expect((await documentCompte(tx, null, l, clos.id, 'CONVENTION_COMPTE')).compte.statut).toBe('CLOTURE');

      // Compte sensible : invisible sans le droit de voir les comptes sensibles.
      const sensible = await requete(tx).query(`SELECT TOP 1 CAST(id AS INT) AS id FROM tenue.compte_titre WHERE compte_sensible = 1`);
      if (sensible.recordset.length) {
        expect(await erreur(documentCompte(tx, null, l, sensible.recordset[0]!.id, 'AVIS_OUVERTURE'))).toBe('COMPTE_INCONNU');
      }
    }));
});
