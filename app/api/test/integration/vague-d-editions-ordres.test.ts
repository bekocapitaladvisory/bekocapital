import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as editions from '../../src/marche/editionsOrdres.js';
import * as executions from '../../src/marche/executions.js';
import * as ordres from '../../src/marche/ordres.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { seance } from './fixtures-evenements.js';
import { compteStandard, grilleEnVigueur, titreBvmac } from './marche.js';
import { code, lecteurDe, porteurs } from './operations.js';

const tirages = async (tx: sql.Transaction, entite: string, id: number, action: string) => {
  const r = await requete(tx).input('e', sql.NVarChar(128), entite).input('id', sql.BigInt, id).input('a', sql.NVarChar(64), action)
    .query('SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE entite = @e AND id_entite = @id AND action = @a');
  return Number(r.recordset[0]!.n);
};

describe.skipIf(!baseDisponible)('vague D — éditions des ordres de bourse (EXF-160, EXF-164)', () => {
  afterAll(() => fermerPool());

  it('fiche de demande, avis d’opéré et bordereau tracés à chaque tirage ; carnet et ordres exécutés sur la période', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 5_000_000, s.d);
      const titre = await titreBvmac(tx, 'ACT');

      const o = await ordres.saisir(tx, fo!, lecteurDe(fo!), {
        idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', typeOrdre: 'COURS_LIMITE', coursLimite: 10_000, quantite: 100,
        validite: 'REVOCATION', dateValidite: null, canalReception: 'TELEPHONE', heureReception: '09:30', reference: 'CLI-42', observation: null,
      });

      // Fiche de demande : l'aperçu ne trace rien ; le premier tirage est l'original, le suivant un duplicata.
      const apercu = await editions.ficheDemandeOrdre(tx, null, lecteurDe(fo!), o.id);
      expect(apercu).toMatchObject({ exemplaire: 1, duplicata: false });
      expect(apercu.ordre).toMatchObject({ numero: o.numero, sens: 'ACHAT', quantite: 100, coursLimite: 10_000, heureReception: '09:30', reference: 'CLI-42' });
      expect(apercu.titulaire.compte).toBe(c.numero);
      expect(await tirages(tx, 'marche.ordre', o.id, 'FICHE_ORDRE_EDITEE')).toBe(0);
      await editions.ficheDemandeOrdre(tx, fo!, lecteurDe(fo!), o.id);
      expect((await editions.ficheDemandeOrdre(tx, fo!, lecteurDe(fo!), o.id))).toMatchObject({ exemplaire: 2, duplicata: true });
      expect(await tirages(tx, 'marche.ordre', o.id, 'FICHE_ORDRE_EDITEE')).toBe(2);

      await ordres.valider(tx, mo!, lecteurDe(mo!), o.id);
      await ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'PLATEFORME', referenceMarche: 'BVMAC-7' });
      const e = await executions.saisirExecution(tx, bo!, lecteurDe(bo!), {
        idOrdre: o.id, dateExecution: null, heure: '10:05', quantite: 60, cours: 9_900, referenceMarche: 'EX-ED-1', contrepartie: 'SGI X',
      });

      // Pas d'avis tant que la transaction n'est pas dénouée.
      expect(await code(editions.documentTransaction(tx, null, lecteurDe(bo!), e.idOperation, 'AVIS_OPERE'))).toBe('DOCUMENT_INDISPONIBLE');
      await executions.validerTransaction(tx, mo!, lecteurDe(mo!), e.idOperation);

      // 60 × 9 900 = 594 000 ; courtage 2 970 et TVA 572 ; net débité 597 542.
      const avis = await editions.documentTransaction(tx, bo!, lecteurDe(bo!), e.idOperation, 'AVIS_OPERE');
      expect(avis).toMatchObject({ modele: 'AVIS_OPERE', exemplaire: 1, duplicata: false });
      expect(avis.transaction).toMatchObject({
        sens: 'ACHAT', quantite: 60, cours: 9_900, brut: 594_000, frais: 3_542, net: 597_542, montantReglement: 594_000,
        heureExecution: '10:05', referenceExecution: 'EX-ED-1', contrepartie: 'SGI X', dateReglementEspeces: s.d,
      });
      expect(avis.transaction.dateReglementTitres > s.d).toBe(true);
      expect(avis.transaction.netEnLettres).toMatch(/cinq cent quatre-vingt-dix-sept mille/i);
      expect(avis.ordre).toMatchObject({ numero: o.numero, referenceMarche: 'BVMAC-7' });
      expect(avis.frais.map((f) => f.montant)).toEqual([2_970, 572]);
      expect(avis.piece?.numero).toBeTruthy();
      expect(avis.titulaire.compte).toBe(c.numero);

      const bordereau = await editions.documentTransaction(tx, bo!, lecteurDe(bo!), e.idOperation, 'BORDEREAU_RL');
      expect(bordereau).toMatchObject({ modele: 'BORDEREAU_RL', exemplaire: 1 });
      expect((await editions.documentTransaction(tx, bo!, lecteurDe(bo!), e.idOperation, 'AVIS_OPERE')).duplicata).toBe(true);
      expect(await tirages(tx, 'tenue.operation', e.idOperation, 'AVIS_OPERE_EDITE')).toBe(2);
      expect(await tirages(tx, 'tenue.operation', e.idOperation, 'BORDEREAU_RL_EDITE')).toBe(1);

      // Carnet : l'ordre exécuté en partie reste en cours ; le carnet anonyme ne porte ni compte ni client.
      const anonyme = await editions.carnetOrdres(tx, lecteurDe(bo!), { du: s.d, au: s.d, etat: 'EN_COURS', nominatif: false });
      const ligne = anonyme.lignes.find((x) => x.numero === o.numero);
      expect(ligne).toMatchObject({ statut: 'PARTIEL', quantiteExecutee: 60, quantiteRestante: 40, coursLimite: 10_000 });
      expect(ligne).not.toHaveProperty('client');
      const csv = editions.carnetEnCsv(anonyme);
      expect(csv.split('\r\n')[0]).not.toContain('Client');
      const nominatif = await editions.carnetOrdres(tx, lecteurDe(bo!), { du: s.d, au: s.d, etat: 'EN_COURS', nominatif: true });
      expect(nominatif.lignes.find((x) => x.numero === o.numero)).toMatchObject({ compte: c.numero });
      expect(editions.carnetEnCsv(nominatif).split('\r\n')[0]).toContain('Client');

      await ordres.annuler(tx, fo!, lecteurDe(fo!), o.id, 'Client revenu sur sa décision');
      const enCours = await editions.carnetOrdres(tx, lecteurDe(bo!), { du: s.d, au: s.d, etat: 'EN_COURS', nominatif: false });
      expect(enCours.lignes.some((x) => x.numero === o.numero)).toBe(false);
      const tous = await editions.carnetOrdres(tx, lecteurDe(bo!), { du: s.d, au: s.d, etat: 'TOUS', nominatif: false });
      expect(tous.lignes.find((x) => x.numero === o.numero)?.statut).toBe('ANNULE');

      const exe = await editions.ordresExecutes(tx, lecteurDe(bo!), { du: s.d, au: s.d });
      expect(exe.lignes.find((x) => x.ordre === o.numero)).toMatchObject({
        quantite: 60, cours: 9_900, net: 597_542, statutTransaction: 'VALIDEE', referenceExecution: 'EX-ED-1',
      });
      expect(exe.totaux.achats.net).toBeGreaterThanOrEqual(597_542);
      expect(editions.executesEnCsv(exe)).toContain('EX-ED-1');
    }));
});
