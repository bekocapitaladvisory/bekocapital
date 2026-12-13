import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  CheckCircle,
  Coins,
  FileUp,
  History,
  ListPlus,
  PencilLine,
  Plus,
  Printer,
  Repeat2,
  Search,
  ShieldAlert,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  annulerMouvementEspeces,
  comptesMouvementsEspeces,
  compteursMouvementsEspeces,
  corrigerMouvementEspeces,
  ErreurApi,
  extournerMouvementEspeces,
  ficheMouvementEspeces,
  forcerMouvementEspeces,
  formatImportEspeces,
  importerEspeces,
  listerMouvementsEspeces,
  lotsEspeces,
  messageErreur,
  optionsMouvementsEspeces,
  rejeterMouvementEspeces,
  saisirLotMouvementsEspeces,
  saisirMouvementEspeces,
  validerMouvementEspeces,
  type CategorieMouvement,
  type FicheMouvement,
  type OngletMouvements,
  type OperationEspeces,
  type OptionsSaisie,
  type Page,
  type SaisieMouvement,
  type SituationCompte,
  type StatutMouvement,
  type TypeSaisi,
} from '../../api';
import Documents from '../../components/Documents';
import { DialogueImport, FenetreLots } from '../../components/ImportFichier';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { ORDRES_VIREMENT } from '../../fonctionnalites';
import { aujourdhui, dateHeure, jour, montant, nombre } from '../../format';
import { libelleCourt, teinteRole } from '../../roles';
import { useSession } from '../../session';
import { EditionJournal, EditionSituation, RecuCaisse } from './EditionsEspeces';

const ONGLETS: { onglet: OngletMouvements; libelle: string }[] = [
  { onglet: 'EN_ATTENTE', libelle: 'À valider' },
  { onglet: 'REJETEE', libelle: 'Rejetés' },
  { onglet: 'VALIDEE', libelle: 'Validés' },
  { onglet: 'EXTOURNE', libelle: 'Extournes' },
  { onglet: 'ANNULEE', libelle: 'Annulés' },
];

const ROLES: Record<string, string> = { BACK_OFFICE: 'Back office', MIDDLE_OFFICE: 'Middle office', DIRECTION: 'Direction' };
const libelleRole = (code: string | null) => (code ? ROLES[code] ?? code : '—');

const BADGES: Record<StatutMouvement, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};
const LIBELLES: Record<StatutMouvement, string> = { EN_ATTENTE: 'À valider', REJETEE: 'Rejeté', VALIDEE: 'Validé', ANNULEE: 'Annulé' };

type Action = { genre: 'rejet' | 'annulation' | 'forcage' | 'extourne'; mouvement: OperationEspeces };

const PRELEVEMENT = 'PRE';
const FAMILLES: Record<string, string> = { FRAIS: 'Frais et commissions prélevés', REVENUS: 'Revenus versés au client' };
const niveaux = (n: number) => `${n} niveau${n > 1 ? 'x' : ''} de validation`;

/** Modes de règlement d'un type : des frais se prélèvent sur le compte ; le reste passe par la caisse ou une banque. */
const modesDuType = (modes: OptionsSaisie['modesReglement'], frais: boolean) =>
  modes.filter((m) => (frais ? m.code === PRELEVEMENT : m.code !== PRELEVEMENT));

/**
 * Banque d'un chèque ou d'un virement, choisie dans la liste des sociétés (Q-41). Une banque que la comptabilité n'a pas
 * encore reliée à un compte de trésorerie est grisée : l'écriture ne pourrait pas être passée.
 */
function ChampBanque({ banques, caisse, banque, choisir }: {
  banques: OptionsSaisie['banques'] | undefined;
  caisse: boolean;
  banque: number | null;
  choisir: (id: number | null) => void;
}) {
  const nom = (b: OptionsSaisie['banques'][number]) => b.sigle ?? b.libelle;
  const triees = useMemo(() => [...(banques ?? [])].sort((a, b) => nom(a).localeCompare(nom(b), 'fr')), [banques]);
  const choisie = banques?.find((b) => b.id === banque);
  const sansCompte = banques?.filter((b) => !b.compteGeneral).length ?? 0;
  return (
    <div className="field">
      <label>Banque {caisse ? '' : '*'}</label>
      <select className="input" value={caisse ? '' : banque ?? ''} disabled={caisse}
        onChange={(e) => choisir(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{caisse ? 'Caisse du siège' : '— Choisir —'}</option>
        {triees.map((b) => (
          <option key={b.id} value={b.id} disabled={!b.compteGeneral}>
            {nom(b)}{b.compteGeneral ? ` · ${b.compteGeneral}` : ' — sans compte comptable'}
          </option>
        ))}
      </select>
      {caisse && <span className="hint">Une espèce passe par la caisse du siège ; la banque se choisit pour un chèque ou un virement.</span>}
      {!caisse && choisie?.compteGeneral && <span className="hint">Écriture sur {choisie.compteGeneral} {choisie.libelleCompte}.</span>}
      {!caisse && !choisie && sansCompte > 0 && (
        <span className="hint">Une banque grisée attend son compte de trésorerie : la comptabilité le relie dans Paramètres SDB, onglet Banques.</span>
      )}
    </div>
  );
}

/** Libellé d'état d'une ligne : reprise, extourne validée, mouvement extourné. */
const etat = (m: OperationEspeces) =>
  m.repris ? 'Repris' : m.statut === 'VALIDEE' && m.extourneStatut === 'VALIDEE' ? 'Extourné' : LIBELLES[m.statut];

export default function MouvementsEspeces() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletMouvements;
  const categorie = (lire('categorie') || undefined) as CategorieMouvement | undefined;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [donnees, setDonnees] = useState<Page<OperationEspeces> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletMouvements, number> | null>(null);
  const [fiche, setFiche] = useState<FicheMouvement | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [edition, setEdition] = useState<{ fiche: FicheMouvement | null } | null>(null);
  const [lot, setLot] = useState(false);
  const [fenetre, setFenetre] = useState<'import' | 'lots' | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [editionOuverte, setEditionOuverte] = useState<'JOURNAL' | 'SITUATION' | null>(null);
  const [recu, setRecu] = useState<number | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const creer = peut('ESPECES.MOUVEMENTS.CREER');
  const valider = peut('ESPECES.MOUVEMENTS.VALIDER');
  const forcer = peut('ESPECES.MOUVEMENTS.FORCER');
  const extourner = peut('ESPECES.MOUVEMENTS.EXTOURNER');
  const seanceOuverte = Boolean(seance?.ouverte);
  const jourEdition = seance?.ouverte?.dateSeance ?? seance?.derniere?.dateSeance ?? aujourdhui();

  const charger = () => {
    listerMouvementsEspeces({ onglet, categorie, recherche: recherche || undefined, page }).then(setDonnees, (e) => setErreur(messageErreur(e)));
    compteursMouvementsEspeces().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, categorie, recherche, page]);

  const ouvrir = (id: number) => {
    setIdActif(id);
    const j = ++jeton.current;
    ficheMouvementEspeces(id).then(
      (f) => jeton.current === j && setFiche(f),
      (e) => jeton.current === j && setErreur(messageErreur(e)),
    );
  };
  useFicheDemandee(ouvrir);

  const apres = (message: string, id?: number) => {
    setInfo(message);
    setErreur(null);
    charger();
    if (id) ouvrir(id);
  };

  const validerFiche = async () => {
    if (!fiche) return;
    setOccupe(true);
    try {
      const r = await validerMouvementEspeces(fiche.mouvement.id);
      apres(
        r.statut === 'VALIDEE'
          ? `${r.numero} validé : mouvement passé sur le compte${r.piece ? `, pièce comptable ${r.piece}` : ''}.`
          : `${r.numero} : niveau ${r.niveau} validé, en attente du niveau suivant.`,
        r.id,
      );
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim() });
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Mouvements espèces</h1>
          <div className="muted">
            Apports, retraits et autres mouvements sur les comptes espèces des clients · saisie au back office, validation
            par une autre personne selon les règles de validation, mouvement et écriture comptable à la dernière validation.
          </div>
        </div>
        <div className="actions-especes">
          {creer && (
            <div className="row">
              <button className="btn violet" disabled={!seanceOuverte} onClick={() => setFenetre('import')}>
                <FileUp /> Importer un fichier
              </button>
              <button className="btn violet" disabled={!seanceOuverte} onClick={() => setLot(true)}>
                <ListPlus /> Autres mouvements
              </button>
              <button className="btn primary" disabled={!seanceOuverte} onClick={() => setEdition({ fiche: null })}>
                <Plus /> Apport ou retrait
              </button>
            </div>
          )}
          <div className="liens-edition">
            <button type="button" onClick={() => setEditionOuverte('JOURNAL')}><Printer /> Journal des mouvements</button>
            <button type="button" onClick={() => setEditionOuverte('SITUATION')}><Printer /> Situation des versements et retraits</button>
            {creer && <button type="button" onClick={() => setFenetre('lots')}><History /> Fichiers importés</button>}
          </div>
        </div>
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune saisie ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS.map((o) => (
              <button key={o.onglet} className={`tab ${onglet === o.onglet ? 'on' : ''}`} onClick={() => modifier({ onglet: o.onglet, page: 1 })}>
                {o.libelle} <span className="count">{compteurs ? nombre(compteurs[o.onglet]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head row-between filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Numéro, compte, client, libellé, pièce…" />
            </form>
            <div className="seg">
              <button className={!categorie ? 'on' : ''} onClick={() => modifier({ categorie: '', page: 1 })}>Tous</button>
              <button className={categorie === 'APL' ? 'on' : ''} onClick={() => modifier({ categorie: 'APL', page: 1 })}>Apports</button>
              <button className={categorie === 'RTL' ? 'on' : ''} onClick={() => modifier({ categorie: 'RTL', page: 1 })}>Retraits</button>
              <button className={categorie === 'AUTRES' ? 'on' : ''} onClick={() => modifier({ categorie: 'AUTRES', page: 1 })}>Autres</button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Numéro</th><th>Date</th><th>Compte</th><th>Libellé · règlement</th>
                  <th className="num">Montant</th>
                  <th>{onglet === 'EN_ATTENTE' ? 'Attend' : 'État'}</th>
                </tr>
              </thead>
              <tbody>
                {donnees?.lignes.map((m) => (
                  <tr key={m.id} className={`click ${idActif === m.id ? 'selected' : ''}`} onClick={() => ouvrir(m.id)}>
                    <td>
                      <div className="cell-title mono">{m.numero}</div>
                      {m.numeroPiece && <div className="xs faint">Pièce {m.numeroPiece}</div>}
                    </td>
                    <td className="small">
                      {jour(m.dateOperation)}
                      {m.dateValeur !== m.dateOperation && <div className="xs faint">valeur {jour(m.dateValeur)}</div>}
                    </td>
                    <td>
                      <div className="mono small">{m.compte}</div>
                      <div className="xs muted ellipse">{m.client ?? '—'}</div>
                    </td>
                    <td className="small">
                      {m.type !== 'APL' && m.type !== 'RTL' && !m.extourne && <div className="xs faint ellipse">{m.typeLibelle}</div>}
                      <div className="ellipse">{m.libelle ?? '—'}</div>
                      <div className="xs faint">{[m.modeReglementLibelle ?? m.modeReglement, m.banque].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className={`num bold nowrap ${m.sens === 'DEBIT' ? 'debit' : 'credit'}`}>
                      {m.sens === 'DEBIT' ? '−' : '+'} {nombre(m.montant)}
                    </td>
                    <td>
                      {m.statut === 'EN_ATTENTE' ? (
                        <div className="niveau-attendu">
                          <span className={`role-chip ${teinteRole(m.roleAttendu ?? '')}`}>{libelleRole(m.roleAttendu)}</span>
                          <span className="xs faint">{m.niveauxValides}/{m.niveaux}</span>
                        </div>
                      ) : (
                        <span className={m.extourneStatut === 'VALIDEE' ? 'badge b-grey' : BADGES[m.statut]}>{etat(m)}</span>
                      )}
                      {m.force && <span className="badge b-red xs" title="Forcé (RGM-004)">Forcé</span>}
                      {m.extourneDe && <div className="xs faint mono">de {m.extourneDe}</div>}
                      {m.extournePar && m.extourneStatut !== 'VALIDEE' && <div className="xs faint">extourne en cours</div>}
                    </td>
                  </tr>
                ))}
                {donnees?.lignes.length === 0 && (
                  <tr><td colSpan={6} className="vide-cell muted">Aucun mouvement dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {donnees && <Pagination page={page} suivante={donnees.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <Detail
          fiche={fiche && fiche.mouvement.id === idActif ? fiche : null}
          chargement={idActif != null && fiche?.mouvement.id !== idActif}
          login={moi?.login ?? ''}
          droits={{ creer, valider, forcer, extourner }}
          seanceOuverte={seanceOuverte}
          occupe={occupe}
          ouvrir={ouvrir}
          valider={validerFiche}
          corriger={(f) => setEdition({ fiche: f })}
          agir={(genre, m) => setAction({ genre, mouvement: m })}
          recu={setRecu}
        />
      </div>

      {editionOuverte === 'JOURNAL' && <EditionJournal jourDefaut={jourEdition} fermer={() => setEditionOuverte(null)} />}
      {editionOuverte === 'SITUATION' && <EditionSituation jourDefaut={jourEdition} fermer={() => setEditionOuverte(null)} />}
      {recu != null && (
        <RecuCaisse
          id={recu}
          fermer={() => {
            setRecu(null);
            if (idActif) ouvrir(idActif);
          }}
        />
      )}

      {edition && (
        <Edition
          fiche={edition.fiche}
          forcer={forcer}
          fermer={() => setEdition(null)}
          enregistre={(r) => {
            setEdition(null);
            modifier({ onglet: 'EN_ATTENTE' });
            apres(`${r.numero} enregistré : ${niveaux(r.niveaux)} à franchir.`, r.id);
          }}
        />
      )}
      {fenetre === 'lots' && (
        <FenetreLots titre="Fichiers de mouvements importés" charger={lotsEspeces} vide="Aucun fichier de mouvements importé." fermer={() => setFenetre(null)} />
      )}
      {fenetre === 'import' && (
        <DialogueImport
          titre="Importer des mouvements d’espèces"
          description="Apports et retraits du fichier (FLX-017), saisis comme au guichet : chacun suit son circuit de validation, le mouvement et l’écriture n’étant passés qu’à la dernière validation. Les contrôles de la saisie s’appliquent ligne à ligne."
          format={formatImportEspeces}
          descriptions={{
            compte: 'Numéro du compte titres du client', nomClient: 'Nom du client, pour mémoire (facultatif)',
            typeMouvement: 'APL (apport), RTL (retrait) ou code d’un autre type de mouvement', montant: 'Montant en FCFA',
            modeReglement: 'Code de la liste des modes de règlement (ESP…)', dateOperation: 'Date de valeur (à défaut, la séance ouverte)',
            numeroPiece: 'Numéro de pièce : une pièce déjà enregistrée sur le compte est écartée comme doublon',
            libelle: 'Libellé du mouvement', banque: 'Sigle ou nom de la banque (chèque, virement)', numeroCheque: 'Numéro du chèque',
            origineFonds: 'Code de la liste des origines des fonds (obligatoire au-delà du seuil LBC/FT)',
          }}
          exemple={{
            compte: '0101000123', nomClient: 'MBARGA Jean', typeMouvement: 'APL', montant: '150000', modeReglement: 'ESP',
            dateOperation: '2026-12-03', numeroPiece: 'REC-88412', libelle: 'Versement espèces', banque: '', numeroCheque: '', origineFonds: '',
          }}
          importer={importerEspeces}
          importe={(b) => {
            setInfo(`Lot ${b.reference} : ${b.acceptees} mouvement(s) saisi(s), en attente de validation.`);
            modifier({ onglet: 'EN_ATTENTE', page: 1 });
          }}
          fermer={() => setFenetre(null)}
        />
      )}
      {lot && (
        <Lot
          forcer={forcer}
          fermer={() => setLot(false)}
          enregistre={(r) => {
            setLot(false);
            modifier({ onglet: 'EN_ATTENTE', categorie: 'AUTRES', page: 1 });
            const [premier] = r.mouvements;
            const derniers = r.mouvements.length > 1 ? ` à ${r.mouvements[r.mouvements.length - 1]!.numero}` : '';
            apres(`${r.mouvements.length} mouvement${r.mouvements.length > 1 ? 's' : ''} enregistré${r.mouvements.length > 1 ? 's' : ''} (${premier!.numero}${derniers}), soumis à validation.`, premier!.id);
          }}
        />
      )}
      {action && (
        <Motif
          action={action}
          forcer={forcer}
          fermer={() => setAction(null)}
          fait={(message, id) => {
            setAction(null);
            if (action.genre === 'extourne') modifier({ onglet: 'EN_ATTENTE' });
            apres(message, id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Detail(props: {
  fiche: FicheMouvement | null;
  chargement: boolean;
  login: string;
  droits: { creer: boolean; valider: boolean; forcer: boolean; extourner: boolean };
  seanceOuverte: boolean;
  occupe: boolean;
  ouvrir: (id: number) => void;
  valider: () => void;
  corriger: (f: FicheMouvement) => void;
  agir: (genre: Action['genre'], m: OperationEspeces) => void;
  recu: (id: number) => void;
}) {
  const { fiche, droits, seanceOuverte, occupe } = props;
  if (!fiche) {
    return (
      <div className="card">
        <div className="card-body muted">{props.chargement ? 'Chargement…' : 'Sélectionnez un mouvement pour voir son circuit de validation et son écriture.'}</div>
      </div>
    );
  }
  const m = fiche.mouvement;
  const auteur = m.saisiPar === props.login;
  const enCours = (m.statut === 'EN_ATTENTE' || m.statut === 'REJETEE') && !fiche.ordreVirement;
  const entame = fiche.etapes.some((e) => e.statut === 'VALIDEE');
  const corrigeable = droits.creer && auteur && !m.extourne && (m.statut === 'REJETEE' || (m.statut === 'EN_ATTENTE' && !entame));
  const extournable = droits.extourner && m.statut === 'VALIDEE' && !m.extourne && !m.extournePar;
  const rejet = fiche.etapes.find((e) => e.statut === 'REJETEE');

  return (
    <div className="card detail-mouvement">
      <div className={`mouvement-entete ${m.sens === 'CREDIT' ? 'apport' : 'retrait'}`}>
        <div className="row-between">
          <span className="type">
            {m.extourne ? <Repeat2 /> : m.sens === 'CREDIT' ? <ArrowDownLeft /> : <ArrowUpRight />}{' '}
            {m.extourne ? `Extourne${m.typeOrigineLibelle ? ` · ${m.typeOrigineLibelle}` : ''}` : m.typeLibelle}
          </span>
          <span className={BADGES[m.statut]}>{m.repris ? 'Repris d’Atlantis' : etat(m)}</span>
        </div>
        <div className="montant-principal">{m.sens === 'DEBIT' ? '−' : '+'} {montant(m.montant)}</div>
        <div className="small">
          <span className="mono">{m.numero}</span> · opération du {jour(m.dateOperation)}, valeur {jour(m.dateValeur)}
        </div>
      </div>

      <div className="card-body stack">
        <div>
          <Link to={`/comptes/${fiche.compte.idCompteTitre}`} className="mono bold">{fiche.compte.numero}</Link>
          <span className="titre-secondaire"> · {fiche.compte.client ?? fiche.compte.intitule}</span>
          <div className="soldes-compte">
            <div><span>Solde</span><strong>{montant(fiche.compte.solde)}</strong></div>
            <div><span>Réservé</span><strong>{montant(fiche.compte.bloque)}</strong></div>
            <div><span>Disponible</span><strong>{montant(fiche.compte.disponible)}</strong></div>
          </div>
        </div>

        <dl className="kv compact">
          <dt>Libellé</dt><dd>{m.libelle ?? '—'}</dd>
          <dt>Règlement</dt><dd>{m.modeReglementLibelle ?? m.modeReglement ?? '—'}{fiche.reglement.numeroCheque ? ` n° ${fiche.reglement.numeroCheque}` : ''}</dd>
          <dt>Banque</dt>
          <dd>{m.banque ?? (m.modeReglement === 'ESP' ? 'Caisse du siège' : m.modeReglement === PRELEVEMENT ? 'Aucune : prélevé sur le compte' : '—')}</dd>
          {m.origineFonds && (<><dt>Origine des fonds</dt><dd>{m.origineFondsLibelle ?? m.origineFonds}</dd></>)}
          {m.numeroPiece && (<><dt>N° pièce</dt><dd>{m.numeroPiece}</dd></>)}
          <dt>Saisi par</dt><dd>{m.saisiPar}</dd>
        </dl>

        {m.extourneDe && m.idExtourneDe && (
          <div className="banner info small">
            <Repeat2 /> Extourne de{' '}
            <button type="button" className="lien mono" onClick={() => props.ouvrir(m.idExtourneDe!)}>{m.extourneDe}</button>
            {m.statut === 'VALIDEE' ? ' : le mouvement et sa pièce sont contre-passés.' : ' : le compte n’est mouvementé qu’à la dernière validation.'}
          </div>
        )}
        {m.extournePar && m.idExtournePar && (
          <div className={`banner small ${m.extourneStatut === 'VALIDEE' ? 'info' : 'warn'}`}>
            <Repeat2 /> {m.extourneStatut === 'VALIDEE' ? 'Extourné par' : 'Extourne en cours :'}{' '}
            <button type="button" className="lien mono" onClick={() => props.ouvrir(m.idExtournePar!)}>{m.extournePar}</button>
          </div>
        )}
        {fiche.forcage && (
          <div className="banner danger small"><ShieldAlert /> Forcé : {fiche.forcage.motif}</div>
        )}
        {fiche.ordreVirement && (
          <div className="banner info small">
            Réglé par l’ordre de virement{' '}
            {ORDRES_VIREMENT
              ? <Link to={`/operations/ordres-virement?ordre=${fiche.ordreVirement.id}`} className="mono">{fiche.ordreVirement.numero}</Link>
              : <span className="mono">{fiche.ordreVirement.numero}</span>}
            {m.statut === 'EN_ATTENTE' || m.statut === 'REJETEE' ? ' : il se valide, se rejette ou s’annule avec l’ordre.' : '.'}
          </div>
        )}
        {m.statut === 'REJETEE' && rejet && (
          <div className="banner warn small">
            Rejeté au niveau {rejet.niveau} par {rejet.login} : {rejet.motif}
            {auteur ? ' — corrigez puis soumettez à nouveau, ou annulez.' : ''}
          </div>
        )}

        {fiche.etapes.length > 0 && (
          <div>
            <div className="section-titre">Circuit de validation</div>
            <ol className="circuit">
              {fiche.etapes.filter((e) => e.statut !== 'SANS_OBJET').map((e) => (
                <li key={e.niveau} className={`etape ${e.statut.toLowerCase()}`}>
                  <span className="pastille">{e.statut === 'VALIDEE' ? <CheckCircle /> : e.niveau}</span>
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <span className={`role-chip ${teinteRole(e.role ?? '')}`}>
                        {e.roleLibelle ? libelleCourt(e.roleLibelle) : e.role ? libelleRole(e.role) : 'Validation Atlantis'}
                      </span>
                      <span className="xs faint">niveau {e.niveau}</span>
                    </div>
                    <div className="xs muted">
                      {e.statut === 'VALIDEE' && `Validé par ${e.login} · ${dateHeure(e.le)}`}
                      {e.statut === 'REJETEE' && `Rejeté par ${e.login} · ${dateHeure(e.le)}`}
                      {e.statut === 'EN_ATTENTE' && 'En attente'}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <Documents typeEntite="OPERATION" idEntite={m.id} titre="Pièces justificatives" carte={false} />

        {m.statut === 'EN_ATTENTE' && droits.valider && (
          fiche.validation.possible ? (
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={occupe || !seanceOuverte} onClick={props.valider}>
                <CheckCircle /> {fiche.etapes.length > 1 ? `Valider le niveau ${fiche.validation.possible.niveau}` : 'Valider'}
              </button>
              <button className="btn danger" disabled={occupe || !seanceOuverte} onClick={() => props.agir('rejet', m)}>
                <Undo2 /> Rejeter
              </button>
            </div>
          ) : (
            fiche.validation.refus && <div className="small muted">{fiche.validation.refus}</div>
          )
        )}

        {enCours && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {corrigeable && (
              <button className="btn warning" disabled={!seanceOuverte} onClick={() => props.corriger(fiche)}><PencilLine /> Corriger</button>
            )}
            {m.statut === 'EN_ATTENTE' && m.sens === 'DEBIT' && !m.force && droits.forcer && !auteur && (
              <button className="btn warning" disabled={!seanceOuverte} onClick={() => props.agir('forcage', m)}><ShieldAlert /> Forcer</button>
            )}
            {droits.creer && (
              <button className="btn danger" disabled={!seanceOuverte} onClick={() => props.agir('annulation', m)}><Ban /> Annuler</button>
            )}
          </div>
        )}
        {extournable && (
          <div className="row">
            <button className="btn warning" disabled={!seanceOuverte} onClick={() => props.agir('extourne', m)}>
              <Repeat2 /> Extourner
            </button>
            <span className="xs muted">Contre-passe le mouvement et sa pièce, après validation.</span>
          </div>
        )}
        {m.statut === 'VALIDEE' && (
          <div className="liens-edition">
            <button type="button" onClick={() => props.recu(m.id)}>
              <Printer /> {m.modeReglement === 'ESP' ? 'Reçu de caisse' : m.sens === 'CREDIT' ? 'Avis de crédit' : 'Avis de débit'}
            </button>
          </div>
        )}

        {fiche.piece && (
          <div>
            <div className="section-titre">Écriture comptable</div>
            <div className="xs faint mono piece-ref">{fiche.piece.numero} · journal {fiche.piece.journal}</div>
            <table className="tbl dense piece">
              <thead><tr><th>Compte</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
              <tbody>
                {fiche.piece.lignes.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <span className="mono">{l.compte}</span> <span className="xs muted">{l.compteLibelle}</span>
                      {l.tiers && <div className="xs faint">{l.tiers}</div>}
                    </td>
                    <td className="num">{l.debit ? nombre(l.debit) : ''}</td>
                    <td className="num">{l.credit ? nombre(l.credit) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {m.statut === 'VALIDEE' && m.repris && (
          <div className="xs muted">Mouvement repris d’Atlantis : Atlantis ne produisait pas d’écriture. Son extourne suit le schéma comptable de son type, inversé.</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Edition(props: {
  fiche: FicheMouvement | null;
  forcer: boolean;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string; niveaux: number }) => void;
}) {
  const origine = props.fiche;
  const [options, setOptions] = useState<OptionsSaisie | null>(null);
  const [type, setType] = useState(origine?.mouvement.type ?? 'APL');
  const [compte, setCompte] = useState<SituationCompte | null>(origine?.compte ?? null);
  const [rechercheCompte, setRechercheCompte] = useState('');
  const [comptes, setComptes] = useState<SituationCompte[]>([]);
  const [montantSaisi, setMontantSaisi] = useState(origine ? String(origine.mouvement.montant) : '');
  const [mode, setMode] = useState(origine?.reglement.modeReglement ?? 'ESP');
  const [banque, setBanque] = useState<number | null>(origine?.reglement.idBanque ?? null);
  const [cheque, setCheque] = useState(origine?.reglement.numeroCheque ?? '');
  const [origineFonds, setOrigineFonds] = useState(origine?.reglement.origineFonds ?? '');
  const [piece, setPiece] = useState(origine?.mouvement.numeroPiece ?? '');
  const [libelle, setLibelle] = useState(origine?.mouvement.libelle ?? '');
  const [dateValeur, setDateValeur] = useState(origine?.mouvement.dateValeur ?? '');
  const [forcage, setForcage] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [erreurMontant, setErreurMontant] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    optionsMouvementsEspeces().then((o) => {
      setOptions(o);
      if (!origine && o.seance) setDateValeur(o.seance.dateSeance);
    }, (e) => setErreur(messageErreur(e)));
  }, [origine]);

  useEffect(() => {
    if (origine) return;
    const t = setTimeout(() => comptesMouvementsEspeces(rechercheCompte.trim()).then(setComptes, () => undefined), 200);
    return () => clearTimeout(t);
  }, [rechercheCompte, origine]);

  const valeur = Number(montantSaisi.replace(/\s/g, '').replace(',', '.')) || 0;
  const apportRetrait = type === 'APL' || type === 'RTL';
  const infoType = options?.types.find((t) => t.code === type);
  const credit = (infoType?.sens ?? origine?.mouvement.sens ?? (type === 'APL' ? 'CREDIT' : 'DEBIT')) === 'CREDIT';
  const frais = (infoType?.famille ?? origine?.mouvement.famille) === 'FRAIS';
  // À la correction d'un débit, le montant déjà réservé revient au disponible.
  const reserveActuelle = origine && origine.mouvement.sens === 'DEBIT' && origine.mouvement.statut === 'EN_ATTENTE' ? origine.mouvement.montant : 0;
  const projection = useMemo(() => {
    if (!compte) return null;
    const signe = credit ? 1 : -1;
    const disponible = compte.disponible + reserveActuelle;
    const provision = compte.provision + reserveActuelle;
    return {
      soldeApres: compte.solde + signe * valeur,
      disponibleApres: disponible + signe * valeur,
      depasse: !credit && valeur > provision,
      disponible,
    };
  }, [compte, credit, valeur, reserveActuelle]);

  const seuil = options?.seuilOrigineFonds ?? null;
  const origineObligatoire = type === 'APL' && seuil != null && valeur >= seuil;
  const banqueObligatoire = !frais && mode !== 'ESP';
  const libelleMouvement = type === 'APL' ? 'Apport' : type === 'RTL' ? 'Retrait' : infoType?.libelle ?? origine?.mouvement.typeLibelle;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    if (!compte) return;
    setErreur(null);
    setErreurMontant(null);
    const s: SaisieMouvement = {
      type, idCompteTitre: compte.idCompteTitre, montant: valeur, modeReglement: mode,
      numeroCheque: mode === 'CHQ' ? cheque.trim() || null : null, idBanque: mode === 'ESP' ? null : banque,
      origineFonds: origineFonds || null, numeroPiece: piece.trim() || null, libelle: libelle.trim(), dateValeur,
    };
    setEnvoi(true);
    try {
      const r = origine
        ? await corrigerMouvementEspeces(origine.mouvement.id, s)
        : await saisirMouvementEspeces(s, projection?.depasse && forcage.trim() ? forcage.trim() : null);
      props.enregistre(r);
    } catch (err) {
      if (err instanceof ErreurApi && err.code === 'PROVISION_INSUFFISANTE') setErreurMontant(err.message);
      else setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const pret = compte && valeur > 0 && libelle.trim().length >= 3 && dateValeur && (!banqueObligatoire || banque != null)
    && (mode !== 'CHQ' || cheque.trim()) && (!origineObligatoire || origineFonds)
    && (!projection?.depasse || (props.forcer && forcage.trim().length >= 10));

  return (
    <div className="overlay center">
      <form className="modal wide saisie-mouvement" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{origine ? `Corriger ${origine.mouvement.numero}` : 'Nouveau mouvement espèces'}</h3>
          <div className="muted">
            {options?.seance ? `Séance du ${jour(options.seance.dateSeance)} · ` : ''}
            Le compte n’est mouvementé qu’à la dernière validation.
          </div>
        </div>
        <div className="modal-body saisie-grille">
          <div className="stack">
            {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
            {apportRetrait ? (
              <div className="seg type-mouvement">
                <button type="button" className={type === 'APL' ? 'on' : ''} disabled={Boolean(origine)} onClick={() => setType('APL')}>
                  <ArrowDownLeft /> Apport de liquidités
                </button>
                <button type="button" className={type === 'RTL' ? 'on' : ''} disabled={Boolean(origine)} onClick={() => setType('RTL')}>
                  <ArrowUpRight /> Retrait
                </button>
              </div>
            ) : (
              <div className="type-fixe">
                {credit ? <ArrowDownLeft /> : <ArrowUpRight />} <strong>{libelleMouvement}</strong>
                <span className="xs muted">{credit ? 'crédit au compte' : 'débit du compte'}</span>
              </div>
            )}

            <div className="field">
              <label>Compte *</label>
              {compte ? (
                <div className="compte-choisi">
                  <div>
                    <span className="mono bold">{compte.numero}</span>
                    <div className="small muted">{compte.client ?? compte.intitule}</div>
                  </div>
                  {!origine && <button type="button" className="btn sm warning" onClick={() => setCompte(null)}>Changer</button>}
                </div>
              ) : (
                <div className="choix-compte">
                  <div className="search">
                    <Search />
                    <input autoFocus value={rechercheCompte} onChange={(e) => setRechercheCompte(e.target.value)} placeholder="Numéro de compte ou nom du client" />
                  </div>
                  <ul>
                    {comptes.map((c) => (
                      <li key={c.idCompteTitre}>
                        <button type="button" onClick={() => setCompte(c)}>
                          <span className="mono">{c.numero}</span>
                          <span className="ellipse">{c.client ?? c.intitule}</span>
                          <span className="num small muted">{montant(c.disponible)}</span>
                        </button>
                      </li>
                    ))}
                    {!comptes.length && <li className="small muted vide">Aucun compte ouvert ne correspond.</li>}
                  </ul>
                </div>
              )}
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Montant (FCFA) *</label>
                <input className={`input num ${erreurMontant || projection?.depasse ? 'invalide' : ''}`} inputMode="decimal" value={montantSaisi}
                  onChange={(e) => { setMontantSaisi(e.target.value); setErreurMontant(null); }} />
                {(erreurMontant || projection?.depasse) && (
                  <span className="hint erreur">{erreurMontant ?? `Dépasse le disponible du compte (${montant(compte?.provision ?? 0)}, ACC-002).`}</span>
                )}
              </div>
              <div className="field">
                <label>Date de valeur *</label>
                <input className="input" type="date" value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
              </div>
              <div className="field">
                <label>Mode de règlement *</label>
                <select className="input" value={mode} disabled={frais} onChange={(e) => { setMode(e.target.value); if (e.target.value === 'ESP') setBanque(null); }}>
                  {options && modesDuType(options.modesReglement, frais).map((o) => <option key={o.code} value={o.code}>{o.libelle}</option>)}
                </select>
              </div>
              {!frais && <ChampBanque banques={options?.banques} caisse={mode === 'ESP'} banque={banque} choisir={setBanque} />}
              {mode === 'CHQ' && (
                <div className="field">
                  <label>N° de chèque *</label>
                  <input className="input" value={cheque} onChange={(e) => setCheque(e.target.value)} />
                </div>
              )}
              <div className="field">
                <label>N° de pièce</label>
                <input className="input" value={piece} onChange={(e) => setPiece(e.target.value)} />
              </div>
              {type === 'APL' && (
                <div className="field">
                  <label>Origine des fonds {origineObligatoire ? '*' : ''}</label>
                  <select className="input" value={origineFonds} onChange={(e) => setOrigineFonds(e.target.value)}>
                    <option value="">— Non précisée —</option>
                    {options?.originesFonds.map((o) => <option key={o.code} value={o.code}>{o.libelle}</option>)}
                  </select>
                  {origineObligatoire && <span className="hint">Obligatoire à partir de {montant(seuil!)} (RGM-031).</span>}
                </div>
              )}
              <div className="field span-2">
                <label>Libellé *</label>
                <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)}
                  placeholder={type === 'APL' ? 'Apport en espèces de M. …' : 'Retrait par virement au profit de …'} />
              </div>
              {!origine && projection?.depasse && props.forcer && (
                <div className="field span-2">
                  <label>Motif du forçage (RGM-004) *</label>
                  <input className="input" value={forcage} onChange={(e) => setForcage(e.target.value)}
                    placeholder="Accord de la direction, référence…" />
                  <span className="hint">Le débit dépasse le disponible : il ne passe que forcé, motif journalisé.</span>
                </div>
              )}
            </div>
          </div>

          <aside className={`projection ${credit ? 'apport' : 'retrait'}`}>
            <div className="projection-titre"><Coins /> Situation du compte</div>
            {compte && projection ? (
              <>
                <div className="ligne"><span>Solde</span><strong>{montant(compte.solde)}</strong></div>
                <div className="ligne"><span>Disponible</span><strong>{montant(projection.disponible)}</strong></div>
                <div className="ligne mouvement"><span>{libelleMouvement}</span><strong>{credit ? '+' : '−'} {montant(valeur)}</strong></div>
                <div className="separateur" />
                <div className={`ligne apres ${projection.soldeApres < 0 ? 'negatif' : ''}`}><span>Solde après</span><strong>{montant(projection.soldeApres)}</strong></div>
                <div className={`ligne apres ${projection.disponibleApres < 0 ? 'negatif' : ''}`}><span>Disponible après</span><strong>{montant(projection.disponibleApres)}</strong></div>
                {compte.decouvertAutorise && <div className="xs muted">Découvert autorisé : {montant(compte.montantDecouvert)}</div>}
                {compte.bloque > 0 && <div className="xs muted">Dont réservé (débits à valider, blocages) : {montant(compte.bloque)}</div>}
              </>
            ) : (
              <div className="small muted">Choisissez un compte : le solde et le disponible après l’opération s’affichent ici (EXF-142).</div>
            )}
          </aside>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button className="btn primary" disabled={!pret || envoi}>
            {origine ? 'Soumettre à nouveau' : 'Enregistrer et soumettre'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

interface LigneLot { cle: number; compte: SituationCompte; montant: number }

/** Autres mouvements (EXF-140) : un type, des lignes de comptes ; chaque ligne devient un mouvement à valider. */
function Lot(props: {
  forcer: boolean;
  fermer: () => void;
  enregistre: (r: { mouvements: { id: number; numero: string }[] }) => void;
}) {
  const [options, setOptions] = useState<OptionsSaisie | null>(null);
  const [type, setType] = useState('');
  const [dateValeur, setDateValeur] = useState('');
  const [libelle, setLibelle] = useState('');
  const [piece, setPiece] = useState('');
  const [mode, setMode] = useState('ESP');
  const [banque, setBanque] = useState<number | null>(null);
  const [lignes, setLignes] = useState<LigneLot[]>([]);
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [rechercheCompte, setRechercheCompte] = useState('');
  const [comptes, setComptes] = useState<SituationCompte[]>([]);
  const [montantSaisi, setMontantSaisi] = useState('');
  const [forcage, setForcage] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const cle = useRef(0);

  useEffect(() => {
    optionsMouvementsEspeces().then((o) => {
      setOptions(o);
      if (o.seance) setDateValeur(o.seance.dateSeance);
    }, (e) => setErreur(messageErreur(e)));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => comptesMouvementsEspeces(rechercheCompte.trim()).then(setComptes, () => undefined), 200);
    return () => clearTimeout(t);
  }, [rechercheCompte]);

  const types = useMemo(() => options?.types.filter((t) => t.code !== 'APL' && t.code !== 'RTL') ?? [], [options]);
  const familles = useMemo(() => {
    const parFamille = new Map<string, TypeSaisi[]>();
    for (const t of types) parFamille.set(t.famille, [...(parFamille.get(t.famille) ?? []), t]);
    return [...parFamille.entries()];
  }, [types]);
  const choisi = types.find((t) => t.code === type);
  const frais = choisi?.famille === 'FRAIS';
  const debit = choisi?.sens === 'DEBIT';
  const sansSchema = (t: TypeSaisi) => t.genereEcriture && !t.schema;

  const choisirType = (code: string) => {
    setType(code);
    setMode(types.find((t) => t.code === code)?.famille === 'FRAIS' ? PRELEVEMENT : 'ESP');
    setBanque(null);
  };

  // Les lignes d'un même compte se cumulent : chaque débit réserve son montant avant la ligne suivante.
  const calcul = useMemo(() => {
    const cumul = new Map<number, number>();
    return lignes.map((l) => {
      const total = (cumul.get(l.compte.idCompteTitre) ?? 0) + l.montant;
      cumul.set(l.compte.idCompteTitre, total);
      return { ...l, disponibleApres: l.compte.disponible + (debit ? -total : total), depasse: debit && total > l.compte.provision };
    });
  }, [lignes, debit]);
  const depassements = calcul.filter((l) => l.depasse).length;
  const total = lignes.reduce((s, l) => s + l.montant, 0);

  const valeur = Number(montantSaisi.replace(/\s/g, '').replace(',', '.')) || 0;
  const ajouter = (e: FormEvent) => {
    e.preventDefault();
    if (!compte || valeur <= 0) return;
    setLignes((ls) => [...ls, { cle: ++cle.current, compte, montant: valeur }]);
    setCompte(null);
    setMontantSaisi('');
    setRechercheCompte('');
  };

  const soumettre = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await saisirLotMouvementsEspeces(
        lignes.map((l) => ({
          type, idCompteTitre: l.compte.idCompteTitre, montant: l.montant, modeReglement: mode, numeroCheque: null,
          idBanque: frais || mode === 'ESP' ? null : banque, origineFonds: null, numeroPiece: piece.trim() || null,
          libelle: libelle.trim(), dateValeur,
        })),
        depassements && forcage.trim() ? forcage.trim() : null,
      );
      props.enregistre(r);
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const banqueObligatoire = !frais && mode !== 'ESP';
  const pret = choisi && !sansSchema(choisi) && lignes.length > 0 && libelle.trim().length >= 3 && dateValeur
    && (!banqueObligatoire || banque != null) && (!depassements || (props.forcer && forcage.trim().length >= 10));

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Autres mouvements</h3>
          <div className="muted">
            {options?.seance ? `Séance du ${jour(options.seance.dateSeance)} · ` : ''}
            Frais prélevés ou revenus versés, sur un ou plusieurs comptes. Chaque ligne devient un mouvement soumis à validation.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid">
            <div className="field span-2">
              <label>Type de mouvement *</label>
              <select className="input" value={type} onChange={(e) => choisirType(e.target.value)} disabled={lignes.length > 0}>
                <option value="">— Choisir —</option>
                {familles.map(([famille, ts]) => (
                  <optgroup key={famille} label={FAMILLES[famille] ?? famille}>
                    {ts.map((t) => (
                      <option key={t.code} value={t.code} disabled={sansSchema(t)}>
                        {t.libelle} · {t.sens === 'DEBIT' ? 'débit' : 'crédit'}{sansSchema(t) ? ' — schéma comptable à définir' : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {lignes.length > 0 && <span className="hint">Retirez les lignes pour changer de type.</span>}
              {!lignes.length && types.some(sansSchema) && (
                <span className="hint">Un type grisé n’a pas encore de schéma comptable : la comptabilité le définit avant toute saisie (RGM-075).</span>
              )}
            </div>
            <div className="field">
              <label>Date de valeur *</label>
              <input className="input" type="date" value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
            </div>
            <div className="field">
              <label>N° de pièce</label>
              <input className="input" value={piece} onChange={(e) => setPiece(e.target.value)} placeholder="Facture, avis…" />
            </div>
            {choisi && !frais && (
              <>
                <div className="field">
                  <label>Mode de règlement *</label>
                  <select className="input" value={mode} onChange={(e) => { setMode(e.target.value); if (e.target.value === 'ESP') setBanque(null); }}>
                    {options && modesDuType(options.modesReglement, false).filter((m) => m.code !== 'CHQ')
                      .map((o) => <option key={o.code} value={o.code}>{o.libelle}</option>)}
                  </select>
                </div>
                <ChampBanque banques={options?.banques} caisse={mode === 'ESP'} banque={banque} choisir={setBanque} />
              </>
            )}
            <div className="field span-2">
              <label>Libellé *</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)}
                placeholder={frais ? 'Droits de garde 2026' : 'Coupon 2026 de …'} />
              {frais && <span className="hint">Prélevé sur le compte du client : ni caisse ni banque.</span>}
            </div>
          </div>

          <div>
            <div className="section-titre">Comptes</div>
            <form className="ligne-lot" onSubmit={ajouter}>
              {compte ? (
                <div className="compte-choisi">
                  <div>
                    <span className="mono bold">{compte.numero}</span>
                    <div className="small muted">{compte.client ?? compte.intitule} · disponible {montant(compte.disponible)}</div>
                  </div>
                  <button type="button" className="btn sm warning" onClick={() => setCompte(null)}>Changer</button>
                </div>
              ) : (
                <div className="choix-compte">
                  <div className="search">
                    <Search />
                    <input value={rechercheCompte} onChange={(e) => setRechercheCompte(e.target.value)} placeholder="Numéro de compte ou nom du client" />
                  </div>
                  {rechercheCompte.trim() && (
                    <ul>
                      {comptes.map((c) => (
                        <li key={c.idCompteTitre}>
                          <button type="button" onClick={() => setCompte(c)}>
                            <span className="mono">{c.numero}</span>
                            <span className="ellipse">{c.client ?? c.intitule}</span>
                            <span className="num small muted">{montant(c.disponible)}</span>
                          </button>
                        </li>
                      ))}
                      {!comptes.length && <li className="small muted vide">Aucun compte ouvert ne correspond.</li>}
                    </ul>
                  )}
                </div>
              )}
              <input className="input num" inputMode="decimal" placeholder="Montant (FCFA)" value={montantSaisi}
                onChange={(e) => setMontantSaisi(e.target.value)} />
              <button className="btn success" disabled={!choisi || !compte || valeur <= 0}><Plus /> Ajouter</button>
            </form>
          </div>

          {lignes.length > 0 && (
            <table className="tbl dense">
              <thead>
                <tr><th>#</th><th>Compte</th><th className="num">Montant</th><th className="num">Disponible après</th><th /></tr>
              </thead>
              <tbody>
                {calcul.map((l, i) => (
                  <tr key={l.cle}>
                    <td className="xs faint">{i + 1}</td>
                    <td>
                      <div className="mono small">{l.compte.numero}</div>
                      <div className="xs muted ellipse">{l.compte.client ?? l.compte.intitule}</div>
                    </td>
                    <td className={`num bold nowrap ${debit ? 'debit' : 'credit'}`}>{debit ? '−' : '+'} {nombre(l.montant)}</td>
                    <td className={`num nowrap ${l.depasse ? 'debit' : ''}`}>
                      {nombre(l.disponibleApres)}
                      {l.depasse && <div className="xs">dépasse le disponible</div>}
                    </td>
                    <td>
                      <button type="button" className="btn sm danger" title="Retirer" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {depassements > 0 && (props.forcer ? (
            <label className="field">
              <span className="small">Motif du forçage (RGM-004) *</span>
              <input className="input" value={forcage} onChange={(e) => setForcage(e.target.value)} placeholder="Accord de la direction, référence…" />
              <span className="hint">
                {depassements} ligne{depassements > 1 ? 's dépassent' : ' dépasse'} le disponible : forcée{depassements > 1 ? 's' : ''} avec ce motif, les autres non.
              </span>
            </label>
          ) : (
            <div className="banner warn small">
              <AlertTriangle /> {depassements} ligne{depassements > 1 ? 's dépassent' : ' dépasse'} le disponible du compte (ACC-002) : retirez-la ou réduisez son montant.
            </div>
          ))}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">
            {lignes.length ? `${lignes.length} ligne${lignes.length > 1 ? 's' : ''} · ${montant(total)}` : 'Aucune ligne'}
          </span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>
            Enregistrer et soumettre
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const TEXTES: Record<Action['genre'], { titre: string; aide: string; bouton: string; classe: string }> = {
  rejet: { titre: 'Rejeter', aide: 'Le mouvement revient à son auteur, qui le corrige ou l’annule. Le motif lui est affiché.', bouton: 'Rejeter', classe: 'danger' },
  annulation: { titre: 'Annuler', aide: 'Le mouvement n’ira pas au compte ; un débit libère le montant réservé. Annulation définitive.', bouton: 'Annuler le mouvement', classe: 'danger' },
  forcage: { titre: 'Forcer', aide: 'Lève le contrôle de provision à la dernière validation. Ne remplace aucun valideur ; le motif est journalisé (RGM-004).', bouton: 'Forcer', classe: 'primary' },
  extourne: {
    titre: 'Extourner',
    aide: 'Crée une opération de sens contraire pour le montant entier, soumise au même circuit de validation. À sa validation, le compte est mouvementé en sens inverse et la pièce comptable est contre-passée (RGM-033).',
    bouton: 'Demander l’extourne',
    classe: 'primary',
  },
};

function Motif({ action, forcer, fermer, fait }: {
  action: Action; forcer: boolean; fermer: () => void; fait: (message: string, id: number) => void;
}) {
  const [motif, setMotif] = useState('');
  const [forcage, setForcage] = useState('');
  const [provisionInsuffisante, setProvisionInsuffisante] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const t = TEXTES[action.genre];
  const m = action.mouvement;
  const maxMotif = action.genre === 'extourne' ? 200 : 500;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      if (action.genre === 'extourne') {
        const r = await extournerMouvementEspeces(m.id, motif.trim(), forcage.trim() || null);
        fait(`${r.numero} : extourne de ${r.extourne} soumise à validation (${r.niveaux} niveau${r.niveaux > 1 ? 'x' : ''}).`, r.id);
        return;
      }
      const appelApi = { rejet: rejeterMouvementEspeces, annulation: annulerMouvementEspeces, forcage: forcerMouvementEspeces }[action.genre];
      const r = await appelApi(m.id, motif.trim());
      fait(`${r.numero} : ${{ rejet: 'rejeté, renvoyé à son auteur', annulation: 'annulé', forcage: 'forcé' }[action.genre]}.`, m.id);
    } catch (err) {
      if (err instanceof ErreurApi && err.code === 'PROVISION_INSUFFISANTE') setProvisionInsuffisante(true);
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };
  const forcageRequis = provisionInsuffisante && forcer;

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{t.titre} {m.numero}</h3>
          <div className="muted">{m.typeLibelle} de {montant(m.montant)} · compte {m.compte}</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="small muted">{t.aide}</div>
          <label className="field">
            <span className="small">Motif (10 caractères au moins) *</span>
            <textarea className="input" rows={3} autoFocus value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={maxMotif} />
          </label>
          {forcageRequis && (
            <label className="field">
              <span className="small">Motif du forçage (RGM-004) *</span>
              <input className="input" value={forcage} onChange={(e) => setForcage(e.target.value)} placeholder="Accord de la direction, référence…" />
              <span className="hint">L’extourne débiterait le compte au-delà de son disponible : elle ne passe que forcée.</span>
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Fermer</button>
          <button className={`btn ${t.classe}`} disabled={envoi || motif.trim().length < 10 || (forcageRequis && forcage.trim().length < 10)}>
            {t.bouton}
          </button>
        </div>
      </form>
    </div>
  );
}
