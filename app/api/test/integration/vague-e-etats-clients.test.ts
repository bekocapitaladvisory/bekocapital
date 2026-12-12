import { afterAll, describe, expect, it } from 'vitest';
import { enteteEdition, logoEtablissement } from '../../src/editions/entete.js';
import { lireBibliotheque } from '../../src/reporting/bibliotheque.js';
import { ETATS_CLIENTS } from '../../src/reporting/etatsClients.js';
import { rendrePdf } from '../../src/reporting/pdf.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { lecteurDe, porteurs } from './operations.js';

const PARAMS: Record<string, Record<string, string>> = {
  COMPTES_SANS_ACTIVITE: { DateDebut: '2026-01-01', DateFin: '2026-12-31' },
  COMPTES_DORMANTS: { Mois: '12' },
  OUVERTURES_COMPTES_PERIODE: { DateDebut: '2025-01-01', DateFin: '2026-12-31' },
  MODIFICATIONS_COMPTES: { DateDebut: '2026-01-01', DateFin: '2026-12-31' },
  PIECES_IDENTITE_EXPIREES: { DateReference: '2026-12-31' },
};

describe.skipIf(!baseDisponible)('vague E — états du domaine Clients (EXF-261)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('les 18 états Clients sont disponibles dans la bibliothèque et produisent un document valide', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = lecteurDe(bo!);

      const bib = await lireBibliotheque(tx);
      const codesClients = Object.keys(ETATS_CLIENTS);
      expect(codesClients.length).toBe(18);
      for (const code of codesClients) {
        const etat = bib.etats.find((e) => e.code === code);
        expect(etat, `état ${code} absent de reporting.etat`).toBeDefined();
        expect(etat!.domaine).toBe('CLIENTS');
        expect(etat!.disponible).toBe(true);

        const prod = await ETATS_CLIENTS[code]!.produire(tx, l, PARAMS[code] ?? {});
        expect(prod.document.titre.length).toBeGreaterThan(0);
        expect(prod.nomFichier.endsWith('.pdf')).toBe(true);
      }

      // Contrôle de rendu PDF réel sur un état représentatif.
      const prod = await ETATS_CLIENTS.SITUATION_COMPTES_CLIENTELE!.produire(tx, l, {});
      const pdf = await rendrePdf(prod.document, await enteteEdition(tx), await logoEtablissement(tx));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');

      // Contrôle des erreurs de paramètres.
      await expect(ETATS_CLIENTS.OUVERTURES_COMPTES_PERIODE!.produire(tx, l, { DateDebut: '2026-12-31', DateFin: '2026-01-01' }))
        .rejects.toMatchObject({ code: 'PARAMETRE_INVALIDE' });
      await expect(ETATS_CLIENTS.COMPTES_DORMANTS!.produire(tx, l, { Mois: '0' }))
        .rejects.toMatchObject({ code: 'PARAMETRE_INVALIDE' });
    }));
});
