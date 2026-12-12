import { afterAll, describe, expect, it } from 'vitest';
import { enteteEdition, logoEtablissement } from '../../src/editions/entete.js';
import { lireBibliotheque } from '../../src/reporting/bibliotheque.js';
import { ETATS_INTERNES } from '../../src/reporting/etatsInternes.js';
import { rendrePdf } from '../../src/reporting/pdf.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { lecteurDe, porteurs } from './operations.js';

const PARAMS: Record<string, Record<string, string>> = {
  POSITIONS_PAR_TITRE_RISQUE: { DateReference: '2026-12-31' },
  ECHEANCIER_COUPONS_A_VENIR: { DateDebut: '2026-12-01', DateFin: '2027-02-28' },
  JOURNAL_OPERATIONS_COMPTABLE: { DateDebut: '2026-01-01', DateFin: '2026-12-31' },
  OPERATIONS_SENSIBLES: { DateDebut: '2026-01-01', DateFin: '2026-12-31' },
  KYC_EXPIRES: { DateReference: '2026-12-31' },
};

describe.skipIf(!baseDisponible)('vague E — rapports internes (EXF-263)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('les six rapports internes sont dans la bibliothèque et produisent un document valide', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = lecteurDe(bo!);

      const bib = await lireBibliotheque(tx);
      for (const code of Object.keys(ETATS_INTERNES)) {
        const etat = bib.etats.find((e) => e.code === code);
        expect(etat, `état ${code} absent de reporting.etat`).toBeDefined();
        expect(etat!.disponible).toBe(true);
        expect(etat!.domaine).not.toBeNull();

        const prod = await ETATS_INTERNES[code]!.produire(tx, l, PARAMS[code] ?? {});
        expect(prod.document.titre.length).toBeGreaterThan(0);
        expect(prod.document.blocs.length).toBeGreaterThan(0);
        expect(prod.nomFichier.endsWith('.pdf')).toBe(true);
      }

      // Rendu PDF réel d'un état à plusieurs blocs (tableau puis synthèse).
      const suspens = await ETATS_INTERNES.SUSPENS_ANCIENNETE!.produire(tx, l, {});
      const pdf = await rendrePdf(suspens.document, await enteteEdition(tx), await logoEtablissement(tx));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');

      // Une période inversée est refusée, comme dans les autres rapports.
      await expect(ETATS_INTERNES.JOURNAL_OPERATIONS_COMPTABLE!.produire(tx, l, { DateDebut: '2026-12-31', DateFin: '2026-01-01' }))
        .rejects.toMatchObject({ code: 'PARAMETRE_INVALIDE' });
    }));
});
