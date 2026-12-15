import { AlertTriangle, Ban, CheckCircle, Eye, Search, Undo2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { messageErreur, type Page } from '../../api';
import {
  chercherClientsConformite,
  compteursVigilance,
  interdireClient,
  leverMesure,
  listerInterdictions,
  listerSurveillances,
  placerSousSurveillance,
  typesInterdisables,
  type ClientChoisi,
  type CompteursVigilance,
  type FiltreMesures,
  type Interdiction,
  type Surveillance as LigneSurveillance,
} from '../../api/conformite';
import { ChoixRecherche } from '../../components/Choix';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

type Onglet = 'surveillances' | 'interdictions';
type Ligne = LigneSurveillance | Interdiction;
const MOTIF_MIN = 10;

const periode = (l: { dateDebut: string; dateFin: string | null }) => `${jour(l.dateDebut)} → ${l.dateFin ? jour(l.dateFin) : 'sans fin'}`;

export default function SurveillanceClients() {
  const { peut } = useSession();
  const gerer = peut('CONFORMITE.SURVEILLANCE.GERER');
  const { lire, page, modifier } = useFiltresUrl();
  const onglet: Onglet = lire('onglet') === 'interdictions' ? 'interdictions' : 'surveillances';
  const filtre: FiltreMesures = { recherche: lire('q') || undefined, enCours: lire('tout') !== '1' };
  const cle = JSON.stringify({ onglet, filtre, page });
  const [saisie, setSaisie] = useState(filtre.recherche ?? '');
  const [compteurs, setCompteurs] = useState<CompteursVigilance | null>(null);
  const [liste, setListe] = useState<Page<Ligne> | null>(null);
  const [nouvelle, setNouvelle] = useState<'SURVEILLANCE' | 'INTERDICTION' | null>(null);
  const [aLever, setALever] = useState<Ligne | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const charger = () => {
    compteursVigilance().then(setCompteurs, () => undefined);
    (onglet === 'surveillances' ? listerSurveillances(filtre, page) : listerInterdictions(filtre, page))
      .then((l) => setListe(l as Page<Ligne>), (e) => setErreur(messageErreur(e)));
  };
  useEffect(() => {
    setListe(null);
    charger();
  }, [cle]);

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };
  const fait = (message: string) => {
    setErreur(null);
    setInfo(message);
    charger();
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Surveillance des clients</h1>
          <div className="muted">
            Un client sous surveillance opère normalement : chacune de ses opérations validées, espèces ou titres, lève une alerte dans la corbeille.
            Un client interdit d’opérer voit ses opérations d’espèces et de titres refusées à la saisie comme à la validation, toutes ou
            celles des types choisis ; le guichet n’en connaît pas le motif. Les mesures valent à partir de la séance
            {compteurs ? ` du ${jour(compteurs.jourDeReference)}` : ''}.
          </div>
        </div>
        {gerer && (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => setNouvelle('SURVEILLANCE')}><Eye /> Placer sous surveillance</button>
            <button type="button" className="btn danger" onClick={() => setNouvelle('INTERDICTION')}><Ban /> Interdire d’opérer</button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="card">
        <div className="tabs">
          <button type="button" className={`tab ${onglet === 'surveillances' ? 'on' : ''}`} onClick={() => modifier({ onglet: '' })}>
            Sous surveillance{compteurs?.surveillances ? <span className="count">{nombre(compteurs.surveillances)}</span> : null}
          </button>
          <button type="button" className={`tab ${onglet === 'interdictions' ? 'on' : ''}`} onClick={() => modifier({ onglet: 'interdictions' })}>
            Interdits d’opérer{compteurs?.interdits ? <span className="count">{nombre(compteurs.interdits)}</span> : null}
          </button>
        </div>
        <form className="card-head filtres-liste conformite-filtres" onSubmit={rechercher}>
          <div className="search grow">
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Code, numéro ou nom du client…" />
          </div>
          <label className="row small" style={{ gap: 4 }}>
            <input type="checkbox" checked={!filtre.enCours} onChange={(e) => modifier({ tout: e.target.checked ? '1' : '' })} /> Mesures terminées comprises
          </label>
          <button type="submit" className="btn sm"><Search /> Filtrer</button>
        </form>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead>
              <tr>
                <th>Client</th>
                {onglet === 'interdictions' && <th>Opérations interdites</th>}
                <th>Période</th>
                <th>Motif</th>
                <th>Décidée</th>
                {onglet === 'surveillances' && <th className="num">Alertes</th>}
                <th>Statut</th>
                {gerer && <th />}
              </tr>
            </thead>
            <tbody>
              {liste?.lignes.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link to={`/clients/${l.idClient}`} className="mono small">{l.codeClient}</Link>
                    <div className="xs muted ellipse-large">{l.nomClient}</div>
                  </td>
                  {onglet === 'interdictions' && (
                    <td className="small">{(l as Interdiction).typeLibelle ?? <span className="badge b-red">Toutes</span>}</td>
                  )}
                  <td className="small nowrap tnum">{periode(l)}</td>
                  <td className="small" style={{ whiteSpace: 'pre-wrap', maxWidth: 360 }}>{l.motif ?? '—'}</td>
                  <td className="small nowrap">{dateHeure(l.decideLe)}<div className="xs muted">{l.decidePar ?? ''}</div></td>
                  {onglet === 'surveillances' && (
                    <td className="num">
                      {(l as LigneSurveillance).alertes > 0
                        ? <Link to={`/conformite/alertes?onglet=TOUTES&q=${encodeURIComponent(l.codeClient)}`}>{nombre((l as LigneSurveillance).alertes)}</Link>
                        : '0'}
                    </td>
                  )}
                  <td>{l.enCours ? <span className="badge b-amber">En cours</span> : <span className="badge b-grey">Terminée</span>}</td>
                  {gerer && (
                    <td className="num">
                      {l.enCours && <button type="button" className="btn sm" onClick={() => setALever(l)}><Undo2 /> Lever</button>}
                    </td>
                  )}
                </tr>
              ))}
              {liste && liste.lignes.length === 0 && (
                <tr>
                  <td colSpan={7} className="vide-cell muted">
                    {onglet === 'surveillances' ? 'Aucun client sous surveillance.' : 'Aucun client interdit d’opérer.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
      </div>

      {nouvelle && (
        <NouvelleMesure
          mesure={nouvelle}
          jourDeReference={compteurs?.jourDeReference ?? null}
          fermer={() => setNouvelle(null)}
          fait={(m) => {
            setNouvelle(null);
            if (nouvelle === 'INTERDICTION' && onglet !== 'interdictions') modifier({ onglet: 'interdictions' });
            if (nouvelle === 'SURVEILLANCE' && onglet !== 'surveillances') modifier({ onglet: '' });
            fait(m);
          }}
        />
      )}
      {aLever && (
        <LeverMesure
          ligne={aLever}
          mesure={onglet}
          fermer={() => setALever(null)}
          fait={(m) => {
            setALever(null);
            fait(m);
          }}
        />
      )}
    </div>
  );
}

function NouvelleMesure(props: {
  mesure: 'SURVEILLANCE' | 'INTERDICTION';
  jourDeReference: string | null;
  fermer: () => void;
  fait: (message: string) => void;
}) {
  const interdiction = props.mesure === 'INTERDICTION';
  const [client, setClient] = useState<ClientChoisi | null>(null);
  const [types, setTypes] = useState<{ code: string; libelle: string; famille: string }[]>([]);
  const [toutes, setToutes] = useState(true);
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [debut, setDebut] = useState('');
  const [fin, setFin] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  useEffect(() => {
    if (interdiction) typesInterdisables().then(setTypes, (e) => setErreur(messageErreur(e)));
  }, []);

  const pret = client && motif.trim().length >= MOTIF_MIN && (!interdiction || toutes || choisis.size > 0);
  const enregistrer = async () => {
    if (!client) return;
    setOccupe(true);
    setErreur(null);
    const s = { idClient: client.id, dateDebut: debut || null, dateFin: fin || null, motif: motif.trim() };
    try {
      if (interdiction) {
        await interdireClient({ ...s, types: toutes ? [] : [...choisis] });
        props.fait(`${client.code} est interdit${toutes ? ' de toute opération' : ` de ${choisis.size} type(s) d’opération`}.`);
      } else {
        await placerSousSurveillance(s);
        props.fait(`${client.code} est placé sous surveillance.`);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>{interdiction ? 'Interdire d’opérer' : 'Placer sous surveillance'}</h3>
          <div className="muted">
            {interdiction
              ? 'Les opérations visées sont refusées à la saisie et à la validation, sans en donner le motif. Les frais, revenus, événements et extournes passent.'
              : 'Chaque opération validée du client, espèces ou titres, lèvera une alerte dans la corbeille de la conformité.'}
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <label className="field">
            <span className="small">Client</span>
            <ChoixRecherche chercher={chercherClientsConformite} valeur={client} changer={setClient}
              libelle={(c) => `${c.code} · ${c.nom}`} placeholder="Code, numéro ou nom du client" />
          </label>
          {interdiction && (
            <div className="field">
              <span className="small">Opérations interdites</span>
              <label className="row small" style={{ gap: 4 }}>
                <input type="checkbox" checked={toutes} onChange={(e) => setToutes(e.target.checked)} /> Toutes les opérations d’espèces et de titres
              </label>
              {!toutes && (
                <div className="form-grid small" style={{ gap: 4, marginTop: 4 }}>
                  {types.map((t) => (
                    <label key={t.code} className="row" style={{ gap: 4 }}>
                      <input type="checkbox" checked={choisis.has(t.code)} onChange={() => setChoisis((s) => {
                        const n = new Set(s);
                        if (n.has(t.code)) n.delete(t.code);
                        else n.add(t.code);
                        return n;
                      })} />
                      {t.libelle} <span className="xs muted">{t.famille === 'TITRES' ? 'titres' : 'espèces'}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="form-grid">
            <label className="field">
              <span className="small">Début</span>
              <input className="input" type="date" value={debut} min={props.jourDeReference ?? undefined} onChange={(e) => setDebut(e.target.value)} />
              <span className="xs muted">Vide : séance{props.jourDeReference ? ` du ${jour(props.jourDeReference)}` : ''}</span>
            </label>
            <label className="field">
              <span className="small">Fin (comprise)</span>
              <input className="input" type="date" value={fin} min={debut || props.jourDeReference || undefined} onChange={(e) => setFin(e.target.value)} />
              <span className="xs muted">Vide : jusqu’à la levée</span>
            </label>
          </div>
          <label className="field">
            <span className="small">Motif ({MOTIF_MIN} caractères au moins)</span>
            <textarea className="input" rows={3} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={4000} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className={`btn ${interdiction ? 'danger' : 'primary'}`} disabled={!pret || occupe} onClick={enregistrer}>
            {interdiction ? <><Ban /> Interdire</> : <><Eye /> Placer sous surveillance</>}
          </button>
        </div>
      </div>
    </div>
  );
}

function LeverMesure(props: { ligne: Ligne; mesure: Onglet; fermer: () => void; fait: (message: string) => void }) {
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const lever = async () => {
    setOccupe(true);
    setErreur(null);
    try {
      const r = await leverMesure(props.mesure, props.ligne.id, motif.trim());
      props.fait(r.retiree
        ? `Mesure retirée : elle n’avait pas encore commencé (le journal d’audit en garde la trace).`
        : `Mesure levée : elle a pris fin le ${jour(r.dateFin!)}.`);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Lever {props.mesure === 'surveillances' ? 'la surveillance' : 'l’interdiction'} · {props.ligne.codeClient}</h3>
          <div className="muted">
            La mesure prend fin la veille de la séance en cours ; si elle commence à cette séance ou plus tard, elle est retirée.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <label className="field">
            <span className="small">Motif de la levée ({MOTIF_MIN} caractères au moins)</span>
            <textarea className="input" rows={3} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={4000} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={occupe || motif.trim().length < MOTIF_MIN} onClick={lever}><Undo2 /> Lever</button>
        </div>
      </div>
    </div>
  );
}
