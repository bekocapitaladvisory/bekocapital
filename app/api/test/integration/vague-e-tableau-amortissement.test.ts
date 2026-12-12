import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import { listerTableaux } from '../../src/referentiel/tableaux.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { ETATS } from '../../src/reporting/etats.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const depot = depotEssai();
const etat = ETATS.TABLEAU_AMORTISSEMENT!;

describe.skipIf(!baseDisponible)('vague E — éditions du tableau d’amortissement (EXF-299)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('la version validée ou désignée, en PDF archivé et en Excel', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { ...lecteurDe(bo!), voitSensibles: true };

      const bib = await biblio.lireBibliotheque(tx);
      expect(bib.etats.find((e) => e.code === 'TABLEAU_AMORTISSEMENT')).toMatchObject({ disponible: true, actif: true, domaine: 'INSTRUMENTS_FINANCIERS' });

      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(t.id AS INT) AS id, t.code FROM referentiel.titre t
        JOIN referentiel.titre_tableau_amortissement a ON a.id_titre = t.id AND a.statut = N'VALIDE'
        WHERE t.code LIKE N'%/%' ORDER BY t.code`);
      const titre = r.recordset[0] as { id: number; code: string };
      const valide = (await listerTableaux(tx, titre.id)).find((x) => x.statut === 'VALIDE') as unknown as {
        version: number; echeances: { interets: number; capitalRembourse: number; annuite: number }[];
      };

      const p = await etat.produire(tx, l, { CodeTitre: titre.code });
      expect(p.parametres).toEqual({ CodeTitre: titre.code, Version: valide.version });
      expect(p.nomFichier).toBe(`tableau-amortissement-${titre.code.replace(/[^\w.-]+/g, '-')}-v${valide.version}.pdf`);
      expect(p.nomFichier).not.toMatch(/[ /]/);
      const champs = p.document.blocs.find((b) => b.type === 'champs');
      expect(champs?.type === 'champs' && champs.champs.find(([k]) => k === 'Version')?.[1]).toMatch(/^\d+ — Validé/);
      const table = p.document.blocs.find((b) => b.type === 'tableau');
      if (table?.type !== 'tableau') throw new Error('tableau attendu');
      expect(table.lignes).toHaveLength(valide.echeances.length + 1);
      const total = table.lignes.at(-1)!;
      expect(total.style).toBe('total');
      const somme = (f: (e: (typeof valide.echeances)[number]) => number) => valide.echeances.reduce((s, e) => s + f(e), 0);
      const colonne = (titreColonne: string) => total.cellules[table.colonnes.findIndex((c) => c.titre === titreColonne)]!.replace(/\s/g, '');
      expect(colonne('Intérêts')).toBe(String(somme((e) => e.interets)));
      expect(colonne('Capital remboursé')).toBe(String(somme((e) => e.capitalRembourse)));
      expect(colonne('Annuité')).toBe(String(somme((e) => e.annuite)));

      // Même document en désignant la version ; un brouillon s'imprime, marqué non validé.
      const designee = await etat.produire(tx, l, { CodeTitre: titre.code, Version: String(valide.version) });
      expect(designee.document).toEqual(p.document);
      await requete(tx).query(`
        INSERT INTO referentiel.titre_tableau_amortissement (id_titre, version, statut, mode_amortissement, motif, cree_par)
        SELECT id_titre, version + 1, N'BROUILLON', mode_amortissement, N'Essai d''édition', N'essai'
        FROM referentiel.titre_tableau_amortissement WHERE id_titre = ${titre.id} AND statut = N'VALIDE'`);
      const brouillon = await etat.produire(tx, l, { CodeTitre: titre.code, Version: String(valide.version + 1) });
      expect(brouillon.document.sousTitre).toContain(`version ${valide.version + 1} non validée`);
      expect((await etat.produire(tx, l, { CodeTitre: titre.code })).parametres.Version).toBe(valide.version);

      expect(await code(etat.produire(tx, l, {}))).toBe('PARAMETRE_REQUIS');
      expect(await code(etat.produire(tx, l, { CodeTitre: 'INCONNU-0' }))).toBe('TITRE_INCONNU');
      expect(await code(etat.produire(tx, l, { CodeTitre: titre.code, Version: 'x' }))).toBe('PARAMETRE_INVALIDE');
      expect(await code(etat.produire(tx, l, { CodeTitre: titre.code, Version: '999' }))).toBe('TABLEAU_ABSENT');
      const action = (await requete(tx).query(`SELECT TOP (1) code FROM referentiel.titre WHERE type_titre <> N'OBL'`)).recordset[0]!.code as string;
      expect(await code(etat.produire(tx, l, { CodeTitre: action }))).toBe('PAS_UNE_OBLIGATION');

      const edition = await biblio.editer(tx, bo!, l, depot, 'TABLEAU_AMORTISSEMENT', { CodeTitre: titre.code });
      expect(edition).toMatchObject({ code: 'TABLEAU_AMORTISSEMENT', parametres: { CodeTitre: titre.code, Version: valide.version } });
      const xlsx = await biblio.exporter(tx, bo!, l, 'TABLEAU_AMORTISSEMENT', { CodeTitre: titre.code }, 'xlsx');
      expect(xlsx.nom).toMatch(/\.xlsx$/);
      expect(xlsx.contenu.subarray(0, 2).toString()).toBe('PK');
    }));
});
