import { AlertTriangle, Ban, CheckCircle, FileCheck2, Lock, PauseCircle, PlayCircle, Plus, Repeat2, Search, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ONGLETS_ETAT,
  annulerDemandeEtat,
  apercuAttestationCloture,
  comptesCandidatsEtat,
  compteursEtats,
  demanderChangementEtat,
  ficheDemandeEtat,
  listerComptesParEtat,
  listerDemandesEtat,
  messageErreur,
  rejeterDemandeEtat,
  situationEtatCompte,
  soumettreDemandeEtat,
  tirerAttestationCloture,
  validerDemandeEtat,
  type ActionEtat,
  type AttestationCloture,
  type CompteParEtat,
  type DemandeEtat,
  type EtatListe,
  type FicheDemandeEtat,
  type OngletEtat,
  type Page,
  type SituationEtat,
} from '../../api';
import { dateLongue, DocChamps, DocChiffres, DocSignatures, DocumentOfficiel, faitLe, identiteSociete } from '../../components/DocumentOfficiel';
import { Apercu, useEnteteEdition } from '../../components/Impression';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import { badgeStatut } from './statuts';

type Onglet = OngletEtat | EtatListe;
const ONGLETS: Onglet[] = ['EN_ATTENTE', 'REJETEE', 'SUSPENDU', 'CLOTURE', 'VALIDEE', 'ANNULEE'];

const LIBELLES_ONGLET: Record<Onglet, string> = {
  EN_ATTENTE: 'À valider',
  REJETEE: 'Rejetées',
  SUSPENDU: 'Comptes suspendus',
  CLOTURE: 'Comptes clôturés',
  VALIDEE: 'Demandes validées',
  ANNULEE: 'Annulées',
};

const BADGES: Record<OngletEtat, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

export const LIBELLES_ACTION: Record<ActionEtat, string> = {
  SUSPENSION: 'Suspension',
  LEVEE: 'Levée de suspension',
  CLOTURE: 'Clôture',
};

export const ICONES_ACTION: Record<ActionEtat, typeof Ban> = { SUSPENSION: PauseCircle, LEVEE: PlayCircle, CLOTURE: Ban };

const LIGNE_TRONQUEE = { maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

const estListeComptes = (o: Onglet): o is EtatListe => o === 'SUSPENDU' || o === 'CLOTURE';
const taux = (t: number | null) => (t == null ? '—' : `${nombre(t, 2)} %`);

export default function EtatsComptes() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as Onglet;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [demandes, setDemandes] = useState<Page<DemandeEtat> | null>(null);
  const [comptes, setComptes] = useState<Page<CompteParEtat> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<Onglet, number> | null>(null);
  const [fiche, setFiche] = useState<FicheDemandeEtat | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [attestation, setAttestation] = useState<number | null>(null);
  const jeton = useRef(0);

  const creer = peut('COMPTE.ETAT.CREER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    setErreur(null);
    if (estListeComptes(onglet)) {
      setDemandes(null);
      listerComptesParEtat(onglet, recherche || undefined, page).then(setComptes, (e) => setErreur(messageErreur(e)));
    } else {
      setComptes(null);
      listerDemandesEtat(onglet, recherche || undefined, page).then(setDemandes, (e) => setErreur(messageErreur(e)));
    }
    compteursEtats().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheDemandeEtat(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const apresAction = async (message: string, id: number) => {
    setInfo(message);
    setErreur(null);
    charger();
    await ouvrir(id);
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Suspensions et clôtures</h1>
          <div className="muted">
            Un compte suspendu reste consultable et refuse toute nouvelle opération (RGM-026). La clôture demande des avoirs nuls et donne
            lieu à l’attestation de clôture (RGM-027). Chaque changement est motivé et validé par un autre utilisateur.
          </div>
        </div>
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Nouvelle demande
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune demande ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className={estListeComptes(onglet) ? 'stack' : 'especes-grille'}>
        <div className="card">
          <div className="tabs">
            {ONGLETS.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }}
                placeholder={estListeComptes(onglet) ? 'N° compte, intitulé, client…' : 'N° demande, compte, client…'} />
            </form>
          </div>

          {estListeComptes(onglet) ? (
            <ListeComptes onglet={onglet} comptes={comptes} attestation={setAttestation} />
          ) : (
            <div className="table-wrap">
              <table className="tbl dense">
                <thead>
                  <tr><th>Numéro</th><th>Date</th><th>Demande</th><th>Compte</th><th>Motif</th></tr>
                </thead>
                <tbody>
                  {demandes?.lignes.map((d) => {
                    const Icone = ICONES_ACTION[d.action];
                    return (
                      <tr key={d.id} className={idActif === d.id ? 'selected' : ''} onClick={() => ouvrir(d.id)}>
                        <td className="mono nowrap">{d.numero}</td>
                        <td className="nowrap">{jour(d.dateOperation)}</td>
                        <td className="nowrap"><Icone className="icone-inline" /> {LIBELLES_ACTION[d.action]}</td>
                        <td>
                          <div className="mono small">{d.compte}</div>
                          <div className="xs muted">{d.client ?? d.intitule ?? '—'}</div>
                        </td>
                        <td title={d.motif} style={LIGNE_TRONQUEE}>{d.motif}</td>
                      </tr>
                    );
                  })}
                  {demandes && demandes.lignes.length === 0 && (
                    <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune demande dans cet onglet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {(demandes ?? comptes) && (
            <Pagination page={page} suivante={(demandes ?? comptes)!.suivante} changer={(p) => modifier({ page: p })} />
          )}
        </div>

        {!estListeComptes(onglet) && (fiche ? (
          <DetailDemande
            fiche={fiche}
            seanceOuverte={seanceOuverte}
            auteur={creer && fiche.demande.saisiPar === moi?.login}
            valider={peut('COMPTE.ETAT.VALIDER')}
            fait={(message) => apresAction(message, fiche.demande.id)}
            erreur={setErreur}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez une demande pour voir le compte, ses avoirs et le circuit de validation.'}
            </div>
          </div>
        ))}
      </div>

      {formulaire && (
        <DemandeEtatCompte
          fermer={() => setFormulaire(false)}
          enregistre={(r) => {
            setFormulaire(false);
            setInfo(`${r.numero} enregistrée : en attente de validation.`);
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
      {attestation != null && <AttestationClotureApercu idCompte={attestation} fermer={() => setAttestation(null)} />}
    </div>
  );
}

function ListeComptes({ onglet, comptes, attestation }: { onglet: EtatListe; comptes: Page<CompteParEtat> | null; attestation: (id: number) => void }) {
  const suspendus = onglet === 'SUSPENDU';
  return (
    <div className="table-wrap">
      <table className="tbl dense">
        <thead>
          <tr>
            <th>N° compte</th><th>Intitulé</th><th>Type</th><th className="num">Courtage actions</th><th className="num">Droit de garde</th>
            <th>Gestion</th><th className="num">Solde</th><th className="num">Disponible</th>
            <th>{suspendus ? 'Suspendu le' : 'Clôturé le'}</th><th>Motif</th>{!suspendus && <th />}
          </tr>
        </thead>
        <tbody>
          {comptes?.lignes.map((c) => (
            <tr key={c.id}>
              <td className="mono nowrap">
                <Link to={`/comptes/${c.id}`}>{c.numero}</Link>
                {c.sensible && <Lock className="icone-inline" aria-label="Compte sensible" />}
              </td>
              <td>
                <div className="small">{c.intitule ?? '—'}</div>
                {c.client && c.client !== c.intitule && <div className="xs muted">{c.client}</div>}
              </td>
              <td className="small">{c.typeCompte ?? c.categorie}</td>
              <td className="num">{taux(c.tauxCourtage)}</td>
              <td className="num">{taux(c.tauxDroitGarde)}</td>
              <td className="small">{c.modeGestion ?? '—'}</td>
              <td className={`num nowrap ${c.solde < 0 ? 'neg' : ''}`}>{nombre(c.solde)}</td>
              <td className="num nowrap">{nombre(c.disponible)}</td>
              <td className="nowrap">{jour(suspendus ? c.dateSuspension : c.dateCloture)}</td>
              <td className="small" title={c.motif ?? ''} style={LIGNE_TRONQUEE}>{c.motif ?? '—'}</td>
              {!suspendus && (
                <td className="nowrap">
                  <button type="button" className="btn sm info" onClick={() => attestation(c.id)}><FileCheck2 /> Attestation</button>
                </td>
              )}
            </tr>
          ))}
          {comptes && comptes.lignes.length === 0 && (
            <tr><td colSpan={11} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun compte.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Avoirs({ a }: { a: FicheDemandeEtat['avoirs'] }) {
  return (
    <dl className="kv compact">
      <dt>Solde espèces</dt><dd>{montant(a.solde)}{a.bloque > 0 ? ` · réservé ${montant(a.bloque)}` : ''}</dd>
      <dt>Lignes de titres</dt><dd>{a.lignesTitres}</dd>
      <dt>Opérations en cours</dt><dd>{a.operationsEnCours}</dd>
      {a.suspensOuverts > 0 && (<><dt>Suspens ouverts</dt><dd>{a.suspensOuverts}</dd></>)}
    </dl>
  );
}

function Obstacles({ liste }: { liste: string[] }) {
  if (!liste.length) return null;
  return (
    <div className="banner warn small">
      <AlertTriangle />
      <div>
        <strong>Clôture impossible en l’état (RGM-027)</strong>
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{liste.map((o) => <li key={o}>{o}</li>)}</ul>
      </div>
    </div>
  );
}

function DetailDemande(props: {
  fiche: FicheDemandeEtat;
  seanceOuverte: boolean;
  auteur: boolean;
  valider: boolean;
  fait: (message: string) => Promise<void>;
  erreur: (e: string | null) => void;
}) {
  const { fiche } = props;
  const d = fiche.demande;
  const [motifRejet, setMotifRejet] = useState('');
  const [motif, setMotif] = useState(d.motif);
  const [occupe, setOccupe] = useState(false);
  const rejet = fiche.etapes.find((e) => e.statut === 'REJETEE');
  const annulable = props.auteur && (d.statut === 'REJETEE' || (d.statut === 'EN_ATTENTE' && !fiche.etapes.some((e) => e.statut === 'VALIDEE')));
  const Icone = ICONES_ACTION[d.action];

  useEffect(() => {
    setMotif(d.motif);
    setMotifRejet('');
  }, [d.id, d.motif]);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    setOccupe(true);
    props.erreur(null);
    try {
      await action();
      await props.fait(message);
    } catch (e) {
      props.erreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="card detail-mouvement">
      <div className={`mouvement-entete ${d.action === 'LEVEE' ? 'apport' : 'retrait'}`}>
        <div className="row-between">
          <span className="type"><Icone /> {LIBELLES_ACTION[d.action]}</span>
          <span className={BADGES[d.statut]}>{LIBELLES_ONGLET[d.statut]}</span>
        </div>
        <div className="montant-principal mono">{d.compte}</div>
        <div className="small">
          <span className="mono">{d.numero}</span> · demandée le {jour(d.dateOperation)} par {d.saisiPar}
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Compte</dt>
          <dd>
            <Link to={`/comptes/${d.idCompteTitre}`} className="mono">{d.compte}</Link> · {d.client ?? d.intitule ?? '—'}
          </dd>
          <dt>État actuel</dt><dd><span className={badgeStatut(d.statutCompte)}>{d.statutCompte}</span></dd>
          <dt>Motif</dt><dd>{d.motif}</dd>
        </dl>

        <div>
          <div className="section-titre">Avoirs du compte</div>
          <Avoirs a={fiche.avoirs} />
        </div>
        <Obstacles liste={fiche.obstaclesCloture} />

        {fiche.etapes.length > 0 && (
          <div>
            <div className="section-titre">Validation</div>
            <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
              {fiche.etapes.map((e) => (
                <li key={e.niveau}>
                  Niveau {e.niveau}{e.roleLibelle || e.role ? ` · ${e.roleLibelle || e.role}` : ''} ·{' '}
                  <strong>{e.statut === 'VALIDEE' ? `validé par ${e.nom?.trim() || e.login}` : e.statut === 'REJETEE' ? `rejeté par ${e.nom?.trim() || e.login}` : 'en attente'}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {d.statut === 'REJETEE' && rejet && <div className="banner warn small">Rejetée au niveau {rejet.niveau} : {rejet.motif}</div>}

        {d.statut === 'EN_ATTENTE' && props.valider && props.seanceOuverte && fiche.validation.possible && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={occupe}
              onClick={() => agir(() => validerDemandeEtat(d.id), `${d.numero} validée : ${LIBELLES_ACTION[d.action].toLowerCase()} du compte ${d.compte}.`)}>
              <CheckCircle /> Valider le niveau {fiche.validation.possible.niveau}
            </button>
            <input className="input" value={motifRejet} onChange={(e) => setMotifRejet(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={occupe || motifRejet.trim().length < 10}
              onClick={() => agir(() => rejeterDemandeEtat(d.id, motifRejet.trim()), `${d.numero} rejetée.`)}>
              <XCircle /> Rejeter
            </button>
          </div>
        )}
        {d.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}

        {d.statut === 'REJETEE' && props.auteur && props.seanceOuverte && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="field">
              <label>Motif revu</label>
              <textarea className="input" rows={2} maxLength={255} value={motif} onChange={(e) => setMotif(e.target.value)} />
            </div>
            <button type="button" className="btn primary" disabled={occupe || motif.trim().length < 10}
              onClick={() => agir(() => soumettreDemandeEtat(d.id, motif.trim()), `${d.numero} soumise à nouveau.`)}>
              <Send /> Soumettre à nouveau
            </button>
          </div>
        )}
        {annulable && (
          <button type="button" className="btn danger" disabled={occupe}
            onClick={() => agir(() => annulerDemandeEtat(d.id), `${d.numero} annulée.`)}>
            <Trash2 /> Annuler la demande
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Saisie d'une demande : le compte est choisi (ou donné par la fiche du compte), l'action proposée selon son état ;
 * pour une clôture, les obstacles s'affichent avant l'envoi.
 */
export function DemandeEtatCompte(props: {
  idCompte?: number;
  action?: ActionEtat;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string }) => void;
}) {
  const [recherche, setRecherche] = useState('');
  const [candidats, setCandidats] = useState<Awaited<ReturnType<typeof comptesCandidatsEtat>>>([]);
  const [idCompte, setIdCompte] = useState<number | null>(props.idCompte ?? null);
  const [situation, setSituation] = useState<SituationEtat | null>(null);
  const [action, setAction] = useState<ActionEtat | null>(props.action ?? null);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (idCompte != null) return;
    const t = setTimeout(() => {
      comptesCandidatsEtat(recherche.trim()).then(setCandidats, (e) => setErreur(messageErreur(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [recherche, idCompte]);

  useEffect(() => {
    setSituation(null);
    if (idCompte == null) return;
    situationEtatCompte(idCompte).then((s) => {
      setSituation(s);
      setAction((a) => (a && s.actions.includes(a) ? a : s.actions[0] ?? null));
    }, (e) => setErreur(messageErreur(e)));
  }, [idCompte]);

  const envoyer = async () => {
    if (idCompte == null || !action) return;
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await demanderChangementEtat(idCompte, action, motif.trim()));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const c = situation?.compte;
  const bloquee = action === 'CLOTURE' && (situation?.obstaclesCloture.length ?? 0) > 0;
  const pret = situation && action && !bloquee && motif.trim().length >= 10 && !situation.demande;

  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Changer l’état d’un compte</h3>
          <div className="muted">La demande, motivée, est validée par un autre utilisateur ; le compte ne change d’état qu’à la dernière validation.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

          <div className="field">
            <label>Compte *</label>
            {c ? (
              <div className="compte-choisi">
                <div>
                  <span className="mono bold">{c.numero}</span>
                  <div className="small muted">{c.client ?? c.intitule ?? '—'}</div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <span className={badgeStatut(c.statut)}>{c.statut}</span>
                  {props.idCompte == null && (
                    <button type="button" className="btn sm warning" onClick={() => { setIdCompte(null); setAction(null); }}>Changer</button>
                  )}
                </div>
              </div>
            ) : idCompte != null ? (
              <div className="small muted">Chargement…</div>
            ) : (
              <div className="choix-compte">
                <div className="search">
                  <Search />
                  <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="N° compte, intitulé, client…" />
                </div>
                <ul>
                  {candidats.map((x) => (
                    <li key={x.id}>
                      <button type="button" onClick={() => setIdCompte(x.id)}>
                        <span className="mono">{x.numero}</span>
                        <span>{x.client ?? x.intitule ?? '—'}</span>
                        <span className={`${badgeStatut(x.statut)} xs`}>{x.statut}</span>
                      </button>
                    </li>
                  ))}
                  {!candidats.length && <li className="small muted vide">Aucun compte opérationnel ou suspendu ne correspond.</li>}
                </ul>
              </div>
            )}
          </div>

          {situation?.demande && (
            <div className="banner warn small">
              <AlertTriangle /> La demande {situation.demande.numero} ({LIBELLES_ACTION[situation.demande.action].toLowerCase()}) est en cours sur ce compte : traitez-la d’abord.
            </div>
          )}

          {situation && !situation.demande && (
            <>
              <div className="field">
                <label>Demande *</label>
                <div className="seg type-mouvement">
                  {situation.actions.map((a) => {
                    const Icone = ICONES_ACTION[a];
                    return (
                      <button key={a} type="button" className={action === a ? 'on' : ''} onClick={() => setAction(a)}>
                        <Icone /> {LIBELLES_ACTION[a]}
                      </button>
                    );
                  })}
                </div>
                {!situation.actions.length && <span className="hint">Aucun changement d’état possible pour ce compte.</span>}
              </div>
              <dl className="kv compact">
                <dt>Solde espèces</dt><dd>{montant(situation.avoirs.solde)}</dd>
                <dt>Lignes de titres</dt><dd>{situation.avoirs.lignesTitres}</dd>
                <dt>Opérations en cours</dt><dd>{situation.avoirs.operationsEnCours}</dd>
              </dl>
              {action === 'CLOTURE' && <Obstacles liste={situation.obstaclesCloture} />}
              {action === 'SUSPENSION' && situation.avoirs.operationsEnCours > 0 && (
                <div className="banner warn small">
                  <AlertTriangle /> {situation.avoirs.operationsEnCours} opération(s) en cours sur ce compte ne pourront plus être validées une fois le compte suspendu : il faudra les annuler.
                </div>
              )}
              <div className="field">
                <label>Motif * <span className="faint">(10 caractères au moins)</span></label>
                <textarea className="input" rows={3} maxLength={255} value={motif} onChange={(e) => setMotif(e.target.value)}
                  placeholder={action === 'CLOTURE' ? 'Demande écrite du client du …' : action === 'LEVEE' ? 'Mainlevée reçue le …' : 'Réquisition, décès, défaut de pièces…'} />
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={envoyer}>Enregistrer et soumettre</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Attestation de clôture (RGM-027, EXF-135) : aperçu, puis tirage inscrit à l'historique du compte. */
export function AttestationClotureApercu({ idCompte, fermer }: { idCompte: number; fermer: () => void }) {
  const entete = useEnteteEdition();
  const [a, setA] = useState<AttestationCloture | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    apercuAttestationCloture(idCompte).then(setA, (e) => setErreur(messageErreur(e)));
  }, [idCompte]);

  const tirer = async () => {
    try {
      setA(await tirerAttestationCloture(idCompte));
    } catch (e) {
      setErreur(messageErreur(e));
      throw e;
    }
  };

  return (
    <Apercu
      titre={a ? `Attestation de clôture · ${a.numero}` : 'Attestation de clôture'}
      sousTitre={
        a?.duplicata
          ? <><Repeat2 size={14} /> Déjà tirée {a.exemplaire - 1} fois : ce tirage sera un duplicata.</>
          : 'Premier tirage : l’original. Chaque impression est inscrite à l’historique du compte.'
      }
      fermer={fermer}
      messageVide={erreur ?? 'Chargement…'}
      avantImpression={tirer}
      feuille={a && entete && (
        <DocumentOfficiel entete={entete} nature="Attestation" titre="Attestation de clôture de compte" reference={a.reference} date={a.dateEdition} duplicata={a.duplicata}>
          <p>
            {entete.raisonSociale}, {identiteSociete(entete)}, atteste que le compte titres désigné ci-dessous, ouvert dans ses
            livres au nom de <strong>{a.client ?? a.intitule ?? '—'}</strong>{a.numeroClient ? `, client n° ${a.numeroClient},` : ''} a
            été clôturé le <strong>{dateLongue(a.dateCloture)}</strong>, ses positions en titres et son solde espèces étant nuls à cette date.
          </p>
          <DocChiffres items={[
            ['Compte titres', a.numero],
            ['Ouvert le', a.dateOuverture && dateLongue(a.dateOuverture)],
            ['Clôturé le', a.dateCloture && dateLongue(a.dateCloture)],
          ]} />
          <DocChamps champs={[
            ['Titulaire', a.client ?? a.intitule],
            ['Adresse', a.adresse],
            ['Intitulé', a.intitule],
            ['Type de compte', a.typeCompte ?? a.categorie],
            ['Demande de clôture', a.demande && <span className="mono">{a.demande}</span>],
          ]} />
          <p style={{ marginTop: '5mm' }}>La présente attestation est délivrée pour servir et valoir ce que de droit.</p>
          <DocSignatures lieuDate={faitLe(entete, a.dateEdition)} signataires={[{ qualite: `Pour ${entete.raisonSociale}`, nom: a.validePar }]} />
        </DocumentOfficiel>
      )}
    />
  );
}
