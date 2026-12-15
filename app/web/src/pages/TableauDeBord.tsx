import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Briefcase,
  CalendarDays,
  ChevronRight,
  Clock,
  FileDown,
  FileSpreadsheet,
  Landmark,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  User,
  Wallet,
  X,
  AlertTriangle,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  chercherCiblesTableau,
  coursTitre,
  devisesTableau,
  exporterTableauDeBord,
  lireEvolution,
  lireTableauDeBord,
  titresCotes,
  type AlerteTableau,
  type CibleTableau,
  type EvolutionTableau,
  type FiltreTableau,
  type SegmentTableau,
  type TableauDeBord as Tableau,
  type TitreCote,
} from '../api';
import { Anneau, Barres, Courbes, Tendance, compact } from '../components/Graphiques';
import { jour } from '../format';
import { useSession } from '../session';

const COULEURS: Record<string, string> = {
  ESPECES: '#17845a', ACTIONS: '#124fb2', OBLIGATIONS: '#0e8f9c', BONS: '#6b4fb0', AUTRES: '#a8670d',
};

const ALERTES: Record<AlerteTableau['code'], { icone: LucideIcon; ton: string }> = {
  OPERATIONS_EN_ATTENTE: { icone: Clock, ton: 'ambre' },
  SUSPENS: { icone: Scale, ton: 'bleu' },
  CONFORMITE: { icone: ShieldAlert, ton: 'violet' },
  SOLDES_DEBITEURS: { icone: ArrowDownRight, ton: 'rouge' },
};

const PERIODES = [6, 12, 24, 36];
const SEGMENTS: { code: SegmentTableau | ''; libelle: string; aide: string }[] = [
  { code: '', libelle: 'Tous', aide: 'Toute la clientèle' },
  { code: 'RETAIL', libelle: 'Retail', aide: 'Personnes physiques' },
  { code: 'INSTITUTIONNEL', libelle: 'Institutionnel', aide: 'Personnes morales' },
];

/** Montant avec espaces insécables visibles (l'espace fine de fr-FR disparaît dans la police de l'application). */
const fmt = (v: number, d = 0) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v).replace(/\u202f/g, '\u00a0');
const pourcent = (v: number) => `${fmt(v, 2)}\u00a0%`;

const estFinDeMois = (d: string) => new Date(`${d}T12:00:00Z`).getUTCMonth() !== new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).getUTCMonth();
const mois = (aaaaMm: string) =>
  new Date(`${aaaaMm}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const jourCourt = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const etiquetteDate = (d: string) => (estFinDeMois(d) ? mois(d.slice(0, 7)) : jour(d).slice(0, 5));

/** Premier jour du mois situé `n` mois avant celui de `date`. */
function moisAvant(date: string, n: number) {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/** Tous les mois de la période, à zéro quand rien n'a été perçu. */
function moisDeLaPeriode(debut: string, fin: string) {
  const liste: string[] = [];
  for (let m = debut.slice(0, 7); m <= fin.slice(0, 7); ) {
    liste.push(m);
    const [a, mm] = m.split('-').map(Number) as [number, number];
    m = mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, '0')}`;
  }
  return liste;
}

const variation = (avant: number | undefined, apres: number | undefined) =>
  avant === undefined || apres === undefined || avant === 0 ? null : ((apres - avant) / Math.abs(avant)) * 100;

function Carte(props: { titre: string; sousTitre?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`tdb-carte ${props.className ?? ''}`}>
      <header className="tdb-carte-tete">
        <div>
          <h3>{props.titre}</h3>
          {props.sousTitre && <p>{props.sousTitre}</p>}
        </div>
        {props.actions}
      </header>
      <div className="tdb-carte-corps">{props.children}</div>
    </section>
  );
}

function Pastilles<T extends string | number>(props: { valeur: T; options: { code: T; libelle: string; aide?: string }[]; changer: (v: T) => void; label: string }) {
  return (
    <div className="tdb-pastilles" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={String(o.code)} type="button" role="radio" aria-checked={o.code === props.valeur} title={o.aide}
          className={o.code === props.valeur ? 'on' : ''} onClick={() => props.changer(o.code)}>
          {o.libelle}
        </button>
      ))}
    </div>
  );
}

/** Recherche instantanée d'un client ou d'un compte ; le choix s'affiche en étiquette amovible. */
function RechercheCible(props: { valeur: CibleTableau | null; changer: (c: CibleTableau | null) => void }) {
  const [texte, setTexte] = useState('');
  const [ouvert, setOuvert] = useState(false);
  const [resultats, setResultats] = useState<CibleTableau[]>([]);

  useEffect(() => {
    if (!ouvert) return;
    const t = setTimeout(() => chercherCiblesTableau(texte.trim()).then(setResultats, () => setResultats([])), 200);
    return () => clearTimeout(t);
  }, [texte, ouvert]);

  if (props.valeur) {
    const Icone = props.valeur.type === 'CLIENT' ? User : Briefcase;
    return (
      <div className="tdb-champ tdb-cible-choisie">
        <Icone />
        <span className="tdb-cible-type">{props.valeur.type === 'CLIENT' ? 'Client' : 'Compte'}</span>
        <span className="tdb-cible-libelle">{props.valeur.libelle}</span>
        <button type="button" onClick={() => props.changer(null)} aria-label="Retirer le filtre"><X /></button>
      </div>
    );
  }
  return (
    <div className="tdb-champ tdb-recherche">
      <Search />
      <input
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
        onFocus={() => setOuvert(true)}
        onBlur={() => setTimeout(() => setOuvert(false), 150)}
        placeholder="Toute la clientèle · rechercher un client ou un compte"
        aria-label="Client ou compte"
      />
      {ouvert && resultats.length > 0 && (
        <ul className="tdb-suggestions">
          {resultats.map((c) => (
            <li key={`${c.type}-${c.id}`}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); props.changer(c); setTexte(''); setOuvert(false); }}>
                {c.type === 'CLIENT' ? <User /> : <Briefcase />}
                <span className="tdb-cible-type">{c.type === 'CLIENT' ? 'Client' : 'Compte'}</span>
                <span className="tdb-cible-libelle">{c.libelle}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Tuile d'indicateur au dessin du portefeuille SDB (`kpi-tile`), avec sa tendance sur la période. */
function Indicateur(props: {
  libelle: string;
  icone: LucideIcon;
  valeur: ReactNode;
  complet?: string;
  unite?: string;
  pied?: ReactNode;
  tendance?: number[];
  ecart?: number | null;
  depuis?: string;
}) {
  const Icone = props.icone;
  const ecart = props.ecart ?? null;
  return (
    <div className="kpi-tile tdb-kpi">
      <Icone />
      <div>
        <div className="kpi-val tnum" title={props.complet}>
          {props.valeur}
          {props.unite && <small> {props.unite}</small>}
        </div>
        <div className="kpi-lbl">{props.libelle}</div>
        <div className="tdb-kpi-pied">
          {ecart !== null && (
            <span className={`tdb-ecart ${ecart >= 0 ? 'hausse' : 'baisse'}`}>
              {ecart >= 0 ? <ArrowUpRight /> : <ArrowDownRight />}
              {fmt(Math.abs(ecart), 2)}&nbsp;%
            </span>
          )}
          <span>{ecart !== null && props.depuis ? `depuis le ${jour(props.depuis)}` : props.pied}</span>
        </div>
      </div>
      {props.tendance && props.tendance.length > 1 && (
        <div className="tdb-kpi-tendance">
          <Tendance valeurs={props.tendance} couleur="var(--ton)" hauteur={34} />
        </div>
      )}
    </div>
  );
}

/**
 * Tableau de bord de la page d'accueil (EXF-111 à 116) : situation à la date d'arrêté, répartition par classe
 * d'actifs totalisant 100 %, zone d'alertes selon les droits, évolutions et export PDF ou Excel.
 */
export default function TableauDeBord() {
  const { peut } = useSession();
  const [date, setDate] = useState('');
  const [cible, setCible] = useState<CibleTableau | null>(null);
  const [segment, setSegment] = useState<SegmentTableau | ''>('');
  const [devise, setDevise] = useState('');
  const [devises, setDevises] = useState<string[]>([]);
  const [tableau, setTableau] = useState<Tableau | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [version, setVersion] = useState(0);
  const [export_, setExport] = useState<'pdf' | 'xlsx' | null>(null);
  const [duree, setDuree] = useState(12);
  const [evolution, setEvolution] = useState<EvolutionTableau | null>(null);
  const [erreurEvolution, setErreurEvolution] = useState<string | null>(null);

  const filtre = useMemo<FiltreTableau>(() => ({
    date: date || undefined,
    idClient: cible?.type === 'CLIENT' ? cible.id : undefined,
    idCompteTitre: cible?.type === 'COMPTE' ? cible.id : undefined,
    segment: segment || undefined,
    devise: devise || undefined,
  }), [date, cible, segment, devise]);

  useEffect(() => {
    devisesTableau().then(setDevises, () => setDevises([]));
  }, []);

  useEffect(() => {
    let actif = true;
    setChargement(true);
    lireTableauDeBord(filtre).then(
      (t) => { if (actif) { setTableau(t); setErreur(null); } },
      (e: Error) => { if (actif) setErreur(e.message); },
    ).finally(() => { if (actif) setChargement(false); });
    return () => { actif = false; };
  }, [filtre, version]);

  const arrete = tableau?.arrete;
  const debut = arrete ? moisAvant(arrete, duree) : null;
  useEffect(() => {
    if (!arrete || !debut) return;
    let actif = true;
    setEvolution(null);
    lireEvolution({ ...filtre, date: undefined, debut, fin: arrete }).then(
      (e) => { if (actif) { setEvolution(e); setErreurEvolution(null); } },
      (e: Error) => { if (actif) setErreurEvolution(e.message); },
    );
    return () => { actif = false; };
  }, [filtre, arrete, debut, version]);

  const exporter = async (format: 'pdf' | 'xlsx') => {
    setExport(format);
    try {
      await exporterTableauDeBord(filtre, format);
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setExport(null);
    }
  };

  const t = tableau;
  const d = t?.devise ?? '';
  const points = evolution?.portefeuille ?? [];
  const precedent = points.at(-2);
  const enAttente = t?.alertes.find((a) => a.code === 'OPERATIONS_EN_ATTENTE');

  return (
    <div className="tableau-de-bord">
      <div className="tdb-barre">
        <label className="tdb-champ tdb-date" title="Date d’arrêté ; vide : la séance ouverte">
          <CalendarDays />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date d’arrêté" />
        </label>
        <RechercheCible valeur={cible} changer={setCible} />
        <Pastilles label="Segment" valeur={segment} options={SEGMENTS} changer={setSegment} />
        <label className="tdb-champ tdb-devise">
          <Banknote />
          <select value={devise} onChange={(e) => setDevise(e.target.value)} aria-label="Devise">
            <option value="">{t && !devise ? t.devise : 'Devise de référence'}</option>
            {devises.filter((x) => x !== t?.devise || devise).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <div className="tdb-barre-actions">
          <button type="button" className="btn primary" onClick={() => setVersion((v) => v + 1)} disabled={chargement}>
            <RefreshCw className={chargement ? 'tourne' : undefined} /> Actualiser
          </button>
          {peut('COMPTE.MOUVEMENTS.EXPORTER') && (
            <>
              <button type="button" className="btn" onClick={() => void exporter('pdf')} disabled={!t || export_ !== null}>
                <FileDown /> {export_ === 'pdf' ? 'Export…' : 'PDF'}
              </button>
              <button type="button" className="btn" onClick={() => void exporter('xlsx')} disabled={!t || export_ !== null}>
                <FileSpreadsheet /> {export_ === 'xlsx' ? 'Export…' : 'Excel'}
              </button>
            </>
          )}
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      {t && (
        <>
          <div className="tdb-contexte">
            <span className="tdb-etiquette"><CalendarDays /> Arrêté au {jour(t.arrete)}</span>
            {t.seance && (
              <span className={`tdb-etiquette ${t.seance.ouverte ? 'ouverte' : ''}`}>
                <i /> {t.seance.ouverte ? 'Séance ouverte' : `Dernière séance : ${jour(t.seance.date)}`}
              </span>
            )}
            {[t.filtres.client, t.filtres.compte, t.filtres.segment].filter(Boolean).map((f) => (
              <span key={f} className="tdb-etiquette filtre">{f}</span>
            ))}
            <span className="tdb-contexte-note">Titres conservés, hors comptes non dépositaires · dernier cours connu à la date</span>
          </div>

          <div className="kpi-strip tdb-indicateurs">
            <Indicateur
              libelle="Valorisation globale"
              icone={Wallet}
              valeur={compact(t.indicateurs.globale)}
              complet={`${fmt(t.indicateurs.globale)} ${d}`}
              unite={d}
              tendance={points.map((p) => p.globale)}
              ecart={variation(precedent?.globale, points.at(-1)?.globale)}
              depuis={precedent?.date}
              pied={`Espèces + titres · ${t.indicateurs.comptesTitres} comptes`}
            />
            <Indicateur
              libelle="Valorisation titres"
              icone={Landmark}
              valeur={compact(t.indicateurs.titres)}
              complet={`${fmt(t.indicateurs.titres)} ${d}`}
              unite={d}
              tendance={points.map((p) => p.titres)}
              ecart={variation(precedent?.titres, points.at(-1)?.titres)}
              depuis={precedent?.date}
              pied="Coupons courus compris"
            />
            <Indicateur
              libelle="Espèces"
              icone={Banknote}
              valeur={<span className={t.indicateurs.especes < 0 ? 'neg' : undefined}>{compact(t.indicateurs.especes)}</span>}
              complet={`${fmt(t.indicateurs.especes, 2)} ${d}`}
              unite={d}
              tendance={points.map((p) => p.especes)}
              pied={t.soldesDebiteurs.length
                ? <span className="neg">{t.soldesDebiteurs.length} solde(s) débiteur(s)</span>
                : `${t.indicateurs.comptesEspeces} comptes · aucun solde débiteur`}
            />
            <Indicateur
              libelle="En attente de validation"
              icone={Clock}
              valeur={enAttente ? fmt(enAttente.nombre) : '—'}
              unite="opérations"
              pied={enAttente?.lien
                ? <Link to={enAttente.lien}>Voir les séances <ChevronRight /></Link>
                : enAttente ? 'Saisies non encore validées' : 'Hors de vos droits'}
            />
          </div>

          <div className="tdb-grille-principale">
            <Carte
              titre="Évolution du portefeuille"
              sousTitre={`Valorisation en fin de mois et à la date d’arrêté · ${d}`}
              actions={<Pastilles label="Période" valeur={duree} changer={setDuree} options={PERIODES.map((p) => ({ code: p, libelle: `${p} M`, aide: `${p} mois` }))} />}
            >
              <div className="tdb-legende">
                <span><i style={{ background: 'var(--primary)' }} />Valorisation globale</span>
                <span><i className="pointille" style={{ borderColor: 'var(--teal)' }} />Titres</span>
                {points.length > 1 && (() => {
                  const e = variation(points[0]!.globale, points.at(-1)!.globale);
                  return e === null ? null : (
                    <span className={`tdb-ecart ${e >= 0 ? 'hausse' : 'baisse'}`}>
                      {e >= 0 ? <ArrowUpRight /> : <ArrowDownRight />}{fmt(Math.abs(e), 2)}&nbsp;% sur la période
                    </span>
                  );
                })()}
              </div>
              {erreurEvolution && <div className="banner danger">{erreurEvolution}</div>}
              {!evolution && !erreurEvolution && <div className="tdb-squelette" />}
              {evolution && (
                <Courbes
                  hauteur={260}
                  etiquettes={points.map((p) => etiquetteDate(p.date))}
                  formatBulle={(v) => `${fmt(v)} ${d}`}
                  series={[
                    { nom: 'Valorisation globale', couleur: 'var(--primary)', valeurs: points.map((p) => p.globale), aire: true },
                    { nom: 'Titres', couleur: 'var(--teal)', valeurs: points.map((p) => p.titres), pointille: true },
                  ]}
                />
              )}
            </Carte>
            <Repartition tableau={t} />
          </div>

          <div className={`tdb-grille-bas ${peut('REFERENTIEL.COURS.CONSULTER') ? '' : 'deux'}`}>
            <ZoneAlertes tableau={t} />
            <FraisCourtage evolution={evolution} devise={d} />
            {peut('REFERENTIEL.COURS.CONSULTER') && evolution && <CoursTitre debut={evolution.debut} fin={evolution.fin} />}
          </div>
        </>
      )}
      {!t && !erreur && (
        <div className="kpi-strip tdb-indicateurs">
          {[0, 1, 2, 3].map((i) => <div key={i} className="tdb-squelette tdb-squelette-kpi" />)}
        </div>
      )}
    </div>
  );
}

function Repartition({ tableau: t }: { tableau: Tableau }) {
  const total = t.repartition.reduce((s, r) => s + r.pourcentage, 0);
  return (
    <Carte titre="Répartition par classe d’actifs" sousTitre="Mêmes pourcentages dans l’anneau et la liste · total 100 %">
      <div className="tdb-repartition">
        <Anneau
          parts={t.repartition.map((r) => ({ code: r.code, valeur: r.valeur, couleur: COULEURS[r.code] ?? 'var(--muted)' }))}
          centre={<><span className="tdb-anneau-libelle">Total</span><strong>{compact(t.indicateurs.globale)}</strong><span className="tdb-anneau-libelle">{t.devise}</span></>}
        />
        <ul className="tdb-classes">
          {t.repartition.map((r) => (
            <li key={r.code} className={r.valeur === 0 ? 'vide' : undefined}>
              <div className="tdb-classe-tete">
                <span><i style={{ background: COULEURS[r.code] ?? 'var(--muted)' }} />{r.libelle}</span>
                <b>{pourcent(r.pourcentage)}</b>
              </div>
              <div className="tdb-jauge"><span style={{ width: `${Math.max(0, Math.min(100, r.pourcentage))}%`, background: COULEURS[r.code] ?? 'var(--muted)' }} /></div>
              <div className={`tdb-classe-valeur ${r.valeur < 0 ? 'neg' : ''}`}>{fmt(r.valeur, 2)} {t.devise}</div>
            </li>
          ))}
          {!t.repartition.length && <li className="small muted">Aucun avoir à cette date.</li>}
          <li className="tdb-classes-total">
            <span>Total</span>
            <b>{fmt(t.indicateurs.globale, 2)} {t.devise}</b>
            <b>{pourcent(t.repartition.length ? total : 0)}</b>
          </li>
        </ul>
      </div>
    </Carte>
  );
}

function ZoneAlertes({ tableau: t }: { tableau: Tableau }) {
  const total = t.alertes.reduce((s, a) => s + a.nombre, 0);
  return (
    <Carte titre="Zone d’alertes" sousTitre="Selon vos droits" actions={<span className={`tdb-compteur ${total ? 'actif' : ''}`}>{fmt(total)}</span>}>
      <ul className="tdb-alertes">
        {t.alertes.map((a) => {
          const { icone: Icone, ton } = ALERTES[a.code];
          const contenu = (
            <>
              <span className={`tdb-icone ton-${a.nombre ? ton : 'gris'}`}><Icone /></span>
              <span className="tdb-alerte-texte">
                <b>{a.libelle}</b>
                <small>{a.nombre ? a.detail ?? 'À examiner' : 'Rien à signaler'}</small>
              </span>
              <span className={`tdb-alerte-nombre ${a.nombre ? `ton-${ton}` : ''}`}>{fmt(a.nombre)}</span>
              {a.lien && a.nombre > 0 && <ChevronRight className="tdb-chevron" />}
            </>
          );
          return (
            <li key={a.code}>
              {a.lien && a.nombre ? <Link to={a.lien} className="tdb-alerte">{contenu}</Link> : <div className="tdb-alerte">{contenu}</div>}
            </li>
          );
        })}
      </ul>
      {t.soldesDebiteurs.length > 0 && (
        <ul className="tdb-debiteurs">
          {t.soldesDebiteurs.map((s) => (
            <li key={s.idCompteTitre}>
              <Link to={`/comptes/${s.idCompteTitre}`}>
                <span>{s.compte}{s.titulaire ? ` · ${s.titulaire}` : ''}</span>
                <b className="neg">{fmt(s.solde, 2)}</b>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Carte>
  );
}

function FraisCourtage({ evolution, devise }: { evolution: EvolutionTableau | null; devise: string }) {
  const frais = useMemo(() => {
    if (!evolution) return null;
    const parMois = new Map(evolution.frais.map((f) => [f.mois, f]));
    return moisDeLaPeriode(evolution.debut, evolution.fin).map((m) => parMois.get(m) ?? { mois: m, courtage: 0, operations: 0 });
  }, [evolution]);
  const total = frais?.reduce((s, f) => s + f.courtage, 0) ?? 0;
  const operations = frais?.reduce((s, f) => s + f.operations, 0) ?? 0;
  return (
    <Carte titre="Frais de courtage" sousTitre={`Perçus par mois · ${devise}`}>
      {frais ? (
        <>
          <div className="tdb-chiffres">
            <div><small>Total de la période</small><b>{fmt(total)}</b></div>
            <div><small>Moyenne mensuelle</small><b>{fmt(frais.length ? total / frais.length : 0)}</b></div>
            <div><small>Opérations</small><b>{fmt(operations)}</b></div>
          </div>
          <Barres
            hauteur={200}
            nom="Courtage"
            couleur="#124fb2"
            etiquettes={frais.map((f) => mois(f.mois))}
            valeurs={frais.map((f) => f.courtage)}
            formatBulle={(v) => `${fmt(v)} ${devise}`}
            detail={(i) => `${fmt(frais[i]!.operations)} opération(s)`}
          />
        </>
      ) : <div className="tdb-squelette" />}
    </Carte>
  );
}

function CoursTitre(props: { debut: string; fin: string }) {
  const [titres, setTitres] = useState<TitreCote[] | null>(null);
  const [idTitre, setIdTitre] = useState<number | null>(null);
  const [cours, setCours] = useState<{ date: string; cours: number }[] | null>(null);

  useEffect(() => {
    titresCotes().then((l) => { setTitres(l); setIdTitre((id) => id ?? l[0]?.id ?? null); }, () => setTitres([]));
  }, []);

  useEffect(() => {
    if (!idTitre) return;
    let actif = true;
    setCours(null);
    coursTitre(idTitre, props.debut, props.fin).then((c) => { if (actif) setCours(c); }, () => { if (actif) setCours([]); });
    return () => { actif = false; };
  }, [idTitre, props.debut, props.fin]);

  const titre = titres?.find((x) => x.id === idTitre);
  const valeurs = cours?.map((c) => c.cours) ?? [];
  const e = variation(valeurs[0], valeurs.at(-1));
  return (
    <Carte
      titre="Cours d’un titre"
      sousTitre="Cours de clôture validés sur la période"
      actions={
        <select className="tdb-select" value={idTitre ?? ''} onChange={(ev) => setIdTitre(Number(ev.target.value) || null)} aria-label="Titre">
          {!titres?.length && <option value="">Aucun titre coté</option>}
          {titres?.map((x) => <option key={x.id} value={x.id}>{x.code}{x.libelle !== x.code ? ` — ${x.libelle}` : ''}</option>)}
        </select>
      }
    >
      {titre && (
        <div className="tdb-chiffres">
          <div><small>Dernier cours</small><b>{fmt(titre.dernierCours, titre.dernierCours % 1 ? 2 : 0)}</b></div>
          <div>
            <small>Sur la période</small>
            {e === null ? <b>—</b> : <b className={e >= 0 ? 'pos' : 'neg'}>{e >= 0 ? '+' : '−'}{fmt(Math.abs(e), 2)}&nbsp;%</b>}
          </div>
          <div><small>Plus bas · plus haut</small><b>{valeurs.length ? `${compact(Math.min(...valeurs))} · ${compact(Math.max(...valeurs))}` : '—'}</b></div>
        </div>
      )}
      {cours && titre && (
        <Courbes
          hauteur={200}
          etiquettes={cours.map((c) => jourCourt(c.date))}
          format={compact}
          formatBulle={(v) => fmt(v, v % 1 ? 2 : 0)}
          series={[{ nom: titre.code, couleur: '#6b4fb0', valeurs, aire: true }]}
        />
      )}
      {!cours && idTitre && <div className="tdb-squelette" />}
    </Carte>
  );
}
