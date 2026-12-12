import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as emetteurs from '../../src/referentiel/emetteurs.js';
import * as instruments from '../../src/referentiel/instruments.js';
import * as tableaux from '../../src/referentiel/tableaux.js';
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

const titreVide = {
  codeInterne: null, categorieTitre: null, idSocieteDepositaire: null, codeDevise: 'XAF', coursSouscription: null,
  estCote: false, estFacture: true, conserveDepositaire: true, titrePrive: false,
  dateEmission: null, dateInsertion: null, dateCotation: null, dateFin: null,
};

describe.skipIf(!baseDisponible)('référentiel des instruments et des émetteurs', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('crée un émetteur puis une obligation complète ; contrôle les champs, doublons et historique', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const em = await emetteurs.creerEmetteur(tx, bo, {
        code: 'ESSAI_EM', raisonSociale: 'Émetteur d’essai', sigle: 'EES', formeJuridique: 'SA', secteurActivite: 'FINANCE',
        representant: null, fonctionRepresentant: null, adresse: null, telephones: null, email: null, siteWeb: null, idPays: null,
      });
      expect(em.titres).toBe(0);
      expect(Number.isInteger(em.id) && em.id !== em.idSociete).toBe(true);
      expect((await emetteurs.listerEmetteurs(tx, 'ESSAI_EM')).map((e) => e.id)).toEqual([em.id]);
      expect(await code(emetteurs.creerEmetteur(tx, bo, { code: 'ESSAI_EM', raisonSociale: 'Autre', secteurActivite: 'FINANCE' })))
        .toBe('CODE_SOCIETE_EXISTANT');
      expect(await code(emetteurs.creerEmetteur(tx, bo, { code: 'ESSAI_EM2', raisonSociale: 'Autre', secteurActivite: 'INCONNU' })))
        .toBe('VALEUR_INCONNUE');

      const m = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.marche WHERE code = N'MB2'`);
      const saisie = {
        titre: { ...titreVide, code: 'ESSAI.OBL', codeIsin: 'CM0000099991', libelle: 'Obligation d’essai 6 % 2026-2031',
          idEmetteur: em.id, idMarche: m.recordset[0]!.id as number, valeurNominale: 10000 },
        obligation: {
          typeMarche: 'MARCHE_FINANCIER', modeAmortissement: 'CCA', typeCoupon: 'FIXE', tauxBrut: 6, tauxIrcm: 16.5,
          baseCalculInterets: 'EXACT_365', periodicite: 'ANN', nombrePeriodes: 5, nombreDifferes: 1, typeDiffere: 'PARTIEL',
          repartitionAmortissement: null, montantEmis: 1e10, dateJouissance: '2026-12-01', dateEcheance: '2031-12-01',
          dateLimiteSouscription: null, baseGenerationTableau: 'BASE_365_365', decote: null, volumeMin: null, volumeMax: null,
        },
      };
      expect(await code(instruments.creerTitre(tx, bo, 'OBL', { ...saisie, obligation: { ...saisie.obligation, tauxBrut: null } })))
        .toBe('CHAMPS_OBLIGATOIRES');
      expect(await code(instruments.creerTitre(tx, bo, 'OBL', { ...saisie, obligation: { ...saisie.obligation, modeAmortissement: 'IFN', typeDiffere: 'TOTAL' } })))
        .toBe('DIFFERE_TOTAL_IN_FINE');
      expect(await code(instruments.creerTitre(tx, bo, 'OBL', { ...saisie, obligation: { ...saisie.obligation, modeAmortissement: 'ACS' } })))
        .toBe('CHAMPS_OBLIGATOIRES');
      const obl = await instruments.creerTitre(tx, bo, 'OBL', saisie);
      expect(obl.statut).toBe('ACTIF');
      expect(obl.obligation?.tauxNet).toBe(5.01);
      expect(await code(instruments.creerTitre(tx, bo, 'OBL', { ...saisie, titre: { ...saisie.titre, code: 'ESSAI.OBL2' } })))
        .toBe('TITRE_EXISTANT');

      const modifie = await instruments.modifierTitre(tx, bo, obl.id, { ...saisie, obligation: { ...saisie.obligation, tauxBrut: 7 } });
      expect(modifie.obligation?.tauxNet).toBe(5.845);
      const hist = await instruments.historiqueTitre(tx, obl.id, 1);
      expect(hist.lignes.map((l) => l.colonne)).toEqual(expect.arrayContaining(['taux_brut', 'taux_net']));

      expect(await code(instruments.changerStatutTitre(tx, bo, obl.id, 'ACTIF', 'Recette : pas de changement'))).toBe('STATUT_INCHANGE');
      const inactif = await instruments.changerStatutTitre(tx, bo, obl.id, 'INACTIF', 'Recette : titre désactivé pour essai');
      expect(inactif.statut).toBe('INACTIF');
      const liste = await instruments.listerTitres(tx, { type: 'OBL', vue: 'INACTIFS', recherche: 'ESSAI.OBL', page: 1 });
      expect(liste.lignes.map((t) => t.code)).toContain('ESSAI.OBL');
    }));

  it('tableau d’amortissement : brouillon corrigé, validation par une autre personne, remplacement sans toucher aux échéances payées', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const mo = { id: await utilisateurAvecRole(tx, 'MIDDLE_OFFICE'), login: 'essai_mo' };
      expect(mo.id).not.toBe(bo.id);
      const em = (await emetteurs.listerEmetteurs(tx))[0]!;
      const m = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.marche WHERE actif = 1`);
      const obl = await instruments.creerTitre(tx, bo, 'OBL', {
        titre: { ...titreVide, code: 'ESSAI.TAB', codeIsin: 'CM0000099992', libelle: 'Essai tableau', idEmetteur: em.id,
          idMarche: m.recordset[0]!.id as number, valeurNominale: 10000 },
        obligation: {
          typeMarche: 'MARCHE_FINANCIER', modeAmortissement: 'CCA', typeCoupon: 'FIXE', tauxBrut: 6, tauxIrcm: 16.5,
          baseCalculInterets: '30_360', periodicite: 'ANN', nombrePeriodes: 4, nombreDifferes: 1, typeDiffere: 'PARTIEL',
          repartitionAmortissement: null, montantEmis: 3e9, dateJouissance: '2026-12-01', dateEcheance: '2030-12-01',
          dateLimiteSouscription: null, baseGenerationTableau: 'BASE_360_360', decote: null, volumeMin: null, volumeMax: null,
        },
      });
      const calcul = await tableaux.calculerTableau(tx, obl.id);
      expect(calcul).toMatchObject({ mode: 'GENERATION', figees: [], alertes: [] });
      expect(calcul.lignes.map((l) => l.capitalRembourse)).toEqual([0, 1e9, 1e9, 1e9]);
      const saisies = calcul.lignes.map(({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale }) =>
        ({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale }));
      const corriger = (n: number, ecart: number) => saisies.map((s, i) => (i === n ? { ...s, interets: s.interets + ecart } : s));

      // Toute correction exige un motif (EXF-298).
      expect(await code(tableaux.enregistrerBrouillon(tx, bo, obl.id, corriger(1, 5), null))).toBe('MOTIF_REQUIS');
      const v1 = (await tableaux.enregistrerBrouillon(tx, bo, obl.id, saisies, null))[0]!;
      expect(v1).toMatchObject({ version: 1, statut: 'BROUILLON' });
      expect(v1.echeances.map((e) => e.typePeriode)).toEqual(['DIFFERE_PARTIEL', 'NORMALE', 'NORMALE', 'NORMALE']);
      expect(await code(tableaux.validerTableau(tx, bo, obl.id, v1.id))).toBe('VALIDATION_INTERDITE');
      const valide = await tableaux.validerTableau(tx, mo, obl.id, v1.id);
      expect(valide[0]).toMatchObject({ version: 1, statut: 'VALIDE' });
      expect((await instruments.ficheTitre(tx, obl.id)).tableauAmortissement).toMatchObject({ version: 1, statut: 'VALIDE', echeances: 4 });
      expect((await tableaux.calculerTableau(tx, obl.id)).mode).toBe('GENERATION');

      // Première échéance traitée : la génération cède la place à une révision du tableau validé (RGM-144).
      await requete(tx).input('t', v1.id).query(`UPDATE referentiel.titre_echeancier SET rembourse = 1 WHERE id_tableau_amortissement = @t AND numero = 1`);
      expect(await tableaux.calculerTableau(tx, obl.id)).toMatchObject({ mode: 'REVISION', versionSource: 1, figees: [1] });
      expect(await code(tableaux.enregistrerBrouillon(tx, bo, obl.id, saisies, null))).toBe('MOTIF_REQUIS');
      // ACC-031 : une échéance traitée ne change pas.
      expect(await code(tableaux.enregistrerBrouillon(tx, bo, obl.id, corriger(0, -1000), 'Recette : coupon corrigé'))).toBe('ECHEANCE_PAYEE_MODIFIEE');

      // Une échéance traitée entre l'enregistrement et la validation bloque aussi la validation.
      const v2 = (await tableaux.enregistrerBrouillon(tx, bo, obl.id, corriger(1, 5), 'Recette : deuxième coupon corrigé'))[0]!;
      expect(v2).toMatchObject({ version: 2, statut: 'BROUILLON' });
      await requete(tx).input('t', v1.id).query(`UPDATE referentiel.titre_echeancier SET rembourse = 1 WHERE id_tableau_amortissement = @t AND numero = 2`);
      expect(await code(tableaux.validerTableau(tx, mo, obl.id, v2.id))).toBe('ECHEANCE_PAYEE_MODIFIEE');
      expect((await tableaux.abandonnerBrouillon(tx, bo, obl.id, v2.id)).map((t) => t.version)).toEqual([1]);

      const v3 = (await tableaux.enregistrerBrouillon(tx, bo, obl.id, corriger(3, 5), 'Recette : dernier coupon corrigé'))[0]!;
      const apres = await tableaux.validerTableau(tx, mo, obl.id, v3.id);
      expect(apres.map((t) => [t.version, t.statut])).toEqual([[2, 'VALIDE'], [1, 'REMPLACE']]);
      expect(apres[0]!.echeances.map((e) => e.rembourse)).toEqual([true, true, false, false]);
    }));

  it('liste et fiche des titres repris, sans écriture', () =>
    dansTransactionAnnulee(async (tx) => {
      const actions = await instruments.listerTitres(tx, { type: 'ACT', vue: 'ACTIFS', page: 1 });
      expect(actions.lignes.length).toBeGreaterThan(0);
      const fiche = await instruments.ficheTitre(tx, actions.lignes[0]!.id);
      expect(fiche.reprisAtlantis).toBe(true);
      expect((await instruments.optionsTitres(tx)).marches.length).toBeGreaterThan(0);
    }));
});
