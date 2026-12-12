import { AlertTriangle, CheckCircle, FileSpreadsheet, FileText, Info, Lock, Pencil, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  abandonnerTableau,
  apercuEtat,
  calculerTableau,
  enregistrerBrouillonTableau,
  exporterEtat,
  listerTableaux,
  messageErreur,
  validerTableau,
  type CorrectionEcheance,
  type Echeance,
  type FicheTitre,
  type TableauAmortissement as Tableau,
} from '../../api';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';
import { Visionneuse } from '../reporting/Bibliotheque';
import { REPARTITIONS, TYPES_DIFFERE } from './libelles';

const ETAT_TABLEAU = 'TABLEAU_AMORTISSEMENT';

const STATUT: Record<Tableau['statut'], { libelle: string; badge: string }> = {
  BROUILLON: { libelle: 'Brouillon', badge: 'badge b-amber' },
  VALIDE: { libelle: 'Validé', badge: 'badge b-green' },
  REMPLACE: { libelle: 'Remplacé', badge: 'badge b-grey' },
};
const PERIODE: Record<Echeance['typePeriode'], string> = { DIFFERE_PARTIEL: 'Différé partiel', DIFFERE_TOTAL: 'Différé total', NORMALE: 'Normale' };

type Saisie = CorrectionEcheance & { typePeriode: Echeance['typePeriode'] };
const saisie = ({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale, typePeriode }: Echeance): Saisie =>
  ({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale, typePeriode });
const CHAMPS: (keyof CorrectionEcheance)[] = ['dateEcheance', 'interets', 'interetsCapitalises', 'capitalRembourse', 'titresAmortis', 'valeurNominale'];
const differe = (a: Saisie, b: Saisie | undefined) => !b || CHAMPS.some((c) => a[c] !== b[c]);

/** Colonnes dépendantes d'un tableau en cours de correction, recalculées comme le fait le serveur (RGM-140). */
function cumuler(montantEmis: number, valeurNominale: number, quantite: boolean, lignes: Saisie[]) {
  let capital = montantEmis;
  let titres = Math.round(montantEmis / valeurNominale);
  return lignes.map((l, i) => {
    const e: Echeance = {
      numero: i + 1, ...l, nombreTitres: titres, capitalDebut: capital,
      annuite: l.interets - l.interetsCapitalises + l.capitalRembourse,
      capitalRestant: capital + l.interetsCapitalises - l.capitalRembourse,
      amortissement: titres ? l.capitalRembourse / titres : 0,
    };
    capital = e.capitalRestant;
    if (quantite || i === lignes.length - 1) titres -= l.titresAmortis;
    return e;
  });
}

interface Edition {
  lignes: Saisie[];
  /** Référence pour repérer les corrections : le calcul, ou le tableau validé révisé. */
  reference: Saisie[];
  figees: number[];
  versionSource: number | null;
  alertes: string[];
}

/** Tableau d'amortissement d'une obligation (RGM-083, EXF-297 à EXF-299) : versions, génération, correction, validation. */
export default function TableauAmortissement({ fiche, fermer, change }: { fiche: FicheTitre; fermer: () => void; change: () => void }) {
  const { moi, peut } = useSession();
  const peutGenerer = peut('REFERENTIEL.TITRES.MODIFIER');
  const peutValider = peut('REFERENTIEL.TITRES.VALIDER_TABLEAU');
  const [tableaux, setTableaux] = useState<Tableau[] | null>(null);
  const [choix, setChoix] = useState<number | null>(null);
  const [edition, setEdition] = useState<Edition | null>(null);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<{ message: string; details?: string[] } | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [pdf, setPdf] = useState<{ titre: string; url: string; nom: string } | null>(null);
  const peutEditer = peut('REPORTING.EDITER');

  const o = fiche.obligation;
  const montantEmis = Number(o?.montantEmis ?? 0);
  const valeurNominale = Number(fiche.valeurNominale ?? 0);
  const quantite = o?.modeAmortissement === 'CTI' || (o?.modeAmortissement === 'ACS' && o?.repartitionAmortissement === 'QUANTITE');

  const appliquer = (t: Tableau[]) => {
    setTableaux(t);
    setChoix((c) => (t.some((x) => x.id === c) ? c : (t.find((x) => x.statut === 'BROUILLON') ?? t.find((x) => x.statut === 'VALIDE') ?? t[0])?.id ?? null));
  };
  useEffect(() => {
    listerTableaux(fiche.id).then(appliquer, (e) => setErreur({ message: messageErreur(e) }));
  }, [fiche.id]);

  const signaler = (e: unknown) => {
    const d = (e as { details?: unknown }).details;
    setErreur({ message: messageErreur(e), details: Array.isArray(d) ? d.map(String) : undefined });
  };
  const agir = async (action: () => Promise<Tableau[]>, apres?: (t: Tableau[]) => void) => {
    setErreur(null);
    setOccupe(true);
    try {
      const t = await action();
      appliquer(t);
      apres?.(t);
      change();
    } catch (e) {
      signaler(e);
    } finally {
      setOccupe(false);
    }
  };

  const generer = async () => {
    setErreur(null);
    setOccupe(true);
    try {
      const r = await calculerTableau(fiche.id);
      const lignes = r.lignes.map(saisie);
      setMotif('');
      setEdition({ lignes, reference: lignes, figees: r.figees, versionSource: r.versionSource, alertes: r.alertes });
    } catch (e) {
      signaler(e);
    } finally {
      setOccupe(false);
    }
  };

  const valide = tableaux?.find((t) => t.statut === 'VALIDE') ?? null;
  const brouillon = tableaux?.find((t) => t.statut === 'BROUILLON') ?? null;
  const affiche = tableaux?.find((t) => t.id === choix) ?? null;
  const lignesEdition = useMemo(
    () => (edition ? cumuler(montantEmis, valeurNominale, quantite, edition.lignes) : null),
    [edition, montantEmis, valeurNominale, quantite],
  );
  const corrections = edition
    ? edition.lignes.length !== edition.reference.length ? edition.lignes.length : edition.lignes.filter((l, i) => differe(l, edition.reference[i])).length
    : 0;
  const motifExige = Boolean(valide) || corrections > 0;

  const enregistrer = () =>
    agir(() => enregistrerBrouillonTableau(fiche.id, edition!.lignes.map(({ typePeriode: _t, ...l }) => l), motif.trim() || null), () => {
      setEdition(null);
      setMotif('');
    });

  /** Édition de la version affichée par la bibliothèque d'états (EXF-299) : aperçu PDF ou fichier Excel. */
  const editer = async (format: 'pdf' | 'xlsx') => {
    if (!affiche) return;
    const parametres = { CodeTitre: fiche.code, Version: String(affiche.version) };
    setErreur(null);
    setOccupe(true);
    try {
      if (format === 'xlsx') await exporterEtat(ETAT_TABLEAU, parametres, 'xlsx');
      else setPdf({ titre: `Tableau d’amortissement — ${fiche.code} v${affiche.version}`, url: await apercuEtat(ETAT_TABLEAU, parametres), nom: `tableau-amortissement-${fiche.code.replace(/[^\w.-]+/g, '-')}-v${affiche.version}.pdf` });
    } catch (e) {
      signaler(e);
    } finally {
      setOccupe(false);
    }
  };
  const fermerPdf = () => {
    if (pdf) URL.revokeObjectURL(pdf.url);
    setPdf(null);
  };

  const corriger = (i: number, champ: keyof CorrectionEcheance, valeur: string) =>
    setEdition((e) => e && {
      ...e,
      lignes: e.lignes.map((l, k) => {
        if (k !== i) return l;
        const v = champ === 'dateEcheance' ? valeur : Number(valeur) || 0;
        // En différé total, les intérêts de la période sont capitalisés en totalité (RGM-137).
        return { ...l, [champ]: v, ...(champ === 'interets' && l.typePeriode === 'DIFFERE_TOTAL' ? { interetsCapitalises: v as number } : {}) };
      }),
    });

  // Rendu sous body : la fiche titre est collante (sticky) et piégerait la fenêtre sous la barre des raccourcis.
  return createPortal(
    <div className="overlay center">
      <div className="modal tableau-amortissement">
        <div className="modal-head row-between">
          <div>
            <h3>Tableau d’amortissement — {fiche.code}</h3>
            <div className="small muted">
              {nombre(montantEmis, 0)} émis · nominal {nombre(valeurNominale, 0)} · {nombre(montantEmis / (valeurNominale || 1), 0)} titres
              {o?.modeAmortissement && ` · ${o.modeAmortissement}`}
              {o?.modeAmortissement === 'ACS' && o.repartitionAmortissement && ` (${REPARTITIONS[String(o.repartitionAmortissement)]?.toLowerCase()})`}
              {Number(o?.nombreDifferes) > 0 && o?.modeAmortissement !== 'IFN' &&
                ` · ${o?.nombreDifferes} différé(s) ${TYPES_DIFFERE[String(o?.typeDiffere)]?.split(' ')[0]?.toLowerCase() ?? ''}`}
            </div>
          </div>
          <button className="btn ghost sm" onClick={fermer} aria-label="Fermer"><X /></button>
        </div>

        <div className="modal-body stack">
          {erreur && (
            <div className="banner danger">
              <AlertTriangle />
              <div>
                {erreur.message}
                {erreur.details && <ul className="liste-erreurs">{erreur.details.map((d) => <li key={d}>{d}</li>)}</ul>}
              </div>
            </div>
          )}

          {edition && lignesEdition ? (
            <>
              {edition.alertes.map((a) => <div key={a} className="banner warn"><Lock /> {a}</div>)}
              <div className="banner info">
                <Info />
                {edition.versionSource
                  ? `Nouvelle version établie à partir de la version ${edition.versionSource} validée. `
                  : 'Tableau calculé à partir de la fiche. '}
                Corrigez si besoin les dates, intérêts, capital, titres amortis ou nominal : les colonnes dépendantes sont recalculées.
                L’enregistrement crée un brouillon, validé ensuite par une autre personne.
              </div>
              <div className="field">
                <label>
                  Motif {valide ? `de la nouvelle version (remplace la v${valide.version})` : 'de la correction'}
                  {motifExige && <span className="neg"> *</span>}
                  {corrections > 0 && <span className="muted"> · {corrections} échéance(s) corrigée(s)</span>}
                </label>
                <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)}
                  placeholder={motifExige ? '10 caractères au moins' : 'Facultatif tant que le tableau calculé n’est pas modifié'} />
              </div>
              <Grille lignes={lignesEdition} corriger={corriger} reference={edition.reference} figees={edition.figees} />
              <Bilan lignes={lignesEdition} montantEmis={montantEmis} quantite={quantite} titresEmis={Math.round(montantEmis / (valeurNominale || 1))} />
            </>
          ) : (
            <>
              {tableaux && !tableaux.length && (
                <div className="vide-tableau muted">
                  Aucun tableau pour cette obligation. {peutGenerer ? 'Générez-le à partir des caractéristiques de la fiche.' : ''}
                </div>
              )}
              {tableaux && tableaux.length > 0 && (
                <div className="seg">
                  {tableaux.map((t) => (
                    <button key={t.id} className={choix === t.id ? 'on' : ''} onClick={() => setChoix(t.id)}>
                      v{t.version} · {STATUT[t.statut].libelle}
                    </button>
                  ))}
                </div>
              )}
              {affiche && (
                <>
                  <div className="row-between small">
                    <span className="muted">
                      <span className={STATUT[affiche.statut].badge}>{STATUT[affiche.statut].libelle}</span>{' '}
                      {affiche.generePar ? `Généré par ${affiche.generePar}` : `Créé par ${affiche.creePar ?? '—'}`} le {dateHeure(affiche.modifieLe ?? affiche.creeLe)}
                      {affiche.validePar && ` · validé par ${affiche.validePar} le ${dateHeure(affiche.valideLe)}`}
                    </span>
                    {affiche.motif && <span className="muted">Motif : {affiche.motif}</span>}
                  </div>
                  <Grille lignes={affiche.echeances} />
                  <Bilan lignes={affiche.echeances} montantEmis={montantEmis} quantite={quantite} titresEmis={Math.round(montantEmis / (valeurNominale || 1))} />
                </>
              )}
            </>
          )}
        </div>

        <div className="modal-foot">
          {edition ? (
            <>
              <button className="btn close" onClick={() => setEdition(null)} disabled={occupe}>Annuler</button>
              <button className="btn primary" onClick={enregistrer} disabled={occupe || (motifExige && motif.trim().length < 10)}>
                <Save /> Enregistrer le brouillon
              </button>
            </>
          ) : (
            <>
              {affiche && peutEditer && (
                <>
                  <button className="btn info" disabled={occupe} onClick={() => editer('pdf')}><FileText /> PDF</button>
                  <button className="btn" disabled={occupe} onClick={() => editer('xlsx')}><FileSpreadsheet /> Excel</button>
                  <span className="grow" />
                </>
              )}
              {brouillon && affiche?.id === brouillon.id && peutGenerer && (
                <>
                  <button className="btn danger" disabled={occupe} onClick={() => agir(() => abandonnerTableau(fiche.id, brouillon.id))}>
                    <Trash2 /> Abandonner
                  </button>
                  <button className="btn warning" disabled={occupe} onClick={() => {
                    setMotif(brouillon.motif ?? '');
                    const lignes = brouillon.echeances.map(saisie);
                    const source = valide?.echeances ?? [];
                    setEdition({
                      lignes, reference: lignes, versionSource: null, alertes: [],
                      figees: source.filter((e) => e.rembourse || e.utilisee).map((e) => e.numero),
                    });
                  }}>
                    <Pencil /> Corriger
                  </button>
                </>
              )}
              {brouillon && affiche?.id === brouillon.id && peutValider && (
                <button
                  className="btn primary"
                  disabled={occupe || brouillon.generePar === moi?.login}
                  title={brouillon.generePar === moi?.login ? 'Une autre personne doit valider le tableau que vous avez généré.' : undefined}
                  onClick={() => agir(() => validerTableau(fiche.id, brouillon.id))}
                >
                  <CheckCircle /> Valider la version {brouillon.version}
                </button>
              )}
              {peutGenerer && (
                <button className={`btn ${brouillon ? 'violet' : 'primary'}`} disabled={occupe} onClick={generer}>
                  <RefreshCw /> {tableaux?.length ? 'Générer une nouvelle version' : 'Générer le tableau'}
                </button>
              )}
              <button className="btn close" onClick={fermer}>Fermer</button>
            </>
          )}
        </div>
      </div>
      {pdf && <Visionneuse {...pdf} fermer={fermerPdf} />}
    </div>,
    document.body,
  );
}

function Grille({
  lignes,
  corriger,
  reference,
  figees = [],
}: {
  lignes: Echeance[];
  corriger?: (i: number, champ: keyof CorrectionEcheance, valeur: string) => void;
  reference?: Saisie[];
  figees?: number[];
}) {
  const cellule = (l: Echeance, i: number, champ: keyof CorrectionEcheance, decimales = 0) => {
    const valeur = l[champ];
    if (!corriger || figees.includes(l.numero)) {
      return champ === 'dateEcheance' ? jour(String(valeur)) : nombre(Number(valeur), decimales);
    }
    const modifie = reference?.[i] && reference[i]![champ] !== valeur;
    return (
      <input
        className={`input sm cellule-tableau ${modifie ? 'corrige' : ''}`}
        type={champ === 'dateEcheance' ? 'date' : 'number'}
        value={valeur}
        step="any"
        onChange={(e) => corriger(i, champ, e.target.value)}
      />
    );
  };
  return (
    <div className="table-wrap">
      <table className="tbl dense tableau-echeances">
        <thead>
          <tr>
            <th>N°</th><th>Type période</th><th>Échéance</th><th className="num">Titres</th><th className="num">Titres amortis</th>
            <th className="num">Nominal</th><th className="num">Capital début</th><th className="num">Intérêts</th>
            <th className="num">Intérêts capitalisés</th><th className="num">Capital remboursé</th><th className="num">Amortissement</th>
            <th className="num">Annuité</th><th className="num">Capital restant</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={l.numero} className={l.typePeriode !== 'NORMALE' ? 'differe' : ''}>
              <td className="tnum">
                {l.numero}
                {(l.rembourse || l.utilisee || figees.includes(l.numero)) && (
                  <span className="badge b-green" style={{ marginLeft: 6 }} title="Échéance traitée : elle ne peut plus changer">Traitée</span>
                )}
              </td>
              <td className="small">{PERIODE[l.typePeriode] ?? l.typePeriode}</td>
              <td>{cellule(l, i, 'dateEcheance')}</td>
              <td className="num tnum">{nombre(l.nombreTitres, 0)}</td>
              <td className="num tnum">{cellule(l, i, 'titresAmortis')}</td>
              <td className="num tnum">{cellule(l, i, 'valeurNominale', 2)}</td>
              <td className="num tnum">{nombre(l.capitalDebut, 0)}</td>
              <td className="num tnum">{cellule(l, i, 'interets')}</td>
              <td className="num tnum">{l.interetsCapitalises ? nombre(l.interetsCapitalises, 0) : '—'}</td>
              <td className="num tnum">{cellule(l, i, 'capitalRembourse')}</td>
              <td className="num tnum">{nombre(l.amortissement, 2)}</td>
              <td className="num tnum bold">{nombre(l.annuite, 0)}</td>
              <td className={`num tnum ${l.capitalRestant < 0 ? 'neg' : ''}`}>{nombre(l.capitalRestant, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ligne TOTAL et contrôles de RGM-142. */
function Bilan({ lignes, montantEmis, quantite, titresEmis }: { lignes: Echeance[]; montantEmis: number; quantite: boolean; titresEmis: number }) {
  const somme = (f: (l: Echeance) => number) => lignes.reduce((s, l) => s + f(l), 0);
  const capitalise = somme((l) => l.interetsCapitalises);
  const capital = somme((l) => l.capitalRembourse);
  const attendu = montantEmis + capitalise;
  const equilibre = Math.abs(capital - attendu) < 0.5;
  const titres = somme((l) => l.titresAmortis);
  return (
    <div className="kv bilan-tableau">
      <div><span className="muted">Total des intérêts</span> <b className="tnum">{nombre(somme((l) => l.interets), 0)}</b></div>
      {capitalise > 0 && <div><span className="muted">dont capitalisés</span> <b className="tnum">{nombre(capitalise, 0)}</b></div>}
      <div>
        <span className="muted">Capital remboursé</span>{' '}
        <b className={`tnum ${equilibre ? '' : 'neg'}`}>{nombre(capital, 0)}</b>
        {!equilibre && <span className="small neg"> (attendu : {nombre(attendu, 0)})</span>}
      </div>
      {quantite && (
        <div>
          <span className="muted">Titres amortis</span>{' '}
          <b className={`tnum ${titres === titresEmis ? '' : 'neg'}`}>{nombre(titres, 0)}</b>
          {titres !== titresEmis && <span className="small neg"> (émis : {nombre(titresEmis, 0)})</span>}
        </div>
      )}
      <div><span className="muted">Total des annuités</span> <b className="tnum">{nombre(somme((l) => l.annuite), 0)}</b></div>
    </div>
  );
}
