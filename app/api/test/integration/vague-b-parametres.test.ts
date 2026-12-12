import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as calendriers from '../../src/referentiel/calendriers.js';
import * as listes from '../../src/referentiel/listes.js';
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

const valeur = { libelle: 'Valeur d’essai', ordre: 99, typePersonne: null, valeurNumerique: null, codeRegulateur: null, dateDebut: null, dateFin: null };

describe.skipIf(!baseDisponible)('paramètres généraux', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('chaque liste reprise est rangée dans un thème ; les listes interprétées sont verrouillées', async () =>
    dansTransactionAnnulee(async (tx) => {
      const domaines = await listes.listerDomaines(tx);
      expect(domaines.filter((d) => d.theme === 'Autres listes')).toEqual([]);
      expect(domaines.find((d) => d.code === 'TYPE_TITRE')).toMatchObject({ verrouille: true });
      expect(domaines.find((d) => d.code === 'ORIGINE_FONDS')).toMatchObject({ verrouille: false, theme: 'LAB-FT et KYC' });
      expect(await code(listes.listerValeurs(tx, 'INEXISTANTE'))).toBe('LISTE_INCONNUE');
    }));

  it('ajoute, modifie et désactive une valeur ; le code est unique et les listes verrouillées refusent ajout et désactivation', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const id = await listes.creerValeur(tx, bo, 'ORIGINE_FONDS', 'ESSAI_ORIG', valeur);
      expect(await code(listes.creerValeur(tx, bo, 'ORIGINE_FONDS', 'ESSAI_ORIG', valeur))).toBe('CODE_EXISTANT');
      expect(await code(listes.creerValeur(tx, bo, 'TYPE_TITRE', 'ESSAI', valeur))).toBe('LISTE_VERROUILLEE');
      expect(await code(listes.creerValeur(tx, bo, 'ORIGINE_FONDS', 'ESSAI2', { ...valeur, dateDebut: '2027-01-01', dateFin: '2026-01-01' })))
        .toBe('PERIODE_INCOHERENTE');

      await listes.modifierValeur(tx, bo, id, { ...valeur, libelle: 'Valeur renommée', actif: false });
      const v = (await listes.listerValeurs(tx, 'ORIGINE_FONDS')).find((x) => x.id === id)!;
      expect(v).toMatchObject({ code: 'ESSAI_ORIG', libelle: 'Valeur renommée', actif: false });

      const audit = await requete(tx).input('id', sql.BigInt, id).query(`
        SELECT e.action, h.colonne FROM securite.evenement_audit e
        JOIN securite.historique_modification h ON h.id_evenement_audit = e.id
        WHERE e.entite = N'referentiel.liste_valeur' AND e.id_entite = @id AND e.action <> N'LISTE_VALEUR_CREEE' ORDER BY h.colonne`);
      expect(audit.recordset.map((l) => [l.action, l.colonne])).toEqual([
        ['LISTE_VALEUR_DESACTIVEE', 'actif'], ['LISTE_VALEUR_DESACTIVEE', 'libelle'],
      ]);

      const typeTitre = (await listes.listerValeurs(tx, 'TYPE_TITRE'))[0]!;
      const saisie = { ...valeur, libelle: typeTitre.libelle as string, ordre: typeTitre.ordre as number | null };
      expect(await code(listes.modifierValeur(tx, bo, typeTitre.id, { ...saisie, actif: false }))).toBe('LISTE_VERROUILLEE');
      await listes.modifierValeur(tx, bo, typeTitre.id, { ...saisie, libelle: `${saisie.libelle} (renommé)`, actif: true });
    }));

  it('jours fériés : ajout et retrait dans le futur seulement ; les dates couvertes par une séance sont figées', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const { calendriers: liste, dateFigee } = await calendriers.listerCalendriers(tx);
      const societe = liste.find((c) => c.code === 'SOCIETE')!;
      expect(societe.jours).toBeGreaterThan(0);

      const id = await calendriers.ajouterJourFerie(tx, bo, societe.id, '2099-12-24', 'Veille de Noël d’essai');
      expect(await code(calendriers.ajouterJourFerie(tx, bo, societe.id, '2099-12-24', 'Doublon'))).toBe('JOUR_DEJA_FERIE');
      expect((await calendriers.listerJoursFeries(tx, societe.id, 2099)).jours.map((j) => j.date)).toEqual(['2099-12-24']);
      await calendriers.retirerJourFerie(tx, bo, id);
      expect((await calendriers.listerJoursFeries(tx, societe.id, 2099)).jours).toEqual([]);

      if (dateFigee) {
        expect(await code(calendriers.ajouterJourFerie(tx, bo, societe.id, dateFigee, 'Trop tard'))).toBe('DATE_FIGEE');
        const passe = await requete(tx).input('d', sql.Date, dateFigee)
          .query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.jour_ferie WHERE date_ferie <= @d`);
        expect(await code(calendriers.retirerJourFerie(tx, bo, passe.recordset[0]!.id as number))).toBe('DATE_FIGEE');
      }

      const idCal = await calendriers.creerCalendrier(tx, bo, { code: 'ESSAI_CAL', libelle: 'Calendrier d’essai', idPays: null });
      expect(await code(calendriers.creerCalendrier(tx, bo, { code: 'ESSAI_CAL', libelle: 'x', idPays: null }))).toBe('CODE_CALENDRIER_EXISTANT');
      await calendriers.modifierCalendrier(tx, bo, idCal, { libelle: 'Calendrier renommé', idPays: null });
    }));

  it('cours de change : saisis sur la séance ouverte en devise système, puis corrigés', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const { seance, deviseSysteme, cours } = await calendriers.listerCoursChange(tx, null);
      expect(deviseSysteme).toBe('XAF');
      expect(cours.map((c) => c.devise)).not.toContain('XAF');
      if (!seance) return;

      expect(await calendriers.saisirCoursChange(tx, bo, seance.id, [{ devise: 'EUR', taux: 655.957, source: 'BEAC' }])).toEqual({ modifies: 1 });
      expect(await calendriers.saisirCoursChange(tx, bo, seance.id, [{ devise: 'EUR', taux: 655.957, source: 'BEAC' }])).toEqual({ modifies: 0 });
      await calendriers.saisirCoursChange(tx, bo, seance.id, [{ devise: 'USD', taux: 610.25, source: null }]);
      const apres = await calendriers.listerCoursChange(tx, seance.id);
      expect(apres.cours.find((c) => c.devise === 'EUR')).toMatchObject({ taux: 655.957, source: 'BEAC' });
      expect(await code(calendriers.saisirCoursChange(tx, bo, seance.id, [{ devise: 'XAF', taux: 1, source: null }]))).toBe('DEVISE_INVALIDE');

      const close = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.seance WHERE statut = N'CLOTUREE'`);
      if (close.recordset.length) {
        expect(await code(calendriers.saisirCoursChange(tx, bo, close.recordset[0]!.id as number, [{ devise: 'EUR', taux: 656, source: null }])))
          .toBe('SEANCE_NON_OUVERTE');
      }
    }));
});
