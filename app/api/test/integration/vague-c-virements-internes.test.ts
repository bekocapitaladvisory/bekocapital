import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import * as vir from '../../src/tenue/virementsInternes.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.vcc`;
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

async function paireComptes(tx: sql.Transaction, minimum: number) {
  const r = await requete(tx).input('m', sql.Decimal(18, 4), minimum).query(`
    SELECT CAST(ct.id AS INT) AS idCompteTitre, c.id_tiers AS idTiers
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
    JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    JOIN referentiel.client c ON c.id = ct.id_client
    WHERE ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL AND se.montant_disponible >= @m
    ORDER BY se.montant_disponible DESC`);
  const lignes = r.recordset as { idCompteTitre: number; idTiers: number }[];
  if (lignes.length < 2) throw new Error('Pas assez de comptes pour le virement interne.');
  const emetteur = lignes[0]!;
  const beneficiaire = lignes.find((x) => x.idCompteTitre !== emetteur.idCompteTitre)!;
  return { emetteur: emetteur.idCompteTitre, beneficiaire: beneficiaire.idCompteTitre };
}

describe.skipIf(!baseDisponible)('vague C — virements espèce internes', () => {
  afterAll(() => fermerPool());

  it('saisie, validation : mouvements, pièce 47310000 et déblocage', () =>
    dansTransactionAnnulee(async (tx) => {
      const opt = await vir.optionsSaisie(tx);
      expect(opt.schema).toBe(true);
      expect(opt.seance).not.toBeNull();
      const { emetteur, beneficiaire } = await paireComptes(tx, 50_000);
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const l = lecteurDe(bo);
      const montant = 25_000;
      const frais = 500;
      const { id } = await vir.saisirVirement(tx, bo, l, {
        idCompteTitreEmetteur: emetteur,
        idSocieteEmetteur: null,
        libelle: 'Virement recette interne',
        dateValeur: opt.seance!.dateSeance,
        numeroPiece: 'VCC-TEST',
        lignes: [{ idCompteTitre: beneficiaire, idSociete: null, montant, frais }],
      });
      const avant = await vir.ficheVirement(tx, l, id);
      expect(avant.virement.statut).toBe('EN_ATTENTE');
      expect(avant.emetteur.bloque).toBeGreaterThanOrEqual(montant + frais);

      const val = await vir.validerVirement(tx, mo, lecteurDe(mo), id);
      expect(val.statut).toBe('VALIDEE');
      expect(val.piece).toBeTruthy();

      const apres = await vir.ficheVirement(tx, l, id);
      expect(apres.virement.statut).toBe('VALIDEE');
      expect(apres.piece?.lignes.filter((x) => x.compte === '47310000' && x.debit > 0)).toHaveLength(1);
      expect(apres.piece?.lignes.filter((x) => x.compte === '47310000' && x.credit > 0)).toHaveLength(1);
      expect(apres.emetteur.bloque).toBe(0);
    }));
});