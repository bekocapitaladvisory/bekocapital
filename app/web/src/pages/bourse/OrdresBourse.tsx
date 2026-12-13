import {
  AlertTriangle, CheckCircle, FileText, FileUp, Pencil, Plus, Printer, Search, Send, Trash2, TrendingDown, TrendingUp, XCircle, Zap,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ONGLETS_ORDRE_BOURSE,
  ONGLETS_TRANSACTION,
  annulerExecution,
  annulerOrdre,
  comptesOrdres,
  compteursOrdres,
  compteursTransactions,
  corrigerOrdre,
  estimerOrdre,
  ficheOrdre,
  ficheTransaction,
  formatImportExecutions,
  importerExecutions,
  listerLotsExecutions,
  listerOrdres,
  listerTransactions,
  messageErreur,
  optionsOrdres,
  rejeterOrdre,
  rejeterTransaction,
  saisirExecution,
  saisirOrdre,
  transmettreOrdre,
  validerOrdre,
  validerTransaction,
  type BilanImport,
  type Estimation,
  type FicheOrdre,
  type FicheTransaction,
  type LotExecutions,
  type ModeleDocumentTransaction,
  type OngletOrdreBourse,
  type OngletTransaction,
  type OptionsOrdres,
  type Ordre,
  type Page,
  type SaisieOrdreBourse,
  type SituationCompte,
  type Transaction,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, dateHeure, jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import { DocumentTransactionApercu, EditionCarnet, EditionExecutes, FicheDemandeApercu } from './EditionsOrdres';
import { VueOrdresGroupes } from './OrdresGroupes';
import { VueSuspensReglement } from './SuspensReglement';

export const LIBELLES_ONGLET: Record<OngletOrdreBourse, string> = {
  A_VALIDER: 'À valider',
  A_TRANSMETTRE: 'À transmettre',
  AU_MARCHE: 'Au marché',
  TERMINES: 'Terminés',
};

export const STATUTS_ORDRE: Record<string, { libelle: string; badge: string }> = {
  SAISI: { libelle: 'Saisi', badge: 'b-amber' },
  REJETE: { libelle: 'Rejeté', badge: 'b-red' },
  VALIDE: { libelle: 'Validé', badge: 'b-blue' },
  TRANSMIS: { libelle: 'Transmis', badge: 'b-navy' },
  PARTIEL: { libelle: 'Exécuté en partie', badge: 'b-violet' },
  EXECUTE: { libelle: 'Exécuté', badge: 'b-green' },
  ANNULE: { libelle: 'Annulé', badge: 'b-grey' },
  EXPIRE: { libelle: 'Expiré', badge: 'b-grey' },
  CLOTURE: { libelle: 'Clôturé (Atlantis)', badge: 'b-grey' },
};

export const LIBELLES_TRANSACTION: Record<OngletTransaction, string> = {
  EN_ATTENTE: 'À valider',
  REJETEE: 'Rejetées',
  VALIDEE: 'Dénouées',
  ANNULEE: 'Annulées',
};

const STATUT_EXECUTION: Record<string, string> = {
  EN_ATTENTE: 'à valider', REJETEE: 'rejetée', VALIDEE: 'dénouée', ANNULEE: 'annulée',
};

export const BADGES_TRANSACTION: Record<OngletTransaction, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

/** Étapes de la vie d'un ordre, pour le suivi en tête de fiche. */
const ETAPES = [
  { code: 'SAISI', libelle: 'Saisi' },
  { code: 'VALIDE', libelle: 'Validé' },
  { code: 'TRANSMIS', libelle: 'Transmis' },
  { code: 'EXECUTE', libelle: 'Exécuté' },
];
const RANG: Record<string, number> = { SAISI: 0, REJETE: 0, VALIDE: 1, TRANSMIS: 2, PARTIEL: 2, EXECUTE: 3 };

const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const Sens = ({ sens }: { sens: 'ACHAT' | 'VENTE' }) => (
  <span className={`badge ${sens === 'ACHAT' ? 'b-blue' : 'b-gold'}`}>{sens === 'ACHAT' ? 'Achat' : 'Vente'}</span>
);

type Vue = 'ordres' | 'transactions' | 'imports' | 'groupes' | 'suspens_reglement';

export default function OrdresBourse() {
  const { peut, seance } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const vue = (lire('vue') || 'ordres') as Vue;
  const [options, setOptions] = useState<OptionsOrdres | null>(null);
  const [formulaire, setFormulaire] = useState<{ ordre: Ordre | null } | null>(null);
  const [importer, setImporter] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [edition, setEdition] = useState<'CARNET' | 'CARNET_NOMINATIF' | 'EXECUTES' | null>(null);
  const seanceOuverte = Boolean(seance?.ouverte);
  const jourEdition = seance?.ouverte?.dateSeance ?? seance?.derniere?.dateSeance ?? aujourdhui();
  const creer = peut('ORDRE.BOURSE.CREER');
  const saisirExe = peut('ORDRE.EXECUTION.SAISIR');

  useEffect(() => { optionsOrdres().then(setOptions, () => undefined); }, []);

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Ordres de bourse</h1>
          <div className="muted">
            Marché secondaire BVMAC (EXF-160 à 164) · saisie avec réservation des espèces ou des titres, validation par un second
            intervenant, transmission, exécutions saisies ou importées, transactions dénouées au règlement (J+3).
          </div>
        </div>
        <div className="actions-especes">
          <div className="row" style={{ gap: 8 }}>
            {saisirExe && (
              <button type="button" className="btn" disabled={!seanceOuverte} onClick={() => setImporter(true)}>
                <FileUp /> Importer les exécutions
              </button>
            )}
            {creer && (
              <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire({ ordre: null })}>
                <Plus /> Nouvel ordre
              </button>
            )}
          </div>
          <div className="liens-edition">
            <button type="button" onClick={() => setEdition('CARNET')}><Printer /> Carnet d’ordres</button>
            <button type="button" onClick={() => setEdition('CARNET_NOMINATIF')}><Printer /> Carnet nominatif</button>
            <button type="button" onClick={() => setEdition('EXECUTES')}><Printer /> Ordres exécutés</button>
          </div>
        </div>
      </div>

      {(edition === 'CARNET' || edition === 'CARNET_NOMINATIF') && (
        <EditionCarnet key={edition} jourDefaut={jourEdition} nominatif={edition === 'CARNET_NOMINATIF'} fermer={() => setEdition(null)} />
      )}
      {edition === 'EXECUTES' && <EditionExecutes jourDefaut={jourEdition} fermer={() => setEdition(null)} />}

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucun ordre ni aucune exécution (RGM-015).</div>
      )}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="segmente">
        <button type="button" className={vue === 'ordres' ? 'on' : ''} onClick={() => modifier({ vue: '', onglet: '', q: '' })}>Carnet d’ordres</button>
        <button type="button" className={vue === 'transactions' ? 'on' : ''} onClick={() => modifier({ vue: 'transactions', onglet: '', q: '' })}>
          Exécutions et transactions
        </button>
        {saisirExe && (
          <button type="button" className={vue === 'imports' ? 'on' : ''} onClick={() => modifier({ vue: 'imports', onglet: '', q: '' })}>Fichiers importés</button>
        )}
        <button type="button" className={vue === 'groupes' ? 'on' : ''} onClick={() => modifier({ vue: 'groupes', onglet: '', q: '' })}>Ordres groupés</button>
        <button type="button" className={vue === 'suspens_reglement' ? 'on' : ''} onClick={() => modifier({ vue: 'suspens_reglement', onglet: '', q: '' })}>Suspens de règlement</button>
      </div>

      {vue === 'ordres' && (
        <Carnet
          key={version}
          options={options}
          seanceOuverte={seanceOuverte}
          annoncer={setInfo}
          corriger={(o) => setFormulaire({ ordre: o })}
        />
      )}
      {vue === 'transactions' && <Transactions key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}
      {vue === 'imports' && <Imports key={version} />}
      {vue === 'groupes' && <VueOrdresGroupes key={version} seanceOuverte={seanceOuverte} options={options} annoncer={setInfo} />}
      {vue === 'suspens_reglement' && <VueSuspensReglement key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}

      {formulaire && options && (
        <FormulaireOrdre
          options={options}
          ordre={formulaire.ordre}
          fermer={() => setFormulaire(null)}
          enregistre={(message) => {
            setFormulaire(null);
            setInfo(message);
            setVersion((v) => v + 1);
          }}
        />
      )}
      {importer && (
        <DialogueImport
          fermer={() => setImporter(false)}
          importe={(b) => {
            setInfo(`Lot ${b.reference} : ${b.acceptees} exécution(s) enregistrée(s), ${b.rejetees} rejetée(s), ${b.doublons} doublon(s).`);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Carnet d'ordres

function Carnet(props: { options: OptionsOrdres | null; seanceOuverte: boolean; annoncer: (m: string) => void; corriger: (o: Ordre) => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (ONGLETS_ORDRE_BOURSE as readonly string[]).includes(lire('onglet')) ? lire('onglet') as OngletOrdreBourse : 'A_VALIDER';
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<Page<Ordre> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletOrdreBourse, number> | null>(null);
  const [fiche, setFiche] = useState<FicheOrdre | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const charger = () => {
    listerOrdres(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursOrdres().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheOrdre(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    if (!fiche) return;
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      props.annoncer(message);
      charger();
      await ouvrir(fiche.ordre.id);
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
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_ORDRE_BOURSE.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° d’ordre, compte, client, titre…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Ordre</th><th>Client</th><th>Sens · titre</th><th className="num">Exécuté / qté</th><th>Conditions</th><th className="num">Estimé</th><th>Statut</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((o) => (
                  <tr key={o.id} className={idActif === o.id ? 'selected' : ''} onClick={() => ouvrir(o.id)}>
                    <td className="mono nowrap">{o.numero}<div className="xs muted">{jour(o.dateReception)}</div></td>
                    <td>
                      <div className="ellipse">{o.client ?? '—'}</div>
                      <div className="xs muted mono">{o.compte}</div>
                    </td>
                    <td className="nowrap"><Sens sens={o.sens} /> <span className="mono small">{o.titre}</span></td>
                    <td className="num nowrap">{nombre(o.quantiteExecutee)} / {nombre(o.quantite)}</td>
                    <td className="small nowrap">
                      {o.coursLimite != null ? `Limite ${nombre(o.coursLimite)}` : o.typeOrdreLibelle ?? o.typeOrdre}
                      <div className="xs muted">{o.validite === 'JOUR' ? 'Jour' : o.validite === 'DETERMINEE' ? `Au ${jour(o.dateValidite)}` : 'À révocation'}</div>
                    </td>
                    <td className="num nowrap">{o.montantEstime != null ? nombre(o.montantEstime) : '—'}</td>
                    <td><span className={`badge ${STATUTS_ORDRE[o.statut]?.badge ?? 'b-grey'}`}>{STATUTS_ORDRE[o.statut]?.libelle ?? o.statut}</span></td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun ordre dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <DetailOrdre
            key={fiche.ordre.id}
            fiche={fiche}
            options={props.options}
            moi={moi?.login ?? null}
            seanceOuverte={props.seanceOuverte}
            occupe={occupe}
            droits={{
              creer: peut('ORDRE.BOURSE.CREER'),
              valider: peut('ORDRE.BOURSE.VALIDER'),
              transmettre: peut('ORDRE.BOURSE.TRANSMETTRE'),
              executer: peut('ORDRE.EXECUTION.SAISIR'),
            }}
            agir={agir}
            corriger={() => props.corriger(fiche.ordre)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez un ordre pour en voir le suivi, les exécutions et l’historique.'}</div>
          </div>
        )}
      </div>
    </>
  );
}

function DetailOrdre(props: {
  fiche: FicheOrdre;
  options: OptionsOrdres | null;
  moi: string | null;
  seanceOuverte: boolean;
  occupe: boolean;
  droits: { creer: boolean; valider: boolean; transmettre: boolean; executer: boolean };
  agir: (action: () => Promise<unknown>, message: string) => void;
  corriger: () => void;
}) {
  const { fiche, droits, seanceOuverte } = props;
  const o = fiche.ordre;
  const a = fiche.actions;
  const [motif, setMotif] = useState('');
  const [mode, setMode] = useState('PLATEFORME');
  const [refMarche, setRefMarche] = useState('');
  const [ficheDemande, setFicheDemande] = useState(false);
  const [exe, setExe] = useState({ quantite: String(o.quantiteRestante), cours: o.coursLimite != null ? String(o.coursLimite) : '', reference: '', heure: '', contrepartie: '' });
  const rang = RANG[o.statut];
  const modeLibelle = (code: string | null) => (code ? props.options?.modesTransmission.find((m) => m.code === code)?.libelle ?? code : null);
  const rejet = [...fiche.evenements].reverse().find((e) => e.type === 'REJET');

  return (
    <div className="card detail-mouvement">
      <div className={`mouvement-entete ${o.sens === 'ACHAT' ? 'retrait' : 'apport'}`}>
        <div className="row-between">
          <span className="type">{o.sens === 'ACHAT' ? <TrendingUp /> : <TrendingDown />} {o.sens === 'ACHAT' ? 'Achat' : 'Vente'} · {o.titre}</span>
          <span className={`badge ${STATUTS_ORDRE[o.statut]?.badge ?? 'b-grey'}`}>{STATUTS_ORDRE[o.statut]?.libelle ?? o.statut}</span>
        </div>
        <div className="montant-principal">{nombre(o.quantite)} titres</div>
        <div className="small">
          <span className="mono">{o.numero}</span> · {o.client ?? '—'} · compte <span className="mono">{o.compte}</span>
        </div>
      </div>

      <div className="card-body stack">
        {rang != null && (
          <div className="stepper" style={{ gap: 10, flexWrap: 'wrap' }}>
            {ETAPES.map((e, i) => (
              <div key={e.code} className={`step ${i < rang || (i === rang && o.statut === 'EXECUTE') ? 'done' : i === rang ? 'current' : ''}`}>
                <span className="bullet">{i + 1}</span> {e.libelle}
              </div>
            ))}
          </div>
        )}

        <dl className="kv compact">
          <dt>Titre</dt><dd>{o.titreLibelle}</dd>
          <dt>Conditions</dt>
          <dd>
            {o.typeOrdreLibelle ?? o.typeOrdre}{o.coursLimite != null ? ` · limite ${nombre(o.coursLimite)}` : ''} ·{' '}
            {o.validite === 'JOUR' ? 'valable le jour' : o.validite === 'DETERMINEE' ? `jusqu’au ${jour(o.dateValidite)}` : 'à révocation'}
          </dd>
          <dt>Exécution</dt><dd>{nombre(o.quantiteExecutee)} exécutés · {nombre(o.quantiteRestante)} restants</dd>
          <dt>Montant estimé</dt><dd>{o.montantEstime != null ? montant(o.montantEstime) : '—'}{o.coursReference != null ? ` · dernier cours ${nombre(o.coursReference)}` : ''}</dd>
          <dt>Réservé</dt>
          <dd>{o.sens === 'ACHAT' ? montant(fiche.reservation.montant) : `${nombre(fiche.reservation.quantite)} titres`}</dd>
          <dt>Reçu</dt><dd>{jour(o.dateReception)}{o.heureReception && o.heureReception !== '00:00' ? ` à ${o.heureReception}` : ''} · {o.canalLibelle ?? o.canal ?? '—'} · saisi par {o.saisiPar}</dd>
          {(o.modeTransmission || o.referenceMarche) && (
            <>
              <dt>Transmis</dt>
              <dd>{[o.transmisLe ? dateHeure(o.transmisLe) : null, modeLibelle(o.modeTransmission), o.referenceMarche ? `réf. ${o.referenceMarche}` : null].filter(Boolean).join(' · ')}</dd>
            </>
          )}
          {o.reference && (<><dt>Référence client</dt><dd>{o.reference}</dd></>)}
          {o.observation && (<><dt>Observation</dt><dd>{o.observation}</dd></>)}
        </dl>

        {o.statut === 'REJETE' && rejet && <div className="banner warn small">Rejeté : {String(rejet.detail?.motif ?? '—')}</div>}

        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn info" onClick={() => setFicheDemande(true)}><FileText /> Fiche de demande d’ordre</button>
        </div>
        {ficheDemande && <FicheDemandeApercu id={o.id} fermer={() => setFicheDemande(false)} />}

        {fiche.executions.length > 0 && (
          <div>
            <div className="section-titre">Exécutions</div>
            <div className="table-wrap">
              <table className="tbl dense">
                <thead><tr><th>Date</th><th className="num">Qté</th><th className="num">Cours</th><th className="num">Net</th><th>Transaction</th></tr></thead>
                <tbody>
                  {fiche.executions.map((x) => (
                    <tr key={x.id}>
                      <td className="nowrap">{jour(x.dateExecution)}{x.heure ? <div className="xs muted">{x.heure}</div> : null}</td>
                      <td className="num">{nombre(x.quantite)}</td>
                      <td className="num">{nombre(x.cours)}</td>
                      <td className="num nowrap">{x.net != null ? nombre(x.net) : '—'}</td>
                      <td className="small">
                        <span className="mono">{x.operation ?? '—'}</span>
                        {x.statut && <div className="xs muted">{STATUT_EXECUTION[x.statut] ?? x.statut}{x.lot ? ` · lot ${x.lot}` : ''}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {seanceOuverte && a.valider && droits.valider && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe} onClick={() => props.agir(() => validerOrdre(o.id), `${o.numero} validé : à transmettre au marché.`)}>
              <CheckCircle /> Valider l’ordre
            </button>
            <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10}
              onClick={() => props.agir(() => rejeterOrdre(o.id, motif.trim()), `${o.numero} rejeté : renvoyé à son auteur.`)}>
              <XCircle /> Rejeter
            </button>
          </div>
        )}
        {o.statut === 'SAISI' && o.saisiPar === props.moi && <div className="xs muted">Un autre intervenant valide cet ordre (RGM-001).</div>}

        {seanceOuverte && a.corriger && droits.creer && (
          <button type="button" className="btn" disabled={props.occupe} onClick={props.corriger}><Pencil /> Corriger l’ordre</button>
        )}

        {seanceOuverte && a.transmettre && droits.transmettre && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-titre">Transmission au marché</div>
            <div className="form-grid">
              <div className="field">
                <label>Mode</label>
                <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                  {props.options?.modesTransmission.map((m) => <option key={m.code} value={m.code}>{m.libelle}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Référence au marché</label>
                <input className="input" value={refMarche} maxLength={64} onChange={(e) => setRefMarche(e.target.value)} placeholder="Facultative" />
              </div>
            </div>
            <button type="button" className="btn primary" disabled={props.occupe}
              onClick={() => props.agir(() => transmettreOrdre(o.id, { modeTransmission: mode, referenceMarche: refMarche.trim() || null }), `${o.numero} transmis au marché.`)}>
              <Send /> Transmettre
            </button>
          </div>
        )}

        {seanceOuverte && a.executer && droits.executer && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-titre">Saisir une exécution</div>
            <div className="form-grid">
              <div className="field">
                <label>Quantité exécutée *</label>
                <input className="input num" inputMode="numeric" value={exe.quantite} onChange={(e) => setExe({ ...exe, quantite: e.target.value })} />
              </div>
              <div className="field">
                <label>Cours *</label>
                <input className="input num" inputMode="decimal" value={exe.cours} onChange={(e) => setExe({ ...exe, cours: e.target.value })} />
              </div>
              <div className="field">
                <label>Référence d’exécution *</label>
                <input className="input" value={exe.reference} maxLength={64} onChange={(e) => setExe({ ...exe, reference: e.target.value })} />
              </div>
              <div className="field">
                <label>Heure</label>
                <input className="input" type="time" value={exe.heure} onChange={(e) => setExe({ ...exe, heure: e.target.value })} />
              </div>
              <div className="field span-2">
                <label>Contrepartie</label>
                <input className="input" value={exe.contrepartie} maxLength={128} onChange={(e) => setExe({ ...exe, contrepartie: e.target.value })} />
              </div>
            </div>
            <button type="button" className="btn primary"
              disabled={props.occupe || !(enNombre(exe.quantite) > 0) || !(enNombre(exe.cours) > 0) || !exe.reference.trim()}
              onClick={() => props.agir(() => saisirExecution(o.id, {
                dateExecution: null, heure: exe.heure || null, quantite: enNombre(exe.quantite), cours: enNombre(exe.cours),
                referenceMarche: exe.reference.trim(), contrepartie: exe.contrepartie.trim() || null,
              }), `Exécution enregistrée sur ${o.numero} : la transaction attend sa validation.`)}>
              <Zap /> Enregistrer l’exécution
            </button>
          </div>
        )}

        {seanceOuverte && a.annuler && droits.creer && !(a.valider && droits.valider) && (
          <div className="stack" style={{ gap: 8 }}>
            <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)}
              placeholder={`Motif ${['TRANSMIS', 'PARTIEL'].includes(o.statut) ? 'de la révocation' : 'de l’annulation'} (10 caractères au moins)`} />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10}
              onClick={() => props.agir(() => annulerOrdre(o.id, motif.trim()), `${o.numero} ${['TRANSMIS', 'PARTIEL'].includes(o.statut) ? 'révoqué' : 'annulé'} : la réservation est levée.`)}>
              <Trash2 /> {['TRANSMIS', 'PARTIEL'].includes(o.statut) ? 'Révoquer le solde' : 'Annuler l’ordre'}
            </button>
          </div>
        )}

        <div>
          <div className="section-titre">Historique</div>
          <div className="timeline small">
            {fiche.evenements.map((e) => (
              <div key={e.id} className="tl-item">
                <div><strong>{e.libelle}</strong>{e.apres && e.apres !== e.avant ? ` → ${STATUTS_ORDRE[e.apres]?.libelle ?? e.apres}` : ''}</div>
                <div className="xs muted">{dateHeure(e.le)} · {e.nom?.trim() || e.login || (o.numero.startsWith('ATL-') ? 'Atlantis' : 'Application')}</div>
                {e.detail?.motif ? <div className="xs">Motif : {String(e.detail.motif)}</div> : null}
                {e.detail?.texte ? <div className="xs">{String(e.detail.texte)}</div> : null}
                {e.type === 'EXECUTION' && e.detail ? (
                  <div className="xs">{nombre(Number(e.detail.quantite))} à {nombre(Number(e.detail.cours))} · {String(e.detail.operation ?? '')}</div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie et correction d'un ordre, avec estimation en direct

function FormulaireOrdre(props: { options: OptionsOrdres; ordre: Ordre | null; fermer: () => void; enregistre: (message: string) => void }) {
  const o = props.ordre;
  const opt = props.options;
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [sens, setSens] = useState<'ACHAT' | 'VENTE'>(o?.sens ?? 'ACHAT');
  const [idTitre, setIdTitre] = useState<number | null>(o?.idTitre ?? null);
  const [typeOrdre, setTypeOrdre] = useState(o?.typeOrdre ?? 'COURS_LIMITE');
  const [quantite, setQuantite] = useState(o ? String(o.quantite) : '');
  const [limite, setLimite] = useState(o?.coursLimite != null ? String(o.coursLimite) : '');
  const [validite, setValidite] = useState(o?.validite ?? 'JOUR');
  const [dateValidite, setDateValidite] = useState(o?.dateValidite ?? '');
  const [canal, setCanal] = useState(o?.canal ?? 'TELEPHONE');
  const [heure, setHeure] = useState(o?.heureReception ?? '');
  const [reference, setReference] = useState(o?.reference ?? '');
  const [observation, setObservation] = useState(o?.observation ?? '');
  const [estimation, setEstimation] = useState<Estimation | null>(null);
  const [erreurEstimation, setErreurEstimation] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const idCompte = o?.idCompteTitre ?? compte?.idCompteTitre ?? null;
  const avecLimite = opt.avecLimite.includes(typeOrdre);
  const q = enNombre(quantite);
  const coursLimite = avecLimite && limite.trim() ? enNombre(limite) : null;
  const titre = opt.titres.find((t) => t.id === idTitre) ?? null;

  useEffect(() => {
    setEstimation(null);
    setErreurEstimation(null);
    if (!idCompte || !idTitre || !(q > 0) || !Number.isInteger(q) || (typeOrdre === 'COURS_LIMITE' && !(coursLimite && coursLimite > 0))) return;
    const t = setTimeout(() => {
      estimerOrdre({ idCompteTitre: idCompte, idTitre, sens, typeOrdre, quantite: q, coursLimite })
        .then(setEstimation, (e) => setErreurEstimation(messageErreur(e)));
    }, 300);
    return () => clearTimeout(t);
  }, [idCompte, idTitre, sens, typeOrdre, q, coursLimite]);

  const soumettre = async () => {
    if (!idCompte || !idTitre) return;
    const corps: SaisieOrdreBourse = {
      idCompteTitre: idCompte, idTitre, sens, typeOrdre, quantite: q, coursLimite,
      validite, dateValidite: validite === 'DETERMINEE' ? dateValidite || null : null, canalReception: canal,
      heureReception: heure || null, reference: reference.trim() || null, observation: observation.trim() || null,
    };
    setErreur(null);
    setEnvoi(true);
    try {
      if (o) {
        await corrigerOrdre(o.id, corps);
        props.enregistre(`${o.numero} corrigé : il repart à la validation.`);
      } else {
        const r = await saisirOrdre(corps);
        props.enregistre(`${r.numero} enregistré (${montant(r.montantEstime)} estimés, réservés) : en attente de validation.`);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const pret = Boolean(idCompte && idTitre && q > 0 && Number.isInteger(q) && (!avecLimite || typeOrdre !== 'COURS_LIMITE' || coursLimite)
    && (validite !== 'DETERMINEE' || dateValidite) && estimation?.suffisant);

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>{o ? `Corriger l’ordre ${o.numero}` : 'Nouvel ordre de bourse'}</h3>
          <div className="muted">
            L’ordre réserve aussitôt son montant estimé, frais compris (achat), ou ses titres (vente). Il attend la validation d’un
            second intervenant avant d’être transmis au marché.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

          {o ? (
            <div className="compte-choisi"><div><span className="mono bold">{o.compte}</span><div className="small muted">{o.client ?? ''}</div></div></div>
          ) : compte ? (
            <CompteChoisi compte={compte} changer={() => setCompte(null)} />
          ) : (
            <ChoixCompte choisir={setCompte} chercher={comptesOrdres} autoFocus />
          )}

          <div className="form-grid">
            <div className="field">
              <label>Sens</label>
              <div className="seg">
                {(['ACHAT', 'VENTE'] as const).map((s) => (
                  <button key={s} type="button" className={sens === s ? 'on' : ''} disabled={Boolean(o)} onClick={() => setSens(s)}>
                    {s === 'ACHAT' ? 'Achat' : 'Vente'}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Titre *</label>
              <select className="input" value={idTitre ?? ''} onChange={(e) => setIdTitre(e.target.value ? Number(e.target.value) : null)}>
                <option value="">— Choisir un titre coté —</option>
                {(['ACT', 'OBL'] as const).map((type) => (
                  <optgroup key={type} label={type === 'ACT' ? 'Actions' : 'Obligations'}>
                    {opt.titres.filter((t) => t.typeTitre === type).map((t) => (
                      <option key={t.id} value={t.id}>{t.code} · {t.libelle}{t.dernierCours != null ? ` · ${nombre(t.dernierCours)}` : ''}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Type d’ordre</label>
              <select className="input" value={typeOrdre} onChange={(e) => setTypeOrdre(e.target.value)}>
                {opt.typesOrdre.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Quantité *</label>
              <input className="input num" inputMode="numeric" value={quantite} onChange={(e) => setQuantite(e.target.value)} />
            </div>
            <div className="field">
              <label>Cours limite{typeOrdre === 'COURS_LIMITE' ? ' *' : ''}</label>
              <input className="input num" inputMode="decimal" disabled={!avecLimite} value={avecLimite ? limite : ''}
                onChange={(e) => setLimite(e.target.value)} placeholder={avecLimite ? '' : 'Sans limite'} />
            </div>
            <div className="field">
              <label>Validité</label>
              <select className="input" value={validite} onChange={(e) => setValidite(e.target.value)}>
                {opt.validites.map((v) => <option key={v.code} value={v.code}>{v.libelle}</option>)}
              </select>
            </div>
            {validite === 'DETERMINEE' && (
              <div className="field">
                <label>Valable jusqu’au *</label>
                <input className="input" type="date" min={opt.seance?.dateSeance} value={dateValidite} onChange={(e) => setDateValidite(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label>Reçu par</label>
              <select className="input" value={canal} onChange={(e) => setCanal(e.target.value)}>
                {opt.canaux.map((c) => <option key={c.code} value={c.code}>{c.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Heure de réception</label>
              <input className="input" type="time" value={heure} onChange={(e) => setHeure(e.target.value)} />
            </div>
            <div className="field">
              <label>Référence client</label>
              <input className="input" value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="field span-2">
              <label>Observation</label>
              <input className="input" value={observation} maxLength={4000} onChange={(e) => setObservation(e.target.value)} />
            </div>
          </div>

          {erreurEstimation && <div className="banner warn small"><AlertTriangle /> {erreurEstimation}</div>}
          {estimation && (
            <div className={`card ${estimation.suffisant ? '' : 'danger'}`}>
              <div className="card-body">
                <div className="section-titre">Estimation · règlement le {jour(estimation.dateReglement)}</div>
                <dl className="kv compact">
                  <dt>Montant brut</dt><dd>{nombre(q)} × {nombre(estimation.cours)} = {montant(estimation.brut)}</dd>
                  {estimation.interets > 0 && (<><dt>Coupon couru</dt><dd>{nombre(estimation.couponCouru, 2)} par titre · {montant(estimation.interets)}</dd></>)}
                  {estimation.frais.lignes.map((l, i) => (
                    <Fragment key={i}><dt>{l.libelle}</dt><dd>{l.taux != null ? `${nombre(l.taux, 2)} % · ` : ''}{montant(l.montant)}</dd></Fragment>
                  ))}
                  <dt><strong>{sens === 'ACHAT' ? 'Net à payer' : 'Net à recevoir'}</strong></dt><dd><strong>{montant(estimation.net)}</strong></dd>
                  <dt>{sens === 'ACHAT' ? 'Provision du compte' : 'Titres disponibles'}</dt>
                  <dd>{sens === 'ACHAT' ? montant(estimation.provision) : nombre(estimation.titresDisponibles)}</dd>
                </dl>
                {!estimation.suffisant && (
                  <div className="banner danger small" style={{ marginTop: 8 }}>
                    <AlertTriangle /> {sens === 'ACHAT' ? 'Provision insuffisante (ALR-021).' : 'Position insuffisante (ALR-032).'}
                  </div>
                )}
                {titre?.dernierCours == null && !coursLimite && <div className="xs muted">Aucun cours validé pour ce titre : indiquez une limite.</div>}
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{titre ? `${titre.code} · ${titre.marche ?? ''}` : 'Choisissez le compte et le titre'}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>
            {o ? 'Corriger et soumettre' : 'Enregistrer l’ordre'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Exécutions et transactions

function Transactions(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (ONGLETS_TRANSACTION as readonly string[]).includes(lire('onglet')) ? lire('onglet') as OngletTransaction : 'EN_ATTENTE';
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<Page<Transaction> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletTransaction, number> | null>(null);
  const [fiche, setFiche] = useState<FicheTransaction | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [motif, setMotif] = useState('');
  const [docOuvert, setDocOuvert] = useState<ModeleDocumentTransaction | null>(null);
  const jeton = useRef(0);

  const charger = () => {
    listerTransactions(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursTransactions().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    setMotif('');
    try {
      const f = await ficheTransaction(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    if (!fiche) return;
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      props.annoncer(message);
      charger();
      await ouvrir(fiche.transaction.id);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const t = fiche?.transaction;
  const sansValidation = fiche ? !fiche.etapes.some((x) => x.statut === 'VALIDEE') : false;
  const annulable = t && peut('ORDRE.EXECUTION.SAISIR') && (t.statut === 'REJETEE' || (t.statut === 'EN_ATTENTE' && sansValidation));
  const rejet = fiche?.etapes.find((x) => x.statut === 'REJETEE');

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_TRANSACTION.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_TRANSACTION[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisieRecherche.trim(), page: 1 }); }}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° de transaction, d’ordre, compte, titre, référence…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Transaction</th><th>Client</th><th>Sens · titre</th><th className="num">Qté × cours</th><th className="num">Frais</th><th className="num">Net</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={idActif === x.id ? 'selected' : ''} onClick={() => ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{x.ordre ?? ''}{x.lot ? ` · ${x.lot}` : ''}</div></td>
                    <td><div className="ellipse">{x.client ?? '—'}</div><div className="xs muted mono">{x.compte}</div></td>
                    <td className="nowrap"><Sens sens={x.sens} /> <span className="mono small">{x.titre}</span></td>
                    <td className="num nowrap">{nombre(x.quantite)} × {nombre(x.cours)}</td>
                    <td className="num nowrap">{nombre(x.frais)}</td>
                    <td className="num nowrap bold">{nombre(x.net)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune transaction dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche && t ? (
          <div className="card detail-mouvement">
            <div className={`mouvement-entete ${t.sens === 'ACHAT' ? 'retrait' : 'apport'}`}>
              <div className="row-between">
                <span className="type">{t.sens === 'ACHAT' ? <TrendingUp /> : <TrendingDown />} {t.type === 'ACH' ? 'Achat' : 'Vente'} · {t.titre}</span>
                <span className={BADGES_TRANSACTION[t.statut]}>{LIBELLES_TRANSACTION[t.statut]}</span>
              </div>
              <div className="montant-principal">{montant(t.net)}</div>
              <div className="small"><span className="mono">{t.numero}</span> · ordre <span className="mono">{t.ordre ?? '—'}</span> · {t.client ?? ''}</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Exécution</dt><dd>{jour(t.dateExecution)} · {nombre(t.quantite)} × {nombre(t.cours)}{t.referenceMarche ? ` · réf. ${t.referenceMarche}` : ''}</dd>
                <dt>Montant brut</dt><dd>{montant(t.brut)}</dd>
                {t.interets > 0 && (<><dt>Coupon couru</dt><dd>{montant(t.interets)}</dd></>)}
                {fiche.frais.map((f, i) => (
                  <Fragment key={i}><dt>{f.libelle}</dt><dd>{f.taux != null ? `${nombre(f.taux, 2)} % · ` : ''}{montant(f.montant)}</dd></Fragment>
                ))}
                <dt><strong>{t.sens === 'ACHAT' ? 'Net débité' : 'Net crédité'}</strong></dt><dd><strong>{montant(t.net)}</strong></dd>
                <dt>Règlement</dt><dd>titres au {jour(t.dateValeur)} · espèces au {jour(t.sens === 'ACHAT' ? t.dateExecution : t.dateValeur)}</dd>
                <dt>Compte</dt><dd className="mono">{t.compte}</dd>
                {t.contrepartie && (<><dt>Contrepartie</dt><dd>{t.contrepartie}</dd></>)}
                <dt>Saisi par</dt><dd>{t.saisiPar}{t.lot ? ` · fichier ${t.lot}` : ''}</dd>
                {fiche.piece && (<><dt>Pièce comptable</dt><dd className="mono">{fiche.piece.numero}{fiche.piece.journal ? ` · ${fiche.piece.journal}` : ''}</dd></>)}
                {t.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{t.motifAnnulation}</dd></>)}
              </dl>

              {fiche.etapes.length > 0 && (
                <div>
                  <div className="section-titre">Validation</div>
                  <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
                    {fiche.etapes.map((x) => (
                      <li key={x.niveau}>
                        Niveau {x.niveau}{x.roleLibelle || x.role ? ` · ${x.roleLibelle || x.role}` : ''} ·{' '}
                        <strong>{x.statut === 'VALIDEE' ? `validé par ${x.nom ?? x.login}` : x.statut === 'REJETEE' ? `rejeté par ${x.nom ?? x.login}` : 'en attente'}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {t.statut === 'REJETEE' && rejet && <div className="banner warn small">Rejetée : {rejet.motif}. Annulez l’exécution, puis ressaisissez-la.</div>}

              {t.statut === 'VALIDEE' && (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn" onClick={() => setDocOuvert('AVIS_OPERE')}><FileText /> Avis d’opéré</button>
                  <button type="button" className="btn info" onClick={() => setDocOuvert('BORDEREAU_RL')}><FileText /> Bordereau de règlement-livraison</button>
                </div>
              )}
              {docOuvert && <DocumentTransactionApercu id={t.id} modele={docOuvert} fermer={() => setDocOuvert(null)} />}

              {props.seanceOuverte && t.statut === 'EN_ATTENTE' && peut('ORDRE.EXECUTION.VALIDER') && fiche.validation.possible && (
                <div className="stack" style={{ gap: 8 }}>
                  <button type="button" className="btn primary" disabled={occupe}
                    onClick={() => agir(() => validerTransaction(t.id), `${t.numero} validée : titres, espèces et pièce comptable passés.`)}>
                    <CheckCircle /> Valider et dénouer
                  </button>
                  <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
                  <button type="button" className="btn danger" disabled={occupe || motif.trim().length < 10}
                    onClick={() => agir(() => rejeterTransaction(t.id, motif.trim()), `${t.numero} rejetée.`)}>
                    <XCircle /> Rejeter
                  </button>
                </div>
              )}
              {t.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}

              {props.seanceOuverte && annulable && !(t.statut === 'EN_ATTENTE' && peut('ORDRE.EXECUTION.VALIDER') && fiche.validation.possible) && (
                <div className="stack" style={{ gap: 8 }}>
                  <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
                  <button type="button" className="btn danger" disabled={occupe || motif.trim().length < 10}
                    onClick={() => agir(() => annulerExecution(t.id, motif.trim()), `Exécution de ${t.numero} annulée : la quantité revient à l’ordre ${t.ordre ?? ''}.`)}>
                    <Trash2 /> Annuler l’exécution
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez une transaction pour en voir les frais et la validation.'}</div>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Fichiers d'exécutions

function Imports() {
  const { page, modifier } = useFiltresUrl();
  const [liste, setListe] = useState<Page<LotExecutions> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { listerLotsExecutions(page).then(setListe, (e) => setErreur(messageErreur(e))); }, [page]);
  return (
    <div className="card">
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Lot</th><th>Fichier</th><th>Importé</th><th className="num">Acceptées</th><th className="num">Rejetées</th><th>Lignes écartées</th></tr></thead>
          <tbody>
            {liste?.lignes.map((l) => (
              <tr key={l.id}>
                <td className="mono nowrap">{l.reference}<div><span className={`badge ${l.statut === 'TRAITE' ? 'b-green' : l.statut === 'PARTIEL' ? 'b-amber' : 'b-red'}`}>{l.statut}</span></div></td>
                <td className="small">{l.nomFichier ?? '—'}</td>
                <td className="small nowrap">{dateHeure(l.le)}<div className="xs muted">{l.par}</div></td>
                <td className="num">{nombre(l.acceptees)}</td>
                <td className="num">{nombre(l.rejetees)}</td>
                <td className="xs">
                  {l.details.length === 0 ? '—' : l.details.map((d) => (
                    <div key={d.ligne}>Ligne {d.ligne} · {d.statut === 'DOUBLON' ? 'doublon' : d.statut === 'ANNULEE' ? 'annulée' : 'rejetée'}{d.motif ? ` : ${d.motif}` : ''}</div>
                  ))}
                </td>
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun fichier d’exécutions importé.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
    </div>
  );
}

const DESCRIPTION_COLONNE: Record<string, string> = {
  reference_ordre: 'Numéro de l’ordre (ORD-…) ou sa référence au marché',
  reference_execution: 'Référence de l’exécution donnée par le marché, unique pour l’ordre',
  date_execution: 'Date de l’exécution',
  heure: 'Heure de l’exécution (facultative)',
  sens: 'ACHAT ou VENTE, contrôlé contre l’ordre',
  code_titre: 'Code du titre, contrôlé contre l’ordre',
  quantite: 'Quantité exécutée, en titres entiers',
  cours: 'Cours d’exécution',
  contrepartie: 'Contrepartie (facultative)',
};

const EXEMPLE_COLONNE: Record<string, string> = {
  reference_ordre: 'ORD-2026-000012', reference_execution: 'BV-20261117-0042', date_execution: '2026-11-17', heure: '10:32',
  sens: 'ACHAT', code_titre: 'BANGE', quantite: '100', cours: '228000', contrepartie: 'SGI XYZ',
};

function DialogueImport(props: { fermer: () => void; importe: (b: BilanImport) => void }) {
  const [format, setFormat] = useState<Awaited<ReturnType<typeof formatImportExecutions>> | null>(null);
  const [fichier, setFichier] = useState<{ nom: string; contenu: string } | null>(null);
  const [bilan, setBilan] = useState<BilanImport | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [survol, setSurvol] = useState(false);
  useEffect(() => { formatImportExecutions().then(setFormat, (e) => setErreur(messageErreur(e))); }, []);

  const choisir = async (f: File | undefined) => {
    setBilan(null);
    setErreur(null);
    if (!f) return setFichier(null);
    setFichier({ nom: f.name, contenu: await f.text() });
  };

  const envoyer = async () => {
    if (!fichier) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const b = await importerExecutions(fichier.nom, fichier.contenu);
      setBilan(b);
      props.importe(b);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Importer le fichier des exécutions</h3>
          <div className="muted">
            Une ligne par exécution, rapprochée de l’ordre par son numéro (ORD-…) ou sa référence au marché. Un fichier déjà importé est
            refusé ; une exécution déjà enregistrée est ignorée comme doublon.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <label
            className={`depot-fichier ${survol ? 'survol' : ''} ${fichier ? 'choisi' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => { e.preventDefault(); setSurvol(false); choisir(e.dataTransfer.files[0]); }}
          >
            <input type="file" accept=".csv,.txt,text/csv" onChange={(e) => choisir(e.target.files?.[0])} />
            <FileUp />
            {fichier ? (
              <span><strong>{fichier.nom}</strong><span className="small muted"> · {nombre(fichier.contenu.split(/\r?\n/).filter((l) => l.trim()).length)} ligne(s) · cliquer pour changer</span></span>
            ) : (
              <span><strong>Choisir le fichier CSV</strong><span className="small muted"> ou le déposer ici</span></span>
            )}
          </label>

          {bilan && (
            <div className={`banner ${bilan.rejetees ? 'warn' : 'ok'}`}>
              {bilan.rejetees ? <AlertTriangle /> : <CheckCircle />}
              <span>
                Lot {bilan.reference} · {bilan.lignes} ligne(s) : {bilan.acceptees} acceptée(s), {bilan.rejetees} rejetée(s), {bilan.doublons} doublon(s).
              </span>
            </div>
          )}

          {format && !bilan && (
            <div className="format-fichier">
              <div className="row-between">
                <span className="section-titre" style={{ margin: 0 }}>Format attendu</span>
                <span className="badge b-amber">{format.code} · provisoire</span>
              </div>
              <div className="small muted">
                En attendant le fichier réel de la BVMAC : CSV séparé par « {format.separateur} », {format.entete ? 'avec une ligne d’en-tête' : 'sans en-tête'},
                dates AAAA-MM-JJ, point décimal.
              </div>
              <table className="tbl dense">
                <thead><tr><th>Colonne</th><th>Contenu</th></tr></thead>
                <tbody>
                  {format.colonnes.map((c) => (
                    <tr key={c}><td className="mono nowrap">{c}</td><td className="small">{DESCRIPTION_COLONNE[c] ?? '—'}</td></tr>
                  ))}
                </tbody>
              </table>
              <div className="small muted">Exemple</div>
              <pre className="exemple-fichier">
                {format.entete ? `${format.colonnes.join(format.separateur)}\n` : ''}
                {format.colonnes.map((c) => EXEMPLE_COLONNE[c] ?? '').join(format.separateur)}
              </pre>
            </div>
          )}
          {bilan && bilan.rejets.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 220 }}>
              <table className="tbl dense">
                <thead><tr><th className="num">Ligne</th><th>Sort</th><th>Motif</th></tr></thead>
                <tbody>
                  {bilan.rejets.map((r) => (
                    <tr key={r.ligne}><td className="num">{r.ligne}</td><td>{r.statut === 'DOUBLON' ? 'Doublon' : 'Rejetée'}</td><td className="small">{r.motif}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{fichier ? fichier.nom : 'Choisissez un fichier CSV'}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!fichier || envoi || Boolean(bilan)} onClick={envoyer}><FileUp /> Importer</button>
        </div>
      </div>
    </div>
  );
}
