import { AlertTriangle, Ban, CheckCircle, Download, FileUp, Pencil, Plus, Power, RefreshCw, Search, ShieldCheck, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { messageErreur, type Page } from '../../api';
import {
  TYPES_ELEMENT,
  TYPES_LISTE,
  ajouterElementRisque,
  ajouterInscrit,
  chercherClientsConformite,
  clientsElementRisque,
  inscrireInitie,
  listerInities,
  terminerInitie,
  titresInities,
  type ClientChoisi,
  type Initie,
  compteursVigilance,
  creerListe,
  deciderCorrespondance,
  filtrerTousLesClients,
  importerVersionListe,
  listerCorrespondances,
  listerElementsRisque,
  listerFiltrages,
  listerInscrits,
  listerListes,
  modifierInscrit,
  modifierListe,
  optionsElementsRisque,
  radierInscrit,
  terminerElementRisque,
  type BilanFiltrage,
  type Correspondance,
  type CompteursVigilance,
  type DecisionCorrespondance,
  type ElementRisque,
  type Filtrage,
  type Inscrit,
  type ListeLabFt,
  type OptionsElements,
  type SaisieInscrit,
  type TypeElement,
  type TypeListe,
} from '../../api/conformite';
import { ChoixRecherche } from '../../components/Choix';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

const MOTIF_MIN = 10;
const SEUIL = 85;

const LISTES: Record<TypeListe, { libelle: string; badge: string; mesure: string }> = {
  SANCTION: { libelle: 'Sanctions', badge: 'badge b-red', mesure: 'interdiction de toute opération (gel)' },
  PPE: { libelle: 'PPE', badge: 'badge b-violet', mesure: 'client déclaré politiquement exposé' },
  INTERNE: { libelle: 'Interne', badge: 'badge b-amber', mesure: 'client placé sous surveillance' },
};
const ELEMENTS: Record<TypeElement, string> = { PAYS: 'Pays', FONCTION: 'Fonction', SECTEUR_ACTIVITE: 'Secteur d’activité' };
const DECLENCHEURS: Record<string, string> = {
  ENTREE_RELATION: 'Entrée en relation',
  MISE_A_JOUR_LISTE: 'Mise à jour de liste',
  MANUEL: 'Filtrage manuel',
  PERIODIQUE: 'Filtrage périodique',
};
const DECISIONS: Record<Correspondance['decision'], { libelle: string; badge: string }> = {
  EN_ATTENTE: { libelle: 'À examiner', badge: 'badge b-red' },
  CONFIRMEE: { libelle: 'Confirmée', badge: 'badge b-violet' },
  ECARTEE: { libelle: 'Écartée', badge: 'badge b-grey' },
};

const ONGLETS = [
  { code: '', libelle: 'À examiner' },
  { code: 'decidees', libelle: 'Correspondances décidées' },
  { code: 'listes', libelle: 'Listes' },
  { code: 'risques', libelle: 'Pays et fonctions à risque' },
  { code: 'inities', libelle: 'Registre des initiés' },
  { code: 'historique', libelle: 'Historique des filtrages' },
];

const bilanTexte = (b: BilanFiltrage) =>
  `${nombre(b.clients)} client(s) rapproché(s) de ${nombre(b.inscrits)} inscrit(s) : `
  + (b.signales ? `${nombre(b.signales)} client(s) signalé(s), ${nombre(b.correspondances)} correspondance(s) à examiner.` : 'aucune nouvelle correspondance.');

export default function ListesFiltrage() {
  const { peut } = useSession();
  const gerer = peut('CONFORMITE.LISTES.GERER');
  const traiter = peut('CONFORMITE.ALERTES.TRAITER');
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = lire('onglet');
  const [compteurs, setCompteurs] = useState<CompteursVigilance | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [version, setVersion] = useState(0);

  const chargerCompteurs = () => compteursVigilance().then(setCompteurs, () => undefined);
  useEffect(() => { chargerCompteurs(); }, [version]);
  const fait = (message: string) => {
    setErreur(null);
    setInfo(message);
    setVersion((v) => v + 1);
  };
  const echec = (e: unknown) => {
    setInfo(null);
    setErreur(messageErreur(e));
  };

  const filtrerTout = async () => {
    setOccupe(true);
    try {
      fait(`Filtrage terminé. ${bilanTexte(await filtrerTousLesClients())}`);
    } catch (e) {
      echec(e);
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Listes et filtrage</h1>
          <div className="muted">
            Les noms des clients sont rapprochés des listes actives (sanctions, personnes politiquement exposées, liste interne) à l’entrée en
            relation et à chaque mise à jour d’une liste. Une similarité de {SEUIL} % ou plus signale le client (ALR-103) : la conformité
            confirme ou écarte la correspondance. Une demande d’ouverture ne peut être validée tant qu’une correspondance attend.
            {compteurs?.dernierFiltrage ? ` Dernier filtrage le ${jour(compteurs.dernierFiltrage)}.` : ''}
          </div>
        </div>
        {gerer && (
          <button type="button" className="btn" disabled={occupe} onClick={filtrerTout}>
            <RefreshCw /> {occupe ? 'Filtrage en cours…' : 'Filtrer tous les clients'}
          </button>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="tabs">
        {ONGLETS.map((o) => (
          <button key={o.code} type="button" className={`tab ${onglet === o.code ? 'on' : ''}`} onClick={() => modifier({ onglet: o.code, q: '' })}>
            {o.libelle}
            {o.code === '' && compteurs?.aExaminer ? <span className="count">{nombre(compteurs.aExaminer)}</span> : null}
          </button>
        ))}
      </div>

      {(onglet === '' || onglet === 'decidees') && (
        <Correspondances key={`${onglet}-${version}`} enAttente={onglet === ''} traiter={traiter} page={page} lire={lire} modifier={modifier} fait={fait} />
      )}
      {onglet === 'listes' && <Listes key={version} gerer={gerer} fait={fait} echec={echec} />}
      {onglet === 'risques' && (
        <ElementsRisque key={version} gerer={gerer} fait={fait} echec={echec} jourDeReference={compteurs?.jourDeReference ?? null} />
      )}
      {onglet === 'inities' && (
        <RegistreInities key={version} gerer={gerer} fait={fait} echec={echec} jourDeReference={compteurs?.jourDeReference ?? null} />
      )}
      {onglet === 'historique' && <Historique key={version} page={page} modifier={modifier} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Correspondances

function Correspondances(props: {
  enAttente: boolean;
  traiter: boolean;
  page: number;
  lire: (cle: string) => string;
  modifier: (m: Record<string, string | number>) => void;
  fait: (message: string) => void;
}) {
  const recherche = props.lire('q') || undefined;
  const [saisie, setSaisie] = useState(recherche ?? '');
  const [liste, setListe] = useState<Page<Correspondance> | null>(null);
  const [active, setActive] = useState<Correspondance | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    listerCorrespondances({ decision: props.enAttente ? 'EN_ATTENTE' : 'DECIDEE', recherche }, props.page).then((l) => {
      setListe(l);
      setActive((a) => l.lignes.find((x) => x.id === a?.id) ?? null);
    }, (e) => setErreur(messageErreur(e)));
  }, [recherche, props.page]);
  const lignes = liste?.lignes;

  return (
    <div className="conformite-grille">
      <div className="card">
        <form className="card-head filtres-liste conformite-filtres" onSubmit={(e: FormEvent) => { e.preventDefault(); props.modifier({ q: saisie.trim() }); }}>
          <div className="search grow">
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) props.modifier({ q: '' }); }}
              placeholder="Code ou nom du client, nom inscrit…" />
          </div>
          <button type="submit" className="btn sm"><Search /> Filtrer</button>
        </form>
        {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Signalée</th><th>Client</th><th>Inscrit</th><th>Liste</th><th className="num">Score</th><th>Décision</th></tr></thead>
            <tbody>
              {lignes?.map((c) => (
                <tr key={c.id} className={active?.id === c.id ? 'selected' : ''} onClick={() => setActive(c)}>
                  <td className="small nowrap">{dateHeure(c.dateFiltrage)}<div className="xs muted">{DECLENCHEURS[c.declencheur] ?? c.declencheur}</div></td>
                  <td><div className="mono small">{c.codeClient}</div><div className="xs muted ellipse-large">{c.nomClient}</div></td>
                  <td className="small">{c.nomInscrit}</td>
                  <td><span className={LISTES[c.typeListe].badge}>{c.codeListe}</span></td>
                  <td className="num bold">{c.score} %</td>
                  <td><span className={DECISIONS[c.decision].badge}>{DECISIONS[c.decision].libelle}</span></td>
                </tr>
              ))}
              {lignes && lignes.length === 0 && (
                <tr><td colSpan={6} className="vide-cell muted">{props.enAttente ? 'Aucune correspondance à examiner.' : 'Aucune correspondance décidée.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {liste && <Pagination page={props.page} suivante={liste.suivante} changer={(p) => props.modifier({ page: p })} />}
      </div>
      <div className="fiche-conformite">
        {active ? (
          <DetailCorrespondance key={active.id} c={active} traiter={props.traiter} fait={props.fait} />
        ) : (
          <div className="card"><div className="card-body small muted">Sélectionnez une correspondance pour comparer le client et l’inscrit.</div></div>
        )}
      </div>
    </div>
  );
}

function DetailCorrespondance(props: { c: Correspondance; traiter: boolean; fait: (message: string) => void }) {
  const { c } = props;
  const [commentaire, setCommentaire] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const decider = async (d: DecisionCorrespondance) => {
    setOccupe(true);
    setErreur(null);
    try {
      const r = await deciderCorrespondance(c.id, d, commentaire.trim());
      props.fait(d === 'ECARTEE'
        ? `Correspondance écartée : ${c.codeClient} ne sera plus signalé pour ce nom de la liste ${c.codeListe}.`
        : `Correspondance confirmée : ${r.mesure === 'INTERDICTION' ? 'client interdit de toute opération' : r.mesure === 'PPE' ? 'client déclaré PPE' : 'client placé sous surveillance'}.`);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  const ligne = (libelle: string, client: string | null, inscrit: string | null) => (
    <tr><td className="muted small">{libelle}</td><td className="small">{client || '—'}</td><td className="small">{inscrit || '—'}</td></tr>
  );
  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3>Correspondance à {c.score} %</h3>
          <div className="xs muted">{c.libelleListe} · {DECLENCHEURS[c.declencheur] ?? c.declencheur} du {dateHeure(c.dateFiltrage)}</div>
        </div>
        <span className={DECISIONS[c.decision].badge}>{DECISIONS[c.decision].libelle}</span>
      </div>
      <div className="card-body stack">
        {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        <table className="tbl dense">
          <thead><tr><th /><th>Client <Link to={`/clients/${c.idClient}`} className="mono xs">{c.codeClient}</Link></th><th>Inscrit</th></tr></thead>
          <tbody>
            {ligne('Nom', c.nomClient, c.nomInscrit)}
            {ligne('Autres noms', null, c.autresNoms)}
            {ligne('Naissance', [c.dateNaissanceClient && jour(c.dateNaissanceClient), c.lieuNaissanceClient].filter(Boolean).join(' · '),
              [c.datesNaissance, c.lieuNaissance].filter(Boolean).join(' · '))}
            {ligne('Nationalité · pays', c.nationaliteClient, c.paysInscrit)}
            {ligne('Fonction', null, c.profession)}
            {ligne('Référence · inscription', null, [c.reference, c.dateInscription && jour(c.dateInscription)].filter(Boolean).join(' · '))}
          </tbody>
        </table>
        {c.decision !== 'EN_ATTENTE' ? (
          <div className="small">
            <strong>{DECISIONS[c.decision].libelle}</strong> le {dateHeure(c.decideLe)}{c.decidePar ? ` par ${c.decidePar}` : ''}
            {c.commentaire ? ` — ${c.commentaire}` : ''}
          </div>
        ) : props.traiter ? (
          <>
            <div className="banner warn small">Confirmée, cette correspondance entraîne : {LISTES[c.typeListe].mesure}.</div>
            <label className="field">
              <span className="small">Justification ({MOTIF_MIN} caractères au moins)</span>
              <textarea className="input" rows={3} value={commentaire} onChange={(e) => setCommentaire(e.target.value)} maxLength={4000}
                placeholder="Éléments comparés : date et lieu de naissance, pièce, nationalité…" />
            </label>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn sm success" disabled={occupe || commentaire.trim().length < MOTIF_MIN} onClick={() => decider('ECARTEE')}>
                <XCircle /> Écarter (homonyme)
              </button>
              <span className="grow" />
              <button type="button" className="btn sm danger" disabled={occupe || commentaire.trim().length < MOTIF_MIN} onClick={() => decider('CONFIRMEE')}>
                <ShieldCheck /> Confirmer
              </button>
            </div>
          </>
        ) : (
          <div className="small muted">Seules les personnes qui traitent les alertes LAB-FT décident.</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Listes et inscrits

function Listes(props: { gerer: boolean; fait: (message: string) => void; echec: (e: unknown) => void }) {
  const [listes, setListes] = useState<ListeLabFt[] | null>(null);
  const [active, setActive] = useState<ListeLabFt | null>(null);
  const [creation, setCreation] = useState(false);
  const [import_, setImport] = useState<ListeLabFt | null>(null);
  const [edition, setEdition] = useState<ListeLabFt | null>(null);
  useEffect(() => {
    listerListes().then((l) => {
      setListes(l);
      setActive((a) => l.find((x) => x.id === a?.id) ?? l.find((x) => x.actif) ?? null);
    }, props.echec);
  }, []);

  const basculer = async (l: ListeLabFt) => {
    try {
      const r = await modifierListe(l.id, { libelle: l.libelle, source: l.source, actif: !l.actif });
      props.fait(l.actif
        ? `Version du ${jour(l.dateVersion)} de ${l.code} désactivée : elle ne sert plus au filtrage.`
        : `Version du ${jour(l.dateVersion)} de ${l.code} réactivée. ${r.filtrage ? bilanTexte(r.filtrage) : ''}`);
    } catch (e) {
      props.echec(e);
    }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head row-between">
          <div>
            <h3>Listes et versions</h3>
            <div className="xs muted">
              Une liste se charge par fichier CSV (« Importer », puis « Nouvelle version » à chaque mise à jour) ou s’alimente inscrit par inscrit.
            </div>
          </div>
          {props.gerer && (
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn sm" onClick={telechargerModele}><Download /> Modèle CSV</button>
              <button type="button" className="btn sm primary" onClick={() => setCreation(true)}><Plus /> Nouvelle liste ou import</button>
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead>
              <tr><th>Code</th><th>Libellé</th><th>Type</th><th>Version du</th><th className="num">Inscrits</th><th>Statut</th>{props.gerer && <th />}</tr>
            </thead>
            <tbody>
              {listes?.map((l) => (
                <tr key={l.id} className={active?.id === l.id ? 'selected' : ''} onClick={() => setActive(l)} style={{ cursor: 'pointer' }}>
                  <td className="mono small">{l.code}</td>
                  <td className="small">{l.libelle}{l.source ? <div className="xs muted">{l.source}</div> : null}</td>
                  <td><span className={LISTES[l.type].badge}>{LISTES[l.type].libelle}</span></td>
                  <td className="small tnum">{jour(l.dateVersion)}{l.versions > 1 ? <div className="xs muted">{l.versions} versions</div> : null}</td>
                  <td className="num">{nombre(l.inscrits)}{l.lignes > l.inscrits ? <div className="xs muted">{nombre(l.lignes - l.inscrits)} radié(s)</div> : null}</td>
                  <td>{l.actif ? <span className="badge b-green">Active</span> : <span className="badge b-grey">Inactive</span>}</td>
                  {props.gerer && (
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      <div className="row actions">
                        <button type="button" className="btn sm" onClick={() => setEdition(l)}><Pencil /> Modifier</button>
                        {l.actif && <button type="button" className="btn sm" onClick={() => setImport(l)}><FileUp /> {l.lignes ? 'Nouvelle version' : 'Importer'}</button>}
                        <button type="button" className="btn sm" onClick={() => basculer(l)}><Power /> {l.actif ? 'Désactiver' : 'Réactiver'}</button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {listes && listes.length === 0 && (
                <tr>
                  <td colSpan={7} className="vide-cell muted">
                    Aucune liste. Créez la liste de sanctions, celle des PPE ou la liste interne, en joignant son fichier CSV
                    {props.gerer && <> : <button type="button" className="lien-conformite" onClick={() => setCreation(true)}>nouvelle liste ou import</button></>}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {active && (
        <Inscrits key={active.id} liste={active} gerer={props.gerer && active.actif} fait={props.fait} echec={props.echec} importer={() => setImport(active)} />
      )}

      {creation && <CreationListe fermer={() => setCreation(false)} fait={(m) => { setCreation(false); props.fait(m); }} />}
      {import_ && <ImportListe liste={import_} fermer={() => setImport(null)} fait={(m) => { setImport(null); props.fait(m); }} />}
      {edition && <EditionListe liste={edition} fermer={() => setEdition(null)} fait={(m) => { setEdition(null); props.fait(m); }} />}
    </div>
  );
}

function Inscrits(props: { liste: ListeLabFt; gerer: boolean; fait: (message: string) => void; echec: (e: unknown) => void; importer: () => void }) {
  const [page, setPage] = useState(1);
  const [recherche, setRecherche] = useState('');
  const [saisie, setSaisie] = useState('');
  const [radiees, setRadiees] = useState(false);
  const [liste, setListe] = useState<Page<Inscrit> | null>(null);
  const [ajout, setAjout] = useState(false);
  const [aModifier, setAModifier] = useState<Inscrit | null>(null);
  const [aRadier, setARadier] = useState<Inscrit | null>(null);
  useEffect(() => {
    listerInscrits(props.liste.id, { recherche: recherche || undefined, radiees }, page).then(setListe, props.echec);
  }, [recherche, radiees, page]);

  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3>Inscrits · {props.liste.libelle}</h3>
          <div className="xs muted">Version du {jour(props.liste.dateVersion)}{props.liste.actif ? '' : ' (inactive : consultation seule)'}</div>
        </div>
        {props.gerer && (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn sm" onClick={props.importer}><FileUp /> {props.liste.lignes ? 'Nouvelle version (CSV)' : 'Importer (CSV)'}</button>
            <button type="button" className="btn sm" onClick={() => setAjout(true)}><Plus /> Inscrire</button>
          </div>
        )}
      </div>
      <form className="card-head filtres-liste conformite-filtres" onSubmit={(e) => { e.preventDefault(); setPage(1); setRecherche(saisie.trim()); }}>
        <div className="search grow">
          <Search />
          <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) { setPage(1); setRecherche(''); } }}
            placeholder="Nom, autre nom ou référence…" />
        </div>
        <label className="row small" style={{ gap: 4 }}>
          <input type="checkbox" checked={radiees} onChange={(e) => { setPage(1); setRadiees(e.target.checked); }} /> Radiés compris
        </label>
        <button type="submit" className="btn sm"><Search /> Filtrer</button>
      </form>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr><th>Nom</th><th>Type</th><th>Naissance</th><th>Pays</th><th>Fonction</th><th>Référence</th><th className="num">Correspondances</th>{props.gerer && <th />}</tr>
          </thead>
          <tbody>
            {liste?.lignes.map((i) => (
              <tr key={i.id}>
                <td className="small">
                  <span className="bold">{i.nom}</span>
                  {i.autresNoms ? <div className="xs muted">{i.autresNoms}</div> : null}
                  {i.dateRadiation ? <div className="xs"><span className="badge b-grey">Radié le {jour(i.dateRadiation)}</span></div> : null}
                </td>
                <td className="small">{i.type}</td>
                <td className="small">{[i.datesNaissance, i.lieuNaissance].filter(Boolean).join(' · ') || '—'}</td>
                <td className="small">{i.pays ?? '—'}</td>
                <td className="small">{i.profession ?? '—'}</td>
                <td className="small mono">{i.reference ?? '—'}</td>
                <td className="num">{nombre(i.correspondances)}</td>
                {props.gerer && (
                  <td className="num">
                    {!i.dateRadiation && (
                      <div className="row actions">
                        <button type="button" className="btn sm" onClick={() => setAModifier(i)}><Pencil /> Modifier</button>
                        <button type="button" className="btn sm" onClick={() => setARadier(i)}><Ban /> Radier</button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={8} className="vide-cell muted">Aucun inscrit{props.gerer ? ' : importez le fichier de la liste ou inscrivez les personnes une à une' : ''}.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={setPage} />}

      {ajout && <FicheInscrit liste={props.liste} fermer={() => setAjout(false)} fait={(m) => { setAjout(false); props.fait(m); }} />}
      {aModifier && (
        <FicheInscrit liste={props.liste} inscrit={aModifier} fermer={() => setAModifier(null)} fait={(m) => { setAModifier(null); props.fait(m); }} />
      )}
      {aRadier && <Radiation inscrit={aRadier} fermer={() => setARadier(null)} fait={(m) => { setARadier(null); props.fait(m); }} />}
    </div>
  );
}

function Fenetre(props: { titre: string; description?: string; erreur: string | null; pret: boolean; occupe: boolean; action: string;
  valider: () => void; fermer: () => void; large?: boolean; children: ReactNode }) {
  return (
    <div className="overlay center">
      <div className={`modal ${props.large ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{props.titre}</h3>
          {props.description && <div className="muted">{props.description}</div>}
        </div>
        <div className="modal-body stack">
          {props.erreur && <div className="banner danger"><AlertTriangle /> {props.erreur}</div>}
          {props.children}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={!props.pret || props.occupe} onClick={props.valider}>{props.action}</button>
        </div>
      </div>
    </div>
  );
}

/** Exécute l'action de la fenêtre ; l'erreur reste affichée dans la fenêtre. */
function useEnvoi() {
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const envoyer = async (action: () => Promise<void>) => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  return { erreur, occupe, envoyer };
}

const ENTETE_CSV = 'type;nom;autres_noms;dates_naissance;lieu_naissance;pays;type_piece;numero_piece;profession;reference;date_inscription;commentaire';
const EXEMPLE_CSV = 'PP;NOM Prénom;Autre graphie;1960;Ville;CM;PASSEPORT;A1234567;Ministre;QDi.001;01/11/2026;';

const telechargerModele = () => {
  const url = URL.createObjectURL(new Blob([`\uFEFF${ENTETE_CSV}\r\n${EXEMPLE_CSV}\r\n`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'modele_liste_labft.csv';
  a.click();
  URL.revokeObjectURL(url);
};

type FichierCsv = { nom: string; contenu: string };

/** Choix du fichier d'une liste, avec son format et un modèle à télécharger. */
function ChoixFichierListe(props: { fichier: FichierCsv | null; changer: (f: FichierCsv | null) => void; facultatif?: boolean }) {
  return (
    <>
      <label className={`depot-fichier ${props.fichier ? 'choisi' : ''}`}>
        <input type="file" accept=".csv,.txt,text/csv" onChange={async (e) => {
          const f = e.target.files?.[0];
          props.changer(f ? { nom: f.name, contenu: await f.text() } : null);
        }} />
        <FileUp />
        {props.fichier
          ? <span><strong>{props.fichier.nom}</strong><span className="small muted"> · {nombre(props.fichier.contenu.split(/\r?\n/).filter((l) => l.trim()).length - 1)} inscrit(s) · cliquer pour changer</span></span>
          : <span><strong>Choisir le fichier CSV</strong>{props.facultatif && <span className="small muted"> (facultatif : vous pourrez aussi importer ou inscrire plus tard)</span>}</span>}
      </label>
      <div className="format-fichier">
        <div className="row-between">
          <div className="small muted">
            CSV séparé par « ; » ou « , », avec en-tête. Colonnes obligatoires : <span className="mono">type</span> (PP ou PM) et <span className="mono">nom</span>.
            Pays en code ISO à deux ou trois lettres, dates JJ/MM/AAAA ou AAAA-MM-JJ. Une seule ligne illisible fait refuser le fichier.
          </div>
          <button type="button" className="btn sm" onClick={telechargerModele}><Download /> Modèle</button>
        </div>
        <pre className="exemple-fichier">{`${ENTETE_CSV}\n${EXEMPLE_CSV}`}</pre>
      </div>
    </>
  );
}

function CreationListe(props: { fermer: () => void; fait: (message: string) => void }) {
  const [code, setCode] = useState('');
  const [libelle, setLibelle] = useState('');
  const [type, setType] = useState<TypeListe>('SANCTION');
  const [source, setSource] = useState('');
  const [dateVersion, setDateVersion] = useState(aujourdhui());
  const [fichier, setFichier] = useState<FichierCsv | null>(null);
  const [idCree, setIdCree] = useState<number | null>(null);
  const { erreur, occupe, envoyer } = useEnvoi();
  const codeListe = code.trim().toUpperCase();
  return (
    <Fenetre titre="Nouvelle liste" large erreur={erreur} occupe={occupe} fermer={props.fermer}
      action={occupe ? 'Création et filtrage…' : fichier ? 'Créer et importer' : 'Créer'}
      description="Joignez le fichier de la liste complète, ou créez la liste vide pour y inscrire les personnes une à une. Tous les clients sont rapprochés des inscrits."
      pret={/^[A-Za-z0-9_-]{2,32}$/.test(code.trim()) && libelle.trim().length >= 2 && Boolean(dateVersion)}
      valider={() => envoyer(async () => {
        // Liste déjà créée si l'import a échoué : on ne réessaie que l'import.
        const id = idCree ?? (await creerListe({ code: code.trim(), libelle: libelle.trim(), type, source: source.trim() || null, dateVersion })).id;
        setIdCree(id);
        if (!fichier) return props.fait(`Liste ${codeListe} créée.`);
        const r = await importerVersionListe(id, { dateVersion, contenu: fichier.contenu, nomFichier: fichier.nom });
        props.fait(`Liste ${codeListe} créée avec ${nombre(r.inscrits)} inscrit(s). ${bilanTexte(r.filtrage)}`);
      })}>
      <div className="form-grid">
        <label className="field"><span className="small">Code</span><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ONU, UE, PPE_CM…" maxLength={32} /></label>
        <label className="field">
          <span className="small">Type</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as TypeListe)}>
            {TYPES_LISTE.map((t) => <option key={t} value={t}>{LISTES[t].libelle}</option>)}
          </select>
        </label>
        <label className="field span-2"><span className="small">Libellé</span><input className="input" value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={255} /></label>
        <label className="field"><span className="small">Source</span><input className="input" value={source} onChange={(e) => setSource(e.target.value)} maxLength={255} placeholder="Facultative" /></label>
        <label className="field"><span className="small">Date de version</span><input className="input" type="date" value={dateVersion} onChange={(e) => setDateVersion(e.target.value)} /></label>
      </div>
      <div className="small muted">Une correspondance confirmée sur cette liste entraîne : {LISTES[type].mesure}.</div>
      {idCree && <div className="banner warn small">La liste {codeListe} est créée ; corrigez le fichier et relancez l’import.</div>}
      <ChoixFichierListe fichier={fichier} changer={setFichier} facultatif />
    </Fenetre>
  );
}

function EditionListe(props: { liste: ListeLabFt; fermer: () => void; fait: (message: string) => void }) {
  const [libelle, setLibelle] = useState(props.liste.libelle);
  const [source, setSource] = useState(props.liste.source ?? '');
  const { erreur, occupe, envoyer } = useEnvoi();
  return (
    <Fenetre titre={`Modifier ${props.liste.code} · version du ${jour(props.liste.dateVersion)}`} erreur={erreur} occupe={occupe} action="Enregistrer"
      fermer={props.fermer} pret={libelle.trim().length >= 2}
      valider={() => envoyer(async () => {
        await modifierListe(props.liste.id, { libelle: libelle.trim(), source: source.trim() || null, actif: props.liste.actif });
        props.fait(`Liste ${props.liste.code} modifiée.`);
      })}>
      <label className="field"><span className="small">Libellé</span><input className="input" value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={255} /></label>
      <label className="field"><span className="small">Source</span><input className="input" value={source} onChange={(e) => setSource(e.target.value)} maxLength={255} placeholder="Facultative" /></label>
    </Fenetre>
  );
}

function ImportListe(props: { liste: ListeLabFt; fermer: () => void; fait: (message: string) => void }) {
  const vide = props.liste.lignes === 0;
  const [fichier, setFichier] = useState<FichierCsv | null>(null);
  const [dateVersion, setDateVersion] = useState(aujourdhui());
  const { erreur, occupe, envoyer } = useEnvoi();
  return (
    <Fenetre titre={`${vide ? 'Importer' : 'Nouvelle version'} · ${props.liste.code}`} large erreur={erreur} occupe={occupe} fermer={props.fermer}
      action={occupe ? 'Import et filtrage…' : 'Importer'}
      description={vide
        ? 'La liste est vide : le fichier la remplit, puis tous les clients sont rapprochés des inscrits.'
        : 'Le fichier contient la liste complète à la date de version : il remplace la version active (qui reste consultable), puis tous les clients sont rapprochés des inscrits.'}
      pret={Boolean(fichier) && Boolean(dateVersion) && (vide || dateVersion > props.liste.dateVersion)}
      valider={() => envoyer(async () => {
        const r = await importerVersionListe(props.liste.id, { dateVersion, contenu: fichier!.contenu, nomFichier: fichier!.nom });
        props.fait(`${nombre(r.inscrits)} inscrit(s) importé(s) dans ${props.liste.code}. ${bilanTexte(r.filtrage)}`);
      })}>
      <label className="field">
        <span className="small">Date de version{vide ? '' : ` (après le ${jour(props.liste.dateVersion)})`}</span>
        <input className="input" type="date" value={dateVersion} onChange={(e) => setDateVersion(e.target.value)} />
      </label>
      <ChoixFichierListe fichier={fichier} changer={setFichier} />
    </Fenetre>
  );
}

const inscritVide: SaisieInscrit = {
  type: 'PP', nom: '', autresNoms: null, datesNaissance: null, lieuNaissance: null, typePiece: null, numeroPiece: null, idPays: null,
  profession: null, reference: null, dateInscription: null, commentaire: null,
};

const saisieDe = (i: Inscrit): SaisieInscrit => ({
  type: i.type, nom: i.nom, autresNoms: i.autresNoms, datesNaissance: i.datesNaissance, lieuNaissance: i.lieuNaissance, typePiece: i.typePiece,
  numeroPiece: i.numeroPiece, idPays: i.idPays, profession: i.profession, reference: i.reference, dateInscription: i.dateInscription,
  commentaire: i.commentaire,
});

/** Inscription, ou modification de l'inscrit donné. */
function FicheInscrit(props: { liste: ListeLabFt; inscrit?: Inscrit; fermer: () => void; fait: (message: string) => void }) {
  const existant = props.inscrit;
  const [s, setS] = useState<SaisieInscrit>(existant ? saisieDe(existant) : inscritVide);
  const [options, setOptions] = useState<OptionsElements | null>(null);
  const { erreur, occupe, envoyer } = useEnvoi();
  useEffect(() => { optionsElementsRisque().then(setOptions, () => undefined); }, []);
  const champ = (cle: keyof SaisieInscrit) => ({
    value: (s[cle] as string | null) ?? '',
    onChange: (e: { target: { value: string } }) => setS({ ...s, [cle]: e.target.value || null }),
  });
  return (
    <Fenetre titre={existant ? `Modifier ${existant.nom}` : `Inscrire dans ${props.liste.code}`} large erreur={erreur} occupe={occupe}
      action={existant ? 'Enregistrer' : 'Inscrire'} fermer={props.fermer}
      description="Les clients dont le nom ressemble à celui-ci sont signalés aussitôt."
      pret={(s.nom ?? '').trim().length >= 2}
      valider={() => envoyer(async () => {
        const saisie = { ...s, nom: s.nom.trim() };
        const r = existant ? await modifierInscrit(existant.id, saisie) : await ajouterInscrit(props.liste.id, saisie);
        props.fait(`${saisie.nom} ${existant ? 'modifié' : 'inscrit'}. ${r.filtrage ? bilanTexte(r.filtrage) : ''}`);
      })}>
      <div className="form-grid">
        <label className="field span-2"><span className="small">Nom ou raison sociale</span><input className="input" {...champ('nom')} maxLength={512} /></label>
        <label className="field">
          <span className="small">Type</span>
          <select className="input" value={s.type} onChange={(e) => setS({ ...s, type: e.target.value as 'PP' | 'PM' })}>
            <option value="PP">Personne physique</option><option value="PM">Personne morale</option>
          </select>
        </label>
        <label className="field"><span className="small">Autres noms (séparés par « ; »)</span><input className="input" {...champ('autresNoms')} /></label>
        <label className="field"><span className="small">Date(s) de naissance</span><input className="input" {...champ('datesNaissance')} maxLength={255} /></label>
        <label className="field"><span className="small">Lieu de naissance</span><input className="input" {...champ('lieuNaissance')} maxLength={255} /></label>
        <label className="field">
          <span className="small">Pays</span>
          <select className="input" value={s.idPays ?? ''} onChange={(e) => setS({ ...s, idPays: e.target.value ? Number(e.target.value) : null })}>
            <option value="">—</option>
            {options?.pays.map((p) => <option key={p.id} value={p.id}>{p.libelle}</option>)}
          </select>
        </label>
        <label className="field"><span className="small">Fonction</span><input className="input" {...champ('profession')} maxLength={255} /></label>
        <label className="field"><span className="small">Pièce (type)</span><input className="input" {...champ('typePiece')} maxLength={64} /></label>
        <label className="field"><span className="small">Pièce (numéro)</span><input className="input" {...champ('numeroPiece')} maxLength={128} /></label>
        <label className="field"><span className="small">Référence de la liste</span><input className="input" {...champ('reference')} maxLength={128} /></label>
        <label className="field"><span className="small">Date d’inscription</span><input className="input" type="date" {...champ('dateInscription')} /></label>
        <label className="field span-2"><span className="small">Commentaire</span><input className="input" {...champ('commentaire')} /></label>
      </div>
    </Fenetre>
  );
}

function Radiation(props: { inscrit: Inscrit; fermer: () => void; fait: (message: string) => void }) {
  const [date, setDate] = useState(aujourdhui());
  const [motif, setMotif] = useState('');
  const { erreur, occupe, envoyer } = useEnvoi();
  return (
    <Fenetre titre={`Radier ${props.inscrit.nom}`} erreur={erreur} occupe={occupe} action="Radier" fermer={props.fermer}
      description="L’inscrit reste dans l’historique de la liste ; à partir de la date de radiation, il n’est plus rapproché des clients."
      pret={Boolean(date) && motif.trim().length >= MOTIF_MIN}
      valider={() => envoyer(async () => {
        await radierInscrit(props.inscrit.id, date, motif.trim());
        props.fait(`${props.inscrit.nom} radié le ${jour(date)}.`);
      })}>
      <label className="field"><span className="small">Date de radiation</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="field">
        <span className="small">Motif ({MOTIF_MIN} caractères au moins)</span>
        <textarea className="input" rows={3} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={4000} />
      </label>
    </Fenetre>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Pays, fonctions et secteurs à risque

function ElementsRisque(props: { gerer: boolean; fait: (message: string) => void; echec: (e: unknown) => void; jourDeReference: string | null }) {
  const [enCours, setEnCours] = useState(true);
  const [elements, setElements] = useState<ElementRisque[] | null>(null);
  const [ajout, setAjout] = useState(false);
  const [aTerminer, setATerminer] = useState<ElementRisque | null>(null);
  const [clients, setClients] = useState<ElementRisque | null>(null);
  useEffect(() => { listerElementsRisque(enCours).then(setElements, props.echec); }, [enCours]);
  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3>Pays, fonctions et secteurs à risque</h3>
          <div className="xs muted">
            Un client lié à un pays en vigueur (nationalité, résidence, adresse, provenance ou destination des fonds) lève une alerte à chaque
            opération validée où il est partie, espèces ou titres (ALR-111). Les fonctions et secteurs désignent les clients à suivre (profession et secteur déclarés).
            Les dates s’apprécient à la séance{props.jourDeReference ? ` (${jour(props.jourDeReference)})` : ''}.
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <label className="row small" style={{ gap: 4 }}>
            <input type="checkbox" checked={!enCours} onChange={(e) => setEnCours(!e.target.checked)} /> Terminés compris
          </label>
          {props.gerer && <button type="button" className="btn sm primary" onClick={() => setAjout(true)}><Plus /> Ajouter</button>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Type</th><th>Élément</th><th>Cause</th><th>Période</th><th className="num">Clients</th><th>Statut</th>{props.gerer && <th />}</tr></thead>
          <tbody>
            {elements?.map((e) => (
              <tr key={e.id}>
                <td className="small">{ELEMENTS[e.type]}</td>
                <td className="small bold">{nomElement(e)}</td>
                <td className="small" style={{ whiteSpace: 'pre-wrap', maxWidth: 420 }}>{e.cause}</td>
                <td className="small nowrap tnum">{jour(e.dateDebut)} → {e.dateFin ? jour(e.dateFin) : 'sans fin'}</td>
                <td className="num">
                  {e.clients > 0
                    ? <button type="button" className="lien-conformite" onClick={() => setClients(e)}>{nombre(e.clients)}</button>
                    : '0'}
                </td>
                <td>
                  {e.enVigueur ? <span className="badge b-red">En vigueur</span>
                    : e.dateFin && props.jourDeReference && e.dateFin < props.jourDeReference ? <span className="badge b-grey">Terminé</span>
                      : <span className="badge b-grey" title={`Commence le ${jour(e.dateDebut)}, après la séance en cours`}>À venir</span>}
                </td>
                {props.gerer && (
                  <td className="num">{!e.dateFin && <button type="button" className="btn sm" onClick={() => setATerminer(e)}>Terminer</button>}</td>
                )}
              </tr>
            ))}
            {elements && elements.length === 0 && <tr><td colSpan={7} className="vide-cell muted">Aucun élément à risque.</td></tr>}
          </tbody>
        </table>
      </div>
      {ajout && (
        <AjoutElement debutParDefaut={props.jourDeReference ?? aujourdhui()} fermer={() => setAjout(false)} fait={(m) => { setAjout(false); props.fait(m); }} />
      )}
      {aTerminer && (
        <FinElement element={aTerminer} finParDefaut={props.jourDeReference ?? aujourdhui()} fermer={() => setATerminer(null)}
          fait={(m) => { setATerminer(null); props.fait(m); }} />
      )}
      {clients && <ClientsElement element={clients} fermer={() => setClients(null)} />}
    </div>
  );
}

const nomElement = (e: ElementRisque) => (e.type === 'PAYS' ? `${e.pays ?? '—'}${e.codePays ? ` (${e.codePays})` : ''}` : e.valeurLibelle ?? e.valeur ?? '—');

function ClientsElement(props: { element: ElementRisque; fermer: () => void }) {
  const [clients, setClients] = useState<{ id: number; code: string; numero: string; nom: string }[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { clientsElementRisque(props.element.id).then(setClients, (e) => setErreur(messageErreur(e))); }, []);
  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Clients concernés · {ELEMENTS[props.element.type]} {nomElement(props.element)}</h3>
          <div className="muted">
            {props.element.type === 'PAYS'
              ? 'Par la nationalité, la résidence, une adresse, ou la provenance ou la destination des fonds.'
              : props.element.type === 'FONCTION' ? 'Par la profession déclarée.' : 'Par le secteur d’activité déclaré.'}
          </div>
        </div>
        <div className="modal-body">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="table-wrap" style={{ maxHeight: 420 }}>
            <table className="tbl dense">
              <thead><tr><th>Code</th><th>Numéro</th><th>Nom</th></tr></thead>
              <tbody>
                {clients?.map((c) => (
                  <tr key={c.id}>
                    <td><Link to={`/clients/${c.id}`} className="mono small">{c.code}</Link></td>
                    <td className="mono small">{c.numero}</td>
                    <td className="small">{c.nom}</td>
                  </tr>
                ))}
                {clients && clients.length === 0 && <tr><td colSpan={3} className="vide-cell muted">Aucun client actif.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="modal-foot"><span className="grow" /><button type="button" className="btn close" onClick={props.fermer}>Fermer</button></div>
      </div>
    </div>
  );
}

function AjoutElement(props: { debutParDefaut: string; fermer: () => void; fait: (message: string) => void }) {
  const [options, setOptions] = useState<OptionsElements | null>(null);
  const [type, setType] = useState<TypeElement>('PAYS');
  const [cible, setCible] = useState('');
  const [cause, setCause] = useState('');
  const [debut, setDebut] = useState(props.debutParDefaut);
  const [fin, setFin] = useState('');
  const { erreur, occupe, envoyer } = useEnvoi();
  useEffect(() => { optionsElementsRisque().then(setOptions, () => undefined); }, []);
  const choix = type === 'PAYS'
    ? options?.pays.map((p) => ({ v: String(p.id), l: `${p.libelle}${p.code ? ` (${p.code})` : ''}${p.gafi ? ' · GAFI' : ''}` }))
    : (type === 'FONCTION' ? options?.fonctions : options?.secteurs)?.map((x) => ({ v: x.code, l: x.libelle }));
  return (
    <Fenetre titre="Ajouter un élément à risque" erreur={erreur} occupe={occupe} action="Ajouter" fermer={props.fermer}
      pret={Boolean(cible) && cause.trim().length >= 5 && Boolean(debut)}
      valider={() => envoyer(async () => {
        await ajouterElementRisque({
          type, idPays: type === 'PAYS' ? Number(cible) : null, valeur: type === 'PAYS' ? null : cible, cause: cause.trim(), dateDebut: debut, dateFin: fin || null,
        });
        props.fait(`${ELEMENTS[type]} ajouté aux éléments à risque.`);
      })}>
      <div className="form-grid">
        <label className="field">
          <span className="small">Type</span>
          <select className="input" value={type} onChange={(e) => { setType(e.target.value as TypeElement); setCible(''); }}>
            {TYPES_ELEMENT.map((t) => <option key={t} value={t}>{ELEMENTS[t]}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="small">{ELEMENTS[type]}</span>
          <select className="input" value={cible} onChange={(e) => setCible(e.target.value)}>
            <option value="">— Choisir —</option>
            {choix?.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
          </select>
        </label>
        <label className="field"><span className="small">Début</span><input className="input" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} /></label>
        <label className="field"><span className="small">Fin (facultative)</span><input className="input" type="date" value={fin} min={debut} onChange={(e) => setFin(e.target.value)} /></label>
        <label className="field span-2">
          <span className="small">Cause (5 caractères au moins)</span>
          <textarea className="input" rows={2} value={cause} onChange={(e) => setCause(e.target.value)} maxLength={900} placeholder="Liste grise du GAFI de juin 2026…" />
        </label>
      </div>
    </Fenetre>
  );
}

function FinElement(props: { element: ElementRisque; finParDefaut: string; fermer: () => void; fait: (message: string) => void }) {
  const [fin, setFin] = useState(props.finParDefaut < props.element.dateDebut ? props.element.dateDebut : props.finParDefaut);
  const [cause, setCause] = useState('');
  const { erreur, occupe, envoyer } = useEnvoi();
  const nom = props.element.type === 'PAYS' ? props.element.pays : props.element.valeurLibelle;
  return (
    <Fenetre titre={`Terminer · ${nom ?? ''}`} erreur={erreur} occupe={occupe} action="Terminer" fermer={props.fermer}
      pret={Boolean(fin) && cause.trim().length >= 5}
      valider={() => envoyer(async () => {
        await terminerElementRisque(props.element.id, fin, cause.trim());
        props.fait(`${nom ?? 'Élément'} n’est plus à risque après le ${jour(fin)}.`);
      })}>
      <label className="field"><span className="small">Dernier jour (compris)</span><input className="input" type="date" value={fin} min={props.element.dateDebut} onChange={(e) => setFin(e.target.value)} /></label>
      <label className="field">
        <span className="small">Cause (5 caractères au moins)</span>
        <textarea className="input" rows={2} value={cause} onChange={(e) => setCause(e.target.value)} maxLength={500} placeholder="Retiré de la liste grise le …" />
      </label>
    </Fenetre>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Registre des initiés

function RegistreInities(props: { gerer: boolean; fait: (message: string) => void; echec: (e: unknown) => void; jourDeReference: string | null }) {
  const [enCours, setEnCours] = useState(true);
  const [saisie, setSaisie] = useState('');
  const [recherche, setRecherche] = useState('');
  const [inities, setInities] = useState<Initie[] | null>(null);
  const [ajout, setAjout] = useState(false);
  const [aTerminer, setATerminer] = useState<Initie | null>(null);
  useEffect(() => { listerInities(enCours, recherche || undefined).then(setInities, props.echec); }, [enCours, recherche]);
  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    setRecherche(saisie.trim());
  };
  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3>Registre des initiés</h3>
          <div className="xs muted">
            Un client inscrit pour un titre lève une alerte à chaque opération validée sur ce titre pendant la période (ALR-112) : achat, vente,
            souscription, transfert, nantissement… Les dates s’apprécient à la séance{props.jourDeReference ? ` (${jour(props.jourDeReference)})` : ''}.
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <form className="search" onSubmit={rechercher} style={{ minWidth: 240 }}>
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) setRecherche(''); }} placeholder="Titre ou client…" />
          </form>
          <label className="row small" style={{ gap: 4 }}>
            <input type="checkbox" checked={!enCours} onChange={(e) => setEnCours(!e.target.checked)} /> Terminées comprises
          </label>
          {props.gerer && <button type="button" className="btn sm primary" onClick={() => setAjout(true)}><Plus /> Inscrire</button>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Titre</th><th>Client</th><th>Fonction</th><th>Période</th><th>Statut</th><th>Inscrit par</th>{props.gerer && <th />}</tr></thead>
          <tbody>
            {inities?.map((i) => (
              <tr key={i.id}>
                <td><span className="mono small bold">{i.codeTitre}</span><div className="xs muted ellipse-large">{i.titre}</div></td>
                <td>
                  {i.idClient ? <Link to={`/clients/${i.idClient}`} className="mono small">{i.codeClient}</Link> : <span className="mono small">{i.codeClient}</span>}
                  <div className="xs muted ellipse-large">{i.nomClient}</div>
                </td>
                <td className="small">{i.fonction ?? '—'}</td>
                <td className="small nowrap tnum">{jour(i.dateDebut)} → {i.dateFin ? jour(i.dateFin) : 'sans fin'}</td>
                <td>
                  {i.enVigueur ? <span className="badge b-red">En vigueur</span>
                    : i.dateFin && props.jourDeReference && i.dateFin < props.jourDeReference ? <span className="badge b-grey">Terminée</span>
                      : <span className="badge b-grey">À venir</span>}
                </td>
                <td className="small">{i.creePar ?? '—'}<div className="xs muted">{dateHeure(i.creeLe)}</div></td>
                {props.gerer && <td className="num">{!i.dateFin && <button type="button" className="btn sm" onClick={() => setATerminer(i)}>Terminer</button>}</td>}
              </tr>
            ))}
            {inities && inities.length === 0 && <tr><td colSpan={7} className="vide-cell muted">Aucun initié inscrit.</td></tr>}
          </tbody>
        </table>
      </div>
      {ajout && (
        <AjoutInitie debutParDefaut={props.jourDeReference ?? aujourdhui()} fermer={() => setAjout(false)} fait={(m) => { setAjout(false); props.fait(m); }} />
      )}
      {aTerminer && (
        <FinInitie initie={aTerminer} finParDefaut={props.jourDeReference ?? aujourdhui()} fermer={() => setATerminer(null)}
          fait={(m) => { setATerminer(null); props.fait(m); }} />
      )}
    </div>
  );
}

function AjoutInitie(props: { debutParDefaut: string; fermer: () => void; fait: (message: string) => void }) {
  const [client, setClient] = useState<ClientChoisi | null>(null);
  const [titre, setTitre] = useState<{ id: number; code: string; libelle: string } | null>(null);
  const [fonction, setFonction] = useState('');
  const [debut, setDebut] = useState(props.debutParDefaut);
  const [fin, setFin] = useState('');
  const { erreur, occupe, envoyer } = useEnvoi();
  return (
    <Fenetre titre="Inscrire un initié" erreur={erreur} occupe={occupe} action="Inscrire" fermer={props.fermer}
      description="Dirigeant, administrateur, salarié ou proche ayant accès à une information privilégiée sur le titre."
      pret={Boolean(client && titre && debut)}
      valider={() => envoyer(async () => {
        await inscrireInitie({ idClient: client!.id, idTitre: titre!.id, fonction: fonction.trim() || null, dateDebut: debut, dateFin: fin || null });
        props.fait(`${client!.code} inscrit comme initié de ${titre!.code}.`);
      })}>
      <label className="field">
        <span className="small">Client</span>
        <ChoixRecherche chercher={chercherClientsConformite} valeur={client} changer={setClient}
          libelle={(c) => `${c.code} · ${c.nom}`} placeholder="Code, numéro ou nom du client" />
      </label>
      <label className="field">
        <span className="small">Titre</span>
        <ChoixRecherche chercher={titresInities} valeur={titre} changer={setTitre}
          libelle={(t) => `${t.code} · ${t.libelle}`} placeholder="Code, ISIN ou libellé du titre" />
      </label>
      <div className="form-grid">
        <label className="field span-2">
          <span className="small">Fonction (facultative)</span>
          <input className="input" value={fonction} onChange={(e) => setFonction(e.target.value)} maxLength={255} placeholder="Administrateur de l’émetteur…" />
        </label>
        <label className="field"><span className="small">Début</span><input className="input" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} /></label>
        <label className="field"><span className="small">Fin (facultative)</span><input className="input" type="date" value={fin} min={debut} onChange={(e) => setFin(e.target.value)} /></label>
      </div>
    </Fenetre>
  );
}

function FinInitie(props: { initie: Initie; finParDefaut: string; fermer: () => void; fait: (message: string) => void }) {
  const [fin, setFin] = useState(props.finParDefaut < props.initie.dateDebut ? props.initie.dateDebut : props.finParDefaut);
  const [motif, setMotif] = useState('');
  const { erreur, occupe, envoyer } = useEnvoi();
  return (
    <Fenetre titre={`Terminer · ${props.initie.codeClient} sur ${props.initie.codeTitre}`} erreur={erreur} occupe={occupe} action="Terminer"
      fermer={props.fermer} pret={Boolean(fin) && motif.trim().length >= 5}
      valider={() => envoyer(async () => {
        await terminerInitie(props.initie.id, fin, motif.trim());
        props.fait(`${props.initie.codeClient} n’est plus initié de ${props.initie.codeTitre} après le ${jour(fin)}.`);
      })}>
      <label className="field"><span className="small">Dernier jour (compris)</span>
        <input className="input" type="date" value={fin} min={props.initie.dateDebut} onChange={(e) => setFin(e.target.value)} /></label>
      <label className="field">
        <span className="small">Motif (5 caractères au moins)</span>
        <textarea className="input" rows={2} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={500} placeholder="Fin de mandat au conseil le …" />
      </label>
    </Fenetre>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Historique

function Historique(props: { page: number; modifier: (m: Record<string, string | number>) => void }) {
  const [liste, setListe] = useState<Page<Filtrage> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { listerFiltrages(props.page).then(setListe, (e) => setErreur(messageErreur(e))); }, [props.page]);
  return (
    <div className="card">
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="card-head small muted">
        Chaque client filtré à l’entrée en relation ou à la demande est tracé ; lors d’une mise à jour de liste, seuls les clients signalés le sont.
      </div>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Date</th><th>Déclencheur</th><th>Client</th><th>Résultat</th><th className="num">Correspondances</th><th>Par</th></tr></thead>
          <tbody>
            {liste?.lignes.map((f) => (
              <tr key={f.id}>
                <td className="small nowrap">{dateHeure(f.date)}</td>
                <td className="small">{DECLENCHEURS[f.declencheur] ?? f.declencheur}</td>
                <td><Link to={`/clients/${f.idClient}`} className="mono small">{f.codeClient}</Link><div className="xs muted ellipse-large">{f.nomClient}</div></td>
                <td>{f.resultat === 'AUCUNE_CORRESPONDANCE' ? <span className="badge b-green">Aucune correspondance</span> : <span className="badge b-red">Correspondance</span>}</td>
                <td className="num">{nombre(f.correspondances)}</td>
                <td className="small">{f.effectuePar || 'Application'}</td>
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && <tr><td colSpan={6} className="vide-cell muted">Aucun filtrage.</td></tr>}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={props.page} suivante={liste.suivante} changer={(p) => props.modifier({ page: p })} />}
    </div>
  );
}
