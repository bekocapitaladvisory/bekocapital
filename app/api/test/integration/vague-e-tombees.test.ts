import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as tombees from '../../src/referentiel/tombees.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { obligationAvecEcheance } from './fixtures-evenements.js';

describe.skipIf(!baseDisponible)('vague E — calendrier des tombées de coupons (EXF-114, EXF-115, EXF-040)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('liste, filtres, totaux, jours restants et bandeau des prochaines tombées', () =>
    dansTransactionAnnulee(async (tx) => {
      const o = await obligationAvecEcheance(tx, { date: '2041-03-15', nombre: 1000, titresAmortis: 1000, valeurNominale: 10000, interets: 650000 });
      const mode = (await requete(tx).input('t', sql.BigInt, o.idTitre)
        .query(`SELECT mode_amortissement AS m FROM referentiel.titre_obligataire WHERE id_titre = @t`)).recordset[0]?.m as string | undefined;

      const l = await tombees.lister(tx, { du: '2041-03-01', au: '2041-03-31' }, '2041-03-10');
      const t = l.lignes.find((x) => x.id === o.idEcheance);
      expect(t).toMatchObject({
        titre: o.code, typeTitre: 'OBL', numero: 1, nombreTitres: 1000, titresAmortis: 1000, valeurNominale: 10000,
        capitalActuel: 10_000_000, interets: 650000, capitalRembourse: 10_000_000, annuite: 10_650_000, capitalRestant: 0,
        joursRestants: 5, rembourse: false,
      });
      expect(l.totaux.nombre).toBe(l.lignes.length);
      expect(l.totaux.annuite).toBe(l.lignes.reduce((s, x) => s + x.annuite, 0));

      // Filtres : un autre type de titre l'écarte ; son mode d'amortissement le garde.
      expect((await tombees.lister(tx, { du: '2041-03-01', au: '2041-03-31', typeTitre: 'BON' })).lignes.some((x) => x.id === o.idEcheance)).toBe(false);
      if (mode) {
        expect((await tombees.lister(tx, { du: '2041-03-01', au: '2041-03-31', modeAmortissement: mode })).lignes.some((x) => x.id === o.idEcheance)).toBe(true);
      }
      expect((await tombees.lister(tx, { du: '2041-04-01', au: '2041-04-30' })).lignes.some((x) => x.id === o.idEcheance)).toBe(false);
      await expect(tombees.lister(tx, { du: '2041-03-31', au: '2041-03-01' })).rejects.toMatchObject({ code: 'PERIODE_INVALIDE' });

      // Bandeau : annoncée dans les 30 jours, retirée une fois payée ou trop lointaine.
      const b = await tombees.bandeau(tx, '2041-03-10');
      expect(b.tombees.find((x) => x.id === o.idEcheance)).toMatchObject({ joursRestants: 5, interets: 650000 });
      expect((await tombees.bandeau(tx, '2041-01-10')).tombees.some((x) => x.id === o.idEcheance)).toBe(false);
      await requete(tx).input('id', sql.BigInt, o.idEcheance).query(`UPDATE referentiel.titre_echeancier SET rembourse = 1 WHERE id = @id`);
      expect((await tombees.bandeau(tx, '2041-03-10')).tombees.some((x) => x.id === o.idEcheance)).toBe(false);
      const payee = (await tombees.lister(tx, { du: '2041-03-15', au: '2041-03-15' }, '2041-03-10')).lignes.find((x) => x.id === o.idEcheance);
      expect(payee?.rembourse).toBe(true);

      const f = await tombees.filtres(tx);
      expect(f.typesTitre.map((x) => x.code)).toContain('OBL');
    }));
});
