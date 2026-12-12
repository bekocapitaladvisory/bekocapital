import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import * as resumes from '../../src/tenue/resumeSeance.js';
import * as seances from '../../src/tenue/seance.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { seance } from './fixtures-evenements.js';
import { code, compteProvisionne, lecteurDe, porteurs, saisie } from './operations.js';

type Lignes = Map<string, resumes.LigneResume>;
const indexer = (l: resumes.LigneResume[]): Lignes => new Map(l.map((x) => [x.code, x]));
const lignesDe = (r: resumes.Resume): Lignes => indexer(r.rubriques.flatMap((x) => x.lignes));
/** Écart d'une ligne entre deux calculs : nombre, montant, clients. */
const ecart = (apres: Lignes, avant: Lignes, c: string) => {
  const a = apres.get(c)!;
  const b = avant.get(c)!;
  return [a.nombre - b.nombre, (a.montant ?? 0) - (b.montant ?? 0), a.nombreClients - b.nombreClients];
};

const coursComplets = (tx: sql.Transaction, idSeance: number) =>
  requete(tx).input('s', sql.BigInt, idSeance).query(`
    UPDATE c SET cours_cloture = CASE WHEN c.cours_cloture > 0 THEN c.cours_cloture ELSE 1 END, valide = 1
    FROM referentiel.cours_titre c JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND t.statut = N'ACTIF' AND t.est_cote = 1;
    INSERT INTO referentiel.cours_titre (id_titre, id_seance, cours_cloture, valide)
    SELECT t.id, @s, 1, 1 FROM referentiel.titre t
    WHERE t.statut = N'ACTIF' AND t.est_cote = 1
      AND NOT EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = t.id AND c.id_seance = @s);`);

/** Ordre et son historique ; les minutes sont comptées depuis l'ouverture de la séance. */
async function ordreEssai(tx: sql.Transaction, s: { id: number; d: string }, idCompteTitre: number, sens: 'ACHAT' | 'VENTE',
  statut: string, historique: [minute: number, avant: string | null, apres: string][]) {
  const r = await requete(tx).input('s', sql.BigInt, s.id).input('d', sql.Date, s.d).input('ct', sql.BigInt, idCompteTitre)
    .input('sens', sql.NVarChar(64), sens).input('statut', sql.NVarChar(32), statut)
    .input('n', sql.NVarChar(64), `ESSAI-RES-${sens}-${Date.now()}`).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.ordre (numero, id_seance, id_compte_titre, id_titre, sens, type_ordre, validite, quantite,
                                date_reception, statut, montant_estime, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @n, @s, @ct, (SELECT TOP (1) id FROM referentiel.titre WHERE statut = N'ACTIF' ORDER BY id), @sens, N'MARCHE',
             N'REVOCATION', 10, @d, @statut, 125000, N'essai_resume';
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(r.recordset[0]!.id);
  for (const [minute, avant, apres] of historique) {
    await requete(tx).input('o', sql.BigInt, id).input('s', sql.BigInt, s.id).input('m', sql.Int, minute)
      .input('avant', sql.NVarChar(32), avant).input('apres', sql.NVarChar(32), apres).query(`
        INSERT INTO marche.ordre_evenement (id_ordre, type_evenement, statut_avant, statut_apres, survenu_le)
        SELECT @o, N'ESSAI', @avant, @apres, DATEADD(MINUTE, @m, ouverte_le) FROM tenue.seance WHERE id = @s`);
  }
  return id;
}

describe.skipIf(!baseDisponible)('vague E — résumé de séance (EXF-102, RGM-013)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('générer, valider après la clôture par un autre, figer, annuler la validation pour rouvrir', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo1] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const s = await seance(tx);
      const depuis = Number((await requete(tx).query(`SELECT ISNULL(MAX(id), 0) AS id FROM securite.evenement_audit`)).recordset[0]!.id);
      const avant = indexer(await resumes.calculerLignes(tx, s.id));
      expect(avant.size, 'les 54 lignes de la liste RESUME_SEANCE_LIGNE').toBe(54);

      // Un versement validé, un retrait en attente.
      const c = await compteProvisionne(tx, 100_000);
      const apl = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 250_000), null);
      await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), apl.id);
      const rtl = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'RTL', 60_000), null);

      // Carnet : un achat en cours à l'ouverture puis annulé, une vente entrée en cours pendant la séance.
      await ordreEssai(tx, s, c.idCompteTitre, 'ACHAT', 'ANNULE', [[-120, null, 'SAISI'], [-60, 'SAISI', 'VALIDE'], [1, 'VALIDE', 'ANNULE']]);
      await ordreEssai(tx, s, c.idCompteTitre, 'VENTE', 'VALIDE', [[1, null, 'SAISI'], [2, 'SAISI', 'VALIDE']]);

      const r1 = await resumes.genererResume(tx, bo1!, s.id);
      expect(r1).toMatchObject({ statut: 'GENERE', statutSeance: 'OUVERTE', aJour: false, repris: false, generePar: bo1!.login });
      expect(r1.rubriques.map((x) => x.code)).toEqual([
        'COURTAGE', 'ORDRE', 'MOUVEMENT', 'TRANSFERT_TITRE', 'SOUSCRIPTION', 'DIVIDENDE', 'REMBOURSEMENT', 'FRACTIONNEMENT',
        'ATTRIBUTION', 'COMPTE', 'NANTISSEMENT',
      ]);
      expect(r1.rubriques[0]!.libelle).toBe('Courtage');
      const l1 = lignesDe(r1);
      expect(ecart(l1, avant, 'MOUVEMENT_VALIDE_VERSEMENT')).toEqual([1, 250_000, expect.any(Number)]);
      expect(ecart(l1, avant, 'MOUVEMENT_VALIDE')).toEqual([1, 250_000, expect.any(Number)]);
      expect(ecart(l1, avant, 'MOUVEMENT_ATTENTE_RETRAIT')).toEqual([1, 60_000, expect.any(Number)]);
      expect(ecart(l1, avant, 'CARNET_ORDRE_AV')).toEqual([2, 250_000, expect.any(Number)]);
      expect(ecart(l1, avant, 'CARNET_ORDRE_ACHAT_AV')[0]).toBe(1);
      expect(ecart(l1, avant, 'CARNET_ORDRE_VENTE_AV')[0]).toBe(1);
      expect(ecart(l1, avant, 'CARNET_ORDRE_AP')[0]).toBe(1);
      expect(ecart(l1, avant, 'CARNET_ORDRE_ACHAT_AP')[0]).toBe(0);
      expect(ecart(l1, avant, 'CARNET_ORDRE_VENTE_AP')[0]).toBe(1);
      expect(ecart(l1, avant, 'ORDRE_ANNULE')[0]).toBe(1);
      expect(l1.get('TRANSFERT_TITRE_VALIDE')!.montant, 'les transferts ne portent pas de montant').toBeNull();

      expect(await code(resumes.validerResume(tx, mo!, s.id))).toBe('SEANCE_NON_CLOTUREE');

      // Clôture : le retrait en attente est annulé, les cours sont complets.
      await mvt.annulerMouvement(tx, bo1!, lecteurDe(bo1!), rtl.id, 'Retrait saisi par erreur');
      await coursComplets(tx, s.id);
      expect((await seances.cloturerSeance(tx, bo1!, s.id)).autorisee).toBe(true);
      const controles = await seances.controlesConserves(tx, s.id);
      expect(controles).toHaveLength(6);
      expect(controles.at(-1)).toMatchObject({ code: 'CLOTURE_SEANCE', remplie: true });

      expect(await code(resumes.validerResume(tx, mo!, s.id)), 'généré avant la clôture').toBe('RESUME_PERIME');
      const r2 = await resumes.genererResume(tx, bo1!, s.id);
      expect(r2).toMatchObject({ statut: 'GENERE', statutSeance: 'CLOTUREE', aJour: true });
      const l2 = lignesDe(r2);
      expect(ecart(l2, avant, 'MOUVEMENT_ATTENTE_RETRAIT')[0]).toBe(0);
      expect(ecart(l2, avant, 'MOUVEMENT_ANNULE')).toEqual([1, 60_000, expect.any(Number)]);
      expect(ecart(l2, avant, 'CARNET_ORDRE_AP')[0], 'la vente à révocation survit à la clôture').toBe(1);

      expect(await code(resumes.validerResume(tx, bo1!, s.id)), 'quatre yeux').toBe('ACTION_INTERDITE');
      const r3 = await resumes.validerResume(tx, mo!, s.id);
      expect(r3).toMatchObject({ statut: 'VALIDE', validePar: mo!.login });
      expect(lignesDe(r3)).toEqual(l2);

      // RGM-013 : résumé non régénérable, séance non rouvrable ; le schéma fige les lignes (test-contraintes.sql).
      expect(await code(resumes.genererResume(tx, bo1!, s.id))).toBe('RESUME_VALIDE');
      expect(await code(seances.rouvrirSeance(tx, mo!, s.id, 'Cours de clôture erroné'))).toBe('RESUME_VALIDE');

      await resumes.tracerEdition(tx, mo!, s.id);
      const audit = await requete(tx).input('s', sql.BigInt, s.id).input('depuis', sql.BigInt, depuis).query(`
        SELECT action FROM securite.evenement_audit
        WHERE entite = N'tenue.seance_resume' AND id_seance = @s AND id > @depuis ORDER BY id`);
      expect(audit.recordset.map((a) => a.action)).toEqual([
        'RESUME_SEANCE_GENERE', 'RESUME_SEANCE_GENERE', 'RESUME_SEANCE_VALIDE', 'RESUME_SEANCE_EDITE',
      ]);

      expect(await code(resumes.annulerValidation(tx, mo!, s.id, 'Reprise de la séance pour un cours erroné'))).toBe('AUCUNE_ERREUR');
      expect((await resumes.lireResume(tx, s.id)).statut).toBe('GENERE');
      expect((await seances.rouvrirSeance(tx, mo!, s.id, 'Cours de clôture erroné')).statut).toBe('OUVERTE');
      expect((await resumes.lireResume(tx, s.id)).aJour, 'séance rouverte : le résumé est à refaire').toBe(false);
    }));

  it('résumé repris d’Atlantis : validé tel quel, jamais recalculé', () =>
    dansTransactionAnnulee(async (tx) => {
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(r.id_seance AS INT) AS id FROM tenue.seance_resume r
        WHERE r.statut = N'GENERE' AND EXISTS (SELECT 1 FROM tenue.seance_resume_ligne l WHERE l.id_seance_resume = r.id AND l.legacy_id_atlantis IS NOT NULL)
        ORDER BY r.id_seance DESC`);
      const id = Number(r.recordset[0]!.id);
      const avant = await resumes.lireResume(tx, id);
      expect(avant).toMatchObject({ statut: 'GENERE', repris: true, aJour: true });
      expect(await code(resumes.genererResume(tx, mo!, id))).toBe('RESUME_REPRIS');
      const valide = await resumes.validerResume(tx, mo!, id);
      expect(valide.statut).toBe('VALIDE');
      expect(valide.rubriques).toEqual(avant.rubriques);
      expect(await code(resumes.validerResume(tx, mo!, id))).toBe('RESUME_VALIDE');
    }));
});
