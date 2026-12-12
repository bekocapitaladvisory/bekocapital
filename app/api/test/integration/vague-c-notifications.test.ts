import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as notifications from '../../src/noyau/notifications.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, compteProvisionne, deuxNiveaux, lecteurDe, porteurs, saisie } from './operations.js';

/** Notifications de l'objet pour cet utilisateur, de la plus ancienne à la plus récente. */
async function boite(tx: sql.Transaction, a: Auteur, idOperation: number) {
  const r = await requete(tx).input('u', sql.BigInt, a.id).input('id', sql.BigInt, idOperation).query(`
    SELECT nature, titre, message, lue, CAST(CASE WHEN traitee_le IS NULL THEN 0 ELSE 1 END AS BIT) AS traitee
    FROM securite.notification WHERE id_utilisateur = @u AND type_entite = N'MOUVEMENT_ESPECES' AND id_entite = @id ORDER BY id`);
  return r.recordset as { nature: string; titre: string; message: string | null; lue: boolean; traitee: boolean }[];
}

describe.skipIf(!baseDisponible)('vague C — notifications internes (EXF-310)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('circuit à deux niveaux : chaque niveau est annoncé à son rôle, puis l’auteur apprend l’issue', () =>
    dansTransactionAnnulee(async (tx) => {
      await deuxNiveaux(tx);
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);

      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 150_000), null);
      expect(await boite(tx, bo1!, op.id)).toEqual([]);
      expect(await boite(tx, mo!, op.id)).toEqual([]);
      const [annonce] = await boite(tx, bo2!, op.id);
      expect(annonce).toMatchObject({ nature: 'A_TRAITER', traitee: false });
      expect(annonce!.titre).toMatch(new RegExp(`^À valider : .+ ${op.numero}$`));
      expect(annonce!.message).toMatch(/150\s000 FCFA · niveau 1 sur 2/);

      const avant = await notifications.compteurs(tx, bo2!.id!);
      expect(avant.aTraiter).toBeGreaterThanOrEqual(1);
      const etat = await notifications.etat(tx, bo2!.id!, avant.dernier - 1);
      expect(etat.nouvelles.map((n) => n.idObjet)).toContain(op.id);

      await mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op.id);
      expect(await boite(tx, bo2!, op.id)).toMatchObject([{ nature: 'A_TRAITER', traitee: true }]);
      expect(await boite(tx, mo!, op.id)).toMatchObject([{ nature: 'A_TRAITER', traitee: false }]);
      expect((await boite(tx, mo!, op.id))[0]!.message).toMatch(/niveau 2 sur 2/);
      expect((await notifications.compteurs(tx, bo2!.id!)).aTraiter).toBe(avant.aTraiter - 1);

      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
      expect(await boite(tx, mo!, op.id)).toMatchObject([{ traitee: true }]);
      const issue = await boite(tx, bo1!, op.id);
      expect(issue).toMatchObject([{ nature: 'INFORMATION', lue: false }]);
      expect(issue[0]!.titre).toMatch(/^Validé : /);
    }));

  it('rejet : l’auteur reçoit le motif ; chacun ne lit et ne marque que ses notifications', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 50_000);

      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'RTL', 20_000), null);
      await mvt.rejeterMouvement(tx, mo!, lecteurDe(mo!), op.id, 'Signature du client absente.');
      expect(await boite(tx, mo!, op.id)).toMatchObject([{ traitee: true }]);
      const [rejet] = await boite(tx, bo1!, op.id);
      expect(rejet).toMatchObject({ nature: 'INFORMATION' });
      expect(rejet!.message).toMatch(/Signature du client absente/);

      const liste = await notifications.lister(tx, bo1!.id!, { nonLues: true });
      const n = liste.lignes.find((x) => x.idObjet === op.id)!;
      expect(n).toMatchObject({ objet: 'MOUVEMENT_ESPECES', lue: false });
      expect(await code(notifications.marquerLue(tx, bo2!.id!, n.id))).toBe('NOTIFICATION_INCONNUE');
      await notifications.marquerLue(tx, bo1!.id!, n.id);
      expect((await notifications.lister(tx, bo1!.id!, { nonLues: true })).lignes.some((x) => x.id === n.id)).toBe(false);

      // Une correction relance le circuit : l'annonce repart vers le rôle du premier niveau.
      await mvt.corrigerMouvement(tx, bo1!, lecteurDe(bo1!), op.id, saisie(c.idCompteTitre, 'RTL', 15_000));
      expect((await boite(tx, mo!, op.id)).at(-1)).toMatchObject({ nature: 'A_TRAITER', traitee: false });
      await mvt.annulerMouvement(tx, bo1!, lecteurDe(bo1!), op.id, 'Le client renonce au retrait.');
      expect((await boite(tx, mo!, op.id)).every((x) => x.traitee)).toBe(true);
    }));

  it('une annonce ne va qu’aux porteurs du rôle qui voient le compte (agence, compte sensible)', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [moAgence, moLibre] = await porteurs(tx, 'MIDDLE_OFFICE', 2);
      const c = await compteProvisionne(tx, 0);
      // Le compte est rattaché à une agence ; le premier valideur n'a que l'autre agence dans son périmètre.
      await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('u', sql.BigInt, moAgence!.id).query(`
        INSERT INTO referentiel.agence (code, libelle, cree_par) VALUES (N'ESSAI-A', N'Agence A', N'essai');
        DECLARE @a BIGINT = SCOPE_IDENTITY();
        INSERT INTO referentiel.agence (code, libelle, cree_par) VALUES (N'ESSAI-B', N'Agence B', N'essai');
        DECLARE @b BIGINT = SCOPE_IDENTITY();
        UPDATE tenue.compte_titre SET id_agence = @a WHERE id = @ct;
        INSERT INTO securite.utilisateur_perimetre (id_utilisateur, type_perimetre, id_perimetre, cree_par)
        VALUES (@u, N'AGENCE', @b, N'essai');`);
      const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'APL', 10_000), null);
      expect(await boite(tx, moAgence!, op.id)).toEqual([]);
      expect(await boite(tx, moLibre!, op.id)).toHaveLength(1);
    }));
});
