import { AlertTriangle, Calculator, CheckCircle, Percent, RefreshCw, Search, Trash2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ONGLETS_INTERETS,
  annulerInterets,
  apercuInterets,
  calculerInterets,
  compteursInterets,
  ficheInterets,
  fixerTauxInteret,
  listerInterets,
  messageErreur,
  recalculerInterets,
  rejeterInterets,
  tauxInterets,
  validerInterets,
  type FicheInterets,
  type LigneInterets,
  type OngletInterets,
  type SituationCompte,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_ONGLET: Record<OngletInterets, string> = {
  EN_ATTENTE: 'En attente',
  REJETEE: 'Rejetés',
  VALIDEE: 'Crédités',
  ANNULEE: 'Annulés',
};

const BADGES: Record<OngletInterets, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

const taux = (t: number) => `${t.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} %`;
const fourchette = (l: Pick<LigneInterets, 'tauxMin' | 'tauxMax'>) => (l.tauxMin === l.tauxMax ? taux(l.tauxMax) : `${taux(l.tauxMin)} à ${taux(l.tauxMax)}`);

/** Mois précédant la séance, au format AAAA-MM. */
function moisPrecedent(dateSeance: string | undefined) {
  const d = dateSeance ? new Date(`${dateSeance}T00:00:00Z`) : new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export default function Interets() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletInterets;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<{ lignes: Record<string, unknown>[]; suivante: boolean } | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletInterets, number> | null>(null);
  const [fiche, setFiche] = useState<FicheInterets | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [calcul, setCalcul] = useState(false);
  const [panneauTaux, setPanneauTaux] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const calculer = peut('ESPECES.INTERETS.CALCULER');
  const valider = peut('ESPECES.INTERETS.VALIDER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    listerInterets(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursInterets().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheInterets(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string, rouvrir: boolean) => {
    if (!fiche) return;
    const id = fiche.calcul.id;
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
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Intérêts créditeurs</h1>
          <div className="muted">
            Rémunération des soldes espèces créditeurs (Q-55) · solde de fin de journée en date de valeur × taux du jour / 365,
            calculé par mois, crédité sans IRCM (réservé aux dividendes) à la validation du middle office.
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn violet" onClick={() => setPanneauTaux(true)}><Percent /> Taux</button>
          {calculer && (
            <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setCalcul(true)}>
              <Calculator /> Calculer un mois
            </button>
          )}
        </div>
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucun calcul ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_INTERETS.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° de calcul…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Numéro</th><th>Période</th><th className="num">Comptes</th><th className="num">Intérêts</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((r) => (
                  <tr key={r.id as number} className={idActif === r.id ? 'selected' : ''} onClick={() => ouvrir(r.id as number)}>
                    <td className="mono nowrap">{r.numero as string}</td>
                    <td className="nowrap">{jour(r.dateDebut as string)} – {jour(r.dateFin as string)}</td>
                    <td className="num">{nombre(r.comptes as number)}</td>
                    <td className="num bold nowrap">{nombre(r.brut as number)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun calcul dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <Detail
            key={fiche.calcul.id}
            fiche={fiche}
            valider={valider && seanceOuverte}
            auteur={calculer && seanceOuverte && fiche.calcul.saisiPar === moi?.login}
            occupe={occupe}
            onValider={() => agir(() => validerInterets(fiche.calcul.id), `${fiche.calcul.numero} validé : les intérêts sont crédités.`, true)}
            onRejeter={(m) => agir(() => rejeterInterets(fiche.calcul.id, m), `${fiche.calcul.numero} rejeté.`, true)}
            onRecalculer={() => agir(() => recalculerInterets(fiche.calcul.id), `${fiche.calcul.numero} recalculé et soumis de nouveau.`, true)}
            onAnnuler={(m) => agir(() => annulerInterets(fiche.calcul.id, m), `${fiche.calcul.numero} annulé : le mois redevient calculable.`, false)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez un calcul pour en voir le détail par compte.'}
            </div>
          </div>
        )}
      </div>

      {calcul && (
        <Calcul
          moisPropose={moisPrecedent(seance?.ouverte?.dateSeance)}
          fermer={() => setCalcul(false)}
          enregistre={(r) => {
            setCalcul(false);
            setInfo(`${r.numero} calculé pour ${nombre(r.comptes)} comptes (${montant(r.brut)}) : en attente de validation.`);
            setErreur(null);
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
      {panneauTaux && <PanneauTaux modifiable={peut('ESPECES.INTERETS.TAUX')} fermer={() => setPanneauTaux(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TableLignes({ lignes }: { lignes: LigneInterets[] }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 360 }}>
      <table className="tbl dense">
        <thead>
          <tr><th>Compte</th><th className="num">Solde fin</th><th className="num">Jours</th><th className="num">Taux</th><th className="num">Intérêts</th></tr>
        </thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.idCompteTitre}>
              <td>
                <div className="mono small">{l.compte ?? 'Compte non visible'}{l.statut === 'SUSPENDU' ? ' · suspendu' : ''}</div>
                <div className="xs muted ellipse">{l.client ?? ''}{l.operation ? ` · ${l.operation}` : ''}</div>
              </td>
              <td className="num nowrap">{nombre(l.soldeFin)}</td>
              <td className="num">{l.jours}</td>
              <td className="num nowrap">{fourchette(l)}</td>
              <td className="num bold nowrap">{nombre(l.brut)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Detail(props: {
  fiche: FicheInterets;
  valider: boolean;
  auteur: boolean;
  occupe: boolean;
  onValider: () => void;
  onRejeter: (motif: string) => void;
  onRecalculer: () => void;
  onAnnuler: (motif: string) => void;
}) {
  const { fiche } = props;
  const c = fiche.calcul;
  const [motif, setMotif] = useState('');
  const sansValidation = !fiche.etapes.some((x) => x.statut === 'VALIDEE');
  const modifiable = props.auteur && (c.statut === 'REJETEE' || (c.statut === 'EN_ATTENTE' && sansValidation));
  const rejet = fiche.etapes.find((x) => x.statut === 'REJETEE');
  const peutValider = c.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible;

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><Percent /> Intérêts créditeurs</span>
          <span className={BADGES[c.statut]}>{LIBELLES_ONGLET[c.statut]}</span>
        </div>
        <div className="montant-principal">{montant(c.brut)}</div>
        <div className="small">
          <span className="mono">{c.numero}</span> · du {jour(c.dateDebut)} au {jour(c.dateFin)} · base 365 jours
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Comptes</dt><dd>{nombre(c.comptes)}</dd>
          <dt>Calculé par</dt><dd>{c.saisiPar} · séance du {jour(c.dateOperation)}</dd>
          {c.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{c.motifAnnulation}</dd></>)}
        </dl>

        <TableLignes lignes={fiche.lignes} />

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

        {c.statut === 'REJETEE' && rejet && <div className="banner warn small">Rejeté au niveau {rejet.niveau} : {rejet.motif}</div>}

        {peutValider && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe} onClick={props.onValider}>
              <CheckCircle /> Valider et créditer les comptes
            </button>
            <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.onRejeter(motif.trim())}>
              <XCircle /> Rejeter
            </button>
          </div>
        )}
        {c.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}

        {modifiable && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe} onClick={props.onRecalculer}>
              <RefreshCw /> Recalculer sur les soldes du jour
            </button>
            {!peutValider && (
              <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
            )}
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.onAnnuler(motif.trim())}>
              <Trash2 /> Annuler le calcul
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Calcul(props: {
  moisPropose: string;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string; comptes: number; brut: number }) => void;
}) {
  const [mois, setMois] = useState(props.moisPropose);
  const [apercu, setApercu] = useState<Awaited<ReturnType<typeof apercuInterets>> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    setApercu(null);
    setErreur(null);
    if (!/^\d{4}-\d{2}$/.test(mois)) return;
    let actif = true;
    apercuInterets(mois).then((a) => actif && setApercu(a), (e) => actif && setErreur(messageErreur(e)));
    return () => {
      actif = false;
    };
  }, [mois]);

  const soumettre = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await calculerInterets(mois));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Calculer les intérêts d’un mois</h3>
          <div className="muted">Le mois doit être terminé à la date de la séance. Aperçu sans écriture ; le calcul part ensuite en validation.</div>
        </div>
        <div className="modal-body stack">
          <div className="field" style={{ maxWidth: 220 }}>
            <label>Mois *</label>
            <input className="input" type="month" value={mois} onChange={(e) => setMois(e.target.value)} />
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {apercu && (
            <>
              <div className="small">
                Du {jour(apercu.debut)} au {jour(apercu.fin)} · <strong>{nombre(apercu.totaux.comptes)}</strong> comptes ·
                intérêts <strong>{montant(apercu.totaux.brut)}</strong>
              </div>
              {apercu.lignes.length > 0
                ? <TableLignes lignes={apercu.lignes} />
                : <div className="banner warn small"><AlertTriangle /> Aucun compte ne porte d’intérêts : vérifiez le taux de la société.</div>}
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!apercu || apercu.lignes.length === 0 || envoi} onClick={soumettre}>
            Calculer et soumettre
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function PanneauTaux(props: { modifiable: boolean; fermer: () => void }) {
  const [donnees, setDonnees] = useState<Awaited<ReturnType<typeof tauxInterets>> | null>(null);
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [portee, setPortee] = useState<'SOCIETE' | 'COMPTE'>('SOCIETE');
  const [valeur, setValeur] = useState('');
  const [dateDebut, setDateDebut] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const charger = () => tauxInterets().then(setDonnees, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, []);

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const t = valeur.trim() ? Number(valeur.replace(',', '.')) : null;
      await fixerTauxInteret({ idCompteTitre: portee === 'COMPTE' ? compte!.idCompteTitre : null, taux: t, dateDebut, motif: motif.trim() });
      setInfo(portee === 'COMPTE' && t == null ? 'Taux propre arrêté : le taux de la société reprend.' : 'Taux enregistré.');
      setValeur('');
      setMotif('');
      setCompte(null);
      await charger();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const pret = dateDebut && motif.trim().length >= 10 && (portee === 'SOCIETE' ? valeur.trim() !== '' : compte != null);

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Taux d’intérêt créditeur</h3>
          <div className="muted">
            Taux annuel de la société, daté ; un taux propre à un compte le remplace sur sa période.
            {donnees?.calculeJusquAu ? ` Intérêts calculés jusqu’au ${jour(donnees.calculeJusquAu)} : un nouveau taux part au plus tôt le lendemain.` : ''}
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {info && <div className="banner ok"><CheckCircle /> {info}</div>}

          <div>
            <div className="section-titre">Taux de la société</div>
            <table className="tbl dense">
              <thead><tr><th>Du</th><th>Au</th><th className="num">Taux</th><th>Motif</th></tr></thead>
              <tbody>
                {donnees?.societe.map((t) => (
                  <tr key={t.id}>
                    <td className="nowrap">{jour(t.dateDebut)}</td>
                    <td className="nowrap">{t.dateFin ? jour(t.dateFin) : '—'}</td>
                    <td className="num bold">{taux(t.taux)}</td>
                    <td className="small"><div className="ellipse">{t.motif ?? '—'}</div></td>
                  </tr>
                ))}
                {donnees && donnees.societe.length === 0 && (
                  <tr><td colSpan={4} className="muted small">Aucun taux : aucun intérêt n’est calculé.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div>
            <div className="section-titre">Taux propres à des comptes</div>
            <table className="tbl dense">
              <thead><tr><th>Compte</th><th>Du</th><th>Au</th><th className="num">Taux</th></tr></thead>
              <tbody>
                {donnees?.comptes.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <div className="mono small">{t.compte}</div>
                      <div className="xs muted ellipse">{t.client ?? t.intitule ?? ''}</div>
                    </td>
                    <td className="nowrap">{jour(t.dateDebut)}</td>
                    <td className="nowrap">{t.dateFin ? jour(t.dateFin) : '—'}</td>
                    <td className="num bold">{taux(t.taux)}</td>
                  </tr>
                ))}
                {donnees && donnees.comptes.length === 0 && (
                  <tr><td colSpan={4} className="muted small">Aucun : tous les comptes suivent le taux de la société.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {props.modifiable && (
            <form className="stack" style={{ gap: 8 }} onSubmit={enregistrer}>
              <div className="section-titre">Nouveau taux</div>
              <div className="tabs">
                <button type="button" className={`tab ${portee === 'SOCIETE' ? 'on' : ''}`} onClick={() => setPortee('SOCIETE')}>Société</button>
                <button type="button" className={`tab ${portee === 'COMPTE' ? 'on' : ''}`} onClick={() => setPortee('COMPTE')}>Compte</button>
              </div>
              {portee === 'COMPTE' && (
                compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} />
              )}
              <div className="form-grid">
                <div className="field">
                  <label>Taux annuel (%){portee === 'SOCIETE' ? ' *' : ''}</label>
                  <input className="input num" inputMode="decimal" value={valeur} onChange={(e) => setValeur(e.target.value)}
                    placeholder={portee === 'COMPTE' ? 'Vide : revenir au taux de la société' : 'Ex. 2,5'} />
                </div>
                <div className="field">
                  <label>À compter du *</label>
                  <input className="input" type="date" value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} />
                </div>
                <div className="field">
                  <label>Motif *</label>
                  <input className="input" value={motif} maxLength={500} onChange={(e) => setMotif(e.target.value)} placeholder="Décision de la direction du …" />
                </div>
              </div>
              <div><button className="btn primary" disabled={!pret || envoi}>Enregistrer le taux</button></div>
            </form>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
        </div>
      </div>
    </div>
  );
}
