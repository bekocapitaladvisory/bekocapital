import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as ordres from '../../src/marche/ordres.js';
import * as ordresGroupes from '../../src/marche/ordresGroupes.js';
import * as placements from '../../src/marche/placementsDat.js';
import * as suspensReglement from '../../src/marche/suspensReglement.js';
import * as executions from '../../src/marche/executions.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { mouvementEspeces, seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, grilleEnVigueur, titreBvmac } from './marche.js';
import { lecteurDe, porteurs } from './operations.js';

const saisie = (o: Partial<ordres.SaisieOrdre> & Pick<ordres.SaisieOrdre, 'idCompteTitre' | 'idTitre' | 'sens' | 'quantite'>): ordres.SaisieOrdre => ({
  typeOrdre: 'COURS_LIMITE', coursLimite: 10_000, validite: 'REVOCATION', dateValidite: null, canalReception: 'TELEPHONE',
  heureReception: '09:30', reference: null, observation: null, ...o,
});

describe.skipIf(!baseDisponible)('vague D — groupes d’ordres, suspens de règlement, dépôts à terme', () => {
  afterAll(() => fermerPool());

  it('ordre groupé : deux comptes du même groupe, validation et transmission groupées', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const groupe = await requete(tx).query(`
        SELECT TOP (1) CAST(c.id_groupe_client AS INT) AS id, NULL AS modeGestion
        FROM tenue.compte_titre ct JOIN referentiel.client c ON c.id = ct.id_client
        WHERE ct.statut = N'OPERATIONNEL' AND c.id_groupe_client IS NOT NULL
        GROUP BY c.id_groupe_client HAVING COUNT(*) >= 2
        UNION ALL
        SELECT NULL, ct.mode_gestion FROM tenue.compte_titre ct
        WHERE ct.statut = N'OPERATIONNEL' AND ct.mode_gestion IS NOT NULL
        GROUP BY ct.mode_gestion HAVING COUNT(*) >= 2`);
      const cible = groupe.recordset[0] as { id: number | null; modeGestion: string | null } | undefined;
      expect(cible).toBeTruthy();
      const criteres = cible!.id ? { idGroupeClient: cible.id } : { modeGestion: cible!.modeGestion! };
      const eligibles = await ordresGroupes.comptesEligibles(tx, lecteurDe(fo!), criteres);
      expect(eligibles.length).toBeGreaterThanOrEqual(2);
      const titre = await titreBvmac(tx, 'ACT');
      for (const e of eligibles.slice(0, 2)) {
        const ce = await requete(tx).input('ct', sql.BigInt, e.idCompteTitre).query(`
          SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.compte_especes WHERE id_compte_titre = @ct AND code_devise = N'XAF'`);
        const idCe = ce.recordset[0]!.id as number;
        await mouvementEspeces(tx, e.idCompteTitre as number, idCe, 'CREDIT', 5_000_000, s.d);
      }
      const g = await ordresGroupes.saisir(tx, fo!, lecteurDe(fo!), {
        libelle: 'Essai groupe', ...criteres, profilInvestissement: null, idTypeClient: null,
        ordre: {
          idTitre: titre.id, sens: 'ACHAT', quantite: 10, typeOrdre: 'COURS_LIMITE', coursLimite: 10_000,
          validite: 'REVOCATION', dateValidite: null, canalReception: 'TELEPHONE', heureReception: '09:30',
          reference: null, observation: null,
        },
        lignes: eligibles.slice(0, 2).map((e) => ({ idCompteTitre: e.idCompteTitre as number, quantite: 10 })),
      });
      expect(g.ordres).toHaveLength(2);
      await ordresGroupes.valider(tx, mo!, lecteurDe(mo!), g.id);
      await ordresGroupes.transmettre(tx, fo!, lecteurDe(fo!), g.id, { modeTransmission: 'PLATEFORME', referenceMarche: 'GRP-1' });
      const f = await ordresGroupes.fiche(tx, lecteurDe(fo!), g.id, fo!.login!);
      expect(f.groupe.statut).toBe('TRANSMIS');
    }));

  it('suspens de règlement : transaction dénouée sans confirmation dépositaire après la date de règlement', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [fo] = await porteurs(tx, 'FRONT_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 5_000_000, s.d);
      const titre = await titreBvmac(tx, 'ACT');
      const o = await ordres.saisir(tx, fo!, lecteurDe(fo!), saisie({ idCompteTitre: c.idCompteTitre, idTitre: titre.id, sens: 'ACHAT', quantite: 5 }));
      await ordres.valider(tx, mo!, lecteurDe(mo!), o.id);
      await ordres.transmettre(tx, fo!, lecteurDe(fo!), o.id, { modeTransmission: 'PLATEFORME', referenceMarche: 'X' });
      const e = await executions.saisirExecution(tx, fo!, lecteurDe(fo!), {
        idOrdre: o.id, dateExecution: null, heure: '10:00', quantite: 5, cours: 10_000, referenceMarche: 'EX-S', contrepartie: null,
      });
      await executions.validerTransaction(tx, mo!, lecteurDe(mo!), e.idOperation);
      await requete(tx).input('op', sql.BigInt, e.idOperation).query(`
        UPDATE tenue.operation SET date_valeur = DATEADD(DAY, -5, CAST(GETDATE() AS DATE)) WHERE id = @op`);
      const liste = await suspensReglement.lister(tx, lecteurDe(mo!), { page: 1 });
      expect(liste.lignes.some((x) => x.idOperation === e.idOperation)).toBe(true);
      await suspensReglement.confirmerDepositaire(tx, mo!, lecteurDe(mo!), e.idOperation, { dateExecution: s.d, referenceDepositaire: 'DC-1' });
      const apres = await suspensReglement.lister(tx, lecteurDe(mo!), { page: 1 });
      expect(apres.lignes.some((x) => x.idOperation === e.idOperation)).toBe(false);
    }));

  it('dépôt à terme : souscription validée puis remboursement du capital', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 2_000_000, s.d);
      const soldeAvant = await soldeEspeces(tx, c.idCompteEspeces);
      const banque = await requete(tx).query(`
        SELECT TOP (1) CAST(s.id AS INT) AS id FROM referentiel.societe s
        JOIN referentiel.societe_role r ON r.id_societe = s.id AND r.role = N'BANQUE'`);
      const idBanque = banque.recordset[0]?.id as number;
      expect(idBanque).toBeTruthy();
      let titre = await requete(tx).query(`
        SELECT TOP (1) CAST(ti.id AS INT) AS id FROM referentiel.titre ti JOIN referentiel.titre_dat d ON d.id_titre = ti.id`);
      if (!titre.recordset.length) {
        await requete(tx).query(`
          DECLARE @id BIGINT;
          INSERT INTO referentiel.titre (code, libelle, type_titre, statut, est_cote, cree_par)
          VALUES (N'DAT-TST', N'DAT essai', N'DAT', N'ACTIF', 0, N'test');
          SET @id = SCOPE_IDENTITY();
          INSERT INTO referentiel.titre_dat (id_titre, cree_par) VALUES (@id, N'test');`);
        titre = await requete(tx).query(`SELECT TOP (1) CAST(ti.id AS INT) AS id FROM referentiel.titre ti JOIN referentiel.titre_dat d ON d.id_titre = ti.id`);
      }
      const idTitre = titre.recordset[0]!.id as number;
      const pl = await placements.saisir(tx, bo!, lecteurDe(bo!), {
        idCompteTitre: c.idCompteTitre, idTitre, idSociete: idBanque, montant: 1_000_000, tauxClient: 5,
        dateDebut: s.d, dateFin: '2027-06-01', libelle: 'Essai DAT', reconductionTacite: false,
      });
      await placements.valider(tx, mo!, lecteurDe(mo!), pl.id);
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(soldeAvant - 1_000_000);
      const remb = await placements.saisirRemboursement(tx, bo!, lecteurDe(bo!), pl.id, { capitalRembourse: 1_000_000, interetsPayes: 25_000, montantIrcm: 0 });
      await placements.validerRemboursement(tx, mo!, lecteurDe(mo!), remb.id);
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(soldeAvant + 25_000);
    }));
});