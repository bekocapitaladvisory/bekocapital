import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import * as ovb from '../../src/tenue/ordresVirement.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.ovb`;
  const r = await requete(tx).input('login', sql.NVarChar(128), login).input('p', sql.NVarChar(32), profil).query(`
    DELETE FROM securite.utilisateur_profil WHERE id_utilisateur IN (SELECT id FROM securite.utilisateur WHERE login = @login);
    DELETE FROM securite.utilisateur WHERE login = @login;
    DECLARE @ins TABLE (id BIGINT);
    INSERT INTO securite.utilisateur (login, nom, cree_par) OUTPUT INSERTED.id INTO @ins VALUES (@login, N'Essai', N'essai');
    INSERT INTO securite.utilisateur_profil (id_utilisateur, id_profil, date_debut, cree_par)
    SELECT i.id, p.id, CAST(GETDATE() AS DATE), N'essai' FROM @ins i CROSS JOIN securite.profil p WHERE p.code = @p;
    SELECT CAST(id AS INT) AS id FROM @ins`);
  return { id: Number(r.recordset[0]!.id), login };
}

const lecteurDe = (a: Auteur): Lecteur => ({ idUtilisateur: a.id!, voitSensibles: true });

/** Un compte bancaire de la société et un compte client provisionné muni d'un RIB, créés dans la transaction. */
async function preparer(tx: sql.Transaction, minimum: number) {
  const r = await requete(tx).input('m', sql.Decimal(18, 4), minimum).query(`
    DECLARE @banque BIGINT = (SELECT TOP 1 s.id FROM referentiel.societe s
                              JOIN referentiel.societe_role r ON r.id_societe = s.id AND r.role = N'BANQUE' ORDER BY s.id);
    DECLARE @cg BIGINT = (SELECT TOP 1 id FROM compta.compte_general WHERE numero LIKE N'52%' ORDER BY numero);
    DECLARE @cbe TABLE (id BIGINT);
    INSERT INTO referentiel.compte_bancaire_etablissement (id_societe, numero_compte, code_devise, id_compte_general, cree_par)
    OUTPUT INSERTED.id INTO @cbe VALUES (@banque, N'ESSAI-OVB-0001', N'XAF', @cg, N'essai');
    INSERT INTO compta.affectation_comptable (axe, valeur_axe, id_compte_general, date_debut, cree_par)
    SELECT N'BANQUE', s.code, @cg, '2000-01-01', N'essai' FROM referentiel.societe s
    WHERE s.id = @banque AND NOT EXISTS (SELECT 1 FROM compta.affectation_comptable a WHERE a.axe = N'BANQUE' AND a.valeur_axe = s.code);
    DECLARE @ct BIGINT = (SELECT TOP 1 ct.id FROM tenue.compte_titre ct
      JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
      JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      JOIN referentiel.client c ON c.id = ct.id_client
      WHERE ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL AND se.montant_disponible >= @m
      ORDER BY se.montant_disponible DESC);
    DECLARE @rib TABLE (id BIGINT);
    INSERT INTO tenue.compte_bancaire_client (id_compte_titre, id_societe, numero_compte, cree_par)
    OUTPUT INSERTED.id INTO @rib VALUES (@ct, @banque, N'ESSAI-RIB-0001', N'essai');
    SELECT CAST((SELECT id FROM @cbe) AS INT) AS cbe, CAST(@ct AS INT) AS ct, CAST((SELECT id FROM @rib) AS INT) AS rib,
           CAST(@cg AS INT) AS cg`);
  const x = r.recordset[0] as { cbe: number; ct: number; rib: number; cg: number | null };
  if (!x.ct || !x.cg) throw new Error('Pas de compte provisionné ou de compte général 52 pour l’essai.');
  return x;
}

async function disponible(tx: sql.Transaction, idCompteTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT se.solde, se.montant_bloque AS bloque, se.montant_disponible AS disponible
    FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ce.id_compte_titre = @ct AND ce.code_devise = N'XAF'`);
  const s = r.recordset[0]!;
  return { solde: Number(s.solde), bloque: Number(s.bloque), disponible: Number(s.disponible) };
}

describe.skipIf(!baseDisponible)('vague C — ordres de virement bancaire', () => {
  afterAll(() => fermerPool());

  it('saisie, validation par l’ordre seulement, retrait passé au compte, exécution', () =>
    dansTransactionAnnulee(async (tx) => {
      const { cbe, ct, rib } = await preparer(tx, 50_000);
      const opt = await ovb.optionsSaisie(tx);
      expect(opt.seance).not.toBeNull();
      expect(opt.comptesBancaires.some((b) => b.id === cbe)).toBe(true);
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const montant = 20_000;
      const avant = await disponible(tx, ct);

      const { id, numero } = await ovb.saisirOrdre(tx, bo, lecteurDe(bo), {
        idCompteBancaireEtablissement: cbe, libelle: 'Paiement dividendes essai', dateValeur: opt.seance!.dateSeance,
        periodeDebut: null, periodeFin: null, lignes: [{ idCompteTitre: ct, idCompteBancaireClient: rib, montant }],
      });
      expect(numero).toMatch(/OVB/);
      const fiche = await ovb.ficheOrdre(tx, lecteurDe(mo), id);
      expect(fiche.ordre.statut).toBe('EN_ATTENTE');
      expect(fiche.lignes).toHaveLength(1);
      expect(fiche.lignes[0]!.rib).toBe('ESSAI-RIB-0001');
      expect(fiche.validation.possible).not.toBeNull();
      expect((await disponible(tx, ct)).bloque).toBe(avant.bloque + montant);

      const idRetrait = fiche.lignes[0]!.idOperation;
      await expect(mvt.validerMouvement(tx, mo, lecteurDe(mo), idRetrait)).rejects.toMatchObject({ code: 'RETRAIT_D_UN_ORDRE' });
      await expect(ovb.validerOrdre(tx, bo, lecteurDe(bo), id)).rejects.toMatchObject({ code: 'VALIDATION_INTERDITE' });

      const v = await ovb.validerOrdre(tx, mo, lecteurDe(mo), id);
      expect(v.statut).toBe('VALIDEE');
      const apres = await ovb.ficheOrdre(tx, lecteurDe(bo), id);
      expect(apres.lignes[0]!.statut).toBe('VALIDEE');
      expect(apres.lignes[0]!.piece).toBeTruthy();
      expect(apres.ordre.joursAttente).toBe(0);
      const s = await disponible(tx, ct);
      expect(s.solde).toBe(avant.solde - montant);
      expect(s.bloque).toBe(avant.bloque);

      const m = await mvt.ficheMouvement(tx, lecteurDe(bo), idRetrait);
      expect(m.ordreVirement?.numero).toBe(numero);
      expect(m.piece?.lignes.some((x) => String(x.compte).startsWith('52') && x.credit === montant)).toBe(true);

      await ovb.editerOrdre(tx, bo, lecteurDe(bo), id);
      const e = await ovb.executerOrdre(tx, bo, lecteurDe(bo), id, { dateExecution: opt.seance!.dateSeance, reference: 'REF-BANQUE' });
      expect(e.statut).toBe('EXECUTEE');
    }));

  it('rejet libère les réservations, puis annulation par l’auteur', () =>
    dansTransactionAnnulee(async (tx) => {
      const { cbe, ct, rib } = await preparer(tx, 50_000);
      const opt = await ovb.optionsSaisie(tx);
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const avant = await disponible(tx, ct);
      const { id } = await ovb.saisirOrdre(tx, bo, lecteurDe(bo), {
        idCompteBancaireEtablissement: cbe, libelle: 'Ordre à rejeter', dateValeur: opt.seance!.dateSeance,
        periodeDebut: '2026-01-01', periodeFin: '2026-06-30',
        lignes: [{ idCompteTitre: ct, idCompteBancaireClient: rib, montant: 10_000 }, { idCompteTitre: ct, idCompteBancaireClient: rib, montant: 5_000 }],
      });
      expect((await disponible(tx, ct)).bloque).toBe(avant.bloque + 15_000);

      await expect(ovb.annulerOrdre(tx, mo, lecteurDe(mo), id, 'Annulation par un autre utilisateur')).rejects.toMatchObject({
        code: 'ANNULATION_INTERDITE',
      });
      const r = await ovb.rejeterOrdre(tx, mo, lecteurDe(mo), id, 'RIB du bénéficiaire à confirmer');
      expect(r.statut).toBe('REJETEE');
      expect((await disponible(tx, ct)).bloque).toBe(avant.bloque);

      const a = await ovb.annulerOrdre(tx, bo, lecteurDe(bo), id, 'Ordre saisi en double par erreur');
      expect(a.statut).toBe('ANNULEE');
      const f = await ovb.ficheOrdre(tx, lecteurDe(bo), id);
      expect(f.lignes.every((x) => x.statut === 'ANNULEE')).toBe(true);
      expect(f.historique.map((h) => h.action)).toEqual(['ORDRE_VIREMENT_SAISI', 'ORDRE_VIREMENT_REJETE', 'ORDRE_VIREMENT_ANNULE']);
    }));
});
