import { AlertTriangle, CheckCircle, Coins, Layers, Lock, LockOpen, Plus, Search, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  annulerDemandeBlocage,
  comptesCandidatsBlocage,
  compteursBlocages,
  demanderBlocage,
  ficheDemandeBlocage,
  listerBlocagesActifs,
  listerDemandesBlocage,
  messageErreur,
  rejeterDemandeBlocage,
  situationBlocages,
  soumettreDemandeBlocage,
  validerDemandeBlocage,
  type BlocageActif,
  type DemandeBlocage,
  type FicheDemandeBlocage,
  type NatureBlocage,
  type OngletBlocage,
  type Page,
  type SituationBlocages,
} from '../../api';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { dateHeure, jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import { badgeStatut } from './statuts';

type Onglet = OngletBlocage | 'ACTIFS';
const ONGLETS: Onglet[] = ['EN_ATTENTE', 'REJETEE', 'ACTIFS', 'VALIDEE', 'ANNULEE'];

const LIBELLES_ONGLET: Record<Onglet, string> = {
  EN_ATTENTE: 'À valider',
  REJETEE: 'Rejetées',
  ACTIFS: 'Blocages actifs',
  VALIDEE: 'Demandes validées',
  ANNULEE: 'Annulées',
};

const BADGES: Record<OngletBlocage, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

const LIBELLES_NATURE: Record<NatureBlocage, string> = {
  ESPECES: 'Blocage d’espèces',
  TITRES: 'Blocage de titres',
  MAINLEVEE: 'Mainlevée',
};

const ICONES_NATURE: Record<NatureBlocage, typeof Lock> = { ESPECES: Coins, TITRES: Layers, MAINLEVEE: LockOpen };

const LIGNE_TRONQUEE = { maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

/** Ce que bloque (ou débloque) une demande : un montant, ou une quantité d'un titre. */
const objetBloque = (x: { montant: number | null; quantite: number | null; titre: string | null }) =>
  x.montant != null ? montant(x.montant) : `${nombre(x.quantite, 6)} ${x.titre ?? ''}`.trim();

export default function Blocages() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as Onglet;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [demandes, setDemandes] = useState<Page<DemandeBlocage> | null>(null);
  const [actifs, setActifs] = useState<Page<BlocageActif> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<Onglet, number> | null>(null);
  const [fiche, setFiche] = useState<FicheDemandeBlocage | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [mainlevee, setMainlevee] = useState<BlocageActif | null>(null);
  const jeton = useRef(0);

  const creer = peut('COMPTE.BLOCAGE.CREER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    setErreur(null);
    if (onglet === 'ACTIFS') {
      setDemandes(null);
      listerBlocagesActifs(recherche || undefined, page).then(setActifs, (e) => setErreur(messageErreur(e)));
    } else {
      setActifs(null);
      listerDemandesBlocage(onglet, recherche || undefined, page).then(setDemandes, (e) => setErreur(messageErreur(e)));
    }
    compteursBlocages().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheDemandeBlocage(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const enregistre = (r: { id: number; numero: string }) => {
    setFormulaire(false);
    setMainlevee(null);
    setInfo(`${r.numero} enregistrée : en attente de validation.`);
    if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
    else charger();
    void ouvrir(r.id);
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Blocages</h1>
          <div className="muted">
            Opposition, saisie, garantie ou décision interne : un blocage retire des espèces ou des titres du disponible du compte, sans
            mouvement ni écriture (RGM-051). Chaque pose et chaque mainlevée est motivée et validée par un autre utilisateur.
          </div>
        </div>
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Nouveau blocage
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune demande ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className={onglet === 'ACTIFS' ? 'stack' : 'especes-grille'}>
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
                placeholder={onglet === 'ACTIFS' ? 'N° compte, client, titre, demande…' : 'N° demande, compte, client…'} />
            </form>
          </div>

          {onglet === 'ACTIFS' ? (
            <ListeActifs actifs={actifs} mainlevee={creer && seanceOuverte ? setMainlevee : null} />
          ) : (
            <div className="table-wrap">
              <table className="tbl dense">
                <thead>
                  <tr><th>Numéro</th><th>Date</th><th>Demande</th><th>Compte</th><th className="num">Bloqué</th><th>Motif</th></tr>
                </thead>
                <tbody>
                  {demandes?.lignes.map((d) => {
                    const Icone = ICONES_NATURE[d.nature];
                    return (
                      <tr key={d.id} className={idActif === d.id ? 'selected' : ''} onClick={() => ouvrir(d.id)}>
                        <td className="mono nowrap">{d.numero}</td>
                        <td className="nowrap">{jour(d.dateOperation)}</td>
                        <td className="nowrap"><Icone className="icone-inline" /> {LIBELLES_NATURE[d.nature]}</td>
                        <td>
                          <div className="mono small">{d.compte}</div>
                          <div className="xs muted">{d.client ?? d.intitule ?? '—'}</div>
                        </td>
                        <td className="num nowrap">{objetBloque(d)}</td>
                        <td title={d.motif} style={LIGNE_TRONQUEE}>{d.motif}</td>
                      </tr>
                    );
                  })}
                  {demandes && demandes.lignes.length === 0 && (
                    <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune demande dans cet onglet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {(demandes ?? actifs) && (
            <Pagination page={page} suivante={(demandes ?? actifs)!.suivante} changer={(p) => modifier({ page: p })} />
          )}
        </div>

        {onglet !== 'ACTIFS' && (fiche ? (
          <DetailDemande
            fiche={fiche}
            seanceOuverte={seanceOuverte}
            auteur={creer && fiche.demande.saisiPar === moi?.login}
            valider={peut('COMPTE.BLOCAGE.VALIDER')}
            fait={async (message) => {
              setInfo(message);
              setErreur(null);
              charger();
              await ouvrir(fiche.demande.id);
            }}
            erreur={setErreur}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez une demande pour voir le compte, ce qui est bloqué et le circuit de validation.'}
            </div>
          </div>
        ))}
      </div>

      {formulaire && <DemandeBlocageFormulaire fermer={() => setFormulaire(false)} enregistre={enregistre} />}
      {mainlevee && <DemandeMainlevee blocage={mainlevee} fermer={() => setMainlevee(null)} enregistre={enregistre} />}
    </div>
  );
}

function ListeActifs({ actifs, mainlevee }: { actifs: Page<BlocageActif> | null; mainlevee: ((b: BlocageActif) => void) | null }) {
  return (
    <div className="table-wrap">
      <table className="tbl dense">
        <thead>
          <tr>
            <th>Posé le</th><th>Compte</th><th>Nature</th><th className="num">Bloqué</th><th>Origine</th><th>Motif</th>{mainlevee && <th />}
          </tr>
        </thead>
        <tbody>
          {actifs?.lignes.map((b) => (
            <tr key={`${b.nature}-${b.id}`}>
              <td className="nowrap">{dateHeure(b.poseLe)}</td>
              <td>
                <Link to={`/comptes/${b.idCompteTitre}`} className="mono small">{b.compte}</Link>
                <div className="xs muted">{b.client ?? b.intitule ?? '—'}</div>
              </td>
              <td className="nowrap">{b.nature === 'ESPECES' ? 'Espèces' : 'Titres'}</td>
              <td className="num nowrap">{objetBloque(b)}</td>
              <td className="small">
                {b.manuel ? <>Blocage manuel <span className="mono">{b.demande}</span></> : <>Réservation {b.demande ? <span className="mono">{b.demande}</span> : '—'}</>}
              </td>
              <td className="small" title={b.motif ?? ''} style={LIGNE_TRONQUEE}>{b.motif ?? '—'}</td>
              {mainlevee && (
                <td className="nowrap">
                  {b.manuel && (
                    <button type="button" className="btn sm success" onClick={() => mainlevee(b)}><LockOpen /> Mainlevée</button>
                  )}
                </td>
              )}
            </tr>
          ))}
          {actifs && actifs.lignes.length === 0 && (
            <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun blocage actif.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function DetailDemande(props: {
  fiche: FicheDemandeBlocage;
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
  const Icone = ICONES_NATURE[d.nature];
  const position = d.idTitre != null ? fiche.positions.find((p) => p.idTitre === d.idTitre) : null;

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
      <div className={`mouvement-entete ${d.nature === 'MAINLEVEE' ? 'apport' : 'retrait'}`}>
        <div className="row-between">
          <span className="type"><Icone /> {LIBELLES_NATURE[d.nature]}</span>
          <span className={BADGES[d.statut]}>{LIBELLES_ONGLET[d.statut]}</span>
        </div>
        <div className="montant-principal mono">{objetBloque(d)}</div>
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
          <dt>État du compte</dt><dd><span className={badgeStatut(d.statutCompte)}>{d.statutCompte}</span></dd>
          {d.titre && (<><dt>Titre</dt><dd><span className="mono">{d.titre}</span> · {d.titreLibelle}</dd></>)}
          {d.pose && (<><dt>Blocage levé</dt><dd className="mono">{d.pose}</dd></>)}
          <dt>Motif</dt><dd>{d.motif}</dd>
          {d.nature !== 'MAINLEVEE' && d.statut === 'VALIDEE' && (
            <><dt>Blocage</dt><dd>{d.leve ? 'levé' : <strong>actif</strong>}</dd></>
          )}
        </dl>

        <div>
          <div className="section-titre">Disponible aujourd’hui</div>
          <dl className="kv compact">
            {d.montant != null && fiche.especes && (
              <>
                <dt>Solde espèces</dt><dd>{montant(fiche.especes.solde)}</dd>
                <dt>Déjà bloqué</dt><dd>{montant(fiche.especes.bloque)}</dd>
                <dt>Disponible</dt><dd><strong>{montant(fiche.especes.disponible)}</strong></dd>
              </>
            )}
            {d.idTitre != null && (
              <>
                <dt>Quantité détenue</dt><dd>{nombre(position?.quantite ?? 0, 6)}</dd>
                <dt>Disponible</dt><dd><strong>{nombre(position?.disponible ?? 0, 6)}</strong></dd>
              </>
            )}
          </dl>
        </div>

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
              onClick={() => agir(() => validerDemandeBlocage(d.id), `${d.numero} validée : ${d.nature === 'MAINLEVEE' ? 'blocage levé' : 'blocage posé'} sur le compte ${d.compte}.`)}>
              <CheckCircle /> Valider le niveau {fiche.validation.possible.niveau}
            </button>
            <input className="input" value={motifRejet} onChange={(e) => setMotifRejet(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={occupe || motifRejet.trim().length < 10}
              onClick={() => agir(() => rejeterDemandeBlocage(d.id, motifRejet.trim()), `${d.numero} rejetée.`)}>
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
              onClick={() => agir(() => soumettreDemandeBlocage(d.id, motif.trim()), `${d.numero} soumise à nouveau.`)}>
              <Send /> Soumettre à nouveau
            </button>
          </div>
        )}
        {annulable && (
          <button type="button" className="btn danger" disabled={occupe}
            onClick={() => agir(() => annulerDemandeBlocage(d.id), `${d.numero} annulée.`)}>
            <Trash2 /> Annuler la demande
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Pose d'un blocage : le compte, la nature (espèces ou titres), le montant ou la quantité, le motif. */
export function DemandeBlocageFormulaire(props: {
  idCompte?: number;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string }) => void;
}) {
  const [recherche, setRecherche] = useState('');
  const [candidats, setCandidats] = useState<Awaited<ReturnType<typeof comptesCandidatsBlocage>>>([]);
  const [idCompte, setIdCompte] = useState<number | null>(props.idCompte ?? null);
  const [situation, setSituation] = useState<SituationBlocages | null>(null);
  const [nature, setNature] = useState<'ESPECES' | 'TITRES'>('ESPECES');
  const [valeur, setValeur] = useState('');
  const [idTitre, setIdTitre] = useState<number | null>(null);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    if (idCompte != null) return;
    const t = setTimeout(() => {
      comptesCandidatsBlocage(recherche.trim()).then(setCandidats, (e) => setErreur(messageErreur(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [recherche, idCompte]);

  useEffect(() => {
    setSituation(null);
    setIdTitre(null);
    if (idCompte == null) return;
    situationBlocages(idCompte).then(setSituation, (e) => setErreur(messageErreur(e)));
  }, [idCompte]);

  const c = situation?.compte;
  const position = situation?.positions.find((p) => p.idTitre === idTitre) ?? null;
  const quantiteOuMontant = Number(valeur.replace(/\s/g, '').replace(',', '.'));
  const plafond = nature === 'ESPECES' ? situation?.especes?.disponible ?? 0 : position?.disponible ?? 0;
  const depasse = quantiteOuMontant > plafond;
  const pret = situation && quantiteOuMontant > 0 && !depasse && motif.trim().length >= 10 && (nature === 'ESPECES' ? situation.especes : position);

  const envoyer = async () => {
    if (!situation) return;
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await demanderBlocage(nature === 'ESPECES'
        ? { nature, idCompteTitre: situation.compte.id, montant: quantiteOuMontant, motif: motif.trim() }
        : { nature, idCompteTitre: situation.compte.id, idTitre: idTitre!, quantite: quantiteOuMontant, motif: motif.trim() }));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Bloquer des espèces ou des titres</h3>
          <div className="muted">La demande, motivée, est validée par un autre utilisateur ; le blocage ne prend effet qu’à la dernière validation.</div>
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
                    <button type="button" className="btn sm warning" onClick={() => setIdCompte(null)}>Changer</button>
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

          {situation && (
            <>
              <div className="field">
                <label>Nature *</label>
                <div className="seg type-mouvement">
                  {(['ESPECES', 'TITRES'] as const).map((n) => {
                    const Icone = ICONES_NATURE[n];
                    return (
                      <button key={n} type="button" className={nature === n ? 'on' : ''} onClick={() => { setNature(n); setValeur(''); }}>
                        <Icone /> {n === 'ESPECES' ? 'Espèces' : 'Titres'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {nature === 'ESPECES' ? (
                situation.especes ? (
                  <div className="field">
                    <label>Montant à bloquer (FCFA) *</label>
                    <input className="input mono" inputMode="decimal" value={valeur} onChange={(e) => setValeur(e.target.value)} />
                    <span className={`hint ${depasse ? 'neg' : ''}`}>
                      Disponible {montant(situation.especes.disponible)} · solde {montant(situation.especes.solde)}
                      {situation.especes.bloque > 0 ? ` · déjà bloqué ${montant(situation.especes.bloque)}` : ''}
                    </span>
                  </div>
                ) : (
                  <div className="banner warn small"><AlertTriangle /> Ce compte n’a pas de compte espèces en FCFA.</div>
                )
              ) : situation.positions.length ? (
                <div className="form-grid">
                  <div className="field">
                    <label>Titre *</label>
                    <select className="input" value={idTitre ?? ''} onChange={(e) => setIdTitre(e.target.value ? Number(e.target.value) : null)}>
                      <option value="">—</option>
                      {situation.positions.map((p) => (
                        <option key={p.idTitre} value={p.idTitre}>{p.code} · {p.libelle}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Quantité à bloquer *</label>
                    <input className="input mono" inputMode="decimal" value={valeur} disabled={!position} onChange={(e) => setValeur(e.target.value)} />
                    {position && (
                      <span className={`hint ${depasse ? 'neg' : ''}`}>
                        Disponible {nombre(position.disponible, 6)} sur {nombre(position.quantite, 6)}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="banner warn small"><AlertTriangle /> Ce compte ne détient aucun titre.</div>
              )}

              {situation.blocages.length > 0 && (
                <div className="small muted">
                  {situation.blocages.length} blocage{situation.blocages.length > 1 ? 's' : ''} déjà actif{situation.blocages.length > 1 ? 's' : ''} sur ce compte.
                </div>
              )}

              <div className="field">
                <label>Motif * <span className="faint">(10 caractères au moins)</span></label>
                <textarea className="input" rows={3} maxLength={255} value={motif} onChange={(e) => setMotif(e.target.value)}
                  placeholder="Opposition, saisie conservatoire, garantie, décision de la direction…" />
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={envoyer}><Lock /> Enregistrer et soumettre</button>
        </div>
      </div>
    </div>
  );
}

function DemandeMainlevee(props: { blocage: BlocageActif; fermer: () => void; enregistre: (r: { id: number; numero: string }) => void }) {
  const b = props.blocage;
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const envoyer = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await demanderBlocage({ nature: 'MAINLEVEE', idPose: b.idPose!, motif: motif.trim() }));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Mainlevée du blocage {b.demande}</h3>
          <div className="muted">Le blocage reste actif jusqu’à la validation de la mainlevée par un autre utilisateur.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <dl className="kv compact">
            <dt>Compte</dt><dd className="mono">{b.compte} · {b.client ?? b.intitule ?? '—'}</dd>
            <dt>Bloqué</dt><dd>{objetBloque(b)}</dd>
            <dt>Motif du blocage</dt><dd>{b.motif ?? '—'}</dd>
          </dl>
          <div className="field">
            <label>Motif de la mainlevée * <span className="faint">(10 caractères au moins)</span></label>
            <textarea className="input" rows={3} maxLength={255} value={motif} onChange={(e) => setMotif(e.target.value)}
              placeholder="Mainlevée du tribunal reçue le …" />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={motif.trim().length < 10 || envoi} onClick={envoyer}>
            <LockOpen /> Enregistrer et soumettre
          </button>
        </div>
      </div>
    </div>
  );
}
