import { AlertTriangle, CheckCircle, Clock, Paperclip, Pencil, Plus, Search, Send, ThumbsUp, Trash2, UserPlus, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ONGLETS_OUVERTURE,
  annulerOuverture,
  avisOuverture,
  clientsOuverture,
  compteursOuvertures,
  creerOuverture,
  deposerDocument,
  envoyerOuverture,
  envoyerToutesOuvertures,
  ficheOuverture,
  listerOuvertures,
  messageErreur,
  modifierOuverture,
  optionsOuverture,
  validerOuverture,
  type AvisOuverture,
  type DemandeOuverture,
  type FicheOuverture,
  type ModeleDocumentCompte,
  type ModeOuverture,
  type OngletOuverture,
  type OptionsOuverture,
  type Page,
  type SaisieOuverture,
  type TauxOuverture,
} from '../../api';
import Champs from '../../components/Champs';
import { DocumentCompteApercu, MenuDocumentsCompte } from './DocumentsCompte';
import Documents, { taille } from '../../components/Documents';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { dateHeure, jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import { badgeStatut } from './statuts';

const LIBELLES_ONGLET: Record<OngletOuverture, string> = {
  EN_ATTENTE: 'En saisie',
  EN_VALIDATION: 'À étudier',
  ETUDIEE: 'À valider',
  AJOURNEE: 'Ajournées',
  REJETEE: 'Rejetées',
  ACCEPTEE: 'Comptes ouverts',
  ANNULEE: 'Annulées',
};

const BADGES: Record<OngletOuverture, string> = {
  EN_ATTENTE: 'badge b-grey',
  EN_VALIDATION: 'badge b-blue',
  ETUDIEE: 'badge b-violet',
  AJOURNEE: 'badge b-amber',
  REJETEE: 'badge b-red',
  ACCEPTEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

const LIBELLES_AVIS: Record<AvisOuverture, string> = { FAVORABLE: 'avis favorable', AJOURNE: 'ajournement', DEFAVORABLE: 'rejet' };
const LIBELLES_MODE: Record<ModeOuverture, string> = { PP: 'Nouveau client · personne physique', PM: 'Nouveau client · personne morale', EXISTANT: 'Client existant' };
const MODIFIABLES: OngletOuverture[] = ['EN_ATTENTE', 'AJOURNEE'];
const TRONQUE = { maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

const taux = (t: number | null | undefined) => (t == null ? '—' : `${nombre(t, 2)} %`);

/** Libellé d'un code de liste, le code lui-même s'il n'est pas (ou plus) référencé. */
const libelleListe = (o: OptionsOuverture | null, domaine: string, code: string | null | undefined) =>
  code ? o?.listes[domaine]?.find((x) => x.code === code)?.libelle ?? code : null;
const libelleId = (liste: { id: number; libelle: string }[] | undefined, id: number | null | undefined) =>
  id == null ? null : liste?.find((x) => x.id === id)?.libelle ?? `#${id}`;

/** Taux appliqué au compte faute de taux propre : celui de son groupe, sinon le standard. */
const tauxApplicable = (o: OptionsOuverture | null, idGroupe: number | null): TauxOuverture | null =>
  o ? (idGroupe != null ? o.tauxApplicables.groupes[idGroupe] : null) ?? o.tauxApplicables.standard : null;

export default function Ouvertures() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (ONGLETS_OUVERTURE as readonly string[]).includes(lire('onglet')) ? (lire('onglet') as OngletOuverture) : 'EN_ATTENTE';
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [demandes, setDemandes] = useState<Page<DemandeOuverture> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletOuverture, number> | null>(null);
  const [options, setOptions] = useState<OptionsOuverture | null>(null);
  const [fiche, setFiche] = useState<FicheOuverture | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<ReactNode>(null);
  const [formulaire, setFormulaire] = useState<{ fiche: FicheOuverture | null } | null>(null);
  const [envoiLot, setEnvoiLot] = useState(false);
  const jeton = useRef(0);

  const creer = peut('COMPTE.OUVERTURE.CREER');

  const charger = () => {
    setErreur(null);
    listerOuvertures(onglet, recherche || undefined, page).then(setDemandes, (e) => setErreur(messageErreur(e)));
    compteursOuvertures().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);
  useEffect(() => {
    optionsOuverture().then(setOptions, (e) => setErreur(messageErreur(e)));
  }, []);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheOuverture(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const apresAction = async (message: ReactNode, id: number) => {
    setInfo(message);
    setErreur(null);
    charger();
    await ouvrir(id);
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  const envoyerTout = async () => {
    setEnvoiLot(true);
    setErreur(null);
    try {
      const r = await envoyerToutesOuvertures();
      setInfo(
        <div>
          {r.envoyees.length ? `${r.envoyees.length} demande(s) envoyée(s) en validation.` : 'Aucune demande complète à envoyer.'}
          {r.incompletes.length > 0 && (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {r.incompletes.map((x) => <li key={x.numero}><span className="mono">{x.numero}</span> reste en saisie : {x.manquants.join(', ')}.</li>)}
            </ul>
          )}
        </div>,
      );
      charger();
      if (idActif) await ouvrir(idActif);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoiLot(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Ouvertures de compte</h1>
          <div className="muted">
            La demande, saisie complète (RGM-020), est étudiée par la conformité puis validée par un autre utilisateur ; le compte titres et
            son compte espèces ne sont créés et numérotés qu’à la validation (RGM-021, RGM-022).
          </div>
        </div>
        {creer && (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={envoiLot || !compteurs?.EN_ATTENTE} onClick={envoyerTout}>
              <Send /> Envoyer tout en validation
            </button>
            <button type="button" className="btn primary" disabled={!options} onClick={() => setFormulaire({ fiche: null })}>
              <Plus /> Nouvelle demande
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_OUVERTURE.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° demande, client, intitulé, compte…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Demande</th><th>Client</th><th>Compte proposé</th><th className="num">Courtage</th><th className="num">Garde</th><th className="num">Gestion</th><th>Contact</th></tr>
              </thead>
              <tbody>
                {demandes?.lignes.map((d) => (
                  <tr key={d.id} className={idActif === d.id ? 'selected' : ''} onClick={() => ouvrir(d.id)}>
                    <td className="nowrap">
                      <div className="mono small">{d.numero}</div>
                      <div className="xs muted">{jour(d.dateDemande)}{d.atlantis ? ' · Atlantis' : ''}</div>
                    </td>
                    <td style={TRONQUE} title={d.client}>
                      <div className="small">{d.client}</div>
                      <div className="xs muted">{d.numeroClient}{d.typeClient ? ` · ${d.typeClient}` : ''}</div>
                    </td>
                    <td style={TRONQUE} title={d.intitule ?? ''}>
                      <div className={d.compte ? 'mono small' : 'small'}>{d.compte ?? d.intitule ?? '—'}</div>
                      <div className="xs muted">{libelleListe(options, 'TYPE_COMPTE', d.typeCompte) ?? ''}{d.modeGestion ? ` · ${libelleListe(options, 'MODE_GESTION', d.modeGestion)}` : ''}</div>
                    </td>
                    <td className="num">{taux(d.tauxCourtage)}</td>
                    <td className="num">{taux(d.tauxDroitGarde)}</td>
                    <td className="num">{taux(d.tauxGestion)}</td>
                    <td className="xs" style={TRONQUE} title={[d.telephone, d.email].filter(Boolean).join(' · ')}>
                      <div>{d.telephone ?? '—'}</div>
                      <div className="muted">{d.email ?? ''}</div>
                    </td>
                  </tr>
                ))}
                {demandes && demandes.lignes.length === 0 && (
                  <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune demande dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {demandes && <Pagination page={page} suivante={demandes.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <DetailOuverture
            fiche={fiche}
            options={options}
            creer={creer}
            etudier={peut('COMPTE.OUVERTURE.ETUDIER')}
            valider={peut('COMPTE.OUVERTURE.VALIDER')}
            seanceOuverte={Boolean(seance?.ouverte)}
            moi={moi?.login ?? null}
            modifier={() => setFormulaire({ fiche })}
            fait={(message) => apresAction(message, fiche.demande.id)}
            recharger={() => ouvrir(fiche.demande.id)}
            erreur={setErreur}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez une demande pour voir le dossier, ce qui lui manque et le circuit d’étude et de validation.'}
            </div>
          </div>
        )}
      </div>

      {formulaire && options && (
        <FormulaireOuverture
          fiche={formulaire.fiche}
          options={options}
          fermer={() => setFormulaire(null)}
          enregistre={(r, nouvelle, pieces) => {
            setFormulaire(null);
            const jointes = pieces.jointes ? ` ${pieces.jointes} pièce(s) jointe(s).` : '';
            setInfo(nouvelle ? `${r.numero} enregistrée.${jointes} Complétez-la si besoin, puis envoyez-la en validation.` : `${r.numero} modifiée.`);
            setErreur(pieces.echecs.length
              ? `${r.numero} est enregistrée, mais ces pièces n’ont pas été jointes : ${pieces.echecs.join(' ; ')}. Joignez-les depuis le détail de la demande.`
              : null);
            if (nouvelle && onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function DetailOuverture(props: {
  fiche: FicheOuverture;
  options: OptionsOuverture | null;
  creer: boolean;
  etudier: boolean;
  valider: boolean;
  seanceOuverte: boolean;
  moi: string | null;
  modifier: () => void;
  fait: (message: ReactNode) => Promise<void>;
  recharger: () => void;
  erreur: (e: string | null) => void;
}) {
  const { fiche, options: o } = props;
  const d = fiche.demande;
  const s = fiche.saisie;
  const k = s.compte;
  const [observation, setObservation] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [edition, setEdition] = useState<ModeleDocumentCompte | null>(null);
  const applicable = tauxApplicable(o, k.idGroupeClient);
  const modifiable = props.creer && MODIFIABLES.includes(d.statut);
  const enEtude = d.statut === 'EN_VALIDATION' && props.etudier;
  const enValidation = d.statut === 'ETUDIEE' && props.valider;
  const refus = d.statut === 'EN_VALIDATION' ? fiche.refus.etude : d.statut === 'ETUDIEE' ? fiche.refus.validation : null;
  const motive = observation.trim().length >= 10;

  useEffect(() => setObservation(''), [d.id, d.statut]);

  const agir = async <T,>(action: () => Promise<T>, message: ReactNode | ((r: T) => ReactNode)) => {
    setOccupe(true);
    props.erreur(null);
    try {
      const r = await action();
      await props.fait(typeof message === 'function' ? message(r) : message);
    } catch (e) {
      props.erreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const avis = (a: AvisOuverture, message: string) =>
    agir(() => avisOuverture(d.id, a, observation.trim() || null), `${d.numero} : ${message}.`);

  const tauxCompte = (champ: keyof TauxOuverture) =>
    s.bareme[champ] != null ? taux(s.bareme[champ]) : <span className="muted">{taux(applicable?.[champ])} (barème)</span>;

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><UserPlus /> Ouverture de compte</span>
          <span className={BADGES[d.statut]}>{LIBELLES_ONGLET[d.statut]}</span>
        </div>
        <div className="montant-principal">{d.compte ? <span className="mono">{d.compte}</span> : k.intitule ?? d.nomClient}</div>
        <div className="small">
          <span className="mono">{d.numero}</span> · saisie le {jour(d.dateDemande)} par {d.saisiPar}
          {d.atlantis ? ' · reprise d’Atlantis' : ''}
        </div>
      </div>

      <div className="card-body stack">
        {fiche.manquants.length > 0 && !['ACCEPTEE', 'ANNULEE', 'REJETEE'].includes(d.statut) && (
          <div className="banner danger small">
            <AlertTriangle />
            <div>
              <strong>Dossier incomplet (RGM-020)</strong>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{fiche.manquants.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          </div>
        )}

        <div>
          <div className="section-titre">Client</div>
          <Champs champs={[
            ['Client', <><Link to={`/clients/${d.idClient}`}>{d.nomClient}</Link> <span className="mono xs muted">{d.numeroClient}</span></>],
            ['Statut', <span className={badgeStatut(d.statutClient)}>{d.statutClient}</span>],
            ['Origine', LIBELLES_MODE[d.mode ?? 'EXISTANT']],
            ['Type de client', libelleId(o?.typesClient, s.client?.idTypeClient)],
            ['Pièce', s.client?.piece?.numero ? `${libelleListe(o, 'TYPE_PIECE_IDENTITE', s.client.piece.type) ?? ''} ${s.client.piece.numero} · expire le ${jour(s.client.piece.dateExpiration)}` : null],
            ['Contact', [s.client?.telephone, s.client?.email].filter(Boolean).join(' · ')],
            ['Origine des fonds', libelleListe(o, 'ORIGINE_FONDS', k.origineFonds ?? s.client?.origineFonds)],
            ['PPE', s.client?.ppe ? `Oui${s.client.fonctionPpe ? ` · ${s.client.fonctionPpe}` : ''}` : null],
          ]} />
        </div>

        <div>
          <div className="section-titre">Compte proposé</div>
          <Champs champs={[
            ['Intitulé', k.intitule],
            ['Type', libelleListe(o, 'TYPE_COMPTE', k.typeCompte)],
            ['Nature', libelleId(o?.categoriesCompte, k.idCategorieCompte)],
            ['Groupe', libelleId(o?.groupes, k.idGroupeClient)],
            ['Gestion', [libelleListe(o, 'MODE_GESTION', k.modeGestion), k.numeroConvention].filter(Boolean).join(' · ')],
            ['Gestionnaire', libelleId(o?.gestionnaires, k.idGestionnaire)],
            ['Apporteur', libelleId(o?.apporteurs, k.idApporteur)],
            ['Particularités', [k.comptePersonnel && 'compte du personnel', k.compteSensible && 'compte sensible'].filter(Boolean).join(', ')],
            ['Montant d’ouverture', k.montantOuverture ? montant(k.montantOuverture) : null],
            ['Courtage actions', tauxCompte('tauxCourtage')],
            ['Droit de garde', k.comptePersonnel ? '0,00 % (personnel)' : tauxCompte('tauxDroitGarde')],
            ['Gestion (GSM)', tauxCompte('tauxGestion')],
            ['Profil', libelleListe(o, 'PROFIL_INVESTISSEMENT', s.profil.profilResultat)],
            ['Comptes bancaires', s.comptesBancaires.length ? s.comptesBancaires.map((b) => `${libelleId(o?.banques, b.idBanque)} ${b.numeroCompte}`).join(' ; ') : null],
            ['Observation', k.observation],
          ]} />
        </div>

        <Documents typeEntite="DEMANDE_OUVERTURE" idEntite={d.id} typePersonne={d.typePersonne} titre="Pièces du dossier" change={props.recharger} carte={false} />

        <div>
          <div className="section-titre">Circuit</div>
          <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
            <li><Clock className="icone-inline" /> Saisie par {d.saisiPar} le {d.atlantis ? `${jour(d.dateDemande)} (Atlantis)` : dateHeure(d.saisiLe)}</li>
            {d.envoyePar && <li><Send className="icone-inline" /> Envoyée en validation par {d.envoyePar} le {dateHeure(d.envoyeLe)}</li>}
            {fiche.avis.map((a) => (
              <li key={a.niveau}>
                {a.avis === 'FAVORABLE' ? <ThumbsUp className="icone-inline" /> : <XCircle className="icone-inline" />}{' '}
                <strong>{LIBELLES_AVIS[a.avis]}</strong> de {a.nomPar.trim() || a.par} le {dateHeure(a.le)}
                {a.observation && <div className="xs muted" style={{ marginLeft: 20 }}>{a.observation}</div>}
              </li>
            ))}
            {d.validePar && <li><CheckCircle className="icone-inline" /> Validée par {d.validePar} le {dateHeure(d.valideLe)}</li>}
          </ul>
        </div>

        {d.statut === 'ACCEPTEE' && d.idCompteTitre && (
          <div className="row" style={{ gap: 8 }}>
            <Link className="btn" to={`/comptes/${d.idCompteTitre}`}>Ouvrir la fiche du compte {d.compte}</Link>
            <MenuDocumentsCompte compte={{ statut: 'OPERATIONNEL', modeGestion: k.modeGestion }} choisir={(m) => m !== 'ATTESTATION_CLOTURE' && setEdition(m)} />
          </div>
        )}
        {edition && d.idCompteTitre && <DocumentCompteApercu idCompte={d.idCompteTitre} modele={edition} fermer={() => setEdition(null)} />}

        {modifiable && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={occupe || fiche.manquants.length > 0}
              onClick={() => agir(() => envoyerOuverture(d.id), `${d.numero} envoyée en validation.`)}>
              <Send /> Envoyer en validation
            </button>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn grow" disabled={occupe || !props.options} onClick={props.modifier}><Pencil /> Modifier</button>
              <button type="button" className="btn danger" disabled={occupe}
                onClick={() => agir(() => annulerOuverture(d.id), `${d.numero} annulée.`)}>
                <Trash2 /> Annuler
              </button>
            </div>
          </div>
        )}

        {(enEtude || enValidation) && !refus && (
          <div className="stack" style={{ gap: 8 }}>
            {enValidation && !props.seanceOuverte && (
              <div className="banner warn small"><AlertTriangle /> Aucune séance ouverte : la validation attend l’ouverture de la séance.</div>
            )}
            {enValidation && (
              <button type="button" className="btn primary" disabled={occupe || !props.seanceOuverte || fiche.manquants.length > 0}
                onClick={() => agir(() => validerOuverture(d.id), (r) => `${d.numero} validée : compte ${r.compte} ouvert.`)}>
                <CheckCircle /> Valider la demande et ouvrir le compte
              </button>
            )}
            <textarea className="input" rows={2} maxLength={2000} value={observation} onChange={(e) => setObservation(e.target.value)}
              placeholder={enEtude ? 'Observation (obligatoire pour ajourner ou rejeter, 10 caractères au moins)' : 'Motif d’ajournement ou de rejet (10 caractères au moins)'} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {enEtude && (
                <button type="button" className="btn primary" disabled={occupe || fiche.manquants.length > 0} onClick={() => avis('FAVORABLE', 'avis favorable, à valider')}>
                  <ThumbsUp /> Avis favorable
                </button>
              )}
              <button type="button" className="btn" disabled={occupe || !motive} onClick={() => avis('AJOURNE', 'ajournée, à compléter par le back office')}>
                <Clock /> Ajourner
              </button>
              <button type="button" className="btn danger" disabled={occupe || !motive} onClick={() => avis('DEFAVORABLE', 'rejetée')}>
                <XCircle /> Rejeter
              </button>
            </div>
          </div>
        )}
        {(enEtude || enValidation) && refus && <div className="xs muted">{refus}</div>}
        {d.statut === 'EN_VALIDATION' && !props.etudier && <div className="xs muted">En attente de l’étude de la conformité.</div>}
        {d.statut === 'ETUDIEE' && !props.valider && <div className="xs muted">En attente de la validation du middle office.</div>}
        {props.moi && d.saisiPar === props.moi && ['EN_VALIDATION', 'ETUDIEE'].includes(d.statut) && (
          <div className="xs muted">Vous avez saisi cette demande : elle est étudiée et validée par d’autres utilisateurs.</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Formulaire

type Client = NonNullable<SaisieOuverture['client']>;
type ChampTaux = keyof TauxOuverture;
const CHAMPS_TAUX: [ChampTaux, string, string][] = [
  ['tauxCourtage', 'Courtage actions', 'Commission de courtage sur les ordres d’actions.'],
  ['tauxDroitGarde', 'Droit de garde', 'Commission de conservation des titres ; nulle pour un compte du personnel (RGM-023).'],
  ['tauxGestion', 'Gestion sous mandat', 'Commission de gestion (GSM), pour les comptes gérés.'],
];
const ONGLETS_FORMULAIRE = ['client', 'compte', 'banque', 'profil', 'bareme', 'pieces'] as const;
type OngletFormulaire = (typeof ONGLETS_FORMULAIRE)[number];
const LIBELLES_FORMULAIRE: Record<OngletFormulaire, string> = {
  client: 'Client', compte: 'Compte', banque: 'Informations bancaires', profil: 'Profil d’investissement', bareme: 'Barème', pieces: 'Pièces jointes',
};

/** Pièce choisie dans le formulaire, déposée sur la demande une fois celle-ci enregistrée. */
interface PieceAJoindre {
  cle: number;
  idTypeDocument: number | null;
  fichier: File | null;
  dateFinValidite: string;
  reference: string;
  exigee: boolean;
}

function clientVide(mode: 'PP' | 'PM', o: OptionsOuverture): Client {
  const cm = o.pays.find((p) => p.code === 'CM');
  return {
    idTypeClient: null, categorieClient: null,
    physique: mode === 'PP' ? { civilite: null, nom: '', prenom: null, dateNaissance: null, lieuNaissance: null, nationalite: 'CM', situationMatrimoniale: null, niu: null } : null,
    morale: mode === 'PM' ? { raisonSociale: '', formeJuridique: null, rccm: null, numeroContribuable: null, niu: null, dateCreation: null, nationalite: 'CM' } : null,
    adresse: null, idPays: cm?.id ?? null, telephone: null, email: null,
    piece: mode === 'PP' ? { type: null, numero: null, dateDelivrance: null, dateExpiration: null, etabliePar: null } : null,
    ppe: false, fonctionPpe: null, prochePpe: false, origineFonds: null, trancheRevenu: null,
    typeProfession: null, profession: null, employeur: null, secteurActivite: null,
  };
}

function saisieVide(mode: ModeOuverture, o: OptionsOuverture): SaisieOuverture {
  return {
    mode,
    idClient: null,
    client: mode === 'EXISTANT' ? null : clientVide(mode, o),
    compte: {
      intitule: null, typeCompte: mode === 'PM' ? 'PERSONNE_MORALE' : mode === 'PP' ? 'INDIVIDUEL' : null,
      idCategorieCompte: o.categoriesCompte.find((c) => c.code === 'CLT')?.id ?? null, idAgence: null,
      idGroupeClient: o.groupes.find((g) => g.code === 'IND')?.id ?? null, modeGestion: 'GESTION_LIBRE',
      idGestionnaire: null, idApporteur: null, comptePersonnel: false, compteSensible: false, numeroConvention: null,
      modeEnvoiAvis: null, langueCorrespondance: 'FRANCAIS', origineFonds: null, montantOuverture: null, observation: null,
    },
    comptesBancaires: [],
    profil: { niveauConnaissance: null, horizonPlacement: null, aversionRisque: null, objectifInvestissement: null, tranchePatrimoine: null, typesPlacement: [], profilResultat: null },
    bareme: { tauxCourtage: null, tauxDroitGarde: null, tauxGestion: null },
  };
}

const texteNombre = (n: number | null) => (n == null ? '' : String(n).replace('.', ','));
const versNombre = (t: string) => (t.trim() === '' ? null : Number(t.trim().replace(/\s/g, '').replace(',', '.')));

type Choix = { valeur: string | number; libelle: string };
const deListe = (o: OptionsOuverture, domaine: string): Choix[] => (o.listes[domaine] ?? []).map((x) => ({ valeur: x.code, libelle: x.libelle }));
const deIds = (l: { id: number; libelle: string }[]): Choix[] => l.map((x) => ({ valeur: x.id, libelle: x.libelle }));

function ChampChoix(props: { libelle: string; valeur: string | number | null; choix: Choix[]; changer: (v: string | null) => void; requis?: boolean; large?: boolean }) {
  return (
    <div className={`field ${props.large ? 'span-2' : ''}`}>
      <label>{props.libelle}{props.requis && <span className="neg"> *</span>}</label>
      <select className="input" value={props.valeur == null ? '' : String(props.valeur)} onChange={(e) => props.changer(e.target.value || null)}>
        <option value="">—</option>
        {props.choix.map((c) => <option key={c.valeur} value={c.valeur}>{c.libelle}</option>)}
      </select>
    </div>
  );
}

function ChampTexte(props: {
  libelle: string; valeur: string | null; changer: (v: string | null) => void; requis?: boolean; type?: 'text' | 'date' | 'email';
  large?: boolean; aide?: string; mono?: boolean; max?: number;
}) {
  return (
    <div className={`field ${props.large ? 'span-2' : ''}`}>
      <label>{props.libelle}{props.requis && <span className="neg"> *</span>}</label>
      <input className={`input ${props.mono ? 'mono' : ''}`} type={props.type ?? 'text'} maxLength={props.max} value={props.valeur ?? ''}
        onChange={(e) => props.changer(e.target.value === '' ? null : e.target.value)} />
      {props.aide && <span className="hint">{props.aide}</span>}
    </div>
  );
}

function Case({ libelle, valeur, changer }: { libelle: string; valeur: boolean; changer: (v: boolean) => void }) {
  return (
    <label className="row small titre-case">
      <input type="checkbox" checked={valeur} onChange={(e) => changer(e.target.checked)} />
      <span>{libelle}</span>
    </label>
  );
}

export function FormulaireOuverture(props: {
  fiche: FicheOuverture | null;
  options: OptionsOuverture;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string }, nouvelle: boolean, pieces: { jointes: number; echecs: string[] }) => void;
}) {
  const { peut } = useSession();
  const o = props.options;
  const edition = props.fiche;
  const [s, setS] = useState<SaisieOuverture>(() => edition?.saisie ?? saisieVide('PP', o));
  const [onglet, setOnglet] = useState<OngletFormulaire>('client');
  const [tauxTexte, setTauxTexte] = useState<Record<ChampTaux, string>>(() => ({
    tauxCourtage: texteNombre(s.bareme.tauxCourtage), tauxDroitGarde: texteNombre(s.bareme.tauxDroitGarde), tauxGestion: texteNombre(s.bareme.tauxGestion),
  }));
  const [montantTexte, setMontantTexte] = useState(texteNombre(s.compte.montantOuverture));
  const [recherche, setRecherche] = useState('');
  const [candidats, setCandidats] = useState<Awaited<ReturnType<typeof clientsOuverture>>>([]);
  const [clientChoisi, setClientChoisi] = useState<{ id: number; numero: string; nom: string; typePersonne: 'PP' | 'PM' } | null>(() =>
    edition && s.mode === 'EXISTANT'
      ? { id: edition.demande.idClient, numero: edition.demande.numeroClient, nom: edition.demande.nomClient, typePersonne: edition.demande.typePersonne }
      : null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [aJoindre, setAJoindre] = useState<PieceAJoindre[]>([]);

  const mode = s.mode;
  const c = s.client;
  const typePersonne = mode === 'EXISTANT' ? clientChoisi?.typePersonne ?? null : mode;
  const applicable = tauxApplicable(o, s.compte.idGroupeClient);

  useEffect(() => {
    if (mode !== 'EXISTANT' || clientChoisi) return;
    const t = setTimeout(() => clientsOuverture(recherche.trim()).then(setCandidats, (e) => setErreur(messageErreur(e))), 250);
    return () => clearTimeout(t);
  }, [mode, recherche, clientChoisi]);

  const changerMode = (m: ModeOuverture) => {
    const vide = saisieVide(m, o);
    setS({ ...vide, compte: { ...s.compte, typeCompte: vide.compte.typeCompte }, comptesBancaires: s.comptesBancaires, profil: s.profil, bareme: s.bareme });
    setClientChoisi(null);
  };
  const majClient = (v: Partial<Client>) => setS((x) => ({ ...x, client: { ...x.client!, ...v } }));
  const majPhysique = (v: Partial<NonNullable<Client['physique']>>) => setS((x) => ({ ...x, client: { ...x.client!, physique: { ...x.client!.physique!, ...v } } }));
  const majMorale = (v: Partial<NonNullable<Client['morale']>>) => setS((x) => ({ ...x, client: { ...x.client!, morale: { ...x.client!.morale!, ...v } } }));
  const majPiece = (v: Partial<NonNullable<Client['piece']>>) =>
    setS((x) => ({ ...x, client: { ...x.client!, piece: { type: null, numero: null, dateDelivrance: null, dateExpiration: null, etabliePar: null, ...x.client!.piece, ...v } } }));
  const majCompte = (v: Partial<SaisieOuverture['compte']>) => setS((x) => ({ ...x, compte: { ...x.compte, ...v } }));
  const majProfil = (v: Partial<SaisieOuverture['profil']>) => setS((x) => ({ ...x, profil: { ...x.profil, ...v } }));
  const majBanque = (i: number, v: Partial<SaisieOuverture['comptesBancaires'][number]>) =>
    setS((x) => ({ ...x, comptesBancaires: x.comptesBancaires.map((b, j) => (j === i ? { ...b, ...v } : b)) }));
  const id = (v: string | null) => (v == null ? null : Number(v));

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const bareme: TauxOuverture = {
      tauxCourtage: versNombre(tauxTexte.tauxCourtage), tauxDroitGarde: versNombre(tauxTexte.tauxDroitGarde), tauxGestion: versNombre(tauxTexte.tauxGestion),
    };
    const montantOuverture = versNombre(montantTexte);
    const invalides = [...CHAMPS_TAUX.filter(([k]) => Number.isNaN(bareme[k])).map(([, l]) => l), ...(Number.isNaN(montantOuverture) ? ['Montant d’ouverture'] : [])];
    if (invalides.length) {
      setErreur(`Valeur non numérique : ${invalides.join(', ')}.`);
      return;
    }
    if (mode === 'EXISTANT' && !clientChoisi) {
      setErreur('Choisissez le client.');
      setOnglet('client');
      return;
    }
    const corps: SaisieOuverture = {
      ...s,
      idClient: mode === 'EXISTANT' ? clientChoisi!.id : null,
      client: mode === 'EXISTANT' ? null : s.client,
      compte: { ...s.compte, montantOuverture },
      comptesBancaires: s.comptesBancaires.filter((b) => b.idBanque || b.numeroCompte),
      bareme,
    };
    const choisies = aJoindre.filter((p) => p.fichier);
    const sansType = choisies.find((p) => p.idTypeDocument == null);
    if (sansType) {
      setErreur(`Choisissez le type de la pièce « ${sansType.fichier!.name} ».`);
      setOnglet('pieces');
      return;
    }
    setEnvoi(true);
    try {
      const r = edition ? await modifierOuverture(edition.demande.id, corps) : await creerOuverture(corps);
      const echecs: string[] = [];
      for (const p of choisies) {
        try {
          await deposerDocument({
            typeEntite: 'DEMANDE_OUVERTURE', idEntite: r.id, idTypeDocument: p.idTypeDocument!,
            dateFinValidite: p.dateFinValidite || undefined, referencePiece: p.reference.trim() || undefined,
          }, p.fichier!);
        } catch (err) {
          echecs.push(`${p.fichier!.name} (${messageErreur(err)})`);
        }
      }
      props.enregistre(r, !edition, { jointes: choisies.length - echecs.length, echecs });
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const typesClient = deIds(o.typesClient.filter((t) => !typePersonne || t.typePersonne === typePersonne));

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{edition ? `Modifier la demande ${edition.demande.numero}` : 'Nouvelle demande d’ouverture de compte'}</h3>
          <div className="small muted">
            Le dossier peut être enregistré incomplet ; il ne part en validation qu’une fois complet. Le numéro du compte est attribué à la validation.
          </div>
        </div>
        <div className="tabs" style={{ padding: '0 22px' }}>
          {ONGLETS_FORMULAIRE.map((x) => (
            <button key={x} type="button" className={`tab ${onglet === x ? 'on' : ''}`} onClick={() => setOnglet(x)}>{LIBELLES_FORMULAIRE[x]}</button>
          ))}
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

          {onglet === 'client' && (
            <>
              <div className="field">
                <label>Demande pour</label>
                <div className="seg">
                  {(['PP', 'PM', 'EXISTANT'] as ModeOuverture[]).map((m) => (
                    <button key={m} type="button" className={mode === m ? 'on' : ''} disabled={Boolean(edition) && mode !== m} onClick={() => mode !== m && changerMode(m)}>
                      {LIBELLES_MODE[m]}
                    </button>
                  ))}
                </div>
                {edition && <span className="hint">Le mode d’une demande ne change pas : annulez-la et saisissez-en une autre.</span>}
              </div>

              {mode === 'EXISTANT' ? (
                <div className="field">
                  <label>Client <span className="neg">*</span></label>
                  {clientChoisi ? (
                    <div className="compte-choisi">
                      <div>
                        <span className="bold">{clientChoisi.nom}</span>
                        <div className="small muted mono">{clientChoisi.numero} · {clientChoisi.typePersonne === 'PM' ? 'personne morale' : 'personne physique'}</div>
                      </div>
                      {!edition && <button type="button" className="btn sm warning" onClick={() => setClientChoisi(null)}>Changer</button>}
                    </div>
                  ) : (
                    <div className="choix-compte">
                      <div className="search">
                        <Search />
                        <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="N° client, nom, n° de compte…" />
                      </div>
                      <ul>
                        {candidats.map((x) => (
                          <li key={x.id}>
                            <button type="button" onClick={() => {
                              setClientChoisi(x);
                              if (!s.compte.typeCompte) majCompte({ typeCompte: x.typePersonne === 'PM' ? 'PERSONNE_MORALE' : 'INDIVIDUEL' });
                            }}>
                              <span className="mono">{x.numero}</span>
                              <span>{x.nom}</span>
                              <span className="xs muted">{x.comptes} compte(s)</span>
                            </button>
                          </li>
                        ))}
                        {!candidats.length && <li className="small muted vide">Aucun client actif ou en prospection ne correspond.</li>}
                      </ul>
                    </div>
                  )}
                  <span className="hint">Les informations du client (identité, pièce, KYC) se mettent à jour depuis sa fiche client.</span>
                </div>
              ) : c && (
                <>
                  <fieldset className="bloc-formulaire">
                    <legend>Identité</legend>
                    <div className="form-grid trois">
                      <ChampChoix libelle="Type de client" requis valeur={c.idTypeClient} choix={typesClient} changer={(v) => majClient({ idTypeClient: id(v) })} />
                      {mode === 'PP' && c.physique && (
                        <>
                          <ChampChoix libelle="Civilité" valeur={c.physique.civilite} choix={deListe(o, 'CIVILITE')} changer={(v) => majPhysique({ civilite: v })} />
                          <ChampChoix libelle="Situation matrimoniale" valeur={c.physique.situationMatrimoniale} choix={deListe(o, 'SITUATION_MATRIMONIALE')} changer={(v) => majPhysique({ situationMatrimoniale: v })} />
                          <ChampTexte libelle="Nom" requis max={350} valeur={c.physique.nom} changer={(v) => majPhysique({ nom: v ?? '' })} />
                          <ChampTexte libelle="Prénom" requis max={350} valeur={c.physique.prenom} changer={(v) => majPhysique({ prenom: v })} />
                          <ChampTexte libelle="Date de naissance" requis type="date" valeur={c.physique.dateNaissance} changer={(v) => majPhysique({ dateNaissance: v })} />
                          <ChampTexte libelle="Lieu de naissance" max={255} valeur={c.physique.lieuNaissance} changer={(v) => majPhysique({ lieuNaissance: v })} />
                          <ChampChoix libelle="Nationalité" requis valeur={c.physique.nationalite} choix={o.pays.map((p) => ({ valeur: p.code, libelle: p.libelle }))} changer={(v) => majPhysique({ nationalite: v })} />
                          <ChampTexte libelle="NIU" mono max={64} valeur={c.physique.niu} changer={(v) => majPhysique({ niu: v })} />
                        </>
                      )}
                      {mode === 'PM' && c.morale && (
                        <>
                          <ChampChoix libelle="Catégorie" valeur={c.categorieClient} choix={deListe(o, 'CATEGORIE_CLIENT')} changer={(v) => majClient({ categorieClient: v })} />
                          <ChampChoix libelle="Forme juridique" requis valeur={c.morale.formeJuridique} choix={deListe(o, 'FORME_JURIDIQUE')} changer={(v) => majMorale({ formeJuridique: v })} />
                          <ChampTexte libelle="Raison sociale" requis large max={512} valeur={c.morale.raisonSociale} changer={(v) => majMorale({ raisonSociale: v ?? '' })} />
                          <ChampTexte libelle="Date de création" type="date" valeur={c.morale.dateCreation} changer={(v) => majMorale({ dateCreation: v })} />
                          <ChampTexte libelle="N° RCCM" requis mono max={64} valeur={c.morale.rccm} changer={(v) => majMorale({ rccm: v })} />
                          <ChampTexte libelle="N° contribuable" mono max={64} valeur={c.morale.numeroContribuable} changer={(v) => majMorale({ numeroContribuable: v })} />
                          <ChampTexte libelle="NIU" mono max={64} valeur={c.morale.niu} changer={(v) => majMorale({ niu: v })} />
                          <ChampChoix libelle="Nationalité" valeur={c.morale.nationalite} choix={o.pays.map((p) => ({ valeur: p.code, libelle: p.libelle }))} changer={(v) => majMorale({ nationalite: v })} />
                        </>
                      )}
                    </div>
                  </fieldset>

                  {mode === 'PP' && (
                    <fieldset className="bloc-formulaire">
                      <legend>Pièce d’identité</legend>
                      <div className="form-grid trois">
                        <ChampChoix libelle="Type" requis valeur={c.piece?.type ?? null} choix={deListe(o, 'TYPE_PIECE_IDENTITE')} changer={(v) => majPiece({ type: v })} />
                        <ChampTexte libelle="Numéro" requis mono max={64} valeur={c.piece?.numero ?? null} changer={(v) => majPiece({ numero: v })} />
                        <ChampTexte libelle="Établie par" max={255} valeur={c.piece?.etabliePar ?? null} changer={(v) => majPiece({ etabliePar: v })} />
                        <ChampTexte libelle="Délivrée le" type="date" valeur={c.piece?.dateDelivrance ?? null} changer={(v) => majPiece({ dateDelivrance: v })} />
                        <ChampTexte libelle="Expire le" requis type="date" valeur={c.piece?.dateExpiration ?? null} changer={(v) => majPiece({ dateExpiration: v })}
                          aide="Une pièce expirée bloque l’envoi en validation." />
                      </div>
                      <div className="small muted">
                        La copie numérisée de la pièce se joint dans l’onglet{' '}
                        <button type="button" className="lien" onClick={() => setOnglet('pieces')}>Pièces jointes</button>.
                      </div>
                    </fieldset>
                  )}

                  <fieldset className="bloc-formulaire">
                    <legend>Coordonnées</legend>
                    <div className="form-grid trois">
                      <ChampTexte libelle="Adresse" requis large max={512} valeur={c.adresse} changer={(v) => majClient({ adresse: v })} />
                      <ChampChoix libelle="Pays" requis valeur={c.idPays} choix={deIds(o.pays)} changer={(v) => majClient({ idPays: id(v) })} />
                      <ChampTexte libelle="Téléphone" max={64} valeur={c.telephone} changer={(v) => majClient({ telephone: v })} aide="Téléphone ou e-mail requis." />
                      <ChampTexte libelle="E-mail" type="email" max={255} valeur={c.email} changer={(v) => majClient({ email: v })} />
                    </div>
                  </fieldset>

                  <fieldset className="bloc-formulaire">
                    <legend>Connaissance du client</legend>
                    <div className="form-grid trois">
                      <ChampChoix libelle="Origine des fonds" requis valeur={c.origineFonds} choix={deListe(o, 'ORIGINE_FONDS')} changer={(v) => majClient({ origineFonds: v })} />
                      {mode === 'PP' && (
                        <>
                          <ChampChoix libelle="Revenu annuel" valeur={c.trancheRevenu} choix={deListe(o, 'TRANCHE_REVENU')} changer={(v) => majClient({ trancheRevenu: v })} />
                          <ChampChoix libelle="Type de profession" valeur={c.typeProfession} choix={deListe(o, 'TYPE_PROFESSION')} changer={(v) => majClient({ typeProfession: v })} />
                          <ChampChoix libelle="Profession" valeur={c.profession} choix={deListe(o, 'PROFESSION')} changer={(v) => majClient({ profession: v })} />
                          <ChampTexte libelle="Employeur" max={255} valeur={c.employeur} changer={(v) => majClient({ employeur: v })} />
                        </>
                      )}
                      <ChampChoix libelle="Secteur d’activité" valeur={c.secteurActivite} choix={deListe(o, 'SECTEUR_ACTIVITE')} changer={(v) => majClient({ secteurActivite: v })} />
                    </div>
                    {mode === 'PP' && (
                      <div className="form-grid trois" style={{ marginTop: 10 }}>
                        <Case libelle="Personne politiquement exposée" valeur={c.ppe} changer={(v) => majClient({ ppe: v })} />
                        <Case libelle="Proche d’une personne politiquement exposée" valeur={c.prochePpe} changer={(v) => majClient({ prochePpe: v })} />
                        {c.ppe && <ChampTexte libelle="Fonction exercée" requis max={255} valeur={c.fonctionPpe} changer={(v) => majClient({ fonctionPpe: v })} />}
                      </div>
                    )}
                  </fieldset>
                </>
              )}
            </>
          )}

          {onglet === 'compte' && (
            <div className="form-grid trois">
              <ChampTexte libelle="Intitulé" requis large max={512} valeur={s.compte.intitule} changer={(v) => majCompte({ intitule: v })} />
              <ChampChoix libelle="Type de compte" requis valeur={s.compte.typeCompte} choix={deListe(o, 'TYPE_COMPTE')} changer={(v) => majCompte({ typeCompte: v })} />
              <ChampChoix libelle="Nature" requis valeur={s.compte.idCategorieCompte}
                choix={o.categoriesCompte.map((x) => ({ valeur: x.id, libelle: `${x.libelle}${x.prefixe ? ` (${x.prefixe})` : ''}` }))}
                changer={(v) => majCompte({ idCategorieCompte: id(v) })} />
              <ChampChoix libelle="Groupe client" requis valeur={s.compte.idGroupeClient} choix={deIds(o.groupes)} changer={(v) => majCompte({ idGroupeClient: id(v) })} />
              {o.agences.length > 0 && <ChampChoix libelle="Agence" valeur={s.compte.idAgence} choix={deIds(o.agences)} changer={(v) => majCompte({ idAgence: id(v) })} />}
              <ChampChoix libelle="Mode de gestion" requis valeur={s.compte.modeGestion} choix={deListe(o, 'MODE_GESTION')} changer={(v) => majCompte({ modeGestion: v })} />
              {s.compte.modeGestion === 'GESTION_SOUS_MANDAT' && (
                <ChampTexte libelle="N° de convention" requis mono max={50} valeur={s.compte.numeroConvention} changer={(v) => majCompte({ numeroConvention: v })} />
              )}
              <ChampChoix libelle="Gestionnaire" valeur={s.compte.idGestionnaire} choix={deIds(o.gestionnaires)} changer={(v) => majCompte({ idGestionnaire: id(v) })} />
              <ChampChoix libelle="Apporteur d’affaires" valeur={s.compte.idApporteur} choix={deIds(o.apporteurs)} changer={(v) => majCompte({ idApporteur: id(v) })} />
              {mode === 'EXISTANT' && (
                <ChampChoix libelle="Origine des fonds" requis valeur={s.compte.origineFonds} choix={deListe(o, 'ORIGINE_FONDS')} changer={(v) => majCompte({ origineFonds: v })} />
              )}
              <ChampChoix libelle="Envoi des avis" valeur={s.compte.modeEnvoiAvis} choix={deListe(o, 'MODE_RECEPTION')} changer={(v) => majCompte({ modeEnvoiAvis: v })} />
              <ChampChoix libelle="Langue de correspondance" valeur={s.compte.langueCorrespondance} choix={deListe(o, 'LANGUE')} changer={(v) => majCompte({ langueCorrespondance: v })} />
              <div className="field">
                <label>Montant d’ouverture (FCFA)</label>
                <input className="input num" inputMode="decimal" value={montantTexte} onChange={(e) => setMontantTexte(e.target.value)} />
                <span className="hint">Indicatif : le versement se saisit en apport espèces une fois le compte ouvert.</span>
              </div>
              <Case libelle="Compte du personnel (droit de garde nul)" valeur={s.compte.comptePersonnel} changer={(v) => majCompte({ comptePersonnel: v })} />
              <Case libelle="Compte sensible (visible des seuls habilités)" valeur={s.compte.compteSensible} changer={(v) => majCompte({ compteSensible: v })} />
              <div className="field span-2">
                <label>Observation</label>
                <textarea className="input" rows={2} maxLength={2000} value={s.compte.observation ?? ''} onChange={(e) => majCompte({ observation: e.target.value || null })} />
              </div>
            </div>
          )}

          {onglet === 'banque' && (
            <div className="stack">
              <div className="small muted">Comptes bancaires du client, pour les virements de retrait (cinq au plus).</div>
              {s.comptesBancaires.map((b, i) => (
                <div key={i} className="form-grid trois" style={{ alignItems: 'end' }}>
                  <ChampChoix libelle="Banque" requis valeur={b.idBanque || null} choix={deIds(o.banques)} changer={(v) => majBanque(i, { idBanque: Number(v ?? 0) })} />
                  <ChampTexte libelle="Agence" max={255} valeur={b.agence} changer={(v) => majBanque(i, { agence: v })} />
                  <ChampTexte libelle="N° de compte (RIB)" requis mono max={64} valeur={b.numeroCompte} changer={(v) => majBanque(i, { numeroCompte: v ?? '' })} />
                  <ChampTexte libelle="IBAN" mono max={34} valeur={b.iban} changer={(v) => majBanque(i, { iban: v })} />
                  <div className="field">
                    <button type="button" className="btn danger" onClick={() => setS((x) => ({ ...x, comptesBancaires: x.comptesBancaires.filter((_, j) => j !== i) }))}>
                      <X /> Retirer
                    </button>
                  </div>
                </div>
              ))}
              {s.comptesBancaires.length < 5 && (
                <div>
                  <button type="button" className="btn" onClick={() => setS((x) => ({ ...x, comptesBancaires: [...x.comptesBancaires, { idBanque: 0, agence: null, numeroCompte: '', iban: null }] }))}>
                    <Plus /> Ajouter un compte bancaire
                  </button>
                </div>
              )}
            </div>
          )}

          {onglet === 'profil' && (
            <div className="stack">
              <div className="form-grid trois">
                <ChampChoix libelle="Connaissance des marchés" valeur={s.profil.niveauConnaissance} choix={deListe(o, 'NIVEAU_CONNAISSANCE')} changer={(v) => majProfil({ niveauConnaissance: v })} />
                <ChampChoix libelle="Horizon de placement" valeur={s.profil.horizonPlacement} choix={deListe(o, 'HORIZON_PLACEMENT')} changer={(v) => majProfil({ horizonPlacement: v })} />
                <ChampChoix libelle="Aversion au risque" valeur={s.profil.aversionRisque} choix={deListe(o, 'AVERSION_RISQUE')} changer={(v) => majProfil({ aversionRisque: v })} />
                <ChampChoix libelle="Objectif" valeur={s.profil.objectifInvestissement} choix={deListe(o, 'OBJECTIF_INVESTISSEMENT')} changer={(v) => majProfil({ objectifInvestissement: v })} />
                <ChampChoix libelle="Patrimoine" valeur={s.profil.tranchePatrimoine} choix={deListe(o, 'TRANCHE_PATRIMOINE')} changer={(v) => majProfil({ tranchePatrimoine: v })} />
                <ChampChoix libelle="Profil retenu" requis valeur={s.profil.profilResultat} choix={deListe(o, 'PROFIL_INVESTISSEMENT')} changer={(v) => majProfil({ profilResultat: v })} />
              </div>
              <div className="field">
                <label>Placements envisagés</label>
                <div className="form-grid trois">
                  {(o.listes.TYPE_PLACEMENT ?? []).map((p) => (
                    <Case key={p.code} libelle={p.libelle} valeur={s.profil.typesPlacement.includes(p.code)}
                      changer={(v) => majProfil({ typesPlacement: v ? [...s.profil.typesPlacement, p.code] : s.profil.typesPlacement.filter((x) => x !== p.code) })} />
                  ))}
                </div>
              </div>
            </div>
          )}

          {onglet === 'bareme' && (
            <div className="stack">
              <div className="small muted">
                Laissez vide pour appliquer le barème du groupe, sinon le barème standard. Un taux saisi devient le taux propre du compte à son ouverture.
              </div>
              <div className="form-grid trois">
                {CHAMPS_TAUX.map(([k, libelle, aide]) => {
                  const force = k === 'tauxDroitGarde' && s.compte.comptePersonnel;
                  return (
                    <div key={k} className="field">
                      <label>{libelle}</label>
                      <div className="input-affix">
                        <input className="input num" inputMode="decimal" disabled={force} value={force ? '0' : tauxTexte[k]}
                          placeholder={applicable?.[k] != null ? texteNombre(applicable[k]) : ''}
                          onChange={(e) => setTauxTexte((x) => ({ ...x, [k]: e.target.value }))} />
                        <span>%</span>
                      </div>
                      <span className="hint">{force ? 'Compte du personnel : droit de garde nul (RGM-023).' : `${aide} Sans taux propre : ${taux(applicable?.[k])}.`}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {onglet === 'pieces' && (
            <PiecesFormulaire options={o} typePersonne={typePersonne} typeCompte={s.compte.typeCompte} edition={edition}
              finValiditeIdentite={c?.piece?.dateExpiration ?? null} deposer={peut('DOCUMENT.PIECES.DEPOSER')}
              pieces={aJoindre} changer={setAJoindre} />
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{typePersonne ? (typePersonne === 'PM' ? 'Personne morale' : 'Personne physique') : ''}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button className="btn primary" disabled={envoi}>{edition ? 'Enregistrer' : <><Plus /> Enregistrer la demande</>}</button>
        </div>
      </form>
    </div>
  );
}

/**
 * Onglet Pièces jointes du formulaire. Nouvelle demande : les pièces choisies sont déposées sur la demande dès son
 * enregistrement, en commençant par les pièces exigées (RGM-025). Demande existante : le panneau de pièces agit tout de suite.
 */
function PiecesFormulaire(props: {
  options: OptionsOuverture;
  typePersonne: 'PP' | 'PM' | null;
  typeCompte: string | null;
  edition: FicheOuverture | null;
  finValiditeIdentite: string | null;
  deposer: boolean;
  pieces: PieceAJoindre[];
  changer: (p: PieceAJoindre[]) => void;
}) {
  const { options: o, pieces, changer } = props;
  const exigees = o.piecesExigees
    .filter((x) => (!x.typePersonne || x.typePersonne === props.typePersonne) && (!x.typeCompte || x.typeCompte === props.typeCompte))
    .filter((x, i, t) => t.findIndex((y) => y.idTypeDocument === x.idTypeDocument) === i);
  const types = o.typesDocument.filter((t) => !props.typePersonne || !t.typePersonne || t.typePersonne === props.typePersonne);
  const extensions = '.pdf,.jpg,.jpeg,.png,.tif,.tiff,.doc,.docx,.xls,.xlsx,.odt';

  // Une ligne par pièce exigée, gardée quand le type de personne ou de compte change ; les lignes libres suivent.
  useEffect(() => {
    const libres = pieces.filter((p) => !p.exigee);
    const lignes = exigees.map((x) => pieces.find((p) => p.exigee && p.idTypeDocument === x.idTypeDocument)
      ?? { cle: x.idTypeDocument, idTypeDocument: x.idTypeDocument, fichier: null, dateFinValidite: '', reference: '', exigee: true });
    if (lignes.length + libres.length !== pieces.length || lignes.some((l, i) => l !== pieces[i])) changer([...lignes, ...libres]);
  }, [exigees.map((x) => x.idTypeDocument).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const maj = (cle: number, v: Partial<PieceAJoindre>) => changer(pieces.map((p) => (p.cle === cle ? { ...p, ...v } : p)));
  const libelle = (id: number | null) => o.typesDocument.find((t) => t.id === id)?.libelle ?? '—';

  if (props.edition) {
    const d = props.edition.demande;
    return (
      <div className="stack">
        <div className="small muted">
          Les pièces se joignent tout de suite à la demande {d.numero}. Celles du dossier du client (fiche client, onglet Dossier) comptent aussi.
        </div>
        {props.edition.pieces.length > 0 && (
          <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
            {props.edition.pieces.map((p) => (
              <li key={p.idTypeDocument}>
                {p.etat === 'PRESENTE' ? <CheckCircle className="icone-inline pos" /> : <XCircle className="icone-inline neg" />}{' '}
                <strong>{p.libelle}</strong> · {p.etat === 'PRESENTE' ? 'présente' : p.etat === 'EXPIREE' ? `expirée le ${jour(p.finValidite)}` : 'manquante'}
              </li>
            ))}
          </ul>
        )}
        <Documents typeEntite="DEMANDE_OUVERTURE" idEntite={d.id} typePersonne={d.typePersonne} titre="Pièces de la demande" carte={false} />
      </div>
    );
  }

  if (!props.deposer) {
    return <div className="banner warn small"><AlertTriangle /> Vous n’avez pas le droit de joindre des pièces : elles se joindront après l’enregistrement.</div>;
  }

  return (
    <div className="stack">
      <div className="small muted">
        Les pièces choisies sont jointes à la demande dès son enregistrement. Une pièce exigée absente ou expirée bloque l’envoi en validation.
        {props.typePersonne === null && ' Choisissez d’abord le client pour voir les pièces exigées.'}
        {' '}Formats PDF, images, Word, Excel ; 10 Mo au plus par fichier.
      </div>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Pièce</th><th>Fichier</th><th>Fin de validité</th><th>Référence</th><th /></tr></thead>
          <tbody>
            {pieces.map((p) => (
              <tr key={p.cle}>
                <td style={{ minWidth: 180 }}>
                  {p.exigee ? (
                    <><div className="cell-title">{libelle(p.idTypeDocument)}</div><div className="cell-sub">exigée</div></>
                  ) : (
                    <select className="select" value={p.idTypeDocument ?? ''} onChange={(e) => maj(p.cle, { idTypeDocument: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Type…</option>
                      {types.map((t) => <option key={t.id} value={t.id}>{t.libelle}</option>)}
                    </select>
                  )}
                </td>
                <td>
                  <input className="input" type="file" accept={extensions}
                    onChange={(e) => maj(p.cle, { fichier: e.target.files?.[0] ?? null })} />
                  {p.fichier && <div className="cell-sub">{p.fichier.name} · {taille(p.fichier.size)}</div>}
                </td>
                <td>
                  <input className="input" type="date" value={p.dateFinValidite} onChange={(e) => maj(p.cle, { dateFinValidite: e.target.value })} />
                  {props.finValiditeIdentite && !p.dateFinValidite && p.fichier && (
                    <button type="button" className="lien xs" onClick={() => maj(p.cle, { dateFinValidite: props.finValiditeIdentite! })}>
                      Reprendre l’expiration de la pièce d’identité ({jour(props.finValiditeIdentite)})
                    </button>
                  )}
                </td>
                <td><input className="input" maxLength={128} value={p.reference} onChange={(e) => maj(p.cle, { reference: e.target.value })} /></td>
                <td className="num">
                  {(!p.exigee || p.fichier) && (
                    <button type="button" className="btn danger sm icone" title={p.exigee ? 'Retirer le fichier' : 'Retirer la ligne'}
                      onClick={() => (p.exigee ? maj(p.cle, { fichier: null }) : changer(pieces.filter((x) => x.cle !== p.cle)))}>
                      <Trash2 />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!pieces.length && <tr><td colSpan={5} className="vide-cell muted">Aucune pièce.</td></tr>}
          </tbody>
        </table>
      </div>
      <div>
        <button type="button" className="btn sm" onClick={() => changer([...pieces, {
          cle: -Date.now(), idTypeDocument: null, fichier: null, dateFinValidite: '', reference: '', exigee: false,
        }])}>
          <Paperclip /> Ajouter une autre pièce
        </button>
      </div>
    </div>
  );
}
