import { AlertTriangle, CalendarCheck, CheckCircle, Plus, Save, Search, Trash2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ONGLETS_ECHEANCE,
  annulerEcheance,
  compteursEcheances,
  corrigerEcheance,
  echeancesAPayer,
  ficheEcheance,
  listerEcheances,
  messageErreur,
  preparerEcheance,
  rejeterEcheance,
  validerEcheance,
  type EcheanceAPayer,
  type FicheEcheance,
  type OngletEcheance,
} from '../../api';
import Pagination from '../../components/Pagination';
import AvisPorteurs from './AvisPorteurs';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_ONGLET: Record<OngletEcheance, string> = {
  EN_ATTENTE: 'En attente',
  REJETEE: 'Rejetés',
  VALIDEE: 'Payés',
  ANNULEE: 'Annulés',
};

const BADGES: Record<OngletEcheance, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;

/** `integre` : onglet de l'écran Événements sur valeurs, qui porte déjà le titre. */
export default function Echeances({ integre = false }: { integre?: boolean }) {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletEcheance;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<{ lignes: Record<string, unknown>[]; suivante: boolean } | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletEcheance, number> | null>(null);
  const [fiche, setFiche] = useState<FicheEcheance | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const creer = peut('EVENEMENT.ECHEANCE.CREER');
  const valider = peut('EVENEMENT.ECHEANCE.VALIDER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    listerEcheances(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursEcheances().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheEcheance(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string, rouvrir: boolean) => {
    if (!fiche) return;
    const id = fiche.evenement.id;
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      charger();
      if (rouvrir) await ouvrir(id);
      else {
        setFiche(null);
        setIdActif(null);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  return (
    <div className="stack">
      <div className={integre ? 'row-between' : 'page-head row-between'}>
        {integre ? (
          <div className="muted small">
            Coupons et remboursements obligataires selon le tableau d’amortissement validé, répartis entre les porteurs à la date
            d’échéance, sans IRCM (réservé aux dividendes).
          </div>
        ) : (
          <div className="page-hero">
            <h1>Paiements d’échéance</h1>
            <div className="muted">
              Coupons et remboursements obligataires (EXF-180 à 183) · répartis entre les porteurs à la date d’échéance, crédités
              sur leurs comptes à la validation du middle office, sans IRCM (réservé aux dividendes), avec pièce comptable.
            </div>
          </div>
        )}
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Préparer un paiement
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune préparation ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_ECHEANCE.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° paiement, titre, libellé…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Numéro</th><th>Échéance</th><th>Titre</th><th className="num">Porteurs</th><th className="num">Capital</th><th className="num">Intérêts</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((r) => (
                  <tr key={r.id as number} className={idActif === r.id ? 'selected' : ''} onClick={() => ouvrir(r.id as number)}>
                    <td className="mono nowrap">{r.numero as string}{r.repris ? <div className="xs muted">Atlantis</div> : null}</td>
                    <td className="nowrap">{jour((r.dateEcheance ?? r.dateOperation) as string)}</td>
                    <td>
                      <div className="mono small">{r.titre as string}</div>
                      <div className="xs muted ellipse">{r.titreLibelle as string}</div>
                    </td>
                    <td className="num">{nombre(r.porteurs as number)}</td>
                    <td className="num nowrap">{r.capitalRecu != null ? nombre(r.capitalRecu as number) : '—'}</td>
                    <td className="num nowrap">{r.interetRecu != null ? nombre(r.interetRecu as number) : '—'}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun paiement dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <Detail
            key={fiche.evenement.id}
            fiche={fiche}
            valider={valider && seanceOuverte}
            creer={creer && seanceOuverte}
            moi={moi?.login ?? null}
            occupe={occupe}
            onValider={() => agir(() => validerEcheance(fiche.evenement.id), `${fiche.evenement.numero} validé : les porteurs sont crédités.`, true)}
            onRejeter={(m) => agir(() => rejeterEcheance(fiche.evenement.id, m), `${fiche.evenement.numero} rejeté.`, true)}
            onAnnuler={(m) => agir(() => annulerEcheance(fiche.evenement.id, m), `${fiche.evenement.numero} annulé : l’échéance redevient payable.`, false)}
            onCorriger={(c) => agir(() => corrigerEcheance(fiche.evenement.id, c), `${fiche.evenement.numero} corrigé et soumis de nouveau.`, true)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez un paiement pour en voir la répartition entre les porteurs.'}
            </div>
          </div>
        )}
      </div>

      {formulaire && (
        <Preparation
          fermer={() => setFormulaire(false)}
          enregistre={(r) => {
            setFormulaire(false);
            setInfo(`${r.numero} préparé pour ${r.porteurs} porteur${r.porteurs > 1 ? 's' : ''} : en attente de validation.`);
            setErreur(null);
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Detail(props: {
  fiche: FicheEcheance;
  valider: boolean;
  creer: boolean;
  moi: string | null;
  occupe: boolean;
  onValider: () => void;
  onRejeter: (motif: string) => void;
  onAnnuler: (motif: string) => void;
  onCorriger: (c: Parameters<typeof corrigerEcheance>[1]) => void;
}) {
  const { fiche } = props;
  const e = fiche.evenement;
  const auteur = props.creer && e.saisiPar === props.moi;
  const sansValidation = !fiche.etapes.some((x) => x.statut === 'VALIDEE');
  const corrigeable = auteur && e.idOperation != null && (e.statut === 'REJETEE' || (e.statut === 'EN_ATTENTE' && sansValidation));
  const annulable = e.idOperation == null
    ? props.creer && e.statut === 'EN_ATTENTE'
    : auteur && (e.statut === 'REJETEE' || (e.statut === 'EN_ATTENTE' && sansValidation));
  const rejet = fiche.etapes.find((x) => x.statut === 'REJETEE');
  const [motif, setMotif] = useState('');
  const [amorties, setAmorties] = useState<Record<number, string>>({});
  const [capitalRecu, setCapitalRecu] = useState(String(e.capitalRecu ?? 0));
  const [interetRecu, setInteretRecu] = useState(String(e.interetRecu ?? 0));
  const [dateValeur, setDateValeur] = useState(e.dateValeur ?? '');
  const modifie = Object.keys(amorties).length > 0 || enNombre(capitalRecu) !== (e.capitalRecu ?? 0)
    || enNombre(interetRecu) !== (e.interetRecu ?? 0) || dateValeur !== (e.dateValeur ?? '');
  const ecart = fiche.ecarts.capital !== 0 || fiche.ecarts.interet !== 0;

  const corriger = () => props.onCorriger({
    dateValeur, libelle: e.libelle, idBanque: e.idBanque, capitalRecu: enNombre(capitalRecu), interetRecu: enNombre(interetRecu),
    lignes: Object.entries(amorties).map(([id, q]) => ({ id: Number(id), quantiteAmortie: enNombre(q) })),
  });

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><CalendarCheck /> {e.capitalRecu ? 'Remboursement et coupon' : 'Paiement de coupon'}</span>
          <span className={BADGES[e.statut]}>{e.repris && e.statut === 'EN_ATTENTE' ? 'Repris d’Atlantis' : LIBELLES_ONGLET[e.statut]}</span>
        </div>
        <div className="montant-principal">{montant((e.capitalRecu ?? 0) + (e.interetRecu ?? 0))}</div>
        <div className="small">
          <span className="mono">{e.numero}</span> · {e.titre} · échéance {e.numeroEcheance ?? '—'} du {jour(e.dateEcheance ?? e.dateOperation)}
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Titre</dt><dd>{e.titreLibelle}</dd>
          <dt>Coupon unitaire</dt><dd>{e.couponUnitaire != null ? nombre(e.couponUnitaire) : '—'} · nominal {e.valeurNominale != null ? nombre(e.valeurNominale) : '—'}</dd>
          <dt>Reçu de l’émetteur</dt><dd>capital {nombre(e.capitalRecu ?? 0)} · intérêts {nombre(e.interetRecu ?? 0)}</dd>
          <dt>Banque</dt><dd>{e.banque ?? 'Trésorerie du schéma'}</dd>
          <dt>Valeur</dt><dd>{jour(e.dateValeur ?? e.dateOperation)}</dd>
          <dt>Préparé par</dt><dd>{e.saisiPar}</dd>
          {e.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{e.motifAnnulation}</dd></>)}
        </dl>

        {ecart && e.statut !== 'ANNULEE' && (
          <div className="banner warn small">
            <AlertTriangle /> La répartition diffère des montants reçus (RGM-061) : écart de {nombre(fiche.ecarts.capital)} sur le capital
            et de {nombre(fiche.ecarts.interet)} sur les intérêts. La validation sera refusée.
          </div>
        )}

        <div>
          <div className="section-titre">Porteurs au {jour(e.dateEcheance ?? e.dateOperation)}</div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Compte</th><th className="num">Détenus</th><th className="num">Amortis</th><th className="num">Capital</th><th className="num">Intérêts</th><th className="num">Net</th></tr>
              </thead>
              <tbody>
                {fiche.lignes.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div className="mono small">{l.compte ?? 'Compte non visible'}</div>
                      <div className="xs muted ellipse">{l.client ?? ''}{l.operation ? ` · ${l.operation}` : ''}</div>
                    </td>
                    <td className="num nowrap">{nombre(l.quantiteAvant)}</td>
                    <td className="num nowrap">
                      {corrigeable && (e.capitalRecu ?? 0) > 0 ? (
                        <input
                          className="input num"
                          style={{ width: 90 }}
                          inputMode="numeric"
                          value={amorties[l.id] ?? String(l.quantiteAmortie ?? 0)}
                          onChange={(ev) => setAmorties((a) => ({ ...a, [l.id]: ev.target.value }))}
                        />
                      ) : nombre(l.quantiteAmortie ?? 0)}
                    </td>
                    <td className="num nowrap">{l.capital ? nombre(l.capital) : '—'}</td>
                    <td className="num nowrap">{nombre(l.interet)}</td>
                    <td className="num bold nowrap">{nombre(l.net)}</td>
                  </tr>
                ))}
                <tr className="bold">
                  <td>Total</td>
                  <td className="num">{nombre(fiche.totaux.quantiteAvant)}</td>
                  <td className="num">{nombre(fiche.totaux.quantiteAmortie)}</td>
                  <td className="num">{nombre(fiche.totaux.capital)}</td>
                  <td className="num">{nombre(fiche.totaux.interet)}</td>
                  <td className="num">{nombre(fiche.totaux.net)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {e.statut === 'VALIDEE' && <AvisPorteurs type="REMBOURSEMENT_ECHEANCE" numero={e.numero} comptes={fiche.lignes.map((l) => l.compte)} />}

        {corrigeable && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-titre">Correction</div>
            <div className="form-grid">
              <div className="field">
                <label>Capital reçu</label>
                <input className="input num" inputMode="numeric" value={capitalRecu} onChange={(ev) => setCapitalRecu(ev.target.value)} />
              </div>
              <div className="field">
                <label>Intérêts reçus</label>
                <input className="input num" inputMode="numeric" value={interetRecu} onChange={(ev) => setInteretRecu(ev.target.value)} />
              </div>
              <div className="field">
                <label>Date de valeur</label>
                <input className="input" type="date" value={dateValeur} onChange={(ev) => setDateValeur(ev.target.value)} />
              </div>
            </div>
            <button type="button" className="btn primary" disabled={props.occupe || !modifie || !dateValeur} onClick={corriger}>
              <Save /> Recalculer et soumettre
            </button>
          </div>
        )}

        {fiche.etapes.length > 0 && (
          <div>
            <div className="section-titre">Validation</div>
            <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
              {fiche.etapes.filter((x) => x.statut !== 'SANS_OBJET').map((x) => (
                <li key={x.niveau}>
                  Niveau {x.niveau}{x.roleLibelle || x.role ? ` · ${x.roleLibelle || x.role}` : ''} ·{' '}
                  <strong>{x.statut === 'VALIDEE' ? `validé par ${x.nom ?? x.login}` : x.statut === 'REJETEE' ? `rejeté par ${x.nom ?? x.login}` : 'en attente'}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {e.statut === 'REJETEE' && rejet && <div className="banner warn small">Rejeté au niveau {rejet.niveau} : {rejet.motif}</div>}

        {e.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe || ecart} onClick={props.onValider}>
              <CheckCircle /> Valider et créditer les porteurs
            </button>
            <input className="input" value={motif} onChange={(ev) => setMotif(ev.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.onRejeter(motif.trim())}>
              <XCircle /> Rejeter
            </button>
          </div>
        )}
        {e.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}

        {annulable && !(e.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible) && (
          <div className="stack" style={{ gap: 8 }}>
            <input className="input" value={motif} onChange={(ev) => setMotif(ev.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.onAnnuler(motif.trim())}>
              <Trash2 /> Annuler le paiement
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Preparation(props: { fermer: () => void; enregistre: (r: { id: number; numero: string; porteurs: number }) => void }) {
  const [donnees, setDonnees] = useState<Awaited<ReturnType<typeof echeancesAPayer>> | null>(null);
  const [choix, setChoix] = useState<EcheanceAPayer | null>(null);
  const [dateValeur, setDateValeur] = useState('');
  const [banque, setBanque] = useState<number | null>(null);
  const [capital, setCapital] = useState('');
  const [interet, setInteret] = useState('');
  const [libelle, setLibelle] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    echeancesAPayer().then((d) => {
      setDonnees(d);
      setDateValeur(d.seance);
    }, (e) => setErreur(messageErreur(e)));
  }, []);

  const choisir = (e: EcheanceAPayer) => {
    setChoix(e);
    setDateValeur(e.dateEcheance > (donnees?.seance ?? '') ? donnees?.seance ?? e.dateEcheance : e.dateEcheance);
  };

  const soumettre = async () => {
    if (!choix) return;
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await preparerEcheance({
        idEcheance: choix.id, dateValeur, idBanque: banque, libelle: libelle.trim() || null,
        capitalRecu: capital.trim() ? enNombre(capital) : null, interetRecu: interet.trim() ? enNombre(interet) : null,
      });
      props.enregistre(r);
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Préparer un paiement d’échéance</h3>
          <div className="muted">
            Échéances non payées des tableaux d’amortissement validés, jusqu’à un mois après la séance. Les porteurs sont ceux
            qui détiennent le titre à la date d’échéance.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="table-wrap" style={{ maxHeight: 280 }}>
            <table className="tbl dense">
              <thead>
                <tr><th>Échéance</th><th>Titre</th><th className="num">Porteurs</th><th className="num">Coupon / titre</th><th className="num">Intérêts</th><th className="num">Capital</th></tr>
              </thead>
              <tbody>
                {donnees?.echeances.map((e) => (
                  <tr key={e.id} className={choix?.id === e.id ? 'selected' : ''} onClick={() => choisir(e)}>
                    <td className="nowrap">
                      {jour(e.dateEcheance)}
                      {e.aVenir && <div className="xs muted">à venir</div>}
                      {e.anterieureReprise && <div className="xs" style={{ color: 'var(--amber, #b7791f)' }}>antérieure à la reprise</div>}
                    </td>
                    <td>
                      <div className="mono small">{e.titre} · n° {e.numero}</div>
                      <div className="xs muted ellipse">{e.titreLibelle}</div>
                    </td>
                    <td className="num">{nombre(e.porteurs)}<div className="xs muted">{nombre(e.quantite)} titres</div></td>
                    <td className="num nowrap">{nombre(Math.round(e.couponUnitaire * 100) / 100)}</td>
                    <td className="num nowrap">{nombre(e.interets)}</td>
                    <td className="num nowrap">{e.capitalRembourse ? nombre(e.capitalRembourse) : '—'}</td>
                  </tr>
                ))}
                {donnees && donnees.echeances.length === 0 && (
                  <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune échéance à payer.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {choix?.anterieureReprise && (
            <div className="banner warn small">
              <AlertTriangle /> Échéance antérieure au dernier événement repris d’Atlantis : vérifiez qu’elle n’a pas déjà été payée hors
              de l’application avant de la préparer (Q-56).
            </div>
          )}

          {choix && (
            <div className="form-grid">
              <div className="field">
                <label>Date de valeur *</label>
                <input className="input" type="date" value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
              </div>
              <div className="field">
                <label>Banque de réception</label>
                <select className="input" value={banque ?? ''} onChange={(e) => setBanque(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">— Trésorerie du schéma comptable —</option>
                  {donnees?.banques.map((b) => <option key={b.id} value={b.id}>{b.sigle ?? b.libelle}{b.compteGeneral ? ` · ${b.compteGeneral}` : ''}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Intérêts reçus</label>
                <input className="input num" inputMode="numeric" value={interet} onChange={(e) => setInteret(e.target.value)} placeholder="Répartition calculée" />
              </div>
              <div className="field">
                <label>Capital reçu</label>
                <input className="input num" inputMode="numeric" value={capital} onChange={(e) => setCapital(e.target.value)} placeholder="Répartition calculée" />
              </div>
              <div className="field">
                <label>Libellé</label>
                <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder={`Échéance du ${choix.dateEcheance} \\ ${choix.titre}`} />
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">
            {choix ? `${choix.titre} · ${nombre(choix.porteurs)} porteur${choix.porteurs > 1 ? 's' : ''}` : 'Choisissez une échéance'}
          </span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!choix || !dateValeur || envoi} onClick={soumettre}>Préparer et soumettre</button>
        </div>
      </div>
    </div>
  );
}
