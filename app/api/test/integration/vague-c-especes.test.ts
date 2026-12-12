import { afterAll, describe, expect, it } from 'vitest';
import * as banques from '../../src/compta/banques.js';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import { enteteEdition, logoEtablissement } from '../../src/editions/entete.js';
import { recalculerSoldeEspeces } from '../../src/tenue/caches.js';
import * as editions from '../../src/tenue/editionsEspeces.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { validerRegularisationManuelle } from '../../src/tenue/regularisation.js';
import * as suspens from '../../src/tenue/suspens.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, compteProvisionne, deuxNiveaux, lecteurDe, porteurs, saisie } from './operations.js';

async function soldes(tx: sql.Transaction, idCompteEspeces: number) {
  const r = await requete(tx).input('ce', sql.BigInt, idCompteEspeces).query(`
    SELECT solde, montant_disponible AS disponible, montant_bloque AS bloque,
           (SELECT ISNULL(SUM(CASE sens WHEN N'CREDIT' THEN montant ELSE -montant END), 0)
            FROM tenue.mouvement_especes WHERE id_compte_especes = @ce) AS sommeMouvements
    FROM tenue.solde_especes WHERE id_compte_especes = @ce`);
  const s = r.recordset[0]!;
  return { solde: Number(s.solde), disponible: Number(s.disponible), bloque: Number(s.bloque), sommeMouvements: Number(s.sommeMouvements) };
}

describe.skipIf(!baseDisponible)('vague C — mouvements sur compte espèces', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('apport à l’ouverture : saisi par le back office, validé par le middle office (Q-19), pièce comptable', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 250_000), null);
      expect(op).toMatchObject({ statut: 'EN_ATTENTE', niveaux: 1 });
      expect((await soldes(tx, c.idCompteEspeces)).solde).toBe(c.solde);

      expect(await code(mvt.validerMouvement(tx, bo1!, lecteurDe(bo1!), op.id))).toBe('VALIDATION_INTERDITE');
      expect(await code(mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op.id))).toBe('ROLE_VALIDATEUR_REQUIS');

      const v = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
      expect(v.statut).toBe('VALIDEE');
      const apres = await soldes(tx, c.idCompteEspeces);
      expect(apres.solde).toBe(c.solde + 250_000);
      expect(apres.solde).toBe(apres.sommeMouvements);

      const fiche = await mvt.ficheMouvement(tx, lecteurDe(mo!), op.id);
      expect(fiche.etapes.map((e) => [e.role, e.statut])).toEqual([['MIDDLE_OFFICE', 'VALIDEE']]);
      expect(fiche.piece?.numero).toBe(v.piece);
      expect(fiche.piece?.lignes).toMatchObject([
        { compte: '57110000', debit: 250_000, credit: 0 },
        { compte: '47310000', debit: 0, credit: 250_000 },
      ]);
      expect(fiche.piece?.lignes[1]!.tiers).toBeTruthy();

      const controles = await requete(tx).input('op', sql.BigInt, op.id).query(`
        SELECT (SELECT COUNT(*) FROM compta.v_operation_sans_ecriture WHERE id_operation = @op) AS sansEcriture,
               (SELECT ecart FROM compta.v_ecriture_equilibre WHERE id_operation = @op) AS ecart`);
      expect(controles.recordset[0]).toMatchObject({ sansEcriture: 0 });
      expect(Number(controles.recordset[0]!.ecart)).toBe(0);
    }));

  it('retrait à deux niveaux : provision, réservation, rejet, correction, annulation, puis validation', () =>
    dansTransactionAnnulee(async (tx) => {
      await deuxNiveaux(tx);
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 100_000);
      const l1 = lecteurDe(bo1!);

      expect(await code(mvt.saisirMouvement(tx, bo1!, l1, saisie(c.idCompteTitre, 'RTL', c.disponible + 1), null)))
        .toBe('PROVISION_INSUFFISANTE');

      const op = await mvt.saisirMouvement(tx, bo1!, l1, saisie(c.idCompteTitre, 'RTL', 60_000), null);
      let s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde, bloque: c.bloque + 60_000, disponible: c.disponible - 60_000 });

      expect(await code(mvt.annulerMouvement(tx, bo1!, l1, op.id, 'x'.repeat(10)).then(() => mvt.annulerMouvement(tx, bo1!, l1, op.id, 'y'.repeat(10)))))
        .toBe('OPERATION_NON_MODIFIABLE');

      const op2 = await mvt.saisirMouvement(tx, bo1!, l1, saisie(c.idCompteTitre, 'RTL', 40_000), null);
      await mvt.rejeterMouvement(tx, bo2!, lecteurDe(bo2!), op2.id, 'Pièce justificative illisible.');
      s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ bloque: c.bloque, disponible: c.disponible });
      expect(await code(mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op2.id))).toBe('OPERATION_NON_MODIFIABLE');
      expect(await code(mvt.corrigerMouvement(tx, bo2!, lecteurDe(bo2!), op2.id, saisie(c.idCompteTitre, 'RTL', 30_000))))
        .toBe('CORRECTION_INTERDITE');

      const corrige = await mvt.corrigerMouvement(tx, bo1!, l1, op2.id, saisie(c.idCompteTitre, 'RTL', 30_000));
      expect(corrige.statut).toBe('EN_ATTENTE');
      s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ bloque: c.bloque + 30_000, disponible: c.disponible - 30_000 });

      expect(await code(mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op2.id))).toBe('ROLE_VALIDATEUR_REQUIS');
      const n1 = await mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op2.id);
      expect(n1).toMatchObject({ statut: 'EN_ATTENTE', niveau: 1, piece: null });
      expect(await code(mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op2.id))).toBe('VALIDATION_INTERDITE');
      const v = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op2.id);
      expect(v.statut).toBe('VALIDEE');
      s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde - 30_000, bloque: c.bloque, disponible: c.disponible - 30_000 });
      expect(s.solde).toBe(s.sommeMouvements);
      expect(await code(mvt.annulerMouvement(tx, bo1!, l1, op2.id, 'Annulation après validation.'))).toBe('OPERATION_VALIDEE');

      const fiche = await mvt.ficheMouvement(tx, l1, op2.id);
      expect(fiche.piece?.lignes).toMatchObject([
        { compte: '47310000', debit: 30_000, credit: 0 },
        { compte: '57110000', debit: 0, credit: 30_000 },
      ]);
      const compteurs = await mvt.compteursMouvements(tx, l1);
      expect(compteurs.ANNULEE).toBeGreaterThanOrEqual(1);
    }));

  it('forçage : réservé au droit de forcer, motivé, lève le contrôle de provision', () =>
    dansTransactionAnnulee(async (tx) => {
      await deuxNiveaux(tx);
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 10_000);
      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'RTL', 10_000), null);
      // Le disponible baisse avant la validation : la validation finale contrôle à nouveau la provision.
      await requete(tx).input('ce', sql.BigInt, c.idCompteEspeces).input('m', sql.Decimal(18, 4), c.disponible - 10_000 + 1).query(`
        INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, cree_par)
        VALUES (@ce, @m, N'Essai', N'ESSAI', N'essai')`);
      await recalculerSoldeEspeces(tx, c.idCompteEspeces);
      await mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op.id);
      expect(await code(mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id))).toBe('PROVISION_INSUFFISANTE');

      expect(await code(mvt.forcerMouvement(tx, bo1!, lecteurDe(bo1!), op.id, 'Accord de la direction.'))).toBe('FORCAGE_INTERDIT');
      await mvt.forcerMouvement(tx, bo2!, lecteurDe(bo2!), op.id, 'Accord de la direction du 29/11.');
      expect((await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id)).statut).toBe('VALIDEE');
      const fiche = await mvt.ficheMouvement(tx, lecteurDe(mo!), op.id);
      expect(fiche.forcage?.motif).toBe('Accord de la direction du 29/11.');
    }));

  it('règle de validation à trois niveaux : le dernier revient au profil de la règle', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      await requete(tx).query(`
        INSERT INTO securite.politique_validation (id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, cree_par)
        SELECT t.id, 1000000, 3, p.id, '2026-01-01', N'essai'
        FROM referentiel.type_operation t, securite.profil p WHERE t.code = N'APL' AND p.code = N'DIRECTION'`);
      const petit = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 999_999), null);
      expect(petit.niveaux).toBe(1);
      expect((await mvt.ficheMouvement(tx, lecteurDe(bo1!), petit.id)).etapes.map((e) => e.role)).toEqual(['MIDDLE_OFFICE']);
      const gros = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 1_000_000), null);
      expect(gros.niveaux).toBe(3);
      const fiche = await mvt.ficheMouvement(tx, lecteurDe(bo1!), gros.id);
      expect(fiche.etapes.map((e) => e.role)).toEqual(['BACK_OFFICE', 'MIDDLE_OFFICE', 'DIRECTION']);
    }));

  it('extourne d’un retrait validé : circuit, mouvement inverse, pièce miroir, une seule extourne', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 80_000);
      const l1 = lecteurDe(bo1!);
      const rtl = await mvt.saisirMouvement(tx, bo1!, l1, saisie(c.idCompteTitre, 'RTL', 80_000), null);
      expect(await code(mvt.extournerMouvement(tx, bo1!, l1, rtl.id, 'Retrait saisi par erreur.', null))).toBe('OPERATION_NON_VALIDEE');
      const v = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), rtl.id);

      const ext = await mvt.extournerMouvement(tx, bo1!, l1, rtl.id, 'Retrait saisi par erreur.', null);
      expect(ext).toMatchObject({ statut: 'EN_ATTENTE', niveaux: 1, extourne: rtl.numero });
      expect(await code(mvt.extournerMouvement(tx, bo1!, l1, rtl.id, 'Deuxième demande.', null))).toBe('EXTOURNE_EXISTANTE');
      expect(await code(mvt.validerMouvement(tx, bo1!, l1, ext.id))).toBe('VALIDATION_INTERDITE');
      expect(await code(mvt.corrigerMouvement(tx, bo1!, l1, ext.id, saisie(c.idCompteTitre, 'RTL', 1)))).toBe('CORRECTION_INTERDITE');
      // Une extourne de retrait crédite le compte : rien n'est réservé.
      expect((await soldes(tx, c.idCompteEspeces)).bloque).toBe(c.bloque);

      const ve = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), ext.id);
      expect(ve.statut).toBe('VALIDEE');
      const s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde, disponible: c.disponible });
      expect(s.solde).toBe(s.sommeMouvements);

      const fiche = await mvt.ficheMouvement(tx, lecteurDe(mo!), ext.id);
      expect(fiche.mouvement).toMatchObject({ type: 'AND', sens: 'CREDIT', extourne: true, extourneDe: rtl.numero });
      expect(fiche.piece?.lignes).toMatchObject([
        { compte: '47310000', debit: 0, credit: 80_000 },
        { compte: '57110000', debit: 80_000, credit: 0 },
      ]);
      const lien = await requete(tx).input('p', sql.NVarChar(64), ve.piece).input('o', sql.NVarChar(64), v.piece).query(`
        SELECT CASE WHEN e.id_ecriture_contrepassee = (SELECT id FROM compta.ecriture_entete WHERE numero = @o) THEN 1 ELSE 0 END AS lie
        FROM compta.ecriture_entete e WHERE e.numero = @p`);
      expect(lien.recordset[0]!.lie).toBe(1);
      const original = await mvt.ficheMouvement(tx, l1, rtl.id);
      expect(original.mouvement).toMatchObject({ extournePar: ext.numero, extourneStatut: 'VALIDEE' });

      expect(await code(mvt.extournerMouvement(tx, bo1!, l1, rtl.id, 'Encore une demande.', null))).toBe('EXTOURNE_EXISTANTE');
      expect(await code(mvt.extournerMouvement(tx, bo1!, l1, ext.id, 'Extourne de l’extourne.', null))).toBe('EXTOURNE_INTERDITE');
      expect(await code(mvt.annulerMouvement(tx, bo1!, l1, rtl.id, 'Annulation après validation.'))).toBe('OPERATION_VALIDEE');

      const onglet = await mvt.listerMouvements(tx, l1, { onglet: 'EXTOURNE', page: 1, recherche: ext.numero });
      expect(onglet.lignes.map((x) => (x as { numero: string }).numero)).toEqual([ext.numero]);
      const validés = await mvt.listerMouvements(tx, l1, { onglet: 'VALIDEE', page: 1, recherche: ext.numero });
      expect(validés.lignes).toEqual([]);
      const controles = await requete(tx).input('op', sql.BigInt, ext.id).query(`
        SELECT (SELECT COUNT(*) FROM compta.v_operation_sans_ecriture WHERE id_operation = @op) AS sansEcriture,
               (SELECT ecart FROM compta.v_ecriture_equilibre WHERE id_operation = @op) AS ecart`);
      expect(controles.recordset[0]).toMatchObject({ sansEcriture: 0 });
      expect(Number(controles.recordset[0]!.ecart)).toBe(0);
    }));

  it('extourne d’un apport : provision contrôlée et réservée ; annulée, elle libère le mouvement', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const l1 = lecteurDe(bo1!);
      const apl = await mvt.saisirMouvement(tx, bo1!, l1, saisie(c.idCompteTitre, 'APL', 120_000), null);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), apl.id);

      // L'argent est reparti entre-temps : l'extourne débiterait au-delà du disponible.
      await requete(tx).input('ce', sql.BigInt, c.idCompteEspeces).input('m', sql.Decimal(18, 4), c.disponible + 120_000 - 1).query(`
        INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, cree_par)
        VALUES (@ce, @m, N'Essai', N'ESSAI', N'essai')`);
      await recalculerSoldeEspeces(tx, c.idCompteEspeces);
      expect(await code(mvt.extournerMouvement(tx, bo1!, l1, apl.id, 'Apport porté au mauvais compte.', null))).toBe('PROVISION_INSUFFISANTE');
      await requete(tx).input('ce', sql.BigInt, c.idCompteEspeces).query(`
        UPDATE tenue.blocage_especes SET actif = 0 WHERE id_compte_especes = @ce AND type_origine = N'ESSAI'`);
      await recalculerSoldeEspeces(tx, c.idCompteEspeces);

      const ext = await mvt.extournerMouvement(tx, bo1!, l1, apl.id, 'Apport porté au mauvais compte.', null);
      let s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde + 120_000, bloque: c.bloque + 120_000, disponible: c.disponible });

      await mvt.annulerMouvement(tx, bo1!, l1, ext.id, 'Demande faite par erreur.');
      s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ bloque: c.bloque, disponible: c.disponible + 120_000 });
      expect((await mvt.ficheMouvement(tx, l1, apl.id)).mouvement).toMatchObject({ extournePar: null });

      const ext2 = await mvt.extournerMouvement(tx, bo1!, l1, apl.id, 'Apport porté au mauvais compte.', null);
      const v = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), ext2.id);
      expect(v.statut).toBe('VALIDEE');
      s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde, bloque: c.bloque, disponible: c.disponible });
      expect((await mvt.ficheMouvement(tx, l1, ext2.id)).piece?.lignes).toMatchObject([
        { compte: '57110000', debit: 0, credit: 120_000 },
        { compte: '47310000', debit: 120_000, credit: 0 },
      ]);
    }));

  it('extourne d’un mouvement repris d’Atlantis : pièce du schéma, inversée', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(o.id AS INT) AS id, CAST(o.id_compte_especes AS INT) AS idCompteEspeces, o.montant_net AS montant,
               COALESCE(cg.numero, N'57110000') AS tresorerie
        FROM tenue.operation o
        JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
        JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
        JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes
        LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
        LEFT JOIN referentiel.societe sb ON sb.id = rg.id_societe
        LEFT JOIN compta.affectation_comptable a ON a.axe = N'BANQUE' AND a.valeur_axe = sb.code AND a.date_fin IS NULL
        LEFT JOIN compta.compte_general cg ON cg.id = a.id_compte_general
        WHERE ty.code = N'RTL' AND o.statut = N'VALIDEE' AND o.legacy_id_atlantis IS NOT NULL
          AND ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL'
          AND NOT EXISTS (SELECT 1 FROM compta.ecriture_entete e WHERE e.id_operation = o.id)
        ORDER BY o.id DESC`);
      if (!r.recordset.length) return;
      const repris = r.recordset[0] as { id: number; idCompteEspeces: number; montant: number; tresorerie: string };
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const avant = await soldes(tx, repris.idCompteEspeces);
      const ext = await mvt.extournerMouvement(tx, bo1!, lecteurDe(bo1!), repris.id, 'Correction d’une anomalie reprise.', null);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), ext.id);
      const apres = await soldes(tx, repris.idCompteEspeces);
      expect(apres.solde).toBeCloseTo(avant.solde + Number(repris.montant), 4);
      const piece = (await mvt.ficheMouvement(tx, lecteurDe(mo!), ext.id)).piece!;
      expect(piece.lignes.find((x) => x.compte === '47310000')?.credit).toBeCloseTo(Number(repris.montant), 4);
      expect(piece.lignes.find((x) => x.compte === repris.tresorerie)?.debit).toBeCloseTo(Number(repris.montant), 4);
    }));

  it('séance fermée, compte inexistant, chèque sans numéro : saisie refusée', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), { ...saisie(c.idCompteTitre, 'APL', 1000), modeReglement: 'CHQ' }, null)))
        .toBe('NUMERO_CHEQUE_MANQUANT');
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), { ...saisie(c.idCompteTitre, 'APL', 1000), modeReglement: 'VIR' }, null)))
        .toBe('BANQUE_MANQUANTE');
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(999_999_999, 'APL', 1000), null))).toBe('COMPTE_INCONNU');
      await requete(tx).query(`UPDATE tenue.seance SET statut = N'CLOTUREE' WHERE statut = N'OUVERTE'`);
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 1000), null))).toBe('SEANCE_FERMEE');
    }));

  it('virement : la banque est choisie dans la liste des sociétés, son compte 52 porte la trésorerie (Q-41)', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [cpt] = await porteurs(tx, 'COMPTABILITE', 1);
      const c = await compteProvisionne(tx, 5000);
      const banque = async (code: string) => {
        const r = await requete(tx).input('c', sql.NVarChar(32), code).query(`SELECT CAST(id AS INT) AS id FROM referentiel.societe WHERE code = @c`);
        return r.recordset[0]!.id as number;
      };
      const uba = await banque('10033');
      const afb = await banque('10005');
      const vir = (idBanque: number | null) => ({ ...saisie(c.idCompteTitre, 'RTL', 5000), modeReglement: 'VIR', idBanque });

      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), { ...saisie(c.idCompteTitre, 'APL', 1000), idBanque: uba }, null)))
        .toBe('BANQUE_SANS_OBJET');
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), vir(afb), null))).toBe('BANQUE_SANS_COMPTE_GENERAL');

      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), vir(uba), null);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
      const fiche = await mvt.ficheMouvement(tx, lecteurDe(mo!), op.id);
      expect(fiche.mouvement).toMatchObject({ banque: 'UBA' });
      expect(fiche.reglement.idBanque).toBe(uba);
      expect(fiche.piece!.journal).toBe('UBA');
      expect(fiche.piece!.lignes.find((x) => x.compte === '52115000')?.credit).toBe(5000);
      expect(fiche.piece!.lignes.find((x) => x.compte === '47310000')?.debit).toBe(5000);

      const g = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM compta.compte_general WHERE numero = N'52116000'`);
      await banques.affecterCompteBanque(tx, cpt!, afb, g.recordset[0]!.id as number);
      expect((await banques.listerBanques(tx)).find((b) => b.id === afb)).toMatchObject({ compteGeneral: '52116000' });
      expect(await code(mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), vir(afb), null))).toBe('AUCUNE_ERREUR');
    }));

  it('régularisation manuelle validée : les soldes en cache suivent les mouvements', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(rs.id AS INT) AS idSuspens
        FROM tenue.rapprochement_suspens rs
        JOIN tenue.mouvement_especes me ON me.id_operation = rs.id_operation_regularisation
        WHERE rs.statut = N'OUVERT' AND rs.origine = N'REPRISE_ATLANTIS'
        ORDER BY rs.id`);
      if (!r.recordset.length) return;
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const { operation } = await suspens.contrePasserSuspens(tx, bo1!, lecteurDe(bo1!), r.recordset[0]!.idSuspens,
        'Recette : contre-passation pour contrôler les soldes.');
      await validerRegularisationManuelle(tx, mo!, operation.id);
      const ecarts = await requete(tx).query(`
        SELECT COUNT(*) AS n FROM tenue.compte_especes ce
        JOIN tenue.solde_especes s ON s.id_compte_especes = ce.id
        WHERE s.solde <> ISNULL((SELECT SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END)
                                 FROM tenue.mouvement_especes m WHERE m.id_compte_especes = ce.id), 0)
           OR s.montant_disponible <> s.solde - s.montant_bloque`);
      expect(ecarts.recordset[0]!.n).toBe(0);
    }));

  const frais = (idCompteTitre: number, type: string, montant: number): mvt.SaisieMouvement => ({
    type, idCompteTitre, montant, modeReglement: 'PRE', numeroCheque: null, idBanque: null,
    origineFonds: null, numeroPiece: 'FAC-2026-11', libelle: `Recette ${type}`, dateValeur: '2026-11-16',
  });

  it('autres mouvements : droits de garde prélevés, produit au résident ou non, extourne', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 50_000);
      const l1 = lecteurDe(bo1!);

      const options = await mvt.optionsSaisie(tx);
      expect(options.types.find((t) => t.code === 'PCC')).toMatchObject({ famille: 'FRAIS', sens: 'DEBIT', schema: true });
      expect(options.types.some((t) => t.code.endsWith('_EXT'))).toBe(false);

      expect(await code(mvt.saisirMouvement(tx, bo1!, l1, { ...frais(c.idCompteTitre, 'PCC', 10_000), modeReglement: 'ESP' }, null)))
        .toBe('MODE_REGLEMENT_INVALIDE');
      expect(await code(mvt.saisirMouvement(tx, bo1!, l1, { ...saisie(c.idCompteTitre, 'APL', 10_000), modeReglement: 'PRE' }, null)))
        .toBe('MODE_REGLEMENT_INVALIDE');
      expect(await code(mvt.saisirMouvement(tx, bo1!, l1, frais(c.idCompteTitre, 'ANC', 10_000), null))).toBe('TYPE_INCONNU');
      expect(await code(mvt.saisirMouvement(tx, bo1!, l1, frais(c.idCompteTitre, 'PCC', c.disponible + 1), null)))
        .toBe('PROVISION_INSUFFISANTE');

      const op = await mvt.saisirMouvement(tx, bo1!, l1, frais(c.idCompteTitre, 'PCC', 10_000), 'Motif sans objet ici.');
      expect(op).toMatchObject({ niveaux: 1, force: false });
      expect(await soldes(tx, c.idCompteEspeces)).toMatchObject({ bloque: c.bloque + 10_000 });
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
      const s = await soldes(tx, c.idCompteEspeces);
      expect(s).toMatchObject({ solde: c.solde - 10_000, bloque: c.bloque });

      const fiche = await mvt.ficheMouvement(tx, l1, op.id);
      const resident = (await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).query(`
        SELECT cl.resident FROM tenue.compte_titre ct JOIN referentiel.client cl ON cl.id = ct.id_client WHERE ct.id = @ct`))
        .recordset[0]!.resident as boolean;
      expect(fiche.piece?.journal).toBe('OD');
      expect(fiche.piece?.lignes).toMatchObject([
        { compte: '47310000', debit: 10_000, credit: 0 },
        { compte: resident === false ? '70620030' : '70610030', debit: 0, credit: 10_000, tiers: null },
      ]);
      expect(fiche.piece?.lignes[0]!.tiers).toBeTruthy();

      const ext = await mvt.extournerMouvement(tx, bo1!, l1, op.id, 'Droits de garde prélevés deux fois.', null);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), ext.id);
      expect((await soldes(tx, c.idCompteEspeces)).solde).toBe(c.solde);
      const fe = await mvt.ficheMouvement(tx, l1, ext.id);
      expect(fe.mouvement).toMatchObject({ type: 'AND', sens: 'CREDIT', typeOrigineLibelle: 'Paiement Commission Conservation' });
      expect(fe.piece?.lignes.map((x) => [x.compte, x.debit, x.credit])).toEqual(
        fiche.piece!.lignes.map((x) => [x.compte, x.credit, x.debit]));

      const autres = await mvt.listerMouvements(tx, l1, { onglet: 'EXTOURNE', categorie: 'AUTRES', page: 1 });
      expect(autres.lignes.some((x) => (x as { id: number }).id === ext.id)).toBe(true);
      const apports = await mvt.listerMouvements(tx, l1, { onglet: 'EXTOURNE', categorie: 'RTL', page: 1 });
      expect(apports.lignes.some((x) => (x as { id: number }).id === ext.id)).toBe(false);
    }));

  it('autres mouvements par lot : une ligne refusée désigne sa place ; sans schéma, ni saisie ni validation', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 30_000);
      const l1 = lecteurDe(bo1!);

      // Tous les frais proposés à la saisie ont un schéma (74) : celui des frais de tenue de compte est arrêté ici.
      const sansSchema = 'FTC';
      await requete(tx).query(`UPDATE compta.schema_comptable SET date_fin = '2026-01-01' WHERE code = N'SC_FTC'`);
      const { mouvements } = await mvt.saisirLot(tx, bo1!, l1, [
        frais(c.idCompteTitre, 'PCC', 5_000), frais(c.idCompteTitre, 'PCC', 7_000),
      ], null);
      expect(mouvements).toHaveLength(2);
      expect(await soldes(tx, c.idCompteEspeces)).toMatchObject({ bloque: c.bloque + 12_000 });
      expect((await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), mouvements[0]!.id)).statut).toBe('VALIDEE');
      const enAttente = await mvt.listerMouvements(tx, l1, { onglet: 'EN_ATTENTE', categorie: 'AUTRES', page: 1 });
      expect(enAttente.lignes.map((x) => (x as { id: number }).id)).toContain(mouvements[1]!.id);

      // Un schéma retiré après la saisie : la validation est refusée à son tour.
      await requete(tx).query(`UPDATE compta.schema_comptable SET date_fin = '2026-01-01' WHERE code = N'SC_PCC'`);
      expect(await code(mvt.validerMouvement(tx, mo!, lecteurDe(mo!), mouvements[1]!.id))).toBe('SCHEMA_COMPTABLE_ABSENT');
      await requete(tx).query(`UPDATE compta.schema_comptable SET date_fin = NULL WHERE code = N'SC_PCC'`);

      // La route passe le lot dans sa propre transaction : les lignes déjà saisies y sont annulées avec lui.
      for (const [type, attendu] of [['INCONNU', 'TYPE_INCONNU'], [sansSchema, 'SCHEMA_COMPTABLE_ABSENT']] as const) {
        const erreur = await mvt.saisirLot(tx, bo1!, l1, [frais(c.idCompteTitre, 'PCC', 1_000), frais(c.idCompteTitre, type, 1_000)], null)
          .then(() => null, (e: ErreurMetier) => e);
        expect(erreur).toMatchObject({ code: attendu });
        expect(erreur?.message).toMatch(/^Ligne 2 : /);
      }
    }));

  it('revenu versé au client (intérêts) : crédit au compte, trésorerie au débit', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), { ...saisie(c.idCompteTitre, 'APL', 80_000), type: 'PIN' }, null);
      expect((await soldes(tx, c.idCompteEspeces)).bloque).toBe(c.bloque);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
      expect((await soldes(tx, c.idCompteEspeces)).solde).toBe(c.solde + 80_000);
      expect((await mvt.ficheMouvement(tx, lecteurDe(mo!), op.id)).piece?.lignes).toMatchObject([
        { compte: '57110000', debit: 80_000 },
        { compte: '47310000', credit: 80_000 },
      ]);
    }));

  it('chaque type proposé à la saisie a un schéma et produit sa pièce (etl/74, Q-89)', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 100_000);
      const types = (await mvt.optionsSaisie(tx)).types;
      expect(types.filter((t) => t.genereEcriture && !t.schema).map((t) => t.code)).toEqual([]);

      const attendus: [string, string, string][] = [
        ['CLO', '47310000', '70610010'], ['FTC', '47310000', '70610010'], ['OVC', '47310000', '70610010'],
        ['REL', '47310000', '70610010'], ['SUS', '47310000', '70610010'], ['MOB', '47310000', '70610010'],
        ['WEB', '47310000', '70610010'], ['FGM', '47310000', '70610010'], ['COM_COURTAGE_SGI', '47310000', '70610020'],
        ['TIM', '47310000', '44780000'], ['COM_RETRO', '63221000', '47310000'], ['CSG', '63220000', '47310000'],
        ['AIB_01', '44929000', '47310000'], ['AIB_03', '44929000', '47310000'], ['AGT', '57110000', '47310000'],
      ];
      for (const [type, debit, credit] of attendus) {
        const s = type === 'AGT' ? { ...saisie(c.idCompteTitre, 'APL', 1_000), type } : frais(c.idCompteTitre, type, 1_000);
        const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), s, 'Essai du schéma.');
        await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);
        const lignes = (await mvt.ficheMouvement(tx, lecteurDe(mo!), op.id)).piece?.lignes;
        expect([type, lignes]).toMatchObject([type, [{ compte: debit, debit: 1_000 }, { compte: credit, credit: 1_000 }]]);
        expect(lignes!.find((l) => l.compte === '47310000')!.tiers).toBeTruthy();
      }
    }));

  it('éditions : journal et situation des versements et retraits, mouvements validés seuls, extourne déduite', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = lecteurDe(mo!);
      const jourSeance = (await mvt.optionsSaisie(tx)).seance!.dateSeance;
      const p = { du: jourSeance, au: jourSeance };
      const journalAvant = await editions.journalMouvements(tx, l, p);
      const situationAvant = await editions.situationVersementsRetraits(tx, l, p, 'DETAIL');

      const c = await compteProvisionne(tx, 80_000);
      const apl = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 250_000), null);
      const rtl = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'RTL', 80_000), null);
      const enAttente = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 1_000), null);
      await mvt.validerMouvement(tx, mo!, l, apl.id);
      await mvt.validerMouvement(tx, mo!, l, rtl.id);
      const ext = await mvt.extournerMouvement(tx, bo1!, lecteurDe(bo1!), rtl.id, 'Retrait saisi par erreur.', null);
      await mvt.validerMouvement(tx, mo!, l, ext.id);

      const journal = await editions.journalMouvements(tx, l, p);
      expect(journal.totaux.nombre).toBe(journalAvant.totaux.nombre + 3);
      expect(journal.totaux.credit).toBe(journalAvant.totaux.credit + 250_000 + 80_000);
      expect(journal.totaux.debit).toBe(journalAvant.totaux.debit + 80_000);
      const numeros = journal.lignes.map((x) => x.numero);
      expect(numeros).not.toContain(enAttente.numero);
      expect(journal.lignes.find((x) => x.numero === apl.numero)).toMatchObject({ journal: 'CAI', sens: 'CREDIT', montant: 250_000 });
      expect(journal.lignes.find((x) => x.numero === ext.numero)).toMatchObject({ extourne: true, extourneDe: rtl.numero });
      expect(journal.lignes.find((x) => x.numero === apl.numero)!.pieceComptable).toMatch(/^ECR-/);
      const retraits = await editions.journalMouvements(tx, l, { ...p, categorie: 'RTL' });
      expect(retraits.lignes.map((x) => x.numero)).toEqual(expect.arrayContaining([rtl.numero, ext.numero]));
      expect(retraits.lignes.map((x) => x.numero)).not.toContain(apl.numero);
      const csv = editions.journalEnCsv(journal);
      expect(csv.split('\r\n')[0]).toContain('Date opération;Date valeur;Numéro');
      expect(csv).toContain(apl.numero);

      const situation = await editions.situationVersementsRetraits(tx, l, p, 'DETAIL');
      if (situation.vue !== 'DETAIL' || situationAvant.vue !== 'DETAIL') throw new Error('vue');
      expect(situation.totaux.versements).toBe(situationAvant.totaux.versements + 250_000);
      expect(situation.totaux.retraits).toBe(situationAvant.totaux.retraits);
      expect(situation.retraits.find((x) => x.numero === ext.numero)).toMatchObject({ categorie: 'RTL', montantSigne: -80_000 });
      const parCompte = await editions.situationVersementsRetraits(tx, l, p, 'COMPTE');
      if (parCompte.vue !== 'COMPTE') throw new Error('vue');
      expect(parCompte.totaux).toEqual(situation.totaux);
      const numeroCompte = journal.lignes.find((x) => x.numero === apl.numero)!.compte;
      expect(parCompte.comptes.find((x) => x.compte === numeroCompte)).toMatchObject({ retraits: 0 });
    }));

  it('reçu de caisse : mouvement validé seul, montant en lettres, duplicata tracé à l’historique', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 250_000), null);
      expect(await code(editions.recuMouvement(tx, bo1!, lecteurDe(bo1!), op.id))).toBe('RECU_IMPOSSIBLE');
      const v = await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id);

      expect(await editions.recuMouvement(tx, null, lecteurDe(bo1!), op.id)).toMatchObject({ exemplaire: 1, duplicata: false });
      const recu = await editions.recuMouvement(tx, bo1!, lecteurDe(bo1!), op.id);
      expect(recu).toMatchObject({
        numero: op.numero, sens: 'CREDIT', montant: 250_000, modeReglement: 'ESP', pieceComptable: v.piece,
        montantEnLettres: 'deux cent cinquante mille francs CFA', exemplaire: 1, duplicata: false,
      });
      expect(recu.validePar).toBeTruthy();
      expect(await editions.recuMouvement(tx, null, lecteurDe(bo1!), op.id)).toMatchObject({ exemplaire: 2, duplicata: true });
      expect(await editions.recuMouvement(tx, bo1!, lecteurDe(bo1!), op.id)).toMatchObject({ exemplaire: 2, duplicata: true });
      const fiche = await mvt.ficheMouvement(tx, lecteurDe(bo1!), op.id);
      expect(fiche.historique.filter((h) => h.action === 'RECU_EDITE')).toHaveLength(2);
      expect(await code(editions.recuMouvement(tx, bo1!, lecteurDe(bo1!), 2_000_000_000))).toBe('OPERATION_INCONNUE');

      const entete = await enteteEdition(tx);
      expect(entete).toMatchObject({ raisonSociale: 'BEKO CAPITAL ADVISORY SA', numeroAgrement: 'SDB-03/2021', logo: true });
      expect((await logoEtablissement(tx))?.type).toBe('image/jpeg');
    }));
});
