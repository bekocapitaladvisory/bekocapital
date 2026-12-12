import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { ETATS } from '../../src/reporting/etats.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const depot = depotEssai();

const textes = (blocs: { type: string; texte?: string }[]) => blocs.flatMap((b) => (b.type === 'texte' ? [b.texte!] : []));

describe.skipIf(!baseDisponible)('vague E — avis d’ouverture de compte (EXF-135, EXF-262)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('la lettre de la fiche du compte, datée du jour demandé, archivée et éditée en masse sans compter de tirage', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { ...lecteurDe(bo!), voitSensibles: true };

      const bib = await biblio.lireBibliotheque(tx);
      const etat = bib.etats.find((e) => e.code === 'AVIS_OUVERTURE_COMPTE')!;
      expect(etat).toMatchObject({ disponible: true, actif: true, nom: 'Avis d\'ouverture de compte' });
      expect(etat.parametres.map((p) => [p.nom, p.libelle])).toEqual([['NumeroCompte', 'N° Compte'], ['Date', 'Date de l\'avis']]);

      const r = await requete(tx).query(`
        SELECT ct.numero, CONVERT(CHAR(10), ct.date_ouverture, 23) AS ouverture, t.type_tiers AS type, CAST(ct.id AS INT) AS id
        FROM tenue.compte_titre ct JOIN referentiel.client c ON c.id = ct.id_client JOIN referentiel.tiers t ON t.id = c.id_tiers
        WHERE ct.statut = N'OPERATIONNEL'
          AND ct.id IN (SELECT MAX(x.id) FROM tenue.compte_titre x JOIN referentiel.client y ON y.id = x.id_client
                        JOIN referentiel.tiers z ON z.id = y.id_tiers WHERE x.statut = N'OPERATIONNEL' GROUP BY z.type_tiers)`);
      const comptes = r.recordset as { numero: string; ouverture: string; type: 'PP' | 'PM'; id: number }[];
      expect(comptes.map((c) => c.type).sort()).toEqual(['PM', 'PP']);
      const pm = comptes.find((c) => c.type === 'PM')!;
      const pp = comptes.find((c) => c.type === 'PP')!;
      const date = '2026-12-01';

      const avis = await ETATS.AVIS_OUVERTURE_COMPTE!.produire(tx, l, { NumeroCompte: pm.numero, Date: date });
      expect(avis).toMatchObject({ fige: false, dateArrete: date, parametres: { NumeroCompte: pm.numero, Date: date } });
      const lignes = textes(avis.document.blocs);
      expect(lignes).toContain(`Objet : ouverture du compte titres n° ${pm.numero}`);
      expect(lignes).toContain('Madame, Monsieur,');
      expect(lignes.some((x) => x.includes(`le ${pm.ouverture.split('-').reverse().join('/')}.`))).toBe(true);
      const tarifs = avis.document.blocs.find((b) => b.type === 'tableau');
      expect(tarifs?.type === 'tableau' && tarifs.lignes.length).toBeGreaterThan(0);

      const personne = textes((await ETATS.AVIS_OUVERTURE_COMPTE!.produire(tx, l, { NumeroCompte: pp.numero, Date: date })).document.blocs);
      expect(personne.some((x) => /^(Madame|Monsieur),$/.test(x))).toBe(true);

      expect(await code(ETATS.AVIS_OUVERTURE_COMPTE!.produire(tx, l, { NumeroCompte: pm.numero }))).toBe('PARAMETRE_REQUIS');
      expect(await code(ETATS.AVIS_OUVERTURE_COMPTE!.produire(tx, l, { NumeroCompte: 'INCONNU-0', Date: date }))).toBe('COMPTE_INCONNU');
      expect(await code(ETATS.AVIS_OUVERTURE_COMPTE!.produire(tx, l, { NumeroCompte: pm.numero, Date: '2000-01-01' }))).toBe('AVIS_AVANT_OUVERTURE');

      // Archivée par la bibliothèque, éditée en masse ; l'historique des tirages du compte n'en compte aucun.
      const tirages = async () => Number((await requete(tx).query(`
        SELECT COUNT(*) AS n FROM securite.evenement_audit
        WHERE entite = N'tenue.compte_titre' AND action = N'AVIS_OUVERTURE_EDITE' AND id_entite IN (${pm.id}, ${pp.id})`)).recordset[0]!.n);
      const avant = await tirages();
      const masse = await biblio.editerEnMasse(tx, bo!, l, depot, 'AVIS_OUVERTURE_COMPTE', { Date: date }, { comptes: [pm.numero, pp.numero] });
      expect(masse.editees.map((e) => e.compte).sort()).toEqual([pm.numero, pp.numero].sort());
      expect(masse.ecartes).toEqual([]);
      expect(await tirages()).toBe(avant);
    }));
});
