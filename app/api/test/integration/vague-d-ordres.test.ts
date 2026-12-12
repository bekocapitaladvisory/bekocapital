import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as executions from '../../src/marche/executions.js';
import * as ordres from '../../src/marche/ordres.js';
import { expirerOrdres, reservationActuelle } from '../../src/marche/reservations.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, equilibre, grilleEnVigueur, position, titreBvmac } from './marche.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';

const saisie = (o: Partial<ordres.SaisieOrdre> & Pick<ordres.SaisieOrdre, 'idCompteTitre' | 'idTitre' | 'sens' | 'quantite'>): ordres.SaisieOrdre => ({
  typeOrdre: 'COURS_LIMITE', coursLimite: 10_000, validite: 'REVOCATION', dateValidite: null, canalReception: 'TELEPHONE',
  heureReception: '09:30', reference: null, observation: null, ...o,
});

describe.skipIf(!baseDisponible)('vague D — ordres de bourse, exécutions et transactions', () => {
  afterAll(() => fermerPool());

  it('achat d’actions : réservation à la saisie, quatre yeux, transmission, exécution partielle dénouée, révocation', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 5_000_000, s.d);
      const titre = await titreBvmac(tx, 'ACT');
      const soldeAvant = await soldeEspeces(tx, c.idCompteEspeces);

      // RGM-050 : 100 titres à 10 000 = 1 000 000 ; courtage 0,5 % = 5 000 ; TVA 19,25 % = 963.
      const est = await ordres.estimer(tx, lecteurDe(fo!), {
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', typeOrdre: 'COURS_LIMITE', quantite: 100, coursLimite: 10_000,
      });
      expect(est).toMatchObject({ brut: 1_000_000, interets: 0, net: 1_005_963, suffisant: true });
      expect(est.frais.lignes.map((l) => [l.nature, l.montant])).toEqual([['COURTAGE', 5000], ['TVA', 963]]);

      // ALR-021 : au-delà du disponible, l'ordre est refusé.
      const trop = await erreurMetier(ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', quantite: 100_000, coursLimite: 10_000,
      })));
      expect([trop?.code, trop?.alerte]).toEqual(['PROVISION_INSUFFISANTE', 'ALR-021']);

      const o = await ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({ idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', quantite: 100 }));
      expect(o).toMatchObject({ statut: 'SAISI', montantEstime: 1_005_963 });
      expect(o.numero).toMatch(/^ORD-\d{4}-\d{6}$/);
      expect(await reservationActuelle(tx, o.id)).toEqual({ montant: 1_005_963, quantite: 0 });

      // Quatre yeux : l'auteur ne valide pas ; un ordre non validé ne se transmet pas.
      expect((await erreurMetier(ordres.valider(tx, fo!, lecteurDe(fo!), o.id)))?.alerte).toBe('ALR-011');
      expect(await code(ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'PLATEFORME', referenceMarche: null })))
        .toBe('ORDRE_NON_MODIFIABLE');
      await ordres.valider(tx, mo!, lecteurDe(mo!), o.id);
      await ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'PLATEFORME', referenceMarche: 'BVMAC-1' });

      // ALR-047 : une exécution au-dessus de la limite est refusée.
      const hors = await erreurMetier(executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: '10:05', quantite: 60, cours: 10_100, referenceMarche: 'EX-1', contrepartie: null,
      }));
      expect([hors?.code, hors?.alerte]).toEqual(['EXECUTION_HORS_CONDITIONS', 'ALR-047']);

      // 60 titres à 9 900 : brut 594 000, courtage 2 970, TVA 572, net 597 542.
      const e = await executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: '10:05', quantite: 60, cours: 9_900, referenceMarche: 'EX-1', contrepartie: 'SGI X',
      });
      expect(e).toMatchObject({ statutOrdre: 'PARTIEL', brut: 594_000, frais: 3_542, net: 597_542 });
      expect(await code(executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: null, quantite: 10, cours: 9_900, referenceMarche: 'EX-1', contrepartie: null,
      }))).toBe('EXECUTION_DEJA_ENREGISTREE');
      // Réservation : le net de l'exécution, plus 40 titres estimés (1 005 963 × 40 / 100).
      expect((await reservationActuelle(tx, o.id)).montant).toBe(597_542 + 402_385);

      // Dénouement au dernier niveau : titres au règlement, espèces débitées du net, CMP hors frais, pièce équilibrée.
      const f = await executions.ficheTransaction(tx, lecteurDe(mo!), e.idOperation);
      expect(f.validation.possible).toMatchObject({ niveau: 1, role: 'MIDDLE_OFFICE' });
      expect((await erreurMetier(executions.validerTransaction(tx, bo!, lecteurDe(bo!), e.idOperation)))?.alerte).toBe('ALR-011');
      expect(await executions.validerTransaction(tx, mo!, lecteurDe(mo!), e.idOperation)).toMatchObject({ statut: 'VALIDEE' });
      expect(await position(tx, c.idCompteTitre, titre.id)).toMatchObject({ quantite: 60 });
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(soldeAvant - 597_542);
      expect((await reservationActuelle(tx, o.id)).montant).toBe(402_385);
      const p = await equilibre(tx, e.idOperation);
      expect(p.debit).toBe(597_542);
      expect(p.credit).toBe(597_542);
      expect(p.lignes.find((l) => l.compte === '47310000')).toMatchObject({ debit: 597_542 });
      expect(p.lignes.filter((l) => l.compte === '70610020').reduce((x, l) => x + l.credit, 0)).toBe(2_970);
      expect(p.lignes.find((l) => l.compte === '44320000')).toMatchObject({ credit: 572 });

      const mvt = await requete(tx).input('op', sql.BigInt, e.idOperation).query(`
        SELECT CONVERT(CHAR(10), mt.date_valeur, 23) AS titres, CONVERT(CHAR(10), me.date_valeur, 23) AS especes, me.sens
        FROM tenue.mouvement_titre mt JOIN tenue.mouvement_especes me ON me.id_operation = mt.id_operation WHERE mt.id_operation = @op`);
      expect(mvt.recordset[0]!.especes).toBe(s.d);
      expect(mvt.recordset[0]!.titres > s.d).toBe(true);
      expect(mvt.recordset[0]!.sens).toBe('DEBIT');

      // Révocation de la quantité restante : la réservation tombe, l'historique garde chaque étape.
      await ordres.annuler(tx, fo!, lecteurDe(fo!), o.id, 'Client revenu sur sa décision');
      expect(await reservationActuelle(tx, o.id)).toEqual({ montant: 0, quantite: 0 });
      const fiche = await ordres.fiche(tx, lecteurDe(fo!), o.id, fo!.login);
      expect(fiche.ordre).toMatchObject({ statut: 'ANNULE', quantiteExecutee: 60 });
      expect(fiche.evenements.map((x) => x.type)).toEqual(
        ['SAISIE', 'VALIDATION', 'TRANSMISSION', 'EXECUTION', 'TRANSACTION_VALIDEE', 'REVOCATION']);
    }));

  it('porte D : import d’exécutions → transaction → opération validée ; fichier rejoué et ligne doublon sans effet', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 0, s.d);
      const titre = await titreBvmac(tx, 'OBL');
      await entreeTitres(tx, c.idCompteTitre, titre.id, 100, 10_000, '2026-06-01');

      // ALR-032 : on ne vend pas plus que la position disponible.
      const trop = await erreurMetier(ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'VENTE', quantite: 101, coursLimite: 9_500,
      })));
      expect(trop?.alerte).toBe('ALR-032');
      const o = await ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'VENTE', quantite: 100, coursLimite: 9_500,
      }));
      expect(await reservationActuelle(tx, o.id)).toEqual({ montant: 0, quantite: 100 });
      expect(await position(tx, c.idCompteTitre, titre.id)).toMatchObject({ quantite: 100, disponible: 0 });
      await ordres.valider(tx, mo!, lecteurDe(mo!), o.id);
      await ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'FICHIER', referenceMarche: null });

      const fichier = (lignes: string[]) => ({
        nomFichier: 'executions.csv',
        contenu: ['reference_ordre;reference_execution;date_execution;heure;sens;code_titre;quantite;cours;contrepartie', ...lignes].join('\n'),
      });
      const contenu = fichier([
        `${o.numero};BV-001;${s.d};10:15;VENTE;${titre.code};100;9600;SGI Y`,
        `ORD-0000-999999;BV-002;${s.d};10:16;VENTE;${titre.code};5;9600;SGI Y`,
      ]);
      const lot = await executions.importerExecutions(tx, bo!, contenu);
      expect(lot).toMatchObject({ statut: 'PARTIEL', lignes: 2, acceptees: 1, rejetees: 1, doublons: 0 });
      expect(lot.rejets[0]!.motif).toContain('Aucun ordre');

      // EXI-012 : le même fichier est refusé en entier ; la même exécution dans un autre fichier est un doublon.
      expect((await erreurMetier(executions.importerExecutions(tx, bo!, contenu)))?.alerte).toBe('ALR-131');
      const rejoue = await executions.importerExecutions(tx, bo!, fichier([`${o.numero};BV-001;${s.d};10:15;VENTE;${titre.code};100;9600;SGI Y`]));
      expect(rejoue).toMatchObject({ acceptees: 0, doublons: 1, statut: 'TRAITE' });

      const tr = await executions.listerTransactions(tx, lecteurDe(mo!), { onglet: 'EN_ATTENTE', page: 1, recherche: o.numero });
      expect(tr.lignes).toHaveLength(1);
      const t = tr.lignes[0]!;
      // Obligation de la BVMAC : courtage 0,5 % et courtage BVMAC 0,3 % cumulés (Q-11), TVA sur les deux.
      const brut = 960_000;
      const frais = await executions.ficheTransaction(tx, lecteurDe(mo!), t.id);
      expect(frais.frais.map((x) => [x.nature, x.montant])).toEqual([['COURTAGE', 4800], ['COURTAGE_BVMAC', 2880], ['TVA', 1478]]);
      expect(t).toMatchObject({ brut, frais: 9158, net: brut + t.interets - 9158, lot: lot.reference });

      await executions.validerTransaction(tx, mo!, lecteurDe(mo!), t.id);
      const op = await requete(tx).input('id', sql.BigInt, t.id).query(`
        SELECT o.statut, o.id_lot_import AS lot, o.cle_idempotence AS cle, ty.code AS type FROM tenue.operation o
        JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation WHERE o.id = @id`);
      expect(op.recordset[0]).toMatchObject({ statut: 'VALIDEE', type: 'VTT', cle: `EXE-${o.id}-BV-001` });
      expect(await position(tx, c.idCompteTitre, titre.id)).toMatchObject({ quantite: 0 });
      const p = await equilibre(tx, t.id);
      expect(p.debit).toBe(brut + t.interets);
      expect(p.credit).toBe(brut + t.interets);
      expect((await ordres.lireOrdre(tx, lecteurDe(fo!), o.id)).statut).toBe('EXECUTE');
      expect(await reservationActuelle(tx, o.id)).toEqual({ montant: 0, quantite: 0 });
    }));

  it('exécution annulée avant dénouement : quantité rendue à l’ordre, ressaisie possible ; expiration à la clôture', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 3_000_000, s.d);
      const titre = await titreBvmac(tx, 'ACT');

      const o = await ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({ idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', quantite: 50 }));
      await ordres.valider(tx, mo!, lecteurDe(mo!), o.id);
      await ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'TELEPHONE', referenceMarche: null });
      const e = await executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: null, quantite: 50, cours: 9_000, referenceMarche: 'EX-9', contrepartie: null,
      });
      expect(e.statutOrdre).toBe('EXECUTE');
      expect(await code(ordres.annuler(tx, fo!, lecteurDe(fo!), o.id, 'Annulation après exécution'))).toBe('ORDRE_NON_MODIFIABLE');

      await executions.rejeterTransaction(tx, mo!, lecteurDe(mo!), e.idOperation, 'Cours erroné, à ressaisir');
      await executions.annulerExecution(tx, bo!, lecteurDe(bo!), e.idOperation, 'Cours erroné saisi par erreur');
      const apres = await ordres.lireOrdre(tx, lecteurDe(fo!), o.id);
      expect(apres).toMatchObject({ statut: 'TRANSMIS', quantiteExecutee: 0, executionsEnCours: 0 });
      // La référence se réutilise : l'opération annulée a rendu sa clé d'idempotence.
      await executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: null, quantite: 20, cours: 9_500, referenceMarche: 'EX-9', contrepartie: null,
      });

      // Ordre du jour : il expire à la clôture, sa réservation se réduit aux exécutions encore à dénouer.
      const jour = await ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', quantite: 10, validite: 'JOUR',
      }));
      expect(await expirerOrdres(tx, fo!, s.d)).toBeGreaterThanOrEqual(1);
      expect((await ordres.lireOrdre(tx, lecteurDe(fo!), jour.id)).statut).toBe('EXPIRE');
      expect(await reservationActuelle(tx, jour.id)).toEqual({ montant: 0, quantite: 0 });
      expect((await ordres.lireOrdre(tx, lecteurDe(fo!), o.id)).statut).toBe('PARTIEL');
    }));
});
