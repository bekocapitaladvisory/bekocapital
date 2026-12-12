import { AlertTriangle, Archive, CheckCircle, Download, Eye, FileSpreadsheet, Files, FileText, Library, RefreshCw, Search, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  activerEtat,
  apercuEtat,
  appel,
  assemblerEditions,
  bibliotheque,
  editerEnMasse,
  editerEtat,
  editionsArchivees,
  exporterEtat,
  fichierEdition,
  messageErreur,
  reediter,
  seanceAu,
  type Bibliotheque as DonneesBibliotheque,
  type CompteResume,
  type EditionArchivee,
  type EditionEnMasse,
  type EtatBibliotheque,
  type Page,
  type Reedition,
} from '../../api';
import { dateHeure, jour } from '../../format';
import { useSession } from '../../session';

const normaliser = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const critere = (v: string | number) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? jour(String(v)) : String(v));

/** Visionneuse (EXF-264) : le PDF tel qu'il est archivé ou tel qu'il le serait. */
export function Visionneuse({ titre, url, nom, fermer }: { titre: string; url: string; nom: string; fermer: () => void }) {
  return (
    <div className="overlay center">
      <div className="modal visionneuse-etat">
        <div className="modal-head"><h3>{titre}</h3></div>
        <iframe title={titre} src={url} className="visionneuse-cadre" />
        <div className="modal-foot">
          <a className="btn primary" href={url} download={nom}><Download /> Télécharger</a>
          <button type="button" className="btn close" onClick={fermer}><X /> Fermer</button>
        </div>
      </div>
    </div>
  );
}

type Periode = 'MOIS' | 'TRIMESTRE' | 'ANNEE';

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** Dernière période complète avant la date de référence : mois, trimestre ou année. */
function periodePrecedente(type: Periode, reference: string) {
  const y = Number(reference.slice(0, 4));
  const m = Number(reference.slice(5, 7)) - 1;
  if (type === 'ANNEE') return { debut: iso(y - 1, 0, 1), fin: iso(y - 1, 11, 31) };
  const duree = type === 'MOIS' ? 1 : 3;
  const debutCourant = type === 'MOIS' ? m : Math.floor(m / 3) * 3;
  return { debut: iso(y, debutCourant - duree, 1), fin: iso(y, debutCourant, 0) };
}

/** Édition en masse (EXF-262) : l'état pour chaque compte visé, archivé, puis réuni en un PDF à imprimer. */
function EditionMasse({ etat, parametres, fermer, ouvrir, rafraichir }: {
  etat: EtatBibliotheque;
  parametres: Record<string, string>;
  fermer: () => void;
  ouvrir: (url: string, nom: string, titre: string) => void;
  rafraichir: () => void;
}) {
  const [tous, setTous] = useState(true);
  const [gestion, setGestion] = useState<'' | 'MANDAT' | 'LIBRE'>('');
  const [comptes, setComptes] = useState('');
  const [resultat, setResultat] = useState<EditionEnMasse | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [encours, setEncours] = useState(false);
  const criteres = Object.fromEntries(Object.entries(parametres).filter(([k]) => k !== 'NumeroCompte' && k !== 'Numero'));
  const numeros = comptes.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

  const lancer = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEncours(true);
    try {
      setResultat(await editerEnMasse(etat.code, criteres, tous ? { tous: true, gestion: gestion || null } : { comptes: numeros }));
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEncours(false);
    }
  };

  const recueil = async () => {
    if (!resultat?.editees.length) return;
    setErreur(null);
    try {
      ouvrir(await assemblerEditions(resultat.editees.map((x) => x.id)), `${etat.code.toLowerCase()}-masse.pdf`,
        `${etat.nom} — ${resultat.editees.length} compte${resultat.editees.length > 1 ? 's' : ''}`);
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={(e) => void lancer(e)}>
        <div className="modal-head">
          <h3><Files /> Édition en masse — {etat.nom}</h3>
          <div className="muted">Chaque compte reçoit son état, archivé dans la bibliothèque ; les comptes sans matière sont écartés avec la raison.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="small">
            Critères : {Object.entries(criteres).map(([k, v]) => `${etat.parametres.find((p) => p.nom === k)?.libelle ?? k} ${critere(v)}`).join(' · ') || '—'}
          </div>
          <div className="field">
            <label>Comptes *</label>
            <div className="seg" style={{ marginBottom: 8 }}>
              <button type="button" className={tous ? 'on' : ''} onClick={() => { setTous(true); setResultat(null); }}><Users /> Tous les clients</button>
              <button type="button" className={!tous ? 'on' : ''} onClick={() => { setTous(false); setResultat(null); }}>Comptes désignés</button>
            </div>
            {tous ? (
              <select className="input" value={gestion} onChange={(e) => { setGestion(e.target.value as '' | 'MANDAT' | 'LIBRE'); setResultat(null); }}>
                <option value="">Tous les comptes clients opérationnels (hors compte propre)</option>
                <option value="MANDAT">Comptes sous mandat de gestion</option>
                <option value="LIBRE">Comptes en gestion libre</option>
              </select>
            ) : (
              <textarea
                className="textarea mono"
                rows={3}
                placeholder="N° de comptes, séparés par des virgules ou des retours à la ligne"
                value={comptes}
                onChange={(e) => { setComptes(e.target.value); setResultat(null); }}
                required
              />
            )}
          </div>
          {resultat && (
            <div className="stack">
              <div className={`banner ${resultat.ecartes.length ? 'warn' : 'ok'}`}>
                <CheckCircle /> {resultat.editees.length} édition{resultat.editees.length > 1 ? 's' : ''} archivée{resultat.editees.length > 1 ? 's' : ''}
                {resultat.ecartes.length > 0 && ` ; ${resultat.ecartes.length} compte${resultat.ecartes.length > 1 ? 's' : ''} écarté${resultat.ecartes.length > 1 ? 's' : ''}`}.
              </div>
              {resultat.ecartes.length > 0 && (
                <div className="mailing-apercu">
                  <table className="tbl dense">
                    <thead><tr><th>Compte</th><th>Raison</th></tr></thead>
                    <tbody>
                      {resultat.ecartes.map((x) => (
                        <tr key={x.compte}><td className="mono small">{x.compte}</td><td className="small">{x.message}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}><X /> Fermer</button>
          {resultat?.editees.length
            ? <button type="button" className="btn primary" onClick={() => void recueil()}><Eye /> Ouvrir le recueil PDF</button>
            : <button className="btn primary" disabled={encours || (!tous && !numeros.length)}><Archive /> {encours ? 'Édition en cours…' : 'Éditer et archiver'}</button>}
        </div>
      </form>
    </div>
  );
}

function FormulaireEdition({ etat, prerempli, editee, apercu, rafraichir }: {
  etat: EtatBibliotheque;
  prerempli: Record<string, string>;
  editee: (e: EditionArchivee) => void;
  apercu: (url: string, nom: string, titre?: string) => void;
  rafraichir: () => void;
}) {
  const { seance, peut } = useSession();
  const dateDefaut = seance?.ouverte?.dateSeance ?? seance?.derniere?.dateSeance ?? '';
  const [valeurs, setValeurs] = useState<Record<string, string>>({});
  const [comptes, setComptes] = useState<CompteResume[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [encours, setEncours] = useState(false);

  useEffect(() => {
    const debutDuMois = dateDefaut ? `${dateDefaut.slice(0, 8)}01` : '';
    setValeurs(Object.fromEntries(etat.parametres.map((p) => [
      p.nom, prerempli[p.nom] ?? (p.type !== 'DATE' ? '' : p.nom === 'DateDebut' ? debutDuMois : dateDefaut),
    ])));
    setErreur(null);
  }, [etat.code, dateDefaut, prerempli]);

  const recherche = valeurs.NumeroCompte ?? '';
  useEffect(() => {
    if (!peut('COMPTE.FICHE.CONSULTER') || !etat.parametres.some((p) => p.nom === 'NumeroCompte') || recherche.trim().length < 2) return;
    const t = setTimeout(() => {
      appel<Page<CompteResume>>(`/comptes?recherche=${encodeURIComponent(recherche.trim())}`).then((r) => setComptes(r.lignes), () => setComptes([]));
    }, 250);
    return () => clearTimeout(t);
  }, [recherche, etat.code]);

  const [masse, setMasse] = useState(false);
  const parCompte = etat.parametres.some((p) => p.nom === 'NumeroCompte');
  const avecPeriode = etat.parametres.some((p) => p.nom === 'DateDebut') && etat.parametres.some((p) => p.nom === 'DateFin');

  const choisirPeriode = async (type: Periode) => {
    if (!dateDefaut) return;
    const { debut, fin } = periodePrecedente(type, dateDefaut);
    setValeurs((v) => ({ ...v, DateDebut: debut, DateFin: fin }));
    if (!etat.parametres.some((p) => p.nom === 'Date')) return;
    try {
      const { seance: s } = await seanceAu(fin);
      if (s) setValeurs((v) => ({ ...v, Date: s.date }));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const lancer = async (action: 'apercu' | 'archive' | 'xlsx' | 'csv') => {
    setErreur(null);
    setEncours(true);
    try {
      if (action === 'apercu') apercu(await apercuEtat(etat.code, valeurs), `${etat.code.toLowerCase()}.pdf`);
      else if (action === 'archive') editee(await editerEtat(etat.code, valeurs));
      else await exporterEtat(etat.code, valeurs, action);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEncours(false);
    }
  };
  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void lancer('archive');
  };

  return (
    <>
    <form className="stack" onSubmit={soumettre}>
      {etat.description && <div className="small muted">{etat.description}</div>}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {avecPeriode && dateDefaut && (
        <div className="row" style={{ gap: 8 }}>
          <span className="small muted">Période précédente :</span>
          <div className="seg">
            {([['MOIS', 'Mois'], ['TRIMESTRE', 'Trimestre'], ['ANNEE', 'Année']] as const).map(([t, libelle]) => {
              const p = periodePrecedente(t, dateDefaut);
              return (
                <button key={t} type="button" className={valeurs.DateDebut === p.debut && valeurs.DateFin === p.fin ? 'on' : ''} onClick={() => void choisirPeriode(t)}>
                  {libelle}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="criteres-etat">
        {etat.parametres.map((p) => (
          <div className="field" key={p.nom}>
            <label>{p.libelle}</label>
            <input
              className="input"
              type={p.type === 'DATE' ? 'date' : p.type === 'NOMBRE' ? 'number' : 'text'}
              value={valeurs[p.nom] ?? ''}
              onChange={(e) => setValeurs((v) => ({ ...v, [p.nom]: e.target.value }))}
              list={p.nom === 'NumeroCompte' ? `comptes-${etat.code}` : undefined}
              required={p.nom !== 'Version' && !(p.nom === 'Numero' && etat.parametres.some((x) => x.nom === 'Date'))}
            />
          </div>
        ))}
      </div>
      <datalist id={`comptes-${etat.code}`}>
        {comptes.map((c) => <option key={c.id} value={c.numero}>{c.client ?? c.intitule ?? ''}</option>)}
      </datalist>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn info" disabled={encours} onClick={() => void lancer('apercu')}><Eye /> Aperçu</button>
        <button className="btn primary" disabled={encours}><Archive /> Éditer et archiver</button>
        <button type="button" className="btn subtle" disabled={encours} onClick={() => void lancer('xlsx')} title="Le même état, en classeur Excel">
          <FileSpreadsheet /> Excel
        </button>
        <button type="button" className="btn subtle" disabled={encours} onClick={() => void lancer('csv')} title="Le même état, en CSV (séparateur « ; »)">
          <Download /> CSV
        </button>
        {parCompte && (
          <button type="button" className="btn violet" disabled={encours} onClick={() => setMasse(true)} title="L’état pour une liste de comptes ou pour tous les clients">
            <Files /> Édition en masse
          </button>
        )}
      </div>
    </form>
    {masse && (
      <EditionMasse
        etat={etat}
        parametres={valeurs}
        fermer={() => setMasse(false)}
        ouvrir={(url, nom, titre) => apercu(url, nom, titre)}
        rafraichir={rafraichir}
      />
    )}
    </>
  );
}

export default function Bibliotheque() {
  const { peut } = useSession();
  const [donnees, setDonnees] = useState<DonneesBibliotheque | null>(null);
  const [domaine, setDomaine] = useState('PORTEFEUILLE');
  const [filtre, setFiltre] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [archives, setArchives] = useState<EditionArchivee[]>([]);
  const [tousLesEtats, setTousLesEtats] = useState(false);
  const [vue, setVue] = useState<{ titre: string; url: string; nom: string } | null>(null);
  const [message, setMessage] = useState<{ ton: 'ok' | 'warn'; texte: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      setDonnees(await bibliotheque());
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, []);
  useEffect(() => void charger(), [charger]);

  const carteEdition = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (code) carteEdition.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [code, donnees !== null]);

  /** Lien vers un état (`?etat=CODE&Parametre=valeur`), depuis la fiche d'un compte par exemple. */
  const [params, setParams] = useSearchParams();
  const [prerempli, setPrerempli] = useState<Record<string, string>>({});
  useEffect(() => {
    const demande = params.get('etat');
    if (!donnees || !demande) return;
    const e = donnees.etats.find((x) => x.code === demande);
    if (e) {
      setFiltre('');
      setDomaine(e.domaine ?? '');
      setCode(e.code);
      setPrerempli(Object.fromEntries([...params].filter(([k]) => k !== 'etat')));
    } else setErreur(`L’état ${demande} n’existe pas dans la bibliothèque.`);
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [donnees]);

  const chargerArchives = useCallback(async () => {
    try {
      setArchives(await editionsArchivees(tousLesEtats ? undefined : code ?? undefined));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [code, tousLesEtats]);
  useEffect(() => void chargerArchives(), [chargerArchives]);

  const q = normaliser(filtre.trim());
  const visibles = useMemo(
    () => (donnees?.etats ?? []).filter((e) => !q || normaliser(e.nom).includes(q) || normaliser(e.code).includes(q)),
    [donnees, q],
  );
  const parDomaine = (d: string) => visibles.filter((e) => (e.domaine ?? '') === d);
  const etatsDomaine = q ? visibles : parDomaine(domaine);
  const etat = donnees?.etats.find((e) => e.code === code) ?? null;

  const ouvrir = (titre: string, url: string, nom: string) => {
    if (vue) URL.revokeObjectURL(vue.url);
    setVue({ titre, url, nom });
  };
  const fermerVue = () => {
    if (vue) URL.revokeObjectURL(vue.url);
    setVue(null);
  };

  const ouvrirArchive = async (e: EditionArchivee) => {
    setErreur(null);
    try {
      ouvrir(`${e.etat} — édition n° ${e.id}`, await fichierEdition(e.id), e.nomFichier);
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const verifier = async (e: EditionArchivee) => {
    setErreur(null);
    setMessage(null);
    try {
      const r: Reedition = await reediter(e.id);
      setMessage(r.identique
        ? { ton: 'ok', texte: `Réédition n° ${r.edition.id} identique à l’édition n° ${e.id} : même empreinte, le document archivé est intact (CNF-004).` }
        : {
          ton: 'warn',
          texte: `Réédition n° ${r.edition.id} différente de l’édition n° ${e.id}. ${r.fige
            ? 'L’état ne lit que des données figées : l’en-tête de la société (Paramètres SDB) ou une séance rouverte explique l’écart.'
            : 'L’état lit une séance encore ouverte : il évolue tant qu’elle n’est pas clôturée.'}`,
        });
      await Promise.all([chargerArchives(), charger()]);
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const basculer = async (e: EtatBibliotheque) => {
    setErreur(null);
    try {
      await activerEtat(e.code, !e.actif);
      await charger();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const editee = async (e: EditionArchivee) => {
    setMessage({
      ton: e.fige ? 'ok' : 'warn',
      texte: e.fige
        ? `Édition n° ${e.id} archivée : elle se réédite à l’identique.`
        : `Édition n° ${e.id} archivée. La séance est encore ouverte : cette situation est provisoire.`,
    });
    await Promise.all([chargerArchives(), charger()]);
    await ouvrirArchive(e);
  };

  const libelleDomaine = (d: string | null) => donnees?.domaines.find((x) => x.code === d)?.libelle ?? 'Autres';

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Bibliothèque d’états</h1>
          <div className="muted">
            États par domaine (EXF-260). Chaque édition est archivée avec ses critères et son empreinte ; un état arrêté à une séance clôturée se réédite à l’identique (CNF-004).
          </div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {message && (
        <div className={`banner ${message.ton}`}>
          {message.ton === 'ok' ? <CheckCircle /> : <AlertTriangle />} {message.texte}
        </div>
      )}

      <div className="grid bibliotheque-grille">
        <div className="card">
          <div className="card-head"><h3>Domaines</h3></div>
          <div className="filtres-droits">
            <div className="search grow">
              <Search />
              <input value={filtre} onChange={(e) => setFiltre(e.target.value)} placeholder="Rechercher un état…" aria-label="Rechercher un état" />
            </div>
          </div>
          <div className="card-body flush">
            {(donnees?.domaines ?? []).map((d) => {
              const etats = parDomaine(d.code);
              const prets = etats.filter((e) => e.disponible && e.actif).length;
              return (
                <button
                  key={d.code}
                  className={`user-menu-item ${!q && d.code === domaine ? 'active' : ''}`}
                  style={{ borderRadius: 0, opacity: q && !etats.length ? 0.45 : 1 }}
                  onClick={() => { setFiltre(''); setDomaine(d.code); }}
                >
                  <div className="row-between grow">
                    <span className="bold small">{d.libelle}</span>
                    <span className="xs muted">{prets ? `${prets} / ${etats.length}` : etats.length || '—'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <h3>{q ? `Recherche « ${filtre.trim()} »` : libelleDomaine(domaine)}</h3>
              <span className="xs faint">{etatsDomaine.length} état{etatsDomaine.length > 1 ? 's' : ''}</span>
            </div>
            <div className="card-body flush">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th>État</th>
                    {q && <th>Domaine</th>}
                    <th>Critères</th>
                    <th>Disponibilité</th>
                    <th className="num">Éditions</th>
                    <th>Actif</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {etatsDomaine.map((e) => (
                    <tr key={e.code} className={e.code === code ? 'selected' : ''}>
                      <td>
                        <div className="small bold">{e.nom}</div>
                        <div className="xs muted mono">{e.code}</div>
                      </td>
                      {q && <td className="small">{libelleDomaine(e.domaine)}</td>}
                      <td className="small">{e.parametres.map((p) => p.libelle).join(', ') || '—'}</td>
                      <td>
                        {e.disponible
                          ? <span className="badge b-green">Disponible</span>
                          : <span className="badge b-grey" title="L’état arrive avec son domaine (plan de livraison, §5 bis)">À venir</span>}
                        {e.reglementaire && <span className="badge b-violet" style={{ marginLeft: 4 }}>Réglementaire</span>}
                      </td>
                      <td className="num">{e.editions || '—'}</td>
                      <td>
                        <button
                          className={`switch ${e.actif ? 'on' : ''}`}
                          disabled={!peut('REPORTING.ADMINISTRER')}
                          title={e.actif ? 'Désactiver' : 'Activer'}
                          onClick={() => void basculer(e)}
                        />
                      </td>
                      <td className="num">
                        <button
                          className="btn sm primary"
                          disabled={!e.disponible || !e.actif}
                          onClick={() => { setCode(e.code); setTousLesEtats(false); setMessage(null); }}
                        >
                          <FileText /> Éditer
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!etatsDomaine.length && (
                    <tr><td colSpan={7} className="small muted">Aucun état {q ? 'ne correspond à la recherche' : 'dans ce domaine'}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {etat && (
            <div className="card" ref={carteEdition} style={{ scrollMarginTop: 'var(--haut-collant, 80px)' }}>
              <div className="card-head">
                <h3>{etat.nom}</h3>
                <button type="button" className="btn sm close" onClick={() => setCode(null)}><X /> Fermer</button>
              </div>
              <div className="card-body">
                {peut('REPORTING.EDITER')
                  ? (
                    <FormulaireEdition
                      etat={etat}
                      prerempli={prerempli}
                      editee={(x) => void editee(x)}
                      apercu={(url, nom, titre) => ouvrir(titre ?? `Aperçu — ${etat.nom}`, url, nom)}
                      rafraichir={() => void Promise.all([chargerArchives(), charger()])}
                    />
                  )
                  : <div className="small muted">Vous consultez les éditions archivées ; l’édition demande le droit REPORTING.EDITER.</div>}
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <h3><Library /> Éditions archivées{!tousLesEtats && etat ? ` — ${etat.nom}` : ''}</h3>
              <div className="row" style={{ gap: 8 }}>
                {etat && (
                  <button type="button" className="btn sm subtle" onClick={() => setTousLesEtats((t) => !t)}>
                    {tousLesEtats ? `Seulement « ${etat.nom} »` : 'Tous les états'}
                  </button>
                )}
                <button type="button" className="btn sm ghost" onClick={() => void chargerArchives()}><RefreshCw /> Actualiser</button>
              </div>
            </div>
            <div className="card-body flush">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>État</th>
                    <th>Critères</th>
                    <th>Arrêté au</th>
                    <th>Édité par</th>
                    <th>Édité le</th>
                    <th>Empreinte</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {archives.map((a) => (
                    <tr key={a.id}>
                      <td className="mono small">{a.id}</td>
                      <td className="small">{a.etat}</td>
                      <td className="small">{Object.values(a.parametres).map(critere).join(' · ')}</td>
                      <td className="small">{jour(a.dateArrete)}</td>
                      <td className="small">{a.generePar ?? '—'}</td>
                      <td className="small">{dateHeure(a.genereLe)}</td>
                      <td className="mono xs" title={a.empreinte}>{a.empreinte.slice(0, 12)}…</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn sm info" onClick={() => void ouvrirArchive(a)}><Eye /> Ouvrir</button>{' '}
                        {peut('REPORTING.EDITER') && (
                          <button className="btn sm warning" title="Rééditer avec les mêmes critères et comparer les empreintes" onClick={() => void verifier(a)}>
                            <RefreshCw /> Rééditer
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!archives.length && (
                    <tr><td colSpan={8} className="small muted">Aucune édition archivée{!tousLesEtats && etat ? ' pour cet état' : ''}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {vue && <Visionneuse titre={vue.titre} url={vue.url} nom={vue.nom} fermer={fermerVue} />}
    </div>
  );
}
