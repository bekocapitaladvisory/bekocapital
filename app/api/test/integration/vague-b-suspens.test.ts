import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { validerRegularisationManuelle } from '../../src/tenue/regularisation.js';
import * as suspens from '../../src/tenue/suspens.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

const code = async (promesse: Promise<unknown>) => {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return 'AUCUNE_ERREUR';
};

describe.skipIf(!baseDisponible)('suspens et régularisation manuelle', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('liste les suspens ouverts de reprise et refuse la validation par l’auteur', () =>
    dansTransactionAnnulee(async (tx) => {
      const idBo = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const l: Lecteur = { idUtilisateur: idBo, voitSensibles: true };
      const liste = await suspens.listerSuspens(tx, l, { page: 1, statut: 'OUVERT', origine: 'REPRISE_ATLANTIS' });
      expect(liste.lignes.length).toBeGreaterThan(0);
      const ouverts = await suspens.compteurSuspensOuverts(tx, l);
      expect(ouverts.ouverts).toBeGreaterThanOrEqual(liste.lignes.length);

      const cible = liste.lignes.find((s) => s.idOperationReprise)!;
      const motif = 'Recette : contre-passation de test sur suspens ouvert.';
      const { operation } = await suspens.contrePasserSuspens(tx, { id: idBo, login: 'test_bo' }, l, cible.id, motif);
      expect(operation.statut).toBe('EN_ATTENTE');
      expect(await code(validerRegularisationManuelle(tx, { id: idBo, login: 'test_bo' }, operation.id))).toBe('VALIDATION_INTERDITE');

      const fiche = await suspens.ficheSuspens(tx, l, cible.id);
      expect(fiche.contrePassation?.numero).toBe(operation.numero);
    }));

  it('contre-passation validée par le middle office clos le suspens', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(rs.id AS INT) AS idSuspens, CAST(o.id AS INT) AS idOp
        FROM tenue.rapprochement_suspens rs
        JOIN tenue.operation o ON o.id = rs.id_operation_regularisation
        JOIN referentiel.type_operation t ON t.id = o.id_type_operation AND t.code = N'REGUL_REPRISE'
        WHERE rs.statut = N'OUVERT' AND rs.origine = N'REPRISE_ATLANTIS'
        ORDER BY rs.id`);
      const ligne = r.recordset[0] as { idSuspens: number; idOp: number } | undefined;
      if (!ligne) return;

      const idBo = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const idMo = await utilisateurAvecRole(tx, 'MIDDLE_OFFICE');
      const l: Lecteur = { idUtilisateur: idBo, voitSensibles: true };
      const { operation } = await suspens.contrePasserSuspens(
        tx,
        { id: idBo, login: 'essai_bo' },
        l,
        ligne.idSuspens,
        'Recette : le détail des mouvements est retenu, contre-passation.',
      );
      await validerRegularisationManuelle(tx, { id: idMo, login: 'essai_mo' }, operation.id);

      const apres = await suspens.ficheSuspens(tx, l, ligne.idSuspens);
      expect(apres.statut).toBe('CLOS');
      expect(apres.contrePassation).toBeNull();
    }));
});