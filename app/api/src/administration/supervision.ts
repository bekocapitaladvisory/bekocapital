import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { dateSql } from '../noyau/calendrier.js';
import { TAILLE_PAGE } from './journal.js';

export interface FiltreImports {
  page: number;
  statut?: string;
  format?: string;
}

export interface LotImport {
  id: number;
  reference: string;
  formatCode: string;
  typeFlux: string;
  dateSeance: string;
  nomFichier: string | null;
  lignesAcceptees: number;
  lignesRejetees: number;
  statut: string;
  creeLe: string;
  importePar: string | null;
  validePar: string | null;
}

export interface DetailImport {
  lot: LotImport;
  lignesParStatut: { statut: string; nombre: number }[];
  echantillonRejets: { numeroLigne: number; motif: string | null }[];
}

export interface ExecutionTraitement {
  id: number;
  codeTraitement: string;
  dateSeance: string | null;
  debut: string;
  fin: string | null;
  statut: string;
  lignesTraitees: number | null;
  compteRendu: string | null;
}

export interface FluxPlanifie {
  id: number;
  code: string;
  libelle: string;
  interlocuteur: string | null;
  sens: string;
  frequence: string | null;
  priorite: string | null;
  formatCode: string | null;
  obligatoire: boolean;
  actif: boolean;
}

const decouper = <T>(lignes: T[]) => ({ lignes: lignes.slice(0, TAILLE_PAGE), suivante: lignes.length > TAILLE_PAGE });

const versLot = (l: Record<string, unknown>): LotImport => ({
  id: Number(l.id),
  reference: l.reference as string,
  formatCode: l.formatCode as string,
  typeFlux: l.typeFlux as string,
  dateSeance: dateSql(l.dateSeance as Date),
  nomFichier: (l.nomFichier as string | null) ?? null,
  lignesAcceptees: Number(l.lignesAcceptees),
  lignesRejetees: Number(l.lignesRejetees),
  statut: l.statut as string,
  creeLe: l.creeLe as string,
  importePar: (l.importePar as string | null) ?? null,
  validePar: (l.validePar as string | null) ?? null,
});

export async function listerImports(ex: Executant, f: FiltreImports) {
  const r = await requete(ex)
    .input('statut', sql.NVarChar(32), f.statut ?? null)
    .input('format', sql.NVarChar(64), f.format ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT li.id, li.reference, ff.code AS formatCode, ff.type_flux AS typeFlux, s.date_seance AS dateSeance,
             li.nom_fichier AS nomFichier, li.lignes_acceptees AS lignesAcceptees, li.lignes_rejetees AS lignesRejetees,
             li.statut, li.cree_le AS creeLe, ui.login AS importePar, uv.login AS validePar
      FROM echange.lot_import li
      INNER JOIN echange.format_fichier ff ON ff.id = li.id_format_fichier
      INNER JOIN tenue.seance s ON s.id = li.id_seance
      LEFT JOIN securite.utilisateur ui ON ui.id = li.importe_par
      LEFT JOIN securite.utilisateur uv ON uv.id = li.valide_par
      WHERE (@statut IS NULL OR li.statut = @statut)
        AND (@format IS NULL OR ff.code = @format)
      ORDER BY li.cree_le DESC, li.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versLot));
}

export async function detailImport(ex: Executant, id: number): Promise<DetailImport> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT li.id, li.reference, ff.code AS formatCode, ff.type_flux AS typeFlux, s.date_seance AS dateSeance,
           li.nom_fichier AS nomFichier, li.lignes_acceptees AS lignesAcceptees, li.lignes_rejetees AS lignesRejetees,
           li.statut, li.cree_le AS creeLe, ui.login AS importePar, uv.login AS validePar
    FROM echange.lot_import li
    INNER JOIN echange.format_fichier ff ON ff.id = li.id_format_fichier
    INNER JOIN tenue.seance s ON s.id = li.id_seance
    LEFT JOIN securite.utilisateur ui ON ui.id = li.importe_par
    LEFT JOIN securite.utilisateur uv ON uv.id = li.valide_par
    WHERE li.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'LOT_IMPORT_INCONNU', 'Lot d’import introuvable.');
  const lot = versLot(r.recordset[0]!);
  const stats = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT statut, COUNT(*) AS nombre FROM echange.lot_import_ligne WHERE id_lot_import = @id GROUP BY statut ORDER BY statut`);
  const rejets = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT TOP 20 numero_ligne AS numeroLigne, motif_rejet AS motif
    FROM echange.lot_import_ligne WHERE id_lot_import = @id AND statut <> N'VALIDE' ORDER BY numero_ligne`);
  return {
    lot,
    lignesParStatut: stats.recordset.map((s) => ({ statut: s.statut as string, nombre: Number(s.nombre) })),
    echantillonRejets: rejets.recordset.map((l) => ({
      numeroLigne: Number(l.numeroLigne),
      motif: (l.motif as string | null) ?? null,
    })),
  };
}

export async function statutsImport(ex: Executant): Promise<string[]> {
  const r = await requete(ex).query(`SELECT DISTINCT statut FROM echange.lot_import ORDER BY statut`);
  return r.recordset.map((s) => s.statut as string);
}

export async function listerTraitements(ex: Executant, page: number) {
  const r = await requete(ex)
    .input('saut', sql.Int, (page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT et.id, et.code_traitement AS codeTraitement, s.date_seance AS dateSeance,
             et.debut, et.fin, et.statut, et.lignes_traitees AS lignesTraitees, et.compte_rendu AS compteRendu
      FROM securite.execution_traitement et
      LEFT JOIN tenue.seance s ON s.id = et.id_seance
      ORDER BY et.debut DESC, et.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  const lignes: ExecutionTraitement[] = r.recordset.map((t) => ({
    id: Number(t.id),
    codeTraitement: t.codeTraitement as string,
    dateSeance: t.dateSeance ? dateSql(t.dateSeance as Date) : null,
    debut: t.debut as string,
    fin: (t.fin as string | null) ?? null,
    statut: t.statut as string,
    lignesTraitees: t.lignesTraitees === null ? null : Number(t.lignesTraitees),
    compteRendu: (t.compteRendu as string | null) ?? null,
  }));
  return decouper(lignes);
}

export async function listerFluxPlanifies(ex: Executant): Promise<FluxPlanifie[]> {
  const r = await requete(ex).query(`
    SELECT fr.id, fr.code, fr.libelle, fr.interlocuteur, fr.sens, fr.frequence, fr.priorite,
           ff.code AS formatCode, fr.obligatoire, fr.actif
    FROM echange.flux_referentiel fr
    LEFT JOIN echange.format_fichier ff ON ff.id = fr.id_format_fichier
    ORDER BY fr.priorite, fr.code`);
  return r.recordset.map((f) => ({
    id: Number(f.id),
    code: f.code as string,
    libelle: f.libelle as string,
    interlocuteur: (f.interlocuteur as string | null) ?? null,
    sens: f.sens as string,
    frequence: (f.frequence as string | null) ?? null,
    priorite: (f.priorite as string | null) ?? null,
    formatCode: (f.formatCode as string | null) ?? null,
    obligatoire: Boolean(f.obligatoire),
    actif: Boolean(f.actif),
  }));
}

/** Point d’ancrage pour les jobs de fin de journée (RGM-016) : ils journalisent ici leur exécution. */
export async function enregistrerExecution(
  tx: sql.Transaction,
  entree: {
    codeTraitement: string;
    idSeance?: number | null;
    statut: string;
    lignesTraitees?: number | null;
    compteRendu?: string | null;
    creePar?: string | null;
  },
): Promise<number> {
  const r = await requete(tx)
    .input('code', sql.NVarChar(64), entree.codeTraitement)
    .input('seance', sql.BigInt, entree.idSeance ?? null)
    .input('statut', sql.NVarChar(32), entree.statut)
    .input('lignes', sql.Int, entree.lignesTraitees ?? null)
    .input('cr', sql.NVarChar(sql.MAX), entree.compteRendu ?? null)
    .input('auteur', sql.NVarChar(128), entree.creePar ?? null).query(`
      INSERT INTO securite.execution_traitement (code_traitement, id_seance, statut, lignes_traitees, compte_rendu, fin, cree_par)
      OUTPUT inserted.id
      VALUES (@code, @seance, @statut, @lignes, @cr,
              CASE WHEN @statut IN (N'TERMINE', N'ERREUR', N'ANNULE') THEN SYSUTCDATETIME() ELSE NULL END, @auteur)`);
  return Number(r.recordset[0]!.id);
}