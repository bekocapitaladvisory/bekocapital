import { AlertTriangle, Archive, CheckCircle, FileText, FileWarning, Paperclip, Search, ShieldAlert, Undo2, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { messageErreur, type Page } from '../../api';
import {
  affecterAlerte,
  alertesAClasser,
  analyserAlerte,
  classerAlertes,
  compteursAlertes,
  deciderAlerte,
  ficheAlerte,
  listerAlertes,
  optionsAlertes,
  rouvrirAlerte,
  telechargerPieceConformite,
  verserPieceAlerte,
  type AlerteLabFt,
  type CompteursAlertes,
  type DecisionAlerte,
  type FicheAlerte,
  type FiltreAlertes,
  type OptionsAlertes,
  type StatutAlerte,
} from '../../api/conformite';
import { taille } from '../../components/Documents';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

const STATUTS: Record<StatutAlerte, { libelle: string; badge: string }> = {
  NOUVELLE: { libelle: 'Nouvelle', badge: 'badge b-red' },
  AFFECTEE: { libelle: 'Affectée', badge: 'badge b-amber' },
  EN_ANALYSE: { libelle: 'En analyse', badge: 'badge b-blue' },
  CLASSEE: { libelle: 'Classée', badge: 'badge b-grey' },
  DECLAREE: { libelle: 'Déclarée', badge: 'badge b-violet' },
};

const ONGLETS: { code: string; libelle: string; compte?: (c: CompteursAlertes) => number }[] = [
  { code: '', libelle: 'À traiter', compte: (c) => c.ouvertes },
  { code: 'NOUVELLE', libelle: 'Nouvelles', compte: (c) => c.statuts.NOUVELLE },
  { code: 'AFFECTEE', libelle: 'Affectées', compte: (c) => c.statuts.AFFECTEE },
  { code: 'EN_ANALYSE', libelle: 'En analyse', compte: (c) => c.statuts.EN_ANALYSE },
  { code: 'CLASSEE', libelle: 'Classées' },
  { code: 'DECLAREE', libelle: 'Déclarées' },
  { code: 'TOUTES', libelle: 'Toutes' },
];

const ACTIONS: Record<FicheAlerte['dossier'][number]['action'], string> = {
  AFFECTATION: 'Affectation',
  ANALYSE: 'Analyse',
  PIECE: 'Pièce',
  DECISION: 'Décision',
  REOUVERTURE: 'Réouverture',
};

const OBJETS: Record<string, string> = {
  OPERATION: 'Opération',
  SOUSCRIPTION_LIGNE: 'Ligne de souscription',
  TRANSFERT_TITRE: 'Transfert de titres',
  CLIENT: 'Fiche client',
};

const ouverte = (s: StatutAlerte) => s !== 'CLASSEE' && s !== 'DECLAREE';
const MOTIF_MIN = 10;

export default function CorbeilleAlertes() {
  const { peut } = useSession();
  const traiter = peut('CONFORMITE.ALERTES.TRAITER');
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = lire('onglet');
  const filtre: FiltreAlertes = {
    statut: onglet === 'TOUTES' ? undefined : ((onglet || 'OUVERTES') as FiltreAlertes['statut']),
    type: lire('type') || undefined,
    recherche: lire('q') || undefined,
    du: lire('du') || undefined,
    au: lire('au') || undefined,
    aMoi: lire('moi') === '1',
    sansObjet: lire('sansObjet') === '1',
    reprises: lire('origine') === 'ATLANTIS' ? true : lire('origine') === 'APPLICATION' ? false : undefined,
  };
  const cleFiltre = JSON.stringify(filtre);
  const [saisie, setSaisie] = useState(filtre.recherche ?? '');
  const [compteurs, setCompteurs] = useState<CompteursAlertes | null>(null);
  const [options, setOptions] = useState<OptionsAlertes | null>(null);
  const [liste, setListe] = useState<(Page<AlerteLabFt> & { total: number }) | null>(null);
  const [fiche, setFiche] = useState<FicheAlerte | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [classement, setClassement] = useState<number[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const chargerCompteurs = () => compteursAlertes().then(setCompteurs, () => undefined);
  const charger = () => listerAlertes(filtre, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    optionsAlertes().then(setOptions, () => undefined);
    chargerCompteurs();
  }, []);
  useEffect(() => {
    charger();
    setSelection(new Set());
  }, [cleFiltre, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    try {
      const f = await ficheAlerte(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      charger();
      chargerCompteurs();
      if (idActif) await ouvrir(idActif);
      return true;
    } catch (e) {
      setErreur(messageErreur(e));
      return false;
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };

  const selectionnables = (liste?.lignes ?? []).filter((a) => ouverte(a.statut) && (a.idAffecte === null || a.aMoi));
  const toutCoche = selectionnables.length > 0 && selectionnables.every((a) => selection.has(a.id));
  const cocher = (id: number) => setSelection((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const toutLeFiltre = async () => {
    setErreur(null);
    try {
      const r = await alertesAClasser(filtre);
      if (r.tronque) setInfo(`Plus de ${nombre(r.ids.length)} alertes : seules les ${nombre(r.ids.length)} plus anciennes sont proposées au classement.`);
      setClassement(r.ids);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Corbeille d’alertes LAB-FT</h1>
          <div className="muted">
            Alertes levées par les scénarios de surveillance à la validation des mouvements d’espèces, et alertes reprises d’Atlantis. Chacune est
            confiée à une personne de la conformité, analysée, puis classée sans suite ou déclarée. Ni le client ni la personne qui a validé
            l’opération n’en sont informés.
          </div>
        </div>
      </div>

      {compteurs && compteurs.sansObjet > 0 && traiter && !filtre.sansObjet && (
        <div className="banner info small">
          <FileWarning />
          <span>
            {nombre(compteurs.sansObjet)} alerte(s) reprise(s) d’Atlantis portent sur une opération annulée depuis, qui n’a pas été reprise (Q-16).{' '}
            <button type="button" className="lien-conformite" onClick={() => modifier({ onglet: '', sansObjet: '1', origine: 'ATLANTIS' })}>Les afficher</button>
          </span>
        </div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="conformite-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS.map((o) => (
              <button key={o.code} type="button" className={`tab ${onglet === o.code ? 'on' : ''}`} onClick={() => modifier({ onglet: o.code })}>
                {o.libelle}
                {compteurs && o.compte && o.compte(compteurs) > 0 ? <span className="count">{nombre(o.compte(compteurs))}</span> : null}
              </button>
            ))}
          </div>
          <form className="card-head filtres-legendes" onSubmit={rechercher}>
            <label className="champ client">
              <span>Recherche</span>
              <div className="search">
                <Search />
                <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Client, opération, libellé…" />
              </div>
            </label>
            <label className="champ">
              <span>Type d’alerte</span>
              <select className="input type" value={filtre.type ?? ''} onChange={(e) => modifier({ type: e.target.value })}>
                <option value="">Tous les types</option>
                {options?.types.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
              </select>
            </label>
            <label className="champ">
              <span>Origine</span>
              <select className="input origine" value={lire('origine')} onChange={(e) => modifier({ origine: e.target.value })}>
                <option value="">Toutes origines</option>
                <option value="APPLICATION">Levées par l’application</option>
                <option value="ATLANTIS">Reprises d’Atlantis</option>
              </select>
            </label>
            <div className="champ">
              <span>Période</span>
              <div className="periode">
                <input className="input date" type="date" value={filtre.du ?? ''} onChange={(e) => modifier({ du: e.target.value })} title="Du" />
                <span>→</span>
                <input className="input date" type="date" value={filtre.au ?? ''} onChange={(e) => modifier({ au: e.target.value })} title="Au" />
              </div>
            </div>
            <div className="cases">
              <label>
                <input type="checkbox" checked={filtre.aMoi} onChange={(e) => modifier({ moi: e.target.checked ? '1' : '' })} /> Confiées à moi
              </label>
              <label>
                <input type="checkbox" checked={filtre.sansObjet} onChange={(e) => modifier({ sansObjet: e.target.checked ? '1' : '' })} /> Objet annulé
              </label>
            </div>
            <button type="submit" className="btn sm"><Search /> Filtrer</button>
          </form>
          {traiter && (
            <div className="card-head row-between small">
              <span className="muted">{liste ? `${nombre(liste.total)} alerte(s)` : '…'}{selection.size > 0 ? ` · ${nombre(selection.size)} cochée(s)` : ''}</span>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn sm" disabled={!liste?.total} onClick={toutLeFiltre}>
                  <Archive /> Classer tout le filtre…
                </button>
                <button type="button" className="btn sm primary" disabled={!selection.size} onClick={() => setClassement([...selection])}>
                  <Archive /> Classer la sélection
                </button>
              </div>
            </div>
          )}
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  {traiter && (
                    <th style={{ width: 28 }}>
                      <input type="checkbox" checked={toutCoche} disabled={!selectionnables.length} aria-label="Tout cocher"
                        onChange={() => setSelection(toutCoche ? new Set() : new Set(selectionnables.map((a) => a.id)))} />
                    </th>
                  )}
                  <th>Date</th><th>Type</th><th>Client</th><th>Objet</th><th>Confiée à</th><th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {liste?.lignes.map((a) => (
                  <tr key={a.id} className={idActif === a.id ? 'selected' : ''} onClick={() => ouvrir(a.id)}>
                    {traiter && (
                      <td onClick={(e) => e.stopPropagation()}>
                        {selectionnables.some((x) => x.id === a.id) && (
                          <input type="checkbox" checked={selection.has(a.id)} onChange={() => cocher(a.id)} aria-label={`Cocher l’alerte ${a.id}`} />
                        )}
                      </td>
                    )}
                    <td className="nowrap small tnum">{dateHeure(a.date)}</td>
                    <td>
                      <div className="small">{a.typeLibelle}</div>
                      <div className="xs muted">{a.reprise ? 'Reprise d’Atlantis' : a.scenario ?? 'Règle ALR'}</div>
                    </td>
                    <td>
                      <div className="mono small">{a.codeClient ?? '—'}</div>
                      <div className="xs muted ellipse-large">{a.nomClient ?? ''}</div>
                    </td>
                    <td className="small">
                      {a.objet ? <span className="mono">{a.objet}</span> : a.typeObjet && a.typeObjet !== 'CLIENT' ? <span className="muted">Annulé</span> : '—'}
                    </td>
                    <td className="small">{a.affecteA ?? <span className="muted">—</span>}</td>
                    <td><span className={STATUTS[a.statut].badge}>{STATUTS[a.statut].libelle}</span></td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={traiter ? 7 : 6} className="vide-cell muted">Aucune alerte pour ces critères.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div className="fiche-conformite">
          {fiche && fiche.alerte.id === idActif ? (
            <DetailAlerte
              key={`${fiche.alerte.id}-${fiche.dossier.length}-${fiche.alerte.statut}`}
              fiche={fiche}
              options={options}
              traiter={traiter}
              occupe={occupe}
              ouvrir={ouvrir}
              agir={agir}
              signaler={setErreur}
            />
          ) : (
            <div className="card">
              <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez une alerte pour ouvrir son dossier.'}</div>
            </div>
          )}
        </div>
      </div>

      {classement && (
        <ClassementGroupe
          ids={classement}
          fermer={() => setClassement(null)}
          classer={async (motif) => {
            const ok = await agir(() => classerAlertes(classement, motif), `${nombre(classement.length)} alerte(s) classée(s) sans suite.`);
            if (ok) {
              setClassement(null);
              setSelection(new Set());
            }
          }}
          occupe={occupe}
        />
      )}
    </div>
  );
}

function DetailAlerte(props: {
  fiche: FicheAlerte;
  options: OptionsAlertes | null;
  traiter: boolean;
  occupe: boolean;
  ouvrir: (id: number) => void;
  agir: (action: () => Promise<unknown>, message: string) => Promise<boolean>;
  signaler: (erreur: string) => void;
}) {
  const { alerte: a, operation: op, dossier, autresAlertes } = props.fiche;
  const [destinataire, setDestinataire] = useState('');
  const [consigne, setConsigne] = useState('');
  const [texte, setTexte] = useState('');
  const choixFichier = useRef<HTMLInputElement>(null);
  const estOuverte = ouverte(a.statut);
  const ailleurs = a.idAffecte !== null && !a.aMoi;
  const texteValide = texte.trim().length >= MOTIF_MIN;

  const decider = (decision: DecisionAlerte) => props.agir(
    () => deciderAlerte(a.id, decision, texte.trim()),
    decision === 'DECLARATION'
      ? 'Alerte close : la déclaration de soupçon est ouverte en brouillon, à rédiger puis transmettre à l’ANIF.'
      : 'Alerte classée sans suite.',
  );
  const declaration = props.fiche.declaration;

  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3>{a.typeLibelle}</h3>
          <div className="xs muted">Levée le {dateHeure(a.date)}{a.dateSeance ? ` · séance du ${jour(a.dateSeance)}` : ''} · n° {a.id}</div>
        </div>
        <span className={STATUTS[a.statut].badge}>{STATUTS[a.statut].libelle}</span>
      </div>
      <div className="card-body stack">
        <div>
          <div className="small muted">Client</div>
          {a.idClient && a.clientVisible ? (
            <Link to={`/clients/${a.idClient}`} className="bold"><span className="mono">{a.codeClient}</span> {a.nomClient}</Link>
          ) : (
            <span className="bold"><span className="mono">{a.codeClient ?? '—'}</span> {a.nomClient ?? ''}</span>
          )}
          {a.ppe && <span className="badge b-violet" style={{ marginLeft: 6 }}>PPE</span>}
          {autresAlertes.total > 0 && <div className="xs muted">{nombre(autresAlertes.total)} autre(s) alerte(s) sur ce client</div>}
        </div>

        {declaration && (
          <div className={`banner small ${declaration.statut === 'BROUILLON' ? 'warn' : 'info'}`}>
            <FileText /> Déclaration de soupçon{' '}
            <Link className="mono bold" to={`/conformite/declarations?fiche=${declaration.id}`}>{declaration.reference}</Link>
            {declaration.statut === 'BROUILLON' && ' — brouillon à rédiger et transmettre'}
            {declaration.statut === 'TRANSMISE' && ` — transmise à l’ANIF le ${jour(declaration.dateDeclaration)}`}
            {declaration.statut === 'ANNULEE' && ' — annulée'}
          </div>
        )}

        {a.description && <div className="banner info small" style={{ whiteSpace: 'pre-wrap' }}>{a.description}</div>}
        {!a.description && a.libelle && <div className="small">{a.libelle}</div>}

        {op ? (
          <table className="tbl dense">
            <tbody>
              <tr><td className="muted small">Opération</td><td><Link className="mono" to={`/operations/especes?fiche=${a.idObjet}`}>{op.numero}</Link> · {op.libelleType}</td></tr>
              <tr><td className="muted small">Montant</td><td className="bold">{nombre(op.montant, 2)} {op.devise ?? ''}</td></tr>
              <tr><td className="muted small">Date · compte</td><td>{jour(op.dateOperation)} · <span className="mono">{op.compte}</span></td></tr>
              {(op.modeReglement || op.origineFonds) && (
                <tr><td className="muted small">Règlement</td><td className="small">{[op.modeReglement, op.origineFonds && `origine : ${op.origineFonds}`].filter(Boolean).join(' · ')}</td></tr>
              )}
              <tr><td className="muted small">Statut</td><td className="small">{op.statut}</td></tr>
            </tbody>
          </table>
        ) : (
          <div className="small muted">
            {a.typeObjet ? `${OBJETS[a.typeObjet] ?? a.typeObjet}${a.objet ? ` ${a.objet}` : a.typeObjet !== 'CLIENT' ? ' annulé(e) dans Atlantis, non repris(e)' : ''}` : 'Aucun objet rattaché.'}
          </div>
        )}

        {a.libelleScenario && (
          <div className="xs muted">
            Scénario {a.scenario} · {a.libelleScenario}
            {a.seuil !== null ? ` · seuil ${nombre(a.seuil)} XAF` : ''}
            {a.periodeJours ? ` · ${nombre(a.periodeJours)} jours` : ''}
            {a.nombreOperations ? ` · plus de ${nombre(a.nombreOperations)} opérations` : ''}
          </div>
        )}

        <div>
          <h4 className="small bold">Dossier</h4>
          {dossier.length === 0 && <div className="small muted">Personne n’est encore chargé de cette alerte.</div>}
          <ol className="dossier-alerte">
            {dossier.map((d) => (
              <li key={d.id}>
                <div className="xs muted">{dateHeure(d.le)} · {d.nom || d.login}</div>
                <div className="small">
                  <strong>{d.decision === 'DECLARATION' ? 'Déclaration de soupçon' : d.decision === 'CLASSEMENT' ? 'Classement sans suite' : ACTIONS[d.action]}</strong>
                  {d.commentaire && d.commentaire !== d.nomDocument ? ` — ${d.commentaire}` : ''}
                </div>
                {d.idDocument && (
                  <button type="button" className="lien-piece small"
                    onClick={() => telechargerPieceConformite(d.idDocument!).catch((e) => props.signaler(messageErreur(e)))}>
                    <Paperclip /> {d.nomDocument ?? `Pièce n° ${d.idDocument}`}
                    {d.tailleDocument ? <span className="xs muted"> · {taille(d.tailleDocument)}</span> : null}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>

        {props.traiter && estOuverte && (
          <div className="stack">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <select className="input grow" value={destinataire} onChange={(e) => setDestinataire(e.target.value)} aria-label="Confier à">
                <option value="">Confier à…</option>
                {props.options?.traiteurs.filter((t) => t.id !== a.idAffecte).map((t) => <option key={t.id} value={t.id}>{t.nom || t.login}</option>)}
              </select>
              <input className="input grow" value={consigne} onChange={(e) => setConsigne(e.target.value)} placeholder="Consigne (facultative)" maxLength={1000} />
              <button type="button" className="btn sm" disabled={props.occupe || !destinataire}
                onClick={() => props.agir(() => affecterAlerte(a.id, Number(destinataire), consigne.trim() || null), 'Alerte confiée.')}>
                <UserPlus /> Confier
              </button>
            </div>
            {ailleurs ? (
              <div className="banner warn small">Cette alerte est confiée à {a.affecteA} : elle seule l’analyse et décide, sauf à vous la confier.</div>
            ) : (
              <>
                <label className="field">
                  <span className="small">Note d’analyse ou motif de la décision ({MOTIF_MIN} caractères au moins)</span>
                  <textarea className="input" rows={4} value={texte} onChange={(e) => setTexte(e.target.value)} maxLength={4000} />
                </label>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn sm" disabled={props.occupe || !texteValide}
                    onClick={() => props.agir(() => analyserAlerte(a.id, texte.trim()), 'Note versée au dossier.')}>
                    Verser au dossier
                  </button>
                  <input ref={choixFichier} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.csv,.txt"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void props.agir(() => verserPieceAlerte(a.id, f, texte.trim().slice(0, 1000) || null), `Pièce « ${f.name} » versée au dossier.`);
                    }} />
                  <button type="button" className="btn sm" disabled={props.occupe} onClick={() => choixFichier.current?.click()}
                    title="Le texte saisi, s’il y en a, accompagne la pièce comme observation.">
                    <Paperclip /> Joindre une pièce
                  </button>
                  <span className="grow" />
                  <button type="button" className="btn sm success" disabled={props.occupe || !texteValide} onClick={() => decider('CLASSEMENT')}>
                    <Archive /> Classer sans suite
                  </button>
                  <button type="button" className="btn sm danger" disabled={props.occupe || !texteValide} onClick={() => decider('DECLARATION')}>
                    <ShieldAlert /> Déclarer le soupçon
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {props.traiter && !estOuverte && (
          <div className="stack">
            <div className="small muted">Close le {dateHeure(a.clotureeLe)}{a.affecteA ? ` par ${a.affecteA}` : ''}.</div>
            <label className="field">
              <span className="small">Motif de la réouverture ({MOTIF_MIN} caractères au moins)</span>
              <textarea className="input" rows={3} value={texte} onChange={(e) => setTexte(e.target.value)} maxLength={4000} />
            </label>
            <button type="button" className="btn sm" disabled={props.occupe || !texteValide}
              onClick={() => props.agir(() => rouvrirAlerte(a.id, texte.trim()), 'Alerte rouverte : elle repart en analyse chez vous.')}>
              <Undo2 /> Rouvrir
            </button>
          </div>
        )}

        {autresAlertes.lignes.length > 0 && (
          <div>
            <h4 className="small bold">Autres alertes du client</h4>
            <table className="tbl dense">
              <tbody>
                {autresAlertes.lignes.map((x) => (
                  <tr key={x.id} onClick={() => props.ouvrir(x.id)} style={{ cursor: 'pointer' }}>
                    <td className="small tnum nowrap">{dateHeure(x.date)}</td>
                    <td className="small">{x.typeLibelle}</td>
                    <td><span className={STATUTS[x.statut].badge}>{STATUTS[x.statut].libelle}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ClassementGroupe(props: { ids: number[]; occupe: boolean; fermer: () => void; classer: (motif: string) => void }) {
  const [motif, setMotif] = useState('');
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Classer {nombre(props.ids.length)} alerte(s) sans suite</h3>
          <div className="muted">
            Chaque alerte reçoit votre décision et ce motif dans son dossier. Celles que personne n’avait prises en charge vous sont d’abord
            confiées. Si l’une d’elles a été close ou confiée à quelqu’un d’autre entre-temps, rien n’est classé.
          </div>
        </div>
        <div className="modal-body">
          <label className="field">
            <span className="small">Motif ({MOTIF_MIN} caractères au moins)</span>
            <textarea className="input" rows={4} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={4000}
              placeholder="Par exemple : opération annulée dans Atlantis, alerte sans objet (décision du responsable conformité du …)" />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={props.occupe || motif.trim().length < MOTIF_MIN} onClick={() => props.classer(motif.trim())}>
            <Archive /> Classer
          </button>
        </div>
      </div>
    </div>
  );
}
