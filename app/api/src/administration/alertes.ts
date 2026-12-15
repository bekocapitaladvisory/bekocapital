import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser, type Valeur } from '../securite/depot.js';

export interface ConfigurationAlerte {
  id: number;
  typeAlerte: string;
  libelle: string | null;
  valeur: number | null;
  typeValeur: string | null;
  alerteClient: boolean;
  actif: boolean;
}

export interface RegleAlerte {
  id: number;
  code: string;
  libelle: string;
  famille: string;
  familleLibelle: string;
  nature: string;
  criticite: string;
  bloquant: boolean;
  version: number;
  dateDebut: string;
  dateFin: string | null;
  actif: boolean;
  montantSeuil: number | null;
  destinataires: string[];
}

export interface ScenarioLabFt {
  id: number;
  code: string;
  libelle: string;
  typeScenario: string;
  montantSeuil: number | null;
  periodeJours: number | null;
  nombreOperations: number | null;
  actif: boolean;
  dateDebut: string;
  dateFin: string | null;
}

const parseSeuil = (parametres: string | null): number | null => {
  if (!parametres) return null;
  try {
    const o = JSON.parse(parametres) as { montantSeuil?: number; seuil?: number };
    const v = o.montantSeuil ?? o.seuil;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};

export async function listerConfigurations(ex: Executant): Promise<ConfigurationAlerte[]> {
  const r = await requete(ex).query(`
    SELECT c.id, c.type_alerte AS typeAlerte, lv.libelle, c.valeur, c.type_valeur AS typeValeur,
           c.alerte_client AS alerteClient, c.actif
    FROM referentiel.configuration_alerte c
    LEFT JOIN referentiel.liste_valeur lv ON lv.code = c.type_alerte AND lv.code_domaine = N'TYPE_ALERTE'
    ORDER BY COALESCE(lv.libelle, c.type_alerte)`);
  return r.recordset.map((l) => ({
    id: Number(l.id),
    typeAlerte: l.typeAlerte as string,
    libelle: (l.libelle as string | null) ?? null,
    valeur: l.valeur === null ? null : Number(l.valeur),
    typeValeur: (l.typeValeur as string | null) ?? null,
    alerteClient: Boolean(l.alerteClient),
    actif: Boolean(l.actif),
  }));
}

export async function modifierConfiguration(
  tx: sql.Transaction,
  auteur: Auteur,
  id: number,
  saisie: { valeur: number | null; alerteClient: boolean; actif: boolean },
): Promise<void> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT id, type_alerte, valeur, alerte_client, actif FROM referentiel.configuration_alerte WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'CONFIG_ALERTE_INCONNUE', 'Type d’alerte introuvable.');
  const avant = r.recordset[0]!;
  if (saisie.valeur !== null && saisie.valeur < 0) throw new ErreurMetier(400, 'SEUIL_NEGATIF', 'Le seuil ne peut pas être négatif.');

  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('valeur', sql.Decimal(18, 4), saisie.valeur)
    .input('alerteClient', sql.Bit, saisie.alerteClient)
    .input('actif', sql.Bit, saisie.actif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE referentiel.configuration_alerte
      SET valeur = @valeur, alerte_client = @alerteClient, actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);

  const idEvt = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'CONFIG_ALERTE_MODIFIEE',
    entite: 'referentiel.configuration_alerte',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { type: avant.type_alerte, valeur: saisie.valeur, actif: saisie.actif },
  });
  const apres: Record<string, Valeur> = { valeur: saisie.valeur, alerte_client: saisie.alerteClient, actif: saisie.actif };
  const colonnesAvant: Record<string, Valeur> = {
    valeur: avant.valeur === null ? null : Number(avant.valeur),
    alerte_client: Boolean(avant.alerte_client),
    actif: Boolean(avant.actif),
  };
  await historiser(tx, idEvt, 'referentiel.configuration_alerte', id, colonnesAvant, apres);
}

export async function listerReglesCatalogue(ex: Executant, jour: string): Promise<RegleAlerte[]> {
  const r = await requete(ex).input('jour', sql.Date, jour).query(`
    SELECT ar.id, ar.code, ar.libelle, ar.famille, COALESCE(f.libelle, ar.famille) AS familleLibelle, ar.nature, ar.criticite,
           ar.bloquant, ar.version, ar.date_debut AS dateDebut, ar.date_fin AS dateFin, ar.actif, ar.parametres
    FROM referentiel.alerte_regle ar
    LEFT JOIN referentiel.liste_valeur f ON f.code_domaine = N'FAMILLE_ALERTE' AND f.code = ar.famille
    WHERE ar.date_debut <= @jour AND (ar.date_fin IS NULL OR ar.date_fin >= @jour)
    ORDER BY COALESCE(f.ordre, 999), ar.code, ar.version DESC`);
  const dest = new Map<number, string[]>();
  const d = await requete(ex).input('jour', sql.Date, jour).query(`
    SELECT d.id_alerte_regle AS id, d.code_profil AS profil
    FROM referentiel.alerte_regle_destinataire d
    INNER JOIN referentiel.alerte_regle ar ON ar.id = d.id_alerte_regle
    WHERE ar.date_debut <= @jour AND (ar.date_fin IS NULL OR ar.date_fin >= @jour)`);
  for (const row of d.recordset) {
    const id = Number(row.id);
    const liste = dest.get(id) ?? [];
    liste.push(row.profil as string);
    dest.set(id, liste);
  }
  return r.recordset.map((l) => ({
    id: Number(l.id),
    code: l.code as string,
    libelle: l.libelle as string,
    famille: l.famille as string,
    familleLibelle: l.familleLibelle as string,
    nature: l.nature as string,
    criticite: l.criticite as string,
    bloquant: Boolean(l.bloquant),
    version: Number(l.version),
    dateDebut: dateSql(l.dateDebut as Date),
    dateFin: l.dateFin ? dateSql(l.dateFin as Date) : null,
    actif: Boolean(l.actif),
    montantSeuil: parseSeuil(l.parametres as string | null),
    destinataires: dest.get(Number(l.id)) ?? [],
  }));
}

export async function basculerRegleCatalogue(tx: sql.Transaction, auteur: Auteur, id: number, actif: boolean): Promise<void> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT id, code, actif FROM referentiel.alerte_regle WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'REGLE_ALR_INCONNUE', 'Règle d’alerte introuvable.');
  const avant = r.recordset[0]!;
  if (Boolean(avant.actif) === actif) return;

  await requete(tx).input('id', sql.BigInt, id).input('actif', sql.Bit, actif).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE referentiel.alerte_regle SET actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);

  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: actif ? 'ALERTE_REGLE_ACTIVEE' : 'ALERTE_REGLE_DESACTIVEE',
    entite: 'referentiel.alerte_regle',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { code: avant.code, actif },
  });
}

export async function listerScenariosLabFt(ex: Executant, jour: string): Promise<ScenarioLabFt[]> {
  const r = await requete(ex).input('jour', sql.Date, jour).query(`
    SELECT id, code, libelle, type_scenario AS typeScenario, montant_seuil AS montantSeuil,
           periode_jours AS periodeJours, nombre_operations AS nombreOperations, actif,
           date_debut AS dateDebut, date_fin AS dateFin
    FROM conformite.scenario_alerte
    WHERE date_debut <= @jour AND (date_fin IS NULL OR date_fin >= @jour)
    ORDER BY code, date_debut DESC`);
  return r.recordset.map((l) => ({
    id: Number(l.id),
    code: l.code as string,
    libelle: l.libelle as string,
    typeScenario: l.typeScenario as string,
    montantSeuil: l.montantSeuil === null ? null : Number(l.montantSeuil),
    periodeJours: l.periodeJours === null ? null : Number(l.periodeJours),
    nombreOperations: l.nombreOperations === null ? null : Number(l.nombreOperations),
    actif: Boolean(l.actif),
    dateDebut: dateSql(l.dateDebut as Date),
    dateFin: l.dateFin ? dateSql(l.dateFin as Date) : null,
  }));
}

export async function modifierScenarioLabFt(
  tx: sql.Transaction,
  auteur: Auteur,
  id: number,
  saisie: { montantSeuil: number | null; periodeJours: number | null; nombreOperations: number | null; actif: boolean },
): Promise<void> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT id, code, montant_seuil, periode_jours, nombre_operations, actif
    FROM conformite.scenario_alerte WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SCENARIO_INCONNU', 'Scénario LAB-FT introuvable.');
  const avant = r.recordset[0]!;
  if (saisie.montantSeuil !== null && saisie.montantSeuil < 0) throw new ErreurMetier(400, 'SEUIL_NEGATIF', 'Le seuil ne peut pas être négatif.');
  if (saisie.periodeJours !== null && saisie.periodeJours < 1) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La période doit être d’au moins un jour.');
  if (saisie.nombreOperations !== null && saisie.nombreOperations < 1) throw new ErreurMetier(400, 'NOMBRE_INVALIDE', 'Le nombre d’opérations doit être d’au moins un.');

  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('montant', sql.Decimal(18, 4), saisie.montantSeuil)
    .input('periode', sql.Int, saisie.periodeJours)
    .input('nombre', sql.Int, saisie.nombreOperations)
    .input('actif', sql.Bit, saisie.actif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.scenario_alerte
      SET montant_seuil = @montant, periode_jours = @periode, nombre_operations = @nombre, actif = @actif,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);

  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'SCENARIO_LABFT_MODIFIE',
    entite: 'conformite.scenario_alerte',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { code: avant.code, ...saisie },
  });
}