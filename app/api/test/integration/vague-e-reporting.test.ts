import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { seancePhotographiee } from '../../src/portefeuille/photographie.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import * as resumes from '../../src/tenue/resumeSeance.js';
import * as seances from '../../src/tenue/seance.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, entreeTitres, seance } from './fixtures-evenements.js';
import { code, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const coursComplets = (tx: sql.Transaction, idSeance: number) =>
  requete(tx).input('s', sql.BigInt, idSeance).query(`
    UPDATE c SET cours_cloture = CASE WHEN c.cours_cloture > 0 THEN c.cours_cloture ELSE 1 END, valide = 1
    FROM referentiel.cours_titre c JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND t.statut = N'ACTIF' AND t.est_cote = 1;
    INSERT INTO referentiel.cours_titre (id_titre, id_seance, cours_cloture, valide)
    SELECT t.id, @s, 1, 1 FROM referentiel.titre t
    WHERE t.statut = N'ACTIF' AND t.est_cote = 1
      AND NOT EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = t.id AND c.id_seance = @s);`);

const depot = depotEssai();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe.skipIf(!baseDisponible)('vague E — bibliothèque d’états et archivage (EXF-260, EXF-264, CNF-004)', { timeout: 120_000 }, () => {
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('photographie à la clôture, édition archivée, réédition identique, résumé de séance archivé', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const [c] = await comptesOperationnels(tx, 1);
      const titre = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.titre WHERE statut = N'ACTIF' AND type_titre = N'ACT' ORDER BY id`);
      await entreeTitres(tx, c!.idCompteTitre, Number(titre.recordset[0]!.id), 40, 12_500, s.d);
      const params = { NumeroCompte: c!.numero, Date: s.d };

      // Bibliothèque : les 19 états repris et le résumé de séance, dans leurs domaines.
      const b = await biblio.lireBibliotheque(tx);
      expect(b.domaines).toHaveLength(12);
      const situation = b.etats.find((e) => e.code === 'PORTEFEUILLE_TITRE_SITUATION')!;
      expect(situation).toMatchObject({ domaine: 'PORTEFEUILLE', disponible: true });
      expect(situation.parametres.map((p) => p.nom)).toEqual(['NumeroCompte', 'Date']);
      expect(b.etats.find((e) => e.code === 'RESUME_SEANCE')).toMatchObject({ domaine: 'ETATS_REGLEMENTAIRES', reglementaire: true });
      expect(await code(biblio.editer(tx, bo!, l, depot, 'FRAIS_TENUE_COMPTE_FACTURE_CLIENT', params))).toBe('ETAT_INACTIF');
      await requete(tx).query(`UPDATE reporting.etat SET actif = 1 WHERE code = N'FRAIS_TENUE_COMPTE_FACTURE_CLIENT'`);
      expect(await code(biblio.editer(tx, bo!, l, depot, 'FRAIS_TENUE_COMPTE_FACTURE_CLIENT', params))).toBe('ETAT_NON_DISPONIBLE');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'AVIS_MOUVEMENT', params))).toBe('ETAT_INACTIF');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', { Date: s.d }))).toBe('PARAMETRE_REQUIS');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', { ...params, NumeroCompte: 'INCONNU-0' }))).toBe('COMPTE_INCONNU');

      // Séance ouverte : situation provisoire, lue sur les positions du moment.
      const provisoire = await biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', params);
      expect(provisoire).toMatchObject({ code: 'PORTEFEUILLE_TITRE_SITUATION', dateArrete: s.d, fige: false, parametres: params });

      // Une séance clôturée avant la mise en service n'a pas de photographie.
      const ancienne = await requete(tx).input('d', sql.Date, s.d).query(`
        SELECT TOP (1) CONVERT(CHAR(10), date_seance, 23) AS d, CAST(id AS INT) AS id FROM tenue.seance
        WHERE statut = N'CLOTUREE' AND date_seance < @d
          AND NOT EXISTS (SELECT 1 FROM tenue.snapshot_position p WHERE p.id_seance = tenue.seance.id)
        ORDER BY date_seance DESC`);
      expect(await code(biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', { ...params, Date: ancienne.recordset[0]!.d })))
        .toBe('PHOTOGRAPHIE_ABSENTE');

      // Clôture : positions et soldes photographiés.
      await coursComplets(tx, s.id);
      expect((await seances.cloturerSeance(tx, bo!, s.id)).autorisee).toBe(true);
      expect(await seancePhotographiee(tx, s.id)).toBe(true);
      const photo = await requete(tx).input('s', sql.BigInt, s.id).input('ct', sql.BigInt, c!.idCompteTitre).query(`
        SELECT quantite, valorisation FROM tenue.snapshot_position WHERE id_seance = @s AND id_compte_titre = @ct AND id_titre = ${Number(titre.recordset[0]!.id)}`);
      expect(Number(photo.recordset[0]!.quantite)).toBeGreaterThanOrEqual(40);

      const e1 = await biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION', params);
      expect(e1.fige).toBe(true);
      const f1 = await biblio.fichierEdition(tx, bo!, l, depot, e1.id);
      expect(f1.contenu.subarray(0, 5).toString()).toBe('%PDF-');
      expect(sha(f1.contenu)).toBe(e1.empreinte);
      expect(f1.contenu.includes(Buffer.from('/CreationDate (D:' + s.d.replaceAll('-', '')))).toBe(true);

      // Les positions bougent après la clôture : l'état arrêté à la séance ne bouge pas (CNF-004).
      await requete(tx).input('ct', sql.BigInt, c!.idCompteTitre).query(`UPDATE tenue.position SET quantite = quantite + 1000 WHERE id_compte_titre = @ct`);
      const r = await biblio.reediter(tx, mo!, { idUtilisateur: mo!.id!, voitSensibles: true }, depot, e1.id);
      expect(r).toMatchObject({ origine: e1.id, identique: true, fige: true });
      expect(r.edition.id).not.toBe(e1.id);
      expect(r.edition.empreinte).toBe(e1.empreinte);
      const sansCmp = await biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_SITUATION_SANS_CMP', params);
      expect(sansCmp.empreinte).not.toBe(e1.empreinte);

      const liste = await biblio.listerEditions(tx, l, { code: 'PORTEFEUILLE_TITRE_SITUATION' });
      expect(liste.slice(0, 3).map((x) => x.id)).toEqual([r.edition.id, e1.id, provisoire.id]);

      // Résumé de séance : archivé une fois validé, détaché quand sa validation est annulée.
      expect(await code(biblio.editer(tx, bo!, l, depot, 'RESUME_SEANCE', { Date: s.d }))).toBe('RESUME_NON_VALIDE');
      await resumes.genererResume(tx, bo!, s.id);
      await resumes.validerResume(tx, mo!, s.id);
      const er = await biblio.editer(tx, mo!, l, depot, 'RESUME_SEANCE', { Date: s.d });
      expect((await resumes.lireResume(tx, s.id)).idEdition).toBe(er.id);
      const er2 = await biblio.reediter(tx, mo!, l, depot, er.id);
      expect(er2.identique).toBe(true);
      expect((await resumes.lireResume(tx, s.id)).idEdition, 'le résumé garde sa première édition').toBe(er.id);
      await resumes.annulerValidation(tx, mo!, s.id, 'Reprise de la séance pour un cours erroné');
      expect((await resumes.lireResume(tx, s.id)).idEdition).toBeNull();

      // Rouvrir la séance efface sa photographie ; l'archive reste.
      await seances.rouvrirSeance(tx, mo!, s.id, 'Cours de clôture erroné');
      expect(await seancePhotographiee(tx, s.id)).toBe(false);
      expect((await biblio.fichierEdition(tx, bo!, l, depot, e1.id)).contenu.length).toBeGreaterThan(0);

      const audit = await requete(tx).input('u', sql.BigInt, bo!.id).query(`
        SELECT action, COUNT(*) AS n FROM securite.evenement_audit WHERE id_utilisateur = @u AND entite LIKE N'reporting.%' GROUP BY action`);
      expect(Object.fromEntries(audit.recordset.map((a) => [a.action, a.n]))).toMatchObject({ ETAT_EDITE: 3, EDITION_CONSULTEE: 2 });
    }));
});
