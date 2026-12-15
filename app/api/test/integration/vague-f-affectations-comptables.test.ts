import { afterAll, describe, expect, it } from 'vitest';
import * as affectations from '../../src/compta/affectations.js';
import * as compta from '../../src/compta/comptabilite.js';
import * as importSchemas from '../../src/compta/importSchemas.js';
import { requete, sql } from '../../src/db.js';
import { seanceOuverte } from '../../src/marche/negociation.js';
import { creerOperation } from '../../src/marche/operations.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, erreurMetier, lecteurDe, porteurs, saisie } from './operations.js';

/** Comptes de détail actifs de la classe donnée, hors ceux écartés. */
async function comptes(tx: sql.Transaction, prefixe: string, n: number, sauf: string[] = []) {
  const r = await requete(tx).input('p', sql.NVarChar(8), `${prefixe}%`).input('sauf', sql.NVarChar(sql.MAX), JSON.stringify(sauf)).query(`
    SELECT TOP (${n}) CAST(id AS INT) AS id, numero FROM compta.compte_general
    WHERE numero LIKE @p AND type_compte = N'DETAIL' AND actif = 1 AND numero NOT IN (SELECT value FROM OPENJSON(@sauf)) ORDER BY numero`);
  if (r.recordset.length < n) throw new Error(`Pas assez de comptes ${prefixe}.`);
  return r.recordset as { id: number; numero: string }[];
}

/** Compte résident d'une personne physique, en XAF. */
async function comptePP(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre FROM tenue.compte_titre ct
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers AND t.type_tiers = N'PP'
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    WHERE ct.statut = N'OPERATIONNEL' AND ISNULL(ct.compte_sensible, 0) = 0 AND ISNULL(ct.compte_personnel, 0) = 0
      AND ISNULL(cl.resident, 1) = 1
      AND NOT EXISTS (SELECT 1 FROM conformite.interdiction_operation i WHERE i.id_client = cl.id)
    ORDER BY ct.id`);
  return r.recordset[0]!.idCompteTitre as number;
}

async function validerTout(tx: sql.Transaction, idOperation: number) {
  const valideurs = new Map<string, Auteur>();
  for (let i = 0; i < 5; i++) {
    const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
      SELECT TOP (1) role_validateur AS role FROM tenue.etape_validation WHERE id_operation = @op AND statut = N'EN_ATTENTE' ORDER BY niveau`);
    const role = r.recordset[0]?.role as string | undefined;
    if (!role) return;
    if (!valideurs.has(role)) valideurs.set(role, (await porteurs(tx, role, 1))[0]!);
    await mvt.validerMouvement(tx, valideurs.get(role)!, lecteurDe(valideurs.get(role)!), idOperation);
  }
}

describe.skipIf(!baseDisponible)('vague F — affectations comptables par axe et import des schémas (EXF-251, Q-96)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('l’affectation remplace le compte du schéma sur sa composante ; la plus précise l’emporte', () =>
    dansTransactionAnnulee(async (tx) => {
      const [cpt] = await porteurs(tx, 'COMPTABILITE', 1);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const seance = await seanceOuverte(tx);
      const [a, b, c, d] = await comptes(tx, '47', 4, ['47310000']);
      await requete(tx).query(`DELETE FROM compta.affectation_comptable WHERE axe <> N'BANQUE'`);

      // Apport d'une personne physique résidente : la ligne PRINCIPAL passe au compte affecté aux PP.
      expect(await code(affectations.enregistrer(tx, cpt!, {
        axe: 'TYPE_PERSONNE', valeur: 'PP', resident: null, composante: 'PRINCIPAL', idCompteGeneral: a!.id, dateDebut: '2026-01-01',
      }))).toBe('DATE_PASSEE');
      expect(await code(affectations.enregistrer(tx, cpt!, {
        axe: 'TYPE_PERSONNE', valeur: 'XX', resident: null, composante: 'PRINCIPAL', idCompteGeneral: a!.id, dateDebut: seance.dateSeance,
      }))).toBe('VALEUR_AXE_INCONNUE');
      await affectations.enregistrer(tx, cpt!, { axe: 'TYPE_PERSONNE', valeur: 'PP', resident: null, composante: 'PRINCIPAL', idCompteGeneral: a!.id, dateDebut: seance.dateSeance });
      await affectations.enregistrer(tx, cpt!, { axe: 'TYPE_PERSONNE', valeur: 'PP', resident: false, composante: 'PRINCIPAL', idCompteGeneral: b!.id, dateDebut: seance.dateSeance });
      const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(await comptePP(tx), 'APL', 10_000), null);
      await validerTout(tx, op.id);
      const lignes = await requete(tx).input('op', sql.BigInt, op.id).query(`
        SELECT cg.numero, l.debit, l.credit FROM compta.ecriture_ligne l
        JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete JOIN compta.compte_general cg ON cg.id = l.id_compte_general
        WHERE e.id_operation = @op ORDER BY l.id`);
      expect(lignes.recordset.find((l) => Number(l.credit) === 10_000)?.numero).toBe(a!.numero);
      expect(lignes.recordset.map((l) => l.numero)).not.toContain('47310000');

      // Même clé, même jour : remplacée ; la liste n'en garde qu'une.
      await affectations.enregistrer(tx, cpt!, { axe: 'TYPE_PERSONNE', valeur: 'PP', resident: null, composante: 'PRINCIPAL', idCompteGeneral: c!.id, dateDebut: seance.dateSeance });
      const liste = await affectations.lister(tx, { historique: false, axe: 'TYPE_PERSONNE' });
      expect(liste.filter((x) => x.resident === null).map((x) => x.compte)).toEqual([c!.numero]);

      // Achat d'un titre : la société émettrice l'emporte sur le type de titre, à composante égale.
      const titre = (await requete(tx).query(`
        SELECT TOP (1) CAST(ti.id AS INT) AS id, ti.type_titre AS type, so.code AS societe FROM referentiel.titre ti
        JOIN referentiel.emetteur em ON em.id = ti.id_emetteur JOIN referentiel.societe so ON so.id = em.id_societe
        WHERE ti.type_titre IS NOT NULL ORDER BY ti.id`)).recordset[0] as { id: number; type: string; societe: string };
      await affectations.enregistrer(tx, cpt!, { axe: 'TYPE_TITRE', valeur: titre.type, resident: null, composante: 'COMMISSION', idCompteGeneral: c!.id, dateDebut: seance.dateSeance });
      const achat = await creerOperation(tx, bo!, {
        type: 'ACH', prefixe: 'ESSAI', seance, dateValeur: seance.dateSeance, libelle: 'Achat d’essai', idCompteTitre: await comptePP(tx),
        idCompteEspeces: null, idTitre: titre.id, quantite: 1, prix: 1_000, brut: 1_000, net: 1_000,
      });
      expect((await affectations.comptesAffectes(tx, achat.id, null, false, seance.dateSeance)).get('COMMISSION')).toBe(c!.id);
      await affectations.enregistrer(tx, cpt!, { axe: 'SOCIETE', valeur: titre.societe, resident: null, composante: 'COMMISSION', idCompteGeneral: d!.id, dateDebut: seance.dateSeance });
      const affectes = await affectations.comptesAffectes(tx, achat.id, null, false, seance.dateSeance);
      expect(affectes.get('COMMISSION')).toBe(d!.id);
      expect(affectes.get('PRINCIPAL')).toBe(c!.id);
      // Non-résident : l'affectation propre aux non-résidents passe avant celle de tous.
      expect((await affectations.comptesAffectes(tx, achat.id, null, true, seance.dateSeance)).get('PRINCIPAL')).toBe(b!.id);

      // Fin : le lendemain, plus d'affectation de société.
      const [societe] = await affectations.lister(tx, { historique: false, axe: 'SOCIETE' });
      expect(await code(affectations.terminer(tx, cpt!, societe!.id, '2026-01-01'))).toBe('DATE_PASSEE');
      await affectations.terminer(tx, cpt!, societe!.id, seance.dateSeance);
      const lendemain = new Date(Date.parse(`${seance.dateSeance}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      expect((await affectations.comptesAffectes(tx, achat.id, null, false, lendemain)).get('COMMISSION')).toBe(c!.id);
      expect((await affectations.valeursAxes(tx)).SOCIETE.some((v) => v.code === titre.societe)).toBe(true);
    }));

  it('import des schémas : l’export se réimporte ; un fichier fautif est refusé en entier', () =>
    dansTransactionAnnulee(async (tx) => {
      const [cpt] = await porteurs(tx, 'COMPTABILITE', 1);
      const export_ = await importSchemas.exporter(tx);
      expect(export_.startsWith(`\uFEFF${importSchemas.COLONNES.join(';')}`)).toBe(true);
      expect(export_).toMatch(/\r\nAPL;[^;]+;\d{2}\/\d{2}\/\d{4};/);

      const type = (await compta.typesSansSchema(tx)).find((t) => t.code === 'CLO') ?? (await compta.typesSansSchema(tx))[0]!;
      const [produit] = await comptes(tx, '706', 1);
      const entete = importSchemas.COLONNES.join(';');
      const fichier = (date: string, sens2 = 'CREDIT') => [
        entete,
        `${type.code};OD;${date};Frais d’essai;DEBIT;PRINCIPAL;47310000;;Client`,
        `${type.code};OD;${date};Frais d’essai;${sens2};COMMISSION;${produit!.numero};;`,
      ].join('\r\n');

      const fautif = await erreurMetier(importSchemas.importer(tx, cpt!, 'essai.csv', [
        fichier('01/12/2026'), 'INCONNU;OD;01/12/2026;X;DEBIT;PRINCIPAL;47310000;;', `${type.code};OD;02/12/2026;Autre;CREDIT;TVA;${produit!.numero};;`, `${type.code};OD;01/12/2026;Frais d’essai;CREDIT;TVA;99999999;;`,
      ].join('\r\n')));
      expect(fautif!.code).toBe('FICHIER_INVALIDE');
      expect(fautif!.message).toMatch(/Ligne 4 .*INCONNU/);
      expect(fautif!.message).toMatch(/Ligne 5 .*première ligne/);
      expect(fautif!.message).toMatch(/Ligne 6 .*99999999/);
      expect((await compta.typesSansSchema(tx)).some((t) => t.id === type.id)).toBe(true);
      expect(await code(importSchemas.importer(tx, cpt!, 'essai.csv', fichier('01/12/2026', 'DEBIT')))).toBe('FICHIER_INVALIDE');

      const r = await importSchemas.importer(tx, cpt!, 'essai.csv', fichier('01/12/2026'));
      expect(r.versions).toMatchObject([{ type: type.code, dateDebut: '2026-12-01', remplacee: false, lignes: 2 }]);
      expect((await compta.typesSansSchema(tx)).some((t) => t.id === type.id)).toBe(false);
      expect(await importSchemas.exporter(tx)).toContain(`${type.code};OD;01/12/2026;Frais d’essai;DEBIT;PRINCIPAL;47310000;;Client`);
    }));
});
