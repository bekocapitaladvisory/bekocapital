import { AlertTriangle, Calculator, CheckCircle, History, LineChart, Percent, PenLine, RotateCcw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { appel, messageErreur, type Seance } from '../../api';
import {
  apercuCourbe,
  calculerCourbe,
  calculerPrix,
  detailCourbe,
  emetteursObligataires,
  enregistrerEcartEmetteur,
  listerCourbes,
  listerEcartsEmetteur,
  listerPrix,
  proposerPoints,
  rejeterCourbe,
  rejeterPrix,
  saisirPrix,
  tauxCourbe,
  typesCourbe,
  validerCourbe,
  validerPrix,
  type Courbe,
  type DetailCourbe,
  type EcartEmetteur,
  type ApercuCourbe,
  type MethodeCourbe,
  type ParametresCourbe,
  type PointsProposes,
  type PrixTheorique,
} from '../../api/pricing';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

type Onglet = 'courbe' | 'prix' | 'ecarts' | 'historique';

const SEUIL_ECART = 0.03;
const pct = (x: number | null | undefined, d = 2) => (x == null ? '—' : `${nombre(x * 100, d)} %`);
const pb = (x: number | null | undefined) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${nombre(x * 10_000, 0)} pb`);
const LIBELLE_PARAMETRE: Record<string, string> = { beta0: 'β0', beta1: 'β1', beta2: 'β2', beta3: 'β3', tau: 'τ', tau2: 'τ2' };
const METHODES: Record<MethodeCourbe, string> = { NELSON_SIEGEL: 'Nelson-Siegel', SVENSSON: 'Svensson' };
/** Bornes du calibrage (service de calcul, courbe.py) : un paramètre qui les touche n'est pas déterminé par les points. */
const BOSSE_MAX = 0.2;
const aLaBorne = (x: number | null | undefined, borne: number) => x != null && Math.abs(Math.abs(x) - borne) < 1e-6;

function StatutCourbe({ c }: { c: Courbe }) {
  if (c.statut === 'VALIDEE') return <span className="badge b-green" title={c.validePar ? `Validée par ${c.validePar}` : undefined}>Validée</span>;
  if (c.statut === 'REJETEE') return <span className="badge b-grey">Rejetée</span>;
  if (!c.converge) return <span className="badge b-red">Non convergée</span>;
  return <span className="badge b-amber">À valider</span>;
}

/** Maturités affichées en racine carrée : le court terme, où se concentrent les titres, garde de la place. */
const GRADUATIONS_X = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20];

/**
 * Courbe affichée (enregistrée ou aperçu), courbe de référence (dernière validée antérieure) et points observés.
 * L'échelle des taux suit les points retenus ; les courbes l'élargissent d'au plus deux points. Ce qui la dépasse se
 * marque au bord. En deçà de la plus courte maturité retenue, la courbe est extrapolée : trait estompé.
 */
function Graphique({ courbe, apercu, reference, points }: {
  courbe: ParametresCourbe | null;
  apercu: boolean;
  reference: ParametresCourbe | null;
  points: { maturite: number; taux: number; retenu: boolean; libelle: string; residu: number | null }[];
}) {
  const L = 820, H = 340, G = 52, D = 16, Hh = 16, B = 34;
  const xMax = Math.max(5, Math.ceil(Math.max(0, ...points.filter((p) => p.retenu).map((p) => p.maturite))));
  const echantillon = (p: ParametresCourbe) => Array.from({ length: 161 }, (_, i) => {
    const m = 0.05 + ((xMax - 0.05) * i * i) / (160 * 160);
    return { m, t: tauxCourbe(p, m) };
  });
  const courbes = { affichee: courbe ? echantillon(courbe) : null, reference: reference ? echantillon(reference) : null };
  const observes = points.filter((p) => p.retenu).map((p) => p.taux);
  const mMin = Math.min(...points.filter((p) => p.retenu).map((p) => p.maturite), xMax);
  const pBas = observes.length ? Math.min(...observes) : 0.04;
  const pHaut = observes.length ? Math.max(...observes) : 0.1;
  const modele = [courbes.affichee, courbes.reference].flatMap((c) => c ?? []).filter((p) => p.m >= mMin).map((p) => p.t);
  const bas = Math.max(Math.min(pBas, ...modele), pBas - 0.02);
  const haut = Math.min(Math.max(pHaut, ...modele), pHaut + 0.02);
  const marge = Math.max((haut - bas) * 0.08, 0.0025);
  const pasY = [0.0025, 0.005, 0.01, 0.02, 0.05].find((pas) => (haut - bas + 2 * marge) / pas <= 8) ?? 0.1;
  const yMin = Math.floor((bas - marge) / pasY) * pasY;
  const yMax = Math.ceil((haut + marge) / pasY) * pasY;
  const etendue = yMax - yMin || 0.01;
  const x = (m: number) => G + ((L - G - D) * Math.sqrt(Math.min(Math.max(m, 0), xMax))) / Math.sqrt(xMax);
  const y = (t: number) => Hh + (H - Hh - B) * (1 - (Math.min(Math.max(t, yMin), yMax) - yMin) / etendue);
  const trace = (s: { m: number; t: number }[]) => s.map((p, i) => `${i ? 'L' : 'M'}${x(p.m).toFixed(1)},${y(p.t).toFixed(1)}`).join(' ');
  const graduationsY = Array.from({ length: Math.round(etendue / pasY) + 1 }, (_, i) => yMin + i * pasY);
  const extrapolee = (c: { m: number; t: number }[]) => c.filter((p) => p.m <= mMin);
  const ajustee = (c: { m: number; t: number }[]) => c.filter((p) => p.m >= mMin);
  const graduationsX = GRADUATIONS_X.filter((m) => m <= xMax);
  const titre = (p: (typeof points)[number]) =>
    `${p.libelle} · ${nombre(p.maturite, 2)} a · ${pct(p.taux, 3)}${p.residu != null ? ` · résidu ${pb(p.residu)}` : ''}${p.retenu ? '' : ' (écarté)'}`;
  return (
    <svg viewBox={`0 0 ${L} ${H}`} width="100%" role="img" aria-label="Courbe des taux et points observés">
      {graduationsY.map((t) => (
        <g key={t}>
          <line x1={G} x2={L - D} y1={y(t)} y2={y(t)} stroke="#eceff3" />
          <text x={G - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#6b7280">{nombre(t * 100, pasY < 0.005 ? 2 : 1)} %</text>
        </g>
      ))}
      {graduationsX.map((m) => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1={Hh} y2={H - B} stroke="#f3f4f6" />
          <text x={x(m)} y={H - B + 18} textAnchor="middle" fontSize={11} fill="#6b7280">{m < 1 ? `${Math.round(m * 12)} m` : `${m} a`}</text>
        </g>
      ))}
      {courbes.reference && <path d={trace(ajustee(courbes.reference))} fill="none" stroke="#C9A23F" strokeWidth={2} strokeDasharray="6 4" />}
      {points.map((p, i) => {
        const cx = x(p.maturite);
        if (p.taux > yMax || p.taux < yMin) {
          const haut = p.taux > yMax;
          const cy = haut ? Hh + 2 : H - B - 2;
          return (
            <path key={i} d={haut ? `M${cx - 4},${cy + 6} L${cx + 4},${cy + 6} L${cx},${cy} Z` : `M${cx - 4},${cy - 6} L${cx + 4},${cy - 6} L${cx},${cy} Z`}
              fill={p.retenu ? '#B42318' : 'none'} stroke={p.retenu ? '#B42318' : '#9ca3af'} strokeWidth={1.2}>
              <title>{`${titre(p)} — hors échelle`}</title>
            </path>
          );
        }
        const fort = p.retenu && p.residu != null && Math.abs(p.residu) > 0.01;
        return (
          <circle key={i} cx={cx} cy={y(p.taux)} r={p.retenu ? 4 : 3.5} fill={p.retenu ? (fort ? '#B42318' : '#2F7D6D') : 'none'}
            stroke={p.retenu ? (fort ? '#B42318' : '#2F7D6D') : '#9ca3af'} strokeWidth={1.5} opacity={p.retenu ? 0.85 : 0.8}>
            <title>{titre(p)}</title>
          </circle>
        );
      })}
      {courbes.affichee && (
        <>
          <path d={trace(extrapolee(courbes.affichee))} fill="none" stroke="#14315E" strokeWidth={1.5} strokeDasharray="2 4" opacity={0.35}>
            <title>Extrapolation : aucune maturité retenue en deçà de {nombre(mMin, 2)} an</title>
          </path>
          <path d={trace(ajustee(courbes.affichee))} fill="none" stroke="#14315E" strokeWidth={2.5} strokeDasharray={apercu ? '2 3' : undefined} />
        </>
      )}
    </svg>
  );
}

function Borne() {
  return (
    <span className="badge b-amber" style={{ marginLeft: 6 }}
      title="Paramètre arrêté à sa borne : les points ne le déterminent pas. Nelson-Siegel suffit sans doute.">borne</span>
  );
}

/** Taux du modèle aux maturités usuelles. */
function TauxCles({ courbe, reference }: { courbe: ParametresCourbe; reference: ParametresCourbe | null }) {
  return (
    <table className="tbl dense">
      <thead><tr><th>Maturité</th><th className="num">Taux</th>{reference && <th className="num">Variation</th>}</tr></thead>
      <tbody>
        {[0.25, 1, 2, 3, 5, 7, 10].map((m) => {
          const t = tauxCourbe(courbe, m);
          return (
            <tr key={m}>
              <td className="small">{m < 1 ? `${Math.round(m * 12)} mois` : `${m} an${m > 1 ? 's' : ''}`}</td>
              <td className="num bold">{pct(t, 2)}</td>
              {reference && <td className="num small muted">{pb(t - tauxCourbe(reference, m))}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface Edition {
  poids: number;
  /** Taux saisi en pourcentage (texte) ; vide : taux observé. */
  taux: string;
}

export default function Pricing() {
  const { peut, moi, seance: courante } = useSession();
  const calculer = peut('REFERENTIEL.PRICING.CALCULER');
  const valider = peut('REFERENTIEL.PRICING.VALIDER');
  const [seances, setSeances] = useState<Seance[]>([]);
  const [idSeance, setIdSeance] = useState<number | null>(null);
  const [types, setTypes] = useState<{ code: string; libelle: string }[]>([]);
  const [type, setType] = useState('');
  const [onglet, setOnglet] = useState<Onglet>('courbe');
  const [methode, setMethode] = useState<MethodeCourbe>('NELSON_SIEGEL');
  const [proposes, setProposes] = useState<PointsProposes | null>(null);
  const [editions, setEditions] = useState<Record<number, Edition>>({});
  const [courbes, setCourbes] = useState<Courbe[]>([]);
  const [idCourbe, setIdCourbe] = useState<number | null>(null);
  const [detail, setDetail] = useState<DetailCourbe | null>(null);
  const [prix, setPrix] = useState<PrixTheorique[]>([]);
  const [horsSeuil, setHorsSeuil] = useState(false);
  const [coches, setCoches] = useState<Set<number>>(new Set());
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [saisie, setSaisie] = useState(false);
  const [apercu, setApercu] = useState<ApercuCourbe | null>(null);
  const [apercuErreur, setApercuErreur] = useState<string | null>(null);
  /** Points ou méthode changés depuis le chargement : l'aperçu remplace la courbe enregistrée à l'écran. */
  const [modifie, setModifie] = useState(false);
  const [filtrePoints, setFiltrePoints] = useState<'tous' | 'retenus' | 'ecartes'>('tous');
  const demandeApercu = useRef(0);

  useEffect(() => {
    appel<Seance[]>('/seances').then((s) => {
      setSeances(s);
      setIdSeance((id) => id ?? (s.find((x) => x.statut === 'OUVERTE') ?? s[0])?.id ?? null);
    }, (e) => setErreur(messageErreur(e)));
    typesCourbe().then((t) => {
      setTypes(t);
      setType((x) => x || t[0]?.code || '');
    }, (e) => setErreur(messageErreur(e)));
  }, [courante?.ouverte?.id]);

  const dateSeance = seances.find((s) => s.id === idSeance)?.dateSeance ?? null;

  const chargerCourbes = useCallback(async (choisir?: number) => {
    if (!type) return;
    const liste = await listerCourbes(type);
    setCourbes(liste);
    setIdCourbe((id) => choisir ?? id ?? liste.find((c) => c.dateCourbe === dateSeance && c.statut !== 'REJETEE')?.id ?? null);
  }, [type, dateSeance]);

  const chargerPoints = useCallback(async () => {
    if (!idSeance) return;
    setProposes(null);
    try {
      const p = await proposerPoints(idSeance);
      setProposes(p);
      setEditions(Object.fromEntries(p.points.map((x) => [x.idTitre, { poids: x.poids, taux: '' }])));
      setModifie(false);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [idSeance]);

  const chargerPrix = useCallback(async () => {
    if (!idSeance) return;
    try {
      setPrix(await listerPrix(idSeance));
      setCoches(new Set());
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [idSeance]);

  useEffect(() => {
    setErreur(null);
    setIdCourbe(null);
    void chargerCourbes().catch((e) => setErreur(messageErreur(e)));
  }, [chargerCourbes]);
  useEffect(() => { void chargerPoints(); }, [chargerPoints]);
  useEffect(() => { void chargerPrix(); }, [chargerPrix]);
  useEffect(() => {
    if (!idCourbe) return setDetail(null);
    detailCourbe(idCourbe).then(setDetail, (e) => setErreur(messageErreur(e)));
  }, [idCourbe]);

  const executer = async (travail: () => Promise<string | void>) => {
    setEnvoi(true);
    setErreur(null);
    setInfo(null);
    try {
      const message = await travail();
      if (message) setInfo(message);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const tauxSaisi = (idTitre: number) => {
    const t = editions[idTitre]?.taux.trim().replace(',', '.').replace('%', '');
    if (!t) return null;
    const v = Number(t);
    return Number.isFinite(v) ? v / 100 : NaN;
  };

  const pointsSaisis = () =>
    (proposes?.points ?? []).map((p) => ({ idTitre: p.idTitre, poids: editions[p.idTitre]?.poids ?? p.poids, taux: tauxSaisi(p.idTitre) }));
  const editer = (idTitre: number, e: Edition) => {
    setEditions((m) => ({ ...m, [idTitre]: e }));
    setModifie(true);
  };

  // Aperçu recalculé à chaque changement des points, tant qu'aucune courbe enregistrée ne correspond à l'écran.
  const avecApercu = !!proposes?.points.length && !!type && (!detail || modifie);
  useEffect(() => {
    if (!avecApercu || !idSeance) return setApercu(null);
    const points = pointsSaisis();
    if (points.some((p) => p.taux != null && Number.isNaN(p.taux)) || !points.some((p) => p.poids > 0)) return;
    const n = ++demandeApercu.current;
    const minuterie = setTimeout(() => {
      apercuCourbe({ idSeance, typeCourbe: type, methode, points }).then(
        (a) => { if (n === demandeApercu.current) { setApercu(a); setApercuErreur(null); } },
        (e) => { if (n === demandeApercu.current) { setApercu(null); setApercuErreur(messageErreur(e)); } },
      );
    }, 400);
    return () => clearTimeout(minuterie);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avecApercu, idSeance, type, methode, editions]);

  const lancerCalcul = () => executer(async () => {
    if (!idSeance || !proposes) return;
    const points = pointsSaisis();
    const invalide = points.find((p) => p.taux != null && Number.isNaN(p.taux));
    if (invalide) throw new Error(`Taux saisi illisible pour ${proposes.points.find((p) => p.idTitre === invalide.idTitre)?.code}.`);
    const r = await calculerCourbe({ idSeance, typeCourbe: type, methode, points });
    setModifie(false);
    await chargerCourbes(r.id);
    if (!r.converge) return 'Courbe enregistrée, mais le calibrage n’a pas convergé : elle ne pourra pas être validée (ALR-083).';
    return r.anomalies.length
      ? `Courbe calculée. Variation anormale de ${r.anomalies.map((a) => LIBELLE_PARAMETRE[a.parametre]).join(', ')} : vérifiez les points (ALR-082).`
      : `Courbe calculée (écart-type des résidus ${pb(r.ecartTypeResidus)}) : elle attend la validation d’une autre personne.`;
  });

  const validerCourbeAffichee = () => executer(async () => {
    if (!detail) return;
    const anomalies = detail.controle.anomalies;
    if (anomalies.length && !confirm(`Variation anormale de ${anomalies.map((a) => LIBELLE_PARAMETRE[a.parametre]).join(', ')}. Valider quand même ?`)) return;
    await validerCourbe(detail.courbe.id, anomalies.length > 0);
    await chargerCourbes(detail.courbe.id);
    setDetail(await detailCourbe(detail.courbe.id));
    return 'Courbe validée : les prix théoriques de la séance peuvent être calculés.';
  });

  const rejeterCourbeAffichee = () => executer(async () => {
    if (!detail) return;
    const motif = prompt('Motif du rejet (10 caractères min.) :')?.trim();
    if (!motif) return;
    await rejeterCourbe(detail.courbe.id, motif);
    await chargerCourbes(detail.courbe.id);
    setDetail(await detailCourbe(detail.courbe.id));
    return 'Courbe rejetée.';
  });

  const lancerPrix = () => executer(async () => {
    if (!idSeance) return;
    const r = await calculerPrix(idSeance, type);
    await chargerPrix();
    return `${r.calcules} prix calculés sur la courbe du ${jour(r.dateCourbe)}`
      + (r.ecarts ? ` ; ${r.ecarts} écart(s) au cours de plus de 3 % (ALR-081).` : '.')
      + (r.sansEcheancier.length ? ` Sans échéancier validé : ${r.sansEcheancier.join(', ')}.` : '')
      + (r.echeancierIncomplet.length ? ` Échéancier qui ne rembourse pas le nominal : ${r.echeancierIncomplet.join(', ')}.` : '');
  });

  const decider = (accepter: boolean) => executer(async () => {
    if (!idSeance || !coches.size) return;
    if (accepter) {
      const r = await validerPrix(idSeance, [...coches]);
      await chargerPrix();
      return `${r.valides} prix validé(s)${r.remplaces ? `, ${r.remplaces} prix validé(s) auparavant remplacé(s)` : ''}.`;
    }
    const motif = prompt('Motif du rejet (10 caractères min.) :')?.trim();
    if (!motif) return;
    const r = await rejeterPrix(idSeance, [...coches], motif);
    await chargerPrix();
    return `${r.rejetes} prix rejeté(s).`;
  });

  const courbeAffichee = detail?.courbe ?? null;
  /** Ce que montrent le graphique et les indicateurs : l'aperçu s'il y en a un, sinon la courbe enregistrée. */
  const montree = avecApercu ? apercu?.courbe ?? null : courbeAffichee;
  const controle = avecApercu ? apercu?.controle ?? null : detail?.controle ?? null;
  const reference = controle?.reference ?? courbes.find((c) => c.statut === 'VALIDEE' && dateSeance != null && c.dateCourbe < dateSeance) ?? null;
  const taux = (p: { idTitre: number; taux: number }) => {
    const saisi = tauxSaisi(p.idTitre);
    return saisi != null && !Number.isNaN(saisi) ? saisi : p.taux;
  };
  const residus = new Map<number, number | null>(avecApercu
    ? (apercu?.residus ?? []).map((r) => [r.idTitre, taux(proposes!.points.find((p) => p.idTitre === r.idTitre) ?? { idTitre: r.idTitre, taux: r.tauxModele }) - r.tauxModele])
    : (detail?.observes ?? []).map((o) => [o.idTitre, o.tauxModele == null ? null : o.taux - o.tauxModele]));
  const pointsGraphique = (proposes?.points ?? []).map((p) => ({
    maturite: p.maturite, taux: taux(p), retenu: (editions[p.idTitre]?.poids ?? p.poids) > 0, libelle: p.code, residu: residus.get(p.idTitre) ?? null,
  }));
  const retenus = pointsGraphique.filter((p) => p.retenu).length;
  const lignesPoints = (proposes?.points ?? []).filter((p) => {
    const retenu = (editions[p.idTitre]?.poids ?? p.poids) > 0;
    return filtrePoints === 'tous' || (filtrePoints === 'retenus') === retenu;
  });
  const prixAffiches = useMemo(() => prix.filter((p) => !horsSeuil || (p.ecartMarche != null && Math.abs(p.ecartMarche) > SEUIL_ECART)), [prix, horsSeuil]);
  const cochables = prixAffiches.filter((p) => p.statut === 'CALCULE' && p.calculePar !== moi?.login);
  const ouverte = seances.find((s) => s.id === idSeance)?.statut === 'OUVERTE';

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Pricing et courbe des taux</h1>
          <div className="muted">Courbe du jour (Nelson-Siegel, Svensson en option), prix théoriques et indicateurs de risque des obligations (EXF-213, FON-10).</div>
        </div>
        <div className="row">
          <label className="field">
            <span className="small">Courbe</span>
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              {types.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="small">Séance</span>
            <select className="input" value={idSeance ?? ''} onChange={(e) => setIdSeance(Number(e.target.value))}>
              {seances.map((s) => <option key={s.id} value={s.id}>{jour(s.dateSeance)} · {s.statut === 'OUVERTE' ? 'ouverte' : 'clôturée'}</option>)}
            </select>
          </label>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && !erreur && <div className="banner info"><CheckCircle /> {info}</div>}

      <div className="card liquid">
        <div className="card-head gradient row-between filtres-liste">
          <div className="tabs inline">
            <button className={`tab ${onglet === 'courbe' ? 'on' : ''}`} onClick={() => setOnglet('courbe')}><LineChart /> Courbe du jour</button>
            <button className={`tab ${onglet === 'prix' ? 'on' : ''}`} onClick={() => setOnglet('prix')}><Calculator /> Prix théoriques</button>
            <button className={`tab ${onglet === 'ecarts' ? 'on' : ''}`} onClick={() => setOnglet('ecarts')}><Percent /> Écarts d’émetteur</button>
            <button className={`tab ${onglet === 'historique' ? 'on' : ''}`} onClick={() => setOnglet('historique')}><History /> Historique des courbes</button>
          </div>
        </div>

        {onglet === 'courbe' && (
          <div className="card-body stack">
            <div className="row-between">
              <div className="row">
                {avecApercu ? (
                  <>
                    <span className="bold">Aperçu · {METHODES[methode]}</span>
                    <span className="badge b-grey">Non enregistré</span>
                    <span className="xs muted">
                      {courbeAffichee ? 'Points modifiés depuis la courbe enregistrée.' : 'Aucune courbe enregistrée pour cette séance.'}
                      {calculer ? ' « Enregistrer la courbe » la soumet à validation.' : ' Le gérant ou le middle office l’enregistre.'}
                    </span>
                  </>
                ) : courbeAffichee ? (
                  <>
                    <span className="bold">Courbe du {jour(courbeAffichee.dateCourbe)} · {METHODES[courbeAffichee.methode]}</span>
                    <StatutCourbe c={courbeAffichee} />
                    <span className="xs muted">calculée par {courbeAffichee.calculePar ?? 'le serveur'} · {dateHeure(courbeAffichee.creeLe)}</span>
                  </>
                ) : (
                  <span className="muted">Aucune obligation cotée à cette séance.</span>
                )}
              </div>
              <div className="row">
                {(calculer || avecApercu) && (
                  <select className="input sm" value={methode} onChange={(e) => { setMethode(e.target.value as MethodeCourbe); setModifie(true); }}>
                    <option value="NELSON_SIEGEL">Nelson-Siegel</option>
                    <option value="SVENSSON">Svensson</option>
                  </select>
                )}
                {modifie && courbeAffichee && (
                  <button className="btn sm" disabled={envoi} onClick={() => void chargerPoints()}><RotateCcw /> Revenir à la courbe enregistrée</button>
                )}
                {calculer && (avecApercu || !courbeAffichee) && (
                  <button className="btn primary sm" disabled={envoi || !proposes || !retenus || !type} onClick={lancerCalcul}>
                    <Calculator /> Enregistrer la courbe ({retenus} points)
                  </button>
                )}
                {valider && !avecApercu && courbeAffichee?.statut === 'CALCULEE' && (
                  <>
                    <button className="btn danger sm" disabled={envoi} onClick={rejeterCourbeAffichee}><XCircle /> Rejeter</button>
                    <button className="btn success sm" disabled={envoi || !courbeAffichee.converge || courbeAffichee.calculePar === moi?.login}
                      title={courbeAffichee.calculePar === moi?.login ? 'Vous avez calculé cette courbe : une autre personne doit la valider.' : undefined}
                      onClick={validerCourbeAffichee}>
                      <CheckCircle /> Valider
                    </button>
                  </>
                )}
                {valider && !avecApercu && courbeAffichee?.statut === 'VALIDEE' && (
                  <button className="btn danger sm" disabled={envoi} onClick={rejeterCourbeAffichee}><RotateCcw /> Rejeter</button>
                )}
              </div>
            </div>

            {avecApercu && apercuErreur && <div className="banner warn"><AlertTriangle /> Aperçu impossible : {apercuErreur}</div>}
            {montree && 'converge' in montree && montree.converge === false && (
              <div className="banner danger"><AlertTriangle /> Le calibrage n’a pas convergé : la dernière courbe validée reste en vigueur (ALR-083).</div>
            )}
            {controle && controle.anomalies.length > 0 && montree && courbeAffichee?.statut !== 'REJETEE' && (
              <div className="banner warn">
                <AlertTriangle /> Variation anormale par rapport à la courbe du {jour(controle.reference!.dateCourbe)} :{' '}
                {controle.anomalies.map((a) => `${LIBELLE_PARAMETRE[a.parametre]} ${a.parametre.startsWith('tau') ? nombre(a.variation, 2) : pb(a.variation)}`
                  + ` (seuil ${a.parametre.startsWith('tau') ? nombre(a.seuil, 2) : pb(a.seuil).replace('+', '')})`).join(', ')}. Vérifiez les taux observés avant de valider (ALR-082).
              </div>
            )}

            <div className="pricing-grille">
              <div className="pricing-graphique">
                <Graphique courbe={montree} apercu={avecApercu} reference={reference} points={pointsGraphique} />
                <div className="xs muted">
                  <span style={{ color: '#14315E' }}>{avecApercu ? '┅' : '━'}</span> {avecApercu ? 'aperçu' : 'courbe enregistrée'}
                  {' · '}<span style={{ color: '#C9A23F' }}>╍</span> dernière courbe validée{reference ? ` (${jour(reference.dateCourbe)})` : ' : aucune'}
                  {' · '}<span style={{ color: '#2F7D6D' }}>●</span> point retenu · <span style={{ color: '#B42318' }}>●</span> résidu de plus de 100 pb
                  {' · '}○ point écarté · ▲ hors échelle. Maturités en racine carrée.
                </div>
              </div>
              <aside className="pricing-panneau stack">
                {montree ? (
                  <>
                    <div className="small bold">Taux du modèle</div>
                    <TauxCles courbe={montree} reference={reference} />
                    <dl className="kv pricing-parametres">
                      <dt title="Niveau de long terme">β0 · niveau</dt><dd>{pct(montree.beta0, 3)}</dd>
                      <dt title="Court terme moins long terme">β1 · pente</dt><dd>{pct(montree.beta1, 3)}</dd>
                      <dt>β2 · courbure</dt><dd>{pct(montree.beta2, 3)}{aLaBorne(montree.beta2, BOSSE_MAX) && <Borne />}</dd>
                      <dt>τ</dt><dd>{nombre(montree.tau, 3)} a</dd>
                      {montree.methode === 'SVENSSON' && (
                        <>
                          <dt>β3</dt><dd>{pct(montree.beta3, 3)}{aLaBorne(montree.beta3, BOSSE_MAX) && <Borne />}</dd>
                          <dt>τ2</dt><dd>{nombre(montree.tau2, 3)} a</dd>
                        </>
                      )}
                      <dt title="β0 + β1 : taux du modèle à maturité nulle">Taux instantané</dt>
                      <dd>{pct(montree.beta0 + montree.beta1, 3)}{aLaBorne(montree.beta0 + montree.beta1, 0) && <Borne />}</dd>
                      <dt>Écart-type des résidus</dt><dd>{pb(montree.ecartTypeResidus).replace('+', '')}</dd>
                      <dt>Points retenus</dt><dd>{retenus} sur {pointsGraphique.length}</dd>
                    </dl>
                  </>
                ) : (
                  <div className="muted small">{avecApercu && !apercuErreur ? 'Calibrage en cours…' : 'Pas de courbe à afficher.'}</div>
                )}
              </aside>
            </div>

            {proposes && (
              <div className="small muted">
                {proposes.points.length} obligation(s) cotée(s) à la séance du {jour(proposes.seance.date)}
                {proposes.nonCotes ? ` ; ${proposes.nonCotes} sans cours` : ''}
                {proposes.sansEcheancier.length ? ` ; sans échéancier validé : ${proposes.sansEcheancier.join(', ')}` : ''}
                {proposes.echeancierIncomplet.length
                  ? ` ; échéancier qui ne rembourse pas le nominal : ${proposes.echeancierIncomplet.join(', ')}` : ''}.
                Rendement actuariel au prix plein (cours de clôture + coupon couru). Les titres à moins de 3 mois et les rendements hors 0–25 % partent écartés.
              </div>
            )}
            <div className="row-between">
              <div className="seg">
                <button className={filtrePoints === 'tous' ? 'on' : ''} onClick={() => setFiltrePoints('tous')}>Tous ({pointsGraphique.length})</button>
                <button className={filtrePoints === 'retenus' ? 'on' : ''} onClick={() => setFiltrePoints('retenus')}>Retenus ({retenus})</button>
                <button className={filtrePoints === 'ecartes' ? 'on' : ''} onClick={() => setFiltrePoints('ecartes')}>
                  Écartés ({pointsGraphique.length - retenus})
                </button>
              </div>
              {!calculer && <span className="xs muted">Lecture seule : retenir, pondérer ou corriger un point demande le droit de calcul.</span>}
            </div>
            <div className="table-wrap pricing-points">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th className="col-actions" />
                    <th>Titre</th>
                    <th>Échéance</th>
                    <th className="num">Maturité</th>
                    <th className="num">Cours</th>
                    <th className="num">Rendement observé</th>
                    <th className="num">Taux saisi</th>
                    <th className="num">Poids</th>
                    <th className="num">Résidu</th>
                  </tr>
                </thead>
                <tbody>
                  {lignesPoints.map((p) => {
                    const e = editions[p.idTitre] ?? { poids: p.poids, taux: '' };
                    const r = residus.get(p.idTitre);
                    return (
                      <tr key={p.idTitre} style={{ opacity: e.poids > 0 ? 1 : 0.55 }}>
                        <td className="col-actions">
                          <input type="checkbox" checked={e.poids > 0} disabled={!calculer}
                            onChange={(x) => editer(p.idTitre, { ...e, poids: x.target.checked ? 1 : 0 })} aria-label={`Retenir ${p.code}`} />
                        </td>
                        <td className="small"><div className="mono bold">{p.code}</div><div className="xs muted">{p.emetteur ?? p.libelle}</div></td>
                        <td className="small">{jour(p.dateEcheance)}</td>
                        <td className="num small">{nombre(p.maturite, 2)} a</td>
                        <td className="num small">{nombre(p.cours, 2)}{!p.coursValide && <div className="xs faint">non validé</div>}</td>
                        <td className="num">{pct(p.taux, 3)}</td>
                        <td className="num">
                          {calculer ? (
                            <input className="input sm num" style={{ width: 80 }} inputMode="decimal" placeholder="—" value={e.taux}
                              onChange={(x) => editer(p.idTitre, { ...e, taux: x.target.value })} />
                          ) : <span className="muted">{e.taux || '—'}</span>}
                        </td>
                        <td className="num">
                          {calculer ? (
                            <select className="input sm" value={e.poids} onChange={(x) => editer(p.idTitre, { ...e, poids: Number(x.target.value) })}>
                              {[1, 0.8, 0.6, 0.4, 0.2, 0].map((w) => <option key={w} value={w}>{nombre(w, 1)}</option>)}
                            </select>
                          ) : <span className="small">{nombre(e.poids, 1)}</span>}
                        </td>
                        <td className={`num small ${r != null && Math.abs(r) > 0.01 ? 'neg bold' : 'muted'}`}>{r == null ? '—' : pb(r)}</td>
                      </tr>
                    );
                  })}
                  {proposes && !lignesPoints.length && <tr><td colSpan={9} className="vide-cell muted">Aucun point.</td></tr>}
                  {!proposes && <tr><td colSpan={9} className="vide-cell muted">Calcul des rendements…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {onglet === 'prix' && (
          <>
            <div className="card-body row-between">
              <label className="row small" style={{ color: 'inherit' }}>
                <input type="checkbox" checked={horsSeuil} onChange={(e) => setHorsSeuil(e.target.checked)} /> Écart au cours supérieur à 3 % seulement
              </label>
              <div className="row">
                {calculer && (
                  <>
                    <button className="btn violet sm" disabled={envoi || !idSeance || !ouverte} onClick={() => setSaisie(true)}><PenLine /> Saisir un prix</button>
                    <button className="btn primary sm" disabled={envoi || !idSeance || !type} onClick={lancerPrix}><Calculator /> Calculer les prix</button>
                  </>
                )}
                {valider && (
                  <>
                    <button className="btn success sm" disabled={envoi || !cochables.length} onClick={() => setCoches(new Set(cochables.map((p) => p.id)))}>
                      Tout cocher ({cochables.length})
                    </button>
                    <button className="btn danger sm" disabled={envoi || !coches.size} onClick={() => decider(false)}><XCircle /> Rejeter ({coches.size})</button>
                    <button className="btn success sm" disabled={envoi || !coches.size} onClick={() => decider(true)}><CheckCircle /> Valider ({coches.size})</button>
                  </>
                )}
              </div>
            </div>
            <div className="table-wrap">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th className="col-actions" />
                    <th>Titre</th>
                    <th>Échéance</th>
                    <th className="num">Pied de coupon</th>
                    <th className="num">Coupon couru</th>
                    <th className="num">Prix plein</th>
                    <th className="num">Cours</th>
                    <th className="num">Écart</th>
                    <th className="num">Rdt actuariel</th>
                    <th className="num">Duration</th>
                    <th className="num">Sensibilité</th>
                    <th className="num">Convexité</th>
                    <th className="num">Écart émetteur</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {prixAffiches.map((p) => {
                    const sien = p.calculePar === moi?.login;
                    const hors = p.ecartMarche != null && Math.abs(p.ecartMarche) > SEUIL_ECART;
                    return (
                      <tr key={p.id} className={coches.has(p.id) ? 'selected' : ''}>
                        <td className="col-actions">
                          {p.statut === 'CALCULE' && valider && (
                            <input type="checkbox" checked={coches.has(p.id)} disabled={envoi || sien}
                              title={sien ? 'Vous avez calculé ou saisi ce prix : une autre personne doit le valider.' : undefined}
                              onChange={() => setCoches((c) => {
                                const s = new Set(c);
                                if (s.has(p.id)) s.delete(p.id); else s.add(p.id);
                                return s;
                              })} />
                          )}
                        </td>
                        <td className="small"><div className="mono bold">{p.code}</div><div className="xs muted">{p.emetteur ?? p.libelle}</div></td>
                        <td className="small">{jour(p.dateEcheance)}</td>
                        <td className="num bold">{nombre(p.prixPiedCoupon, 2)}</td>
                        <td className="num small">{nombre(p.couponCouru, 2)}</td>
                        <td className="num small">{nombre(p.prix, 2)}</td>
                        <td className="num small">{p.prixMarche == null ? '—' : nombre(p.prixMarche, 2)}</td>
                        <td className="num">
                          {p.ecartMarche == null ? '—' : <span className={hors ? 'badge b-red' : 'small'}>{p.ecartMarche > 0 ? '+' : ''}{pct(p.ecartMarche)}</span>}
                        </td>
                        <td className="num small">{pct(p.tauxActuariel, 3)}</td>
                        <td className="num small">{nombre(p.duration, 3)}</td>
                        <td className="num small">{nombre(p.sensibilite, 3)}</td>
                        <td className="num small">{nombre(p.convexite, 2)}</td>
                        <td className="num small">{p.spread ? pb(p.spread) : '—'}</td>
                        <td className="small">
                          <span className={`badge ${p.source === 'MANUEL' ? 'b-violet' : 'b-blue'}`}>{p.source === 'MANUEL' ? 'Saisi' : 'Modèle'}</span>{' '}
                          {p.statut === 'VALIDE' ? <span className="badge b-green">Validé</span> : <span className="badge b-amber">À valider</span>}
                          <div className="xs faint">{p.statut === 'VALIDE' ? p.validePar : p.calculePar}{p.statut !== 'VALIDE' && p.prixValide != null ? ` · validé : ${nombre(p.prixValide, 2)}` : ''}</div>
                        </td>
                      </tr>
                    );
                  })}
                  {!prixAffiches.length && <tr><td colSpan={14} className="vide-cell muted">Aucun prix théorique pour cette séance.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card-body xs muted">
              Prix par titre, dans la devise du titre : chaque flux de l’échéancier validé actualisé au taux de la courbe à sa date, plus l’écart de l’émetteur ;
              prix plein = pied de coupon + coupon couru. Écart = (cours − pied de coupon) / pied de coupon. Sensibilité = duration / (1 + r).
              Le prix validé valorise les portefeuilles tant qu’aucun cours plus récent n’est validé (RGM-073).
            </div>
          </>
        )}

        {onglet === 'ecarts' && <EcartsEmetteur modifiable={calculer} jourMin={courante?.ouverte?.dateSeance ?? null} />}

        {onglet === 'historique' && (
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Date</th><th>Méthode</th><th className="num">β0</th><th className="num">β1</th><th className="num">β2</th><th className="num">τ</th>
                  <th className="num">Résidus</th><th>Calculée par</th><th>Validée par</th><th>Statut</th><th />
                </tr>
              </thead>
              <tbody>
                {courbes.map((c) => (
                  <tr key={c.id} className={c.id === idCourbe ? 'selected' : ''}>
                    <td className="small bold">{jour(c.dateCourbe)}</td>
                    <td className="small">{METHODES[c.methode]}</td>
                    <td className="num small">{pct(c.beta0, 3)}</td>
                    <td className="num small">{pct(c.beta1, 3)}</td>
                    <td className="num small">{pct(c.beta2, 3)}</td>
                    <td className="num small">{nombre(c.tau, 3)}</td>
                    <td className="num small">{pb(c.ecartTypeResidus).replace('+', '')}</td>
                    <td className="small">{c.calculePar ?? '—'}<div className="xs faint">{dateHeure(c.creeLe)}</div></td>
                    <td className="small">{c.validePar ?? '—'}{c.valideLe && <div className="xs faint">{dateHeure(c.valideLe)}</div>}</td>
                    <td><StatutCourbe c={c} /></td>
                    <td><button className="btn sm" onClick={() => { setIdCourbe(c.id); setOnglet('courbe'); }}>Afficher</button></td>
                  </tr>
                ))}
                {!courbes.length && <tr><td colSpan={11} className="vide-cell muted">Aucune courbe calculée.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {saisie && idSeance && proposes && (
        <SaisiePrix idSeance={idSeance} titres={proposes.points.map((p) => ({ id: p.idTitre, code: p.code, cours: p.cours }))}
          fermer={() => setSaisie(false)}
          fait={async (m) => { setSaisie(false); setInfo(m); await chargerPrix(); }} />
      )}
    </div>
  );
}

function SaisiePrix(props: { idSeance: number; titres: { id: number; code: string; cours: number }[]; fermer: () => void; fait: (message: string) => void }) {
  const [idTitre, setIdTitre] = useState<number>(props.titres[0]?.id ?? 0);
  const [valeur, setValeur] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = Number(valeur.replace(/\s/g, '').replace(',', '.'));
    if (!(v > 0)) return setErreur('Saisissez un prix pied de coupon positif.');
    setOccupe(true);
    setErreur(null);
    try {
      const r = await saisirPrix(props.idSeance, idTitre, v);
      props.fait(`Prix saisi (rendement ${pct(r.tauxActuariel, 3)}) : il attend la validation d’une autre personne.`);
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };
  return (
    <div className="overlay center">
      <form className="modal" onSubmit={enregistrer}>
        <div className="modal-head">
          <h3>Saisir un prix</h3>
          <div className="muted">Résultat d’adjudication ou prix communiqué : soumis à validation, il remplace le prix du modèle une fois validé.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <label className="field">
            <span className="small">Titre</span>
            <select className="input" value={idTitre} onChange={(e) => setIdTitre(Number(e.target.value))}>
              {props.titres.map((t) => <option key={t.id} value={t.id}>{t.code} · cours {nombre(t.cours, 2)}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="small">Prix pied de coupon, par titre</span>
            <input className="input num" inputMode="decimal" value={valeur} onChange={(e) => setValeur(e.target.value)} autoFocus />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe}>Enregistrer</button>
        </div>
      </form>
    </div>
  );
}

function EcartsEmetteur({ modifiable, jourMin }: { modifiable: boolean; jourMin: string | null }) {
  const [historique, setHistorique] = useState(false);
  const [liste, setListe] = useState<EcartEmetteur[]>([]);
  const [emetteurs, setEmetteurs] = useState<{ id: number; libelle: string | null }[]>([]);
  const [idEmetteur, setIdEmetteur] = useState<number | ''>('');
  const [points, setPoints] = useState('');
  const [date, setDate] = useState(jourMin ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const charger = useCallback(() => listerEcartsEmetteur(historique).then(setListe, (e) => setErreur(messageErreur(e))), [historique]);
  useEffect(() => { void charger(); }, [charger]);
  useEffect(() => { emetteursObligataires().then(setEmetteurs, (e) => setErreur(messageErreur(e))); }, []);
  useEffect(() => { if (jourMin) setDate((d) => d || jourMin); }, [jourMin]);

  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    const pbs = Number(points.replace(',', '.'));
    if (!idEmetteur || !Number.isFinite(pbs) || points.trim() === '') return setErreur('Choisissez un émetteur et saisissez l’écart en points de base.');
    setErreur(null);
    try {
      const r = await enregistrerEcartEmetteur({ idEmetteur, spread: pbs / 10_000, dateDebut: date });
      setInfo(r.inchange ? 'Écart inchangé.' : 'Écart enregistré : il s’applique aux prix calculés à compter de cette date.');
      setPoints('');
      await charger();
    } catch (x) {
      setErreur(messageErreur(x));
    }
  };

  return (
    <div className="card-body stack">
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && !erreur && <div className="banner info"><CheckCircle /> {info}</div>}
      <div className="small muted">
        Prime de risque d’un émetteur sur la courbe (ex. : OTA d’un État valorisée sur la courbe CEMAC plus son écart). Sans écart, la courbe seule s’applique.
      </div>
      {modifiable && (
        <form className="row" onSubmit={enregistrer}>
          <select className="input sm" value={idEmetteur} onChange={(e) => setIdEmetteur(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Émetteur…</option>
            {emetteurs.map((x) => <option key={x.id} value={x.id}>{x.libelle ?? `Émetteur ${x.id}`}</option>)}
          </select>
          <input className="input sm num" style={{ width: 110 }} inputMode="decimal" placeholder="Écart (pb)" value={points} onChange={(e) => setPoints(e.target.value)} />
          <input className="input sm" type="date" value={date} min={jourMin ?? undefined} onChange={(e) => setDate(e.target.value)} />
          <button className="btn primary sm" type="submit">Enregistrer</button>
        </form>
      )}
      <label className="row small" style={{ color: 'inherit' }}>
        <input type="checkbox" checked={historique} onChange={(e) => setHistorique(e.target.checked)} /> Inclure les écarts terminés
      </label>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Émetteur</th><th className="num">Écart</th><th>Depuis</th><th>Jusqu’au</th><th>Par</th><th /></tr></thead>
          <tbody>
            {liste.map((x) => (
              <tr key={x.id}>
                <td className="small">{x.emetteur ?? `Émetteur ${x.idEmetteur}`}</td>
                <td className="num">{pb(x.spread)}</td>
                <td className="small">{jour(x.dateDebut)}</td>
                <td className="small">{x.dateFin ? jour(x.dateFin) : '—'}</td>
                <td className="small">{x.par ?? '—'}</td>
                <td>{x.enVigueur ? <span className="badge b-green">En vigueur</span> : <span className="badge b-grey">{x.dateFin ? 'Terminé' : 'À venir'}</span>}</td>
              </tr>
            ))}
            {!liste.length && <tr><td colSpan={6} className="vide-cell muted">Aucun écart d’émetteur : la courbe s’applique telle quelle.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
