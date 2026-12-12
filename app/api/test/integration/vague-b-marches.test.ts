import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as instruments from '../../src/referentiel/instruments.js';
import * as marches from '../../src/referentiel/marches.js';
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

const action = (code: string, idMarche: number) => ({
  titre: {
    code, libelle: `Action d’essai ${code}`, codeIsin: null, codeInterne: null, categorieTitre: null, idEmetteur: null, idMarche,
    idSocieteDepositaire: null, codeDevise: 'XAF', valeurNominale: 10000, coursSouscription: null, estCote: false, estFacture: true,
    conserveDepositaire: true, titrePrive: false, dateEmission: null, dateInsertion: null, dateCotation: null, dateFin: null,
  },
});

describe.skipIf(!baseDisponible)('référentiel des marchés boursiers', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('les marchés repris d’Atlantis sont listés avec leurs titres', async () =>
    dansTransactionAnnulee(async (tx) => {
      const liste = await marches.listerMarches(tx);
      expect(liste.map((m) => m.libelle)).toEqual(expect.arrayContaining(['CEMAC', 'Marché Monétaire', 'Marché Financier - BVMAC']));
      expect(liste.find((m) => m.code === 'MB3')!.titres).toBeGreaterThan(0);
      const options = await marches.optionsMarche(tx);
      expect(options.devises.map((d) => d.code)).toContain('XAF');
    }));

  it('crée, modifie et désactive un marché ; un marché inactif n’accepte plus de nouveaux titres', () =>
    dansTransactionAnnulee(async (tx) => {
      const admin = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_admin' };
      const saisie = { code: 'ESSAI_MKT', libelle: 'Marché d’essai', zone: 'CEMAC', codeDevise: 'XAF', idCalendrier: null };
      const { id } = await marches.creerMarche(tx, admin, saisie);
      expect(await code(marches.creerMarche(tx, admin, saisie))).toBe('CODE_MARCHE_EXISTANT');
      expect(await code(marches.creerMarche(tx, admin, { ...saisie, code: 'ESSAI_MKT2', codeDevise: 'ZZZ' }))).toBe('DEVISE_INCONNUE');
      expect(await code(marches.creerMarche(tx, admin, { ...saisie, code: 'ESSAI_MKT2', idCalendrier: 999_999_999 }))).toBe('CALENDRIER_INCONNU');
      expect(await code(marches.modifierMarche(tx, admin, 999_999_999, { ...saisie, code: 'ESSAI_MKT3', actif: true }))).toBe('MARCHE_INCONNU');

      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const titre = await instruments.creerTitre(tx, bo, 'ACT', action('ESSAI.MKT.A', id));

      await marches.modifierMarche(tx, admin, id, { ...saisie, zone: 'UEMOA', actif: false });
      const apres = (await marches.listerMarches(tx)).find((m) => m.id === id)!;
      expect(apres).toMatchObject({ zone: 'UEMOA', actif: false, titres: 1, titresActifs: 1 });

      const audit = await requete(tx).input('id', sql.BigInt, id).query(`
        SELECT e.action, h.colonne, h.valeur_avant AS avant, h.valeur_apres AS apres
        FROM securite.evenement_audit e JOIN securite.historique_modification h ON h.id_evenement_audit = e.id
        WHERE e.entite = N'referentiel.marche' AND e.id_entite = @id ORDER BY h.colonne`);
      expect(audit.recordset.map((l) => [l.action, l.colonne, l.avant, l.apres])).toEqual([
        ['MARCHE_DESACTIVE', 'actif', 'true', 'false'],
        ['MARCHE_DESACTIVE', 'zone', 'CEMAC', 'UEMOA'],
      ]);

      expect(await code(instruments.creerTitre(tx, bo, 'ACT', action('ESSAI.MKT.B', id)))).toBe('MARCHE_INACTIF');
      const renomme = action('ESSAI.MKT.A', id);
      await instruments.modifierTitre(tx, bo, titre.id, { titre: { ...renomme.titre, libelle: 'Action d’essai renommée' } });
    }));
});
