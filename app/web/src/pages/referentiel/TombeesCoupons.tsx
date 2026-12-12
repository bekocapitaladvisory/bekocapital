import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, FileText, Layers, List } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  filtresTombees,
  listerTombees,
  messageErreur,
  type CriteresTombees,
  type FiltresTombees,
  type ListeTombees,
  type Tombee,
} from '../../api';
import { Apercu, EnTeteEdition, useEdition, useEnteteEdition, type Critere } from '../../components/Impression';
import { aujourdhui, jour, jourLong, nombre } from '../../format';
import { TYPES_MARCHE } from './libelles';

/** Calendrier des tombées de coupons (EXF-114) et liste détaillée des échéances (EXF-115). */

type Vue = 'MOIS' | 'SEMAINE' | 'JOUR';
type Onglet = 'CALENDRIER' | 'LISTE';

const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const JOURS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

const versDate = (j: string) => new Date(`${j}T00:00:00Z`);
const versJour = (d: Date) => d.toISOString().slice(0, 10);
const ajouter = (j: string, n: number) => {
  const d = versDate(j);
  d.setUTCDate(d.getUTCDate() + n);
  return versJour(d);
};
const lundi = (j: string) => ajouter(j, -((versDate(j).getUTCDay() + 6) % 7));
const premierDuMois = (j: string) => `${j.slice(0, 7)}-01`;
const dernierDuMois = (j: string) => {
  const d = versDate(premierDuMois(j));
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return versJour(d);
};
const decalerMois = (j: string, n: number) => {
  const d = versDate(premierDuMois(j));
  d.setUTCMonth(d.getUTCMonth() + n);
  return versJour(d);
};

/** Jours affichés : six semaines pour le mois, sept jours pour la semaine. */
function fenetre(vue: Vue, curseur: string): { du: string; au: string } {
  if (vue === 'JOUR') return { du: curseur, au: curseur };
  if (vue === 'SEMAINE') return { du: lundi(curseur), au: ajouter(lundi(curseur), 6) };
  const du = lundi(premierDuMois(curseur));
  return { du, au: ajouter(du, 41) };
}

const duree = (mois: number | null) =>
  mois == null || mois <= 0 ? '—' : mois % 12 === 0 ? `${mois / 12} an${mois > 12 ? 's' : ''}` : `${mois} mois`;

const joursRestants = (t: Tombee) =>
  t.rembourse ? <span className="badge b-green">Payée</span>
    : t.joursRestants < 0 ? <span className="badge b-amber">Échue depuis {-t.joursRestants} j</span>
      : t.joursRestants === 0 ? <span className="badge b-blue">Aujourd’hui</span>
        : nombre(t.joursRestants);

const parJour = (lignes: Tombee[]) => {
  const m = new Map<string, Tombee[]>();
  for (const l of lignes) m.set(l.dateEcheance, [...(m.get(l.dateEcheance) ?? []), l]);
  return m;
};

const somme = (lignes: Tombee[], k: 'interets' | 'capitalRembourse' | 'annuite') => lignes.reduce((s, l) => s + l[k], 0);

// ---------------------------------------------------------------------------------------------------------------

function TableTombees({ lignes, vide }: { lignes: Tombee[]; vide: string }) {
  return (
    <table className="tbl dense">
      <thead>
        <tr>
          <th>Date</th><th>Titre</th><th className="num">N°</th><th className="num">Titres</th>
          <th className="num">Intérêts à payer</th><th className="num">Capital à rembourser</th><th className="num">Annuité</th><th className="num">Jours restants</th>
        </tr>
      </thead>
      <tbody>
        {lignes.map((t) => (
          <tr key={t.id}>
            <td className="small nowrap">{jour(t.dateEcheance)}</td>
            <td className="small"><div className="bold">{t.titre}</div><div className="xs muted">{t.titreLibelle}</div></td>
            <td className="num small">{t.numero}</td>
            <td className="num small">{nombre(t.nombreTitres)}</td>
            <td className="num small nowrap">{nombre(t.interets)}</td>
            <td className="num small nowrap">{nombre(t.capitalRembourse)}</td>
            <td className="num small nowrap bold">{nombre(t.annuite)}</td>
            <td className="num small">{joursRestants(t)}</td>
          </tr>
        ))}
        {!lignes.length && <tr><td colSpan={8} className="small muted">{vide}</td></tr>}
      </tbody>
      {lignes.length > 1 && (
        <tfoot>
          <tr className="sous-total">
            <td colSpan={4}>Total · {nombre(lignes.length)} tombées</td>
            <td className="num nowrap">{nombre(somme(lignes, 'interets'))}</td>
            <td className="num nowrap">{nombre(somme(lignes, 'capitalRembourse'))}</td>
            <td className="num nowrap">{nombre(somme(lignes, 'annuite'))}</td>
            <td />
          </tr>
        </tfoot>
      )}
    </table>
  );
}

function Calendrier() {
  const [vue, setVue] = useState<Vue>('MOIS');
  const [curseur, setCurseur] = useState(aujourdhui);
  const [choisi, setChoisi] = useState<string | null>(aujourdhui);
  const [periode, setPeriode] = useState({ du: premierDuMois(aujourdhui()), au: dernierDuMois(aujourdhui()) });
  const [liste, setListe] = useState<ListeTombees | null>(null);
  const [lignesPeriode, setLignesPeriode] = useState<{ du: string; au: string; lignes: Tombee[] } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const f = fenetre(vue, curseur);
  useEffect(() => {
    listerTombees(f).then((l) => { setListe(l); setErreur(null); }, (e) => setErreur(messageErreur(e)));
  }, [f.du, f.au]); // eslint-disable-line react-hooks/exhaustive-deps

  const jours = useMemo(() => parJour(liste?.lignes ?? []), [liste]);
  const ceJour = liste?.aujourdhui ?? aujourdhui();

  const afficherPeriode = (e: FormEvent) => {
    e.preventDefault();
    if (!periode.du || !periode.au || periode.du > periode.au) return;
    setCurseur(periode.du);
    setChoisi(null);
    listerTombees(periode).then(
      (l) => { setLignesPeriode({ ...periode, lignes: l.lignes }); setErreur(null); },
      (x) => setErreur(messageErreur(x)),
    );
  };
  const choisir = (j: string) => {
    setChoisi(j);
    setLignesPeriode(null);
  };
  const deplacer = (sens: 1 | -1) => {
    const suivant = vue === 'MOIS' ? decalerMois(curseur, sens) : ajouter(curseur, sens * (vue === 'SEMAINE' ? 7 : 1));
    setCurseur(suivant);
    if (vue === 'JOUR') choisir(suivant);
  };
  const auJourdhui = () => {
    setCurseur(ceJour);
    choisir(ceJour);
  };

  const titre = vue === 'MOIS'
    ? `${MOIS[Number(curseur.slice(5, 7)) - 1]} ${curseur.slice(0, 4)}`
    : vue === 'SEMAINE' ? `Semaine du ${jour(f.du)} au ${jour(f.au)}` : jourLong(curseur);
  const annee = Number(curseur.slice(0, 4));

  const classeJour = (j: string) => [
    'cal-jour',
    j.slice(0, 7) !== curseur.slice(0, 7) && vue === 'MOIS' ? 'hors-mois' : '',
    j === liste?.dateSeance ? 'seance' : '',
    jours.has(j) ? 'paiement' : '',
    j === ceJour ? 'aujourdhui' : '',
    j === choisi ? 'choisi' : '',
  ].filter(Boolean).join(' ');

  const cases = vue === 'JOUR' ? [] : Array.from({ length: vue === 'MOIS' ? 42 : 7 }, (_, i) => ajouter(f.du, i));
  const dessous = lignesPeriode
    ? { titre: `Tombées du ${jour(lignesPeriode.du)} au ${jour(lignesPeriode.au)}`, lignes: lignesPeriode.lignes }
    : vue === 'JOUR' ? { titre: `Tombées du ${jour(curseur)}`, lignes: jours.get(curseur) ?? [] }
      : choisi ? { titre: `Tombées du ${jour(choisi)}`, lignes: jours.get(choisi) ?? [] } : null;

  return (
    <>
      <div className="card-head filtres-liste cal-barre">
        <form className="row wrap" onSubmit={afficherPeriode}>
          <div className="field inline"><label>Période du</label>
            <input type="date" value={periode.du} max={periode.au || undefined} onChange={(e) => setPeriode({ ...periode, du: e.target.value })} required />
          </div>
          <div className="field inline"><label>au</label>
            <input type="date" value={periode.au} min={periode.du || undefined} onChange={(e) => setPeriode({ ...periode, au: e.target.value })} required />
          </div>
          <button className="btn sm primary"><List /> Afficher</button>
        </form>
        <div className="grow" />
        <select value={curseur.slice(5, 7)} aria-label="Mois" onChange={(e) => { setVue('MOIS'); setCurseur(`${curseur.slice(0, 4)}-${e.target.value}-01`); }}>
          {MOIS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
        </select>
        <select value={annee} aria-label="Année" onChange={(e) => { setVue('MOIS'); setCurseur(`${e.target.value}-${curseur.slice(5, 7)}-01`); }}>
          {Array.from({ length: 21 }, (_, i) => annee - 10 + i).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <div className="segmente">
          {(['MOIS', 'SEMAINE', 'JOUR'] as Vue[]).map((v) => (
            <button key={v} type="button" className={vue === v ? 'on' : ''}
              onClick={() => { setVue(v); if (v !== 'MOIS' && choisi) setCurseur(choisi); }}>
              {v === 'MOIS' ? 'Mois' : v === 'SEMAINE' ? 'Semaine' : 'Jour'}
            </button>
          ))}
        </div>
        <button type="button" className="btn sm info" onClick={auJourdhui}><CalendarDays /> Aujourd’hui</button>
      </div>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card-body">
        <div className="cal-titre">
          <button type="button" className="btn sm subtle" onClick={() => deplacer(-1)} aria-label="Précédent"><ChevronLeft /></button>
          <h3>{titre}</h3>
          <button type="button" className="btn sm subtle" onClick={() => deplacer(1)} aria-label="Suivant"><ChevronRight /></button>
          <div className="grow" />
          <span className="cal-legende"><i className="seance" /> Séance ouverte</span>
          <span className="cal-legende"><i className="paiement" /> Tombée</span>
          <span className="cal-legende"><i className="aujourdhui" /> Aujourd’hui</span>
        </div>

        {vue !== 'JOUR' && (
          <div className={`cal-grille ${vue === 'SEMAINE' ? 'semaine' : ''}`}>
            {JOURS.map((j) => <div key={j} className="cal-entete">{j}</div>)}
            {cases.map((j) => {
              const t = jours.get(j) ?? [];
              return (
                <button key={j} type="button" className={classeJour(j)} onClick={() => choisir(j)}>
                  <span className="cal-numero">{Number(j.slice(8))}</span>
                  {t.length > 0 && vue === 'MOIS' && (
                    <span className="cal-resume">{t.length} tombée{t.length > 1 ? 's' : ''}<b>{nombre(somme(t, 'annuite'))}</b></span>
                  )}
                  {vue === 'SEMAINE' && t.map((x) => (
                    <span key={x.id} className={`cal-tombee ${x.rembourse ? 'payee' : ''}`} title={x.titreLibelle}>
                      {x.titre}<b>{nombre(x.annuite)}</b>
                    </span>
                  ))}
                </button>
              );
            })}
          </div>
        )}

        {dessous && (
          <section className="cal-dessous">
            <h4>{dessous.titre}</h4>
            <TableTombees lignes={dessous.lignes} vide="Aucune tombée de coupon ce jour-là." />
          </section>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const libelleCritere = (f: FiltresTombees | null, c: CriteresTombees): Critere[] => [
  ['Période', `du ${jour(c.du)} au ${jour(c.au)}`],
  ...(c.typeTitre ? [['Type de titre', c.typeTitre] as Critere] : []),
  ...(c.typeMarche ? [['Marché', TYPES_MARCHE[c.typeMarche] ?? c.typeMarche] as Critere] : []),
  ...(c.modeAmortissement
    ? [['Nature', f?.modesAmortissement.find((m) => m.code === c.modeAmortissement)?.libelle ?? c.modeAmortissement] as Critere]
    : []),
];

const joursEnTexte = (t: Tombee) =>
  t.rembourse ? 'Payée' : t.joursRestants < 0 ? `Échue (${-t.joursRestants} j)` : t.joursRestants === 0 ? 'Ce jour' : nombre(t.joursRestants);

/** `edition` : feuille imprimée, sans badge ; `groupee` : le libellé du titre est dans l'en-tête du groupe. */
function LignesDetail({ lignes, edition, groupee }: { lignes: Tombee[]; edition?: boolean; groupee?: boolean }) {
  return (
    <>
      {lignes.map((t, i) => (
        <tr key={t.id}>
          <td className="num">{i + 1}</td>
          <td className="nowrap">{jour(t.dateEcheance)}</td>
          <td className="titre">
            <div className="bold">{t.titre}</div>
            {!groupee && <div className={edition ? 'faint' : 'xs muted'}>{t.titreLibelle}</div>}
          </td>
          <td className="nowrap">{duree(t.dureeMois)}</td>
          <td className="num nowrap">{nombre(t.nombreTitres)}</td>
          <td className="num nowrap">{nombre(t.titresAmortis)}</td>
          <td className="num nowrap">{nombre(t.valeurNominale)}</td>
          <td className="num nowrap">{nombre(t.capitalActuel)}</td>
          <td className="num nowrap">{nombre(t.interets)}</td>
          <td className="num nowrap">{nombre(t.capitalRembourse)}</td>
          <td className="num nowrap bold">{nombre(t.annuite)}</td>
          <td className="num nowrap">{nombre(t.capitalRestant)}</td>
          <td className="num nowrap">{edition ? joursEnTexte(t) : joursRestants(t)}</td>
        </tr>
      ))}
    </>
  );
}

const ENTETE_DETAIL = (
  <tr>
    <th className="num">N°</th><th>Date échéance</th><th>Titre</th><th>Durée</th><th className="num">Nombre de titres</th>
    <th className="num">Titres amortis</th><th className="num">Valeur nominale</th><th className="num">Capital actuel</th>
    <th className="num">Intérêts à payer</th><th className="num">Capital à rembourser</th><th className="num">Annuité</th>
    <th className="num">Capital restant</th><th className="num">Jours restants</th>
  </tr>
);

function LigneTotal({ libelle, lignes }: { libelle: string; lignes: Tombee[] }) {
  return (
    <tr className="sous-total">
      <td colSpan={8}>{libelle} · {nombre(lignes.length)} tombée{lignes.length > 1 ? 's' : ''}</td>
      <td className="num nowrap">{nombre(somme(lignes, 'interets'))}</td>
      <td className="num nowrap">{nombre(somme(lignes, 'capitalRembourse'))}</td>
      <td className="num nowrap">{nombre(somme(lignes, 'annuite'))}</td>
      <td colSpan={2} />
    </tr>
  );
}

/** Édition de la liste détaillée ; groupée, elle range les tombées par titre avec un sous-total chacun. */
function Edition({ liste, filtres, groupee, fermer }: { liste: ListeTombees; filtres: FiltresTombees | null; groupee: boolean; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const [le] = useState(() => new Date());
  const groupes = useMemo(() => {
    const m = new Map<string, Tombee[]>();
    for (const l of liste.lignes) m.set(l.titre, [...(m.get(l.titre) ?? []), l]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [liste]);
  const titre = groupee ? 'Échéancier des tombées par titre' : 'Échéancier des tombées de coupons';
  return (
    <Apercu
      titre={titre}
      sousTitre={`${nombre(liste.lignes.length)} tombées · intérêts, capital et annuités à payer aux porteurs.`}
      paysage
      fermer={fermer}
      feuille={
        <>
          <EnTeteEdition entete={entete} titre={titre} criteres={libelleCritere(filtres, liste.criteres)} edition={edition(le)} />
          <table className="edition-table edition-tombees">
            <thead>{ENTETE_DETAIL}</thead>
            {groupee ? groupes.map(([t, lignes]) => (
              <tbody key={t}>
                <tr className="groupe"><td colSpan={13}>{t} · {lignes[0]!.titreLibelle}{lignes[0]!.emetteur ? ` · ${lignes[0]!.emetteur}` : ''}</td></tr>
                <LignesDetail lignes={lignes} edition groupee />
                <LigneTotal libelle={`Sous-total ${t}`} lignes={lignes} />
              </tbody>
            )) : <tbody><LignesDetail lignes={liste.lignes} edition /></tbody>}
            <tfoot><LigneTotal libelle="TOTAL" lignes={liste.lignes} /></tfoot>
          </table>
          <p className="edition-note">
            Tombées des tableaux d’amortissement validés. Une tombée « payée » a fait l’objet d’un paiement d’échéance validé ;
            les jours restants se comptent depuis le {jour(liste.aujourdhui)}.
          </p>
        </>
      }
    />
  );
}

function ListeDetaillee() {
  const debut = aujourdhui();
  const [criteres, setCriteres] = useState<CriteresTombees>({ du: debut, au: dernierDuMois(decalerMois(debut, 2)) });
  const [annee, setAnnee] = useState('');
  const [filtres, setFiltres] = useState<FiltresTombees | null>(null);
  const [liste, setListe] = useState<ListeTombees | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<'SIMPLE' | 'GROUPEE' | null>(null);

  useEffect(() => { filtresTombees().then(setFiltres, () => setFiltres(null)); }, []);
  const afficher = useCallback((c: CriteresTombees) => {
    listerTombees(c).then((l) => { setListe(l); setErreur(null); }, (e) => { setListe(null); setErreur(messageErreur(e)); });
  }, []);
  useEffect(() => afficher(criteres), []); // eslint-disable-line react-hooks/exhaustive-deps

  const changerAnnee = (a: string) => {
    setAnnee(a);
    if (a) setCriteres({ ...criteres, du: `${a}-01-01`, au: `${a}-12-31` });
  };
  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    if (criteres.du && criteres.au && criteres.du <= criteres.au) afficher(criteres);
  };
  const choix = (cle: 'typeTitre' | 'typeMarche' | 'modeAmortissement', v: string) => setCriteres({ ...criteres, [cle]: v || undefined });
  const an = Number(debut.slice(0, 4));

  return (
    <>
      <form className="card-head filtres-liste cal-barre liste" onSubmit={soumettre}>
        <div className="field inline choix"><label>Année</label>
          <select value={annee} onChange={(e) => changerAnnee(e.target.value)}>
            <option value="">—</option>
            {Array.from({ length: 16 }, (_, i) => an - 5 + i).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div className="field inline"><label>Période du</label>
          <input type="date" value={criteres.du} onChange={(e) => { setAnnee(''); setCriteres({ ...criteres, du: e.target.value }); }} required />
        </div>
        <div className="field inline"><label>au</label>
          <input type="date" value={criteres.au} min={criteres.du} onChange={(e) => { setAnnee(''); setCriteres({ ...criteres, au: e.target.value }); }} required />
        </div>
        <div className="field inline choix"><label>Type de titre</label>
          <select value={criteres.typeTitre ?? ''} onChange={(e) => choix('typeTitre', e.target.value)}>
            <option value="">Tous</option>
            {filtres?.typesTitre.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
          </select>
        </div>
        <div className="field inline choix"><label>Marché</label>
          <select value={criteres.typeMarche ?? ''} onChange={(e) => choix('typeMarche', e.target.value)}>
            <option value="">Tous</option>
            {filtres?.typesMarche.map((t) => <option key={t.code} value={t.code}>{TYPES_MARCHE[t.code] ?? t.libelle}</option>)}
          </select>
        </div>
        <div className="field inline choix"><label>Nature</label>
          <select value={criteres.modeAmortissement ?? ''} onChange={(e) => choix('modeAmortissement', e.target.value)}>
            <option value="">Toutes</option>
            {filtres?.modesAmortissement.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
          </select>
        </div>
        <button className="btn sm primary"><List /> Afficher</button>
        <div className="cal-actions">
          <button type="button" className="btn sm info" disabled={!liste?.lignes.length} onClick={() => setEdition('SIMPLE')}><FileText /> Édition</button>
          <button type="button" className="btn sm violet" disabled={!liste?.lignes.length} onClick={() => setEdition('GROUPEE')}><Layers /> Édition groupée</button>
        </div>
      </form>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="card-body flush scroll-x">
        <table className="tbl dense">
          <thead>{ENTETE_DETAIL}</thead>
          <tbody>
            {liste && <LignesDetail lignes={liste.lignes} />}
            {liste && !liste.lignes.length && <tr><td colSpan={13} className="small muted">Aucune tombée sur la période.</td></tr>}
          </tbody>
          {liste && liste.lignes.length > 0 && <tfoot><LigneTotal libelle="TOTAL" lignes={liste.lignes} /></tfoot>}
        </table>
      </div>
      {edition && liste && <Edition liste={liste} filtres={filtres} groupee={edition === 'GROUPEE'} fermer={() => setEdition(null)} />}
    </>
  );
}

export default function TombeesCoupons() {
  const [onglet, setOnglet] = useState<Onglet>('CALENDRIER');
  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Tombées de coupons</h1>
          <div className="muted">
            Échéances des tableaux d’amortissement validés : coupons et capital à payer aux porteurs (EXF-114, EXF-115). Une tombée
            devient « payée » quand son paiement d’échéance est validé.
          </div>
        </div>
      </div>
      <div className="card">
        <div className="tabs">
          <button type="button" className={`tab ${onglet === 'CALENDRIER' ? 'on' : ''}`} onClick={() => setOnglet('CALENDRIER')}>Calendrier</button>
          <button type="button" className={`tab ${onglet === 'LISTE' ? 'on' : ''}`} onClick={() => setOnglet('LISTE')}>Liste détaillée</button>
        </div>
        {onglet === 'CALENDRIER' ? <Calendrier /> : <ListeDetaillee />}
      </div>
    </div>
  );
}
