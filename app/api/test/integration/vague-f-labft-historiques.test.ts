import { afterAll, describe, expect, it } from 'vitest';
import * as historiques from '../../src/conformite/historiques.js';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as horsBourse from '../../src/marche/horsBourse.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { seance } from './fixtures-evenements.js';
import { compteStandard, grilleEnVigueur } from './marche.js';
import { lecteurDe, porteurs, saisie } from './operations.js';

const horsBourseVide = { interets: 0, dateValeur: null, idSocieteContrepartie: null, referenceDepositaire: null, tauxClient: null, tauxSdb: null, prixSdb: null };

async function titrePrive(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP (1) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND type_titre = N'ACT' AND est_cote = 0 ORDER BY code`);
  return r.recordset[0] as { id: number; code: string };
}

async function validerTout(tx: sql.Transaction, idOperation: number, valideurs: Map<string, Auteur>) {
  for (let i = 0; i < 5; i++) {
    const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
      SELECT TOP (1) role_validateur AS role FROM tenue.etape_validation WHERE id_operation = @op AND statut = N'EN_ATTENTE' ORDER BY niveau`);
    const role = r.recordset[0]?.role as string | undefined;
    if (!role) return;
    if (!valideurs.has(role)) valideurs.set(role, (await porteurs(tx, role, 1))[0]!);
    const v = valideurs.get(role)!;
    await mvt.validerMouvement(tx, v, lecteurDe(v), idOperation);
  }
}

const ids = (p: { lignes: Record<string, unknown>[] }) => p.lignes.map((x) => x.id as number);

describe.skipIf(!baseDisponible)('vague F — LAB-FT : historiques des transactions (EXF-240, EXF-241, Q-93)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('ventes en moins-value, ventes rapides et achats au-delà d’un montant', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(conf!);
      const c = await compteStandard(tx, 5_000_000, s.d, 0);
      const t = await titrePrive(tx);
      const base = { ...horsBourseVide, marche: 'TITRE_PRIVE' as const, idCompteTitre: c.idCompteTitre, idTitre: t.id };

      const achat = await horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, sens: 'ACHAT', quantite: 100, cours: 10_000 });
      await horsBourse.valider(tx, mo!, lecteurDe(mo!), achat.id);
      const perte = await horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, sens: 'VENTE', quantite: 40, cours: 8_000 });
      await horsBourse.valider(tx, mo!, lecteurDe(mo!), perte.id);
      const gain = await horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, sens: 'VENTE', quantite: 10, cours: 12_000 });
      await horsBourse.valider(tx, mo!, lecteurDe(mo!), gain.id);

      const f = { du: s.d, au: s.d, recherche: c.numero, page: 1 };
      const mv = await historiques.lister(tx, l, 'MOINS_VALUES', f);
      expect(ids(mv)).toEqual([perte.id]);
      const ligne = mv.lignes[0]!;
      expect(ligne).toMatchObject({ type: 'VTT', codeTitre: t.code, quantite: 40, prix: 8_000, cmpEstime: false });
      expect(ligne.cmp as number).toBeGreaterThanOrEqual(10_000);
      expect(ligne.resultat as number).toBeLessThanOrEqual(-80_000);
      // Seuil de moins-value au-delà de la perte : la vente disparaît.
      expect(ids(await historiques.lister(tx, l, 'MOINS_VALUES', { ...f, montant: 1_000_000 }))).toEqual([]);

      // Sans CMP sur la transaction (vente reprise) : estimé d'après les entrées valorisées.
      await requete(tx).input('op', sql.BigInt, perte.id).query(`UPDATE marche.transaction_titre SET cmp = NULL WHERE id_operation = @op`);
      const estime = (await historiques.lister(tx, l, 'MOINS_VALUES', f)).lignes[0]!;
      expect(estime).toMatchObject({ id: perte.id, cmpEstime: true, cmp: 10_000, resultat: -80_000 });

      // Les deux ventes suivent l'achat le jour même : un délai de zéro jour les retient.
      const rapides = await historiques.lister(tx, l, 'VENTES_RAPIDES', { ...f, delai: 0 });
      expect(ids(rapides).sort()).toEqual([perte.id, gain.id].sort());
      expect(rapides.lignes[0]).toMatchObject({ jours: 0, operationEntree: achat.numero });

      const achats = await historiques.lister(tx, l, 'ACHATS', { ...f, montant: 1_000_000 });
      expect(ids(achats)).toEqual([achat.id]);
      expect(ids(await historiques.lister(tx, l, 'ACHATS', { ...f, montant: 1_000_001 }))).toEqual([]);
      // Hors de la période : rien.
      expect(ids(await historiques.lister(tx, l, 'ACHATS', { ...f, du: '2020-01-01', au: '2020-12-31' }))).toEqual([]);
    }));

  it('apports au-delà d’un montant, cumuls par client, extourne écartée, export tracé', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(conf!);
      const valideurs = new Map<string, Auteur>();
      const c = await compteStandard(tx, 0, s.d, 2);

      const apport = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'APL', 777_000_000), null);
      await validerTout(tx, apport.id, valideurs);
      const retrait = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'RTL', 2_000_000), null);
      await validerTout(tx, retrait.id, valideurs);

      const f = { du: s.d, au: s.d, recherche: c.numero, page: 1 };
      expect(ids(await historiques.lister(tx, l, 'ESPECES', { ...f, montant: 700_000_000 }))).toEqual([apport.id]);
      expect(ids(await historiques.lister(tx, l, 'ESPECES', { ...f, montant: 700_000_000, sens: 'RETRAIT' }))).toEqual([]);
      const deux = await historiques.lister(tx, l, 'ESPECES', f);
      expect(deux.lignes.map((x) => x.sens)).toEqual(['APPORT', 'RETRAIT']);

      const cumuls = await historiques.lister(tx, l, 'CUMULS', { ...f, montant: 700_000_000 });
      expect(cumuls.lignes).toHaveLength(1);
      expect(cumuls.lignes[0]).toMatchObject({ nombreApports: 1, apports: 777_000_000, nombreRetraits: 1, retraits: 2_000_000, devise: 'XAF' });

      const fichier = await historiques.exporter(tx, conf!, l, 'ESPECES', { du: s.d, au: s.d, recherche: c.numero });
      expect(fichier.nom).toBe(`labft_apports_retraits_${s.d}_${s.d}.csv`);
      expect(fichier.contenu).toContain('777000000');
      const trace = await requete(tx).input('u', sql.BigInt, conf!.id).query(`
        SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE id_utilisateur = @u AND action = N'HISTORIQUE_LABFT_EXPORTE'`);
      expect(Number(trace.recordset[0]!.n)).toBe(1);

      // Extourné, le retrait ne compte plus, ni l'extourne elle-même.
      const ext = await mvt.extournerMouvement(tx, bo!, lecteurDe(bo!), retrait.id, 'Retrait saisi en double par erreur.', null);
      await validerTout(tx, ext.id, valideurs);
      expect(ids(await historiques.lister(tx, l, 'ESPECES', f))).toEqual([apport.id]);
      expect((await historiques.lister(tx, l, 'CUMULS', f)).lignes[0]).toMatchObject({ nombreApports: 1, nombreRetraits: 0, retraits: 0 });
    }));
});
