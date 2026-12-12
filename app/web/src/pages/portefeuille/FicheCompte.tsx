import {
  AlertTriangle, ArrowLeftRight, Banknote, CheckCircle, ChevronRight, Download, FolderOpen, History, Layers, ListOrdered, Lock, LockKeyhole,
  Receipt, Repeat, Tags, Wallet,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  appel,
  avecParametres,
  messageErreur,
  situationEtatCompte,
  syntheseCompte,
  telecharger,
  type ActionEtat,
  type FicheCompte as Fiche,
  type ModeleDocumentCompte,
  type MouvementEspeces,
  type MouvementTitre,
  type Page,
  type SituationEtat,
  type SyntheseCompte,
} from '../../api';
import Champs from '../../components/Champs';
import Documents from '../../components/Documents';
import Historique from '../../components/Historique';
import Pagination from '../../components/Pagination';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';
import { DocumentCompteApercu, MenuDocumentsCompte } from './DocumentsCompte';
import { DemandeBlocageFormulaire } from './Blocages';
import {
  BaremeCompte, CaracteristiquesCompte, FacturationCompte, IndicateursCompte, IndicateursEspeces, OrdresCompte, prixLigne, RepartitionCompte,
  TransactionsCompte,
} from './EspaceCompte';
import { AttestationClotureApercu, DemandeEtatCompte, ICONES_ACTION, LIBELLES_ACTION } from './EtatsComptes';
import { badgeStatut } from './statuts';

type Onglet = 'portefeuille' | 'especes' | 'titres' | 'ordres' | 'transactions' | 'bareme' | 'facturation' | 'dossier' | 'historique';

interface Filtre {
  du: string;
  au: string;
  sens: string;
  idTitre: string;
}

const SANS_FILTRE: Filtre = { du: '', au: '', sens: '', idTitre: '' };

/** Filtres des mouvements : dates de valeur, sens et, pour les titres, la valeur. */
function BarreFiltres({
  filtre,
  changer,
  titres,
  exporter,
}: {
  filtre: Filtre;
  changer: (f: Filtre) => void;
  titres?: { id: number; code: string }[];
  exporter?: () => void;
}) {
  const maj = (k: keyof Filtre) => (e: { target: { value: string } }) => changer({ ...filtre, [k]: e.target.value });
  return (
    <div className="card-body row filtres-mouvements">
      <div className="field"><label>Valeur du</label><input className="input sm" type="date" value={filtre.du} onChange={maj('du')} /></div>
      <div className="field"><label>au</label><input className="input sm" type="date" value={filtre.au} onChange={maj('au')} /></div>
      <div className="field">
        <label>Sens</label>
        <select className="input sm" value={filtre.sens} onChange={maj('sens')}>
          <option value="">Débit et crédit</option>
          <option value="DEBIT">Débit</option>
          <option value="CREDIT">Crédit</option>
        </select>
      </div>
      {titres && (
        <div className="field">
          <label>Titre</label>
          <select className="input sm" value={filtre.idTitre} onChange={maj('idTitre')}>
            <option value="">Tous</option>
            {titres.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
          </select>
        </div>
      )}
      <div className="grow" />
      {JSON.stringify(filtre) !== JSON.stringify(SANS_FILTRE) && (
        <button className="btn sm warning" onClick={() => changer(SANS_FILTRE)}>Effacer</button>
      )}
      {exporter && <button className="btn sm" onClick={exporter}><Download /> CSV</button>}
    </div>
  );
}

function useMouvements<T>(chemin: string, filtre: Filtre, page: number) {
  const [donnees, setDonnees] = useState<Page<T> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    setErreur(null);
    appel<Page<T>>(avecParametres(chemin, { ...filtre, page })).then(setDonnees, (e) => setErreur(messageErreur(e)));
  }, [chemin, filtre, page]);
  return { donnees, erreur };
}

function MouvementsEspeces({ fiche, exporter }: { fiche: Fiche; exporter?: (f: Filtre) => void }) {
  const [filtre, setFiltre] = useState(SANS_FILTRE);
  const [page, setPage] = useState(1);
  const { donnees, erreur } = useMouvements<MouvementEspeces>(`/comptes/${fiche.id}/mouvements-especes`, filtre, page);
  const plusieursDevises = fiche.especes.length > 1;
  return (
    <>
      <BarreFiltres filtre={filtre} changer={(f) => { setFiltre(f); setPage(1); }} exporter={exporter && (() => exporter(filtre))} />
      {erreur && <div className="card-body neg small">{erreur}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Valeur</th><th>Opération</th><th>Libellé</th>{plusieursDevises && <th>Devise</th>}
              <th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde après</th>
            </tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((m) => (
              <tr key={m.id}>
                <td className="small tnum">{jour(m.dateValeur)}</td>
                <td>
                  <div className="small">{m.typeOperation}</div>
                  <div className="cell-sub mono">{m.operation}</div>
                </td>
                <td className="small">
                  {m.libelle ?? '—'}
                  {(m.titre || m.composante) && <div className="cell-sub">{[m.titre, m.composante].filter(Boolean).join(' · ')}</div>}
                </td>
                {plusieursDevises && <td className="small">{m.devise}</td>}
                <td className="num neg">{m.sens === 'DEBIT' ? nombre(m.montant, 2) : <span className="num-vide">—</span>}</td>
                <td className="num pos">{m.sens === 'CREDIT' ? nombre(m.montant, 2) : <span className="num-vide">—</span>}</td>
                <td className={`num bold ${m.soldeApres < 0 ? 'neg' : ''}`}>{nombre(m.soldeApres, 2)}</td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && <tr><td colSpan={7} className="vide-cell muted">Aucun mouvement espèces.</td></tr>}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
    </>
  );
}

function MouvementsTitres({ fiche, exporter }: { fiche: Fiche; exporter?: (f: Filtre) => void }) {
  const [filtre, setFiltre] = useState(SANS_FILTRE);
  const [page, setPage] = useState(1);
  const { donnees, erreur } = useMouvements<MouvementTitre>(`/comptes/${fiche.id}/mouvements-titres`, filtre, page);
  const titres = fiche.positions.map((p) => ({ id: p.idTitre, code: p.code }));
  return (
    <>
      <BarreFiltres filtre={filtre} changer={(f) => { setFiltre(f); setPage(1); }} titres={titres} exporter={exporter && (() => exporter(filtre))} />
      {erreur && <div className="card-body neg small">{erreur}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Valeur</th><th>Opération</th><th>Titre</th>
              <th className="num">Entrée</th><th className="num">Sortie</th><th className="num">Prix</th><th className="num">Quantité après</th>
            </tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((m) => (
              <tr key={m.id}>
                <td className="small tnum">{jour(m.dateValeur)}</td>
                <td>
                  <div className="small">{m.typeOperation}</div>
                  <div className="cell-sub mono">{m.operation}</div>
                </td>
                <td>
                  <div className="small bold">{m.titre}</div>
                  <div className="cell-sub">{m.libelleTitre}</div>
                </td>
                <td className="num pos">{m.sens === 'CREDIT' ? nombre(m.quantite, 6) : <span className="num-vide">—</span>}</td>
                <td className="num neg">{m.sens === 'DEBIT' ? nombre(m.quantite, 6) : <span className="num-vide">—</span>}</td>
                <td className="num">{nombre(m.prixUnitaire, 2)}</td>
                <td className="num bold">{nombre(m.quantiteApres, 6)}</td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && <tr><td colSpan={7} className="vide-cell muted">Aucun mouvement titres.</td></tr>}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
    </>
  );
}

function Positions({ fiche, synthese, exporter }: { fiche: Fiche; synthese: SyntheseCompte | null; exporter?: () => void }) {
  const [soldees, setSoldees] = useState(false);
  const lignes = fiche.positions.filter((p) => soldees || p.quantite !== 0);
  const nombreSoldees = fiche.positions.filter((p) => p.quantite === 0).length;
  const valorisees = new Map(synthese?.lignes.map((l) => [l.idTitre, l]));
  const total = synthese?.indicateurs.valorisationGlobale ?? 0;
  return (
    <>
      {synthese && <RepartitionCompte s={synthese} numero={fiche.numero} />}
      <div className="card-body row">
        {nombreSoldees > 0 && (
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={soldees} onChange={(e) => setSoldees(e.target.checked)} /> Afficher les {nombreSoldees} lignes soldées
          </label>
        )}
        <div className="grow" />
        {exporter && <button className="btn sm" onClick={exporter}><Download /> CSV</button>}
      </div>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Titre</th><th className="num">Quantité</th><th className="num">Disponible</th><th className="num">CMP</th>
              <th className="num">Coût d’acquisition</th><th className="num">Dernier cours validé</th>
              <th className="num">Valorisation</th><th className="num">Plus-value latente</th><th className="num">Poids</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((p) => {
              const v = valorisees.get(p.idTitre);
              return (
              <tr key={p.idTitre} className={p.quantite === 0 ? 'inactif' : ''}>
                <td>
                  <div className="cell-title">{p.libelle}</div>
                  <div className="cell-sub mono">{p.code}{p.isin ? ` · ${p.isin}` : ''} · {p.typeTitre}</div>
                </td>
                <td className="num bold">
                  {nombre(p.quantite, 6)}
                  {p.quantiteMouvements !== p.quantite && (
                    <div className="cell-sub neg" title="La position diffère de la somme des mouvements">mouvements : {nombre(p.quantiteMouvements, 6)}</div>
                  )}
                </td>
                <td className="num">
                  {nombre(p.disponible, 6)}
                  {p.nantie > 0 && <div className="cell-sub"><Lock className="icone-inline" /> {nombre(p.nantie, 6)} nantis</div>}
                </td>
                <td className="num">{nombre(p.cmp, 2)}</td>
                <td className="num">{nombre(p.coutAcquisition)}</td>
                <td className="num">
                  {p.dernierCoursPourcentage !== null ? `${nombre(p.dernierCoursPourcentage, 4)} %` : nombre(p.dernierCours, 2)}
                  {p.dateCours && <div className="cell-sub">{jour(p.dateCours)}</div>}
                </td>
                <td className="num bold">
                  {v ? nombre(v.valorisation) : <span className="num-vide">—</span>}
                  {v && <div className="cell-sub" title="Prix retenu pour la valorisation">{prixLigne(v)}{v.interets ? ` · coupon ${nombre(v.interets)}` : ''}</div>}
                </td>
                <td className={`num ${v?.plusValue ? (v.plusValue < 0 ? 'neg' : 'pos') : ''}`}>
                  {v?.plusValue != null ? nombre(v.plusValue) : <span className="num-vide">—</span>}
                </td>
                <td className="num small">{v && total ? `${nombre((v.valorisation / total) * 100, 1)} %` : <span className="num-vide">—</span>}</td>
              </tr>
              );
            })}
            {!lignes.length && <tr><td colSpan={9} className="vide-cell muted">Aucune position.</td></tr>}
          </tbody>
        </table>
      </div>
      {synthese && (
        <div className="card-body xs muted">
          Valorisation au {jour(synthese.date)} : dernier cours validé pour les titres cotés, prix de souscription ou nominal à défaut,
          coupon couru compris pour les obligations. Plus-value latente : valorisation hors coupon moins coût d’acquisition.
        </div>
      )}
    </>
  );
}

function Informations({ fiche }: { fiche: Fiche }) {
  return (
    <div className="card-body stack">
      <div className="grille-2">
        <Champs champs={[
          ['Ancien numéro', fiche.ancienNumero],
          ['Type', fiche.typeCompte],
          ['Catégorie', fiche.categorie],
          ['Segment', fiche.segment],
          ['Agence', fiche.agence],
          ['Devise', fiche.devise],
          ['Mode de gestion', fiche.modeGestion],
          ['Gestionnaire', fiche.gestionnaire],
          ['Chargé de clientèle', fiche.commercial],
          ['Apporteur', fiche.apporteur],
        ]} />
        <Champs champs={[
          ['Ouverture', jour(fiche.dateOuverture)],
          ['Suspension', jour(fiche.dateSuspension)],
          ['Clôture', jour(fiche.dateCloture)],
          ['Dernier droit de garde', jour(fiche.dateDernierDroitGarde)],
          ['Convention', fiche.numeroConvention && `${fiche.numeroConvention}${fiche.conventionLue ? ' · lue' : ''}`],
          ['Envoi des avis', fiche.modeEnvoiAvis],
          ['Mode de détention', fiche.modeDetention],
          ['Compte au dépositaire', fiche.compteDepositaire],
          ['Conservateur', fiche.conservateur],
          ['Prélèvement autorisé', fiche.consentementPrelevement ? 'Oui' : 'Non'],
          ['Statut LAB-FT', fiche.statutLabFt],
        ]} />
      </div>

      <h4 className="small bold">Comptes bancaires du client</h4>
      {fiche.bancaires.length ? (
        <table className="tbl dense">
          <thead><tr><th>Banque</th><th>Agence</th><th>Numéro</th><th>IBAN</th><th>Usage</th><th>État</th></tr></thead>
          <tbody>
            {fiche.bancaires.map((b, i) => (
              <tr key={i} className={b.actif ? '' : 'inactif'}>
                <td className="small">{b.banque ?? '—'}</td>
                <td className="small">{b.agence ?? '—'}</td>
                <td className="mono small">{b.numero ?? '—'}</td>
                <td className="mono small">{b.iban ?? '—'}</td>
                <td className="small">{b.usage ?? '—'}</td>
                <td>{b.actif ? <span className="badge xs b-green">Actif</span> : <span className="badge xs b-grey">Inactif</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="small muted">Aucun compte bancaire enregistré.</div>
      )}

      <h4 className="small bold">Blocages en cours</h4>
      {fiche.blocages.length ? (
        <table className="tbl dense">
          <thead><tr><th>Nature</th><th>Objet</th><th>Motif</th><th>Origine</th><th>Depuis</th></tr></thead>
          <tbody>
            {fiche.blocages.map((b, i) => (
              <tr key={i}>
                <td className="small">{b.nature === 'TITRES' ? 'Titres' : 'Espèces'}</td>
                <td className="num">{b.nature === 'TITRES' ? `${nombre(b.quantite, 6)} ${b.titre}` : `${nombre(b.montant)} FCFA`}</td>
                <td className="small">{b.motif ?? '—'}</td>
                <td className="small">{b.origine === 'BLOCAGE' ? 'Blocage manuel' : b.origine === 'OPERATION' ? 'Opération en cours' : b.origine ?? '—'}</td>
                <td className="small">{dateHeure(b.creeLe)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="small muted">Aucun blocage.</div>
      )}
    </div>
  );
}

export default function FicheCompte() {
  const { id } = useParams();
  const { peut, seance } = useSession();
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [etat, setEtat] = useState<SituationEtat | null>(null);
  const [synthese, setSynthese] = useState<SyntheseCompte | null>(null);
  const [erreurSynthese, setErreurSynthese] = useState<string | null>(null);
  const [onglet, setOnglet] = useState<Onglet>('portefeuille');
  // Hauteur de l'onglet quitté, gardée le temps que le suivant charge ses lignes : sans elle, la page raccourcit,
  // le navigateur remonte le défilement puis le contenu revient, ce qui fait sauter l'écran.
  const corps = useRef<HTMLDivElement>(null);
  const contenu = useRef<HTMLDivElement>(null);
  const [hauteurMin, setHauteurMin] = useState<number | undefined>();
  const choisirOnglet = (o: Onglet) => {
    if (o === onglet) return;
    setHauteurMin(corps.current?.offsetHeight);
    setOnglet(o);
  };
  useEffect(() => {
    const el = contenu.current;
    if (hauteurMin === undefined || !el) return;
    let premier = true;
    const observateur = new ResizeObserver(() => {
      if (premier) premier = false;
      else setHauteurMin(undefined);
    });
    observateur.observe(el);
    const delai = setTimeout(() => setHauteurMin(undefined), 1000);
    return () => {
      observateur.disconnect();
      clearTimeout(delai);
    };
  }, [hauteurMin, onglet]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [demande, setDemande] = useState<ActionEtat | null>(null);
  const [blocage, setBlocage] = useState(false);
  const [edition, setEdition] = useState<ModeleDocumentCompte | 'ATTESTATION_CLOTURE' | null>(null);

  const chargerEtat = () => {
    situationEtatCompte(Number(id)).then(setEtat, () => setEtat(null));
  };

  useEffect(() => {
    setFiche(null);
    setEtat(null);
    setSynthese(null);
    setErreur(null);
    setErreurSynthese(null);
    setInfo(null);
    appel<Fiche>(`/comptes/${id}`).then(setFiche, (e) => setErreur(messageErreur(e)));
    syntheseCompte(Number(id)).then(setSynthese, (e) => setErreurSynthese(messageErreur(e)));
    chargerEtat();
  }, [id]);

  if (!fiche) return erreur ? <div className="banner danger"><AlertTriangle /> {erreur}</div> : null;

  const exporter = peut('COMPTE.MOUVEMENTS.EXPORTER')
    ? (nature: string, filtre: Partial<Filtre> = {}) =>
        telecharger(avecParametres(`/comptes/${fiche.id}/export/${nature}`, filtre)).catch((e) => setErreur(messageErreur(e)))
    : undefined;

  const solde = fiche.especes.reduce((s, e) => s + e.solde, 0);
  const disponible = fiche.especes.reduce((s, e) => s + e.disponible, 0);
  const lignesTitres = fiche.positions.filter((p) => p.quantite !== 0).length;
  const ecarts = fiche.positions.filter((p) => p.quantite !== p.quantiteMouvements).length
    + fiche.especes.filter((e) => Math.abs(e.solde - e.soldeMouvements) > 0.0001).length;

  const onglets: { id: Onglet; libelle: string; icone: typeof Layers; nombre?: number; droit?: string }[] = [
    { id: 'portefeuille', libelle: 'Portefeuille', icone: Layers, nombre: lignesTitres },
    { id: 'especes', libelle: 'Compte espèces', icone: Banknote },
    { id: 'titres', libelle: 'Mouvements titres', icone: ArrowLeftRight },
    { id: 'ordres', libelle: 'Ordres', icone: ListOrdered, droit: 'ORDRE.BOURSE.CONSULTER' },
    { id: 'transactions', libelle: 'Transactions', icone: Repeat, droit: 'ORDRE.BOURSE.CONSULTER' },
    { id: 'bareme', libelle: 'Barème tarifaire', icone: Tags },
    { id: 'facturation', libelle: 'Facturation', icone: Receipt, droit: 'FACTURATION.CONSULTER' },
    { id: 'dossier', libelle: 'Dossier client', icone: FolderOpen },
    { id: 'historique', libelle: 'Historique', icone: History },
  ];

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <div className="breadcrumb">
            <Link to="/comptes">Comptes</Link><ChevronRight size={12} /><span className="mono">{fiche.numero}</span>
          </div>
          <h1>
            <span className="mono">{fiche.numero}</span> {fiche.intitule && <span className="titre-secondaire">{fiche.intitule}</span>}
          </h1>
          <div className="row small muted" style={{ gap: 8 }}>
            <span className={badgeStatut(fiche.statut)}>{fiche.statut}</span>
            {fiche.sensible && <span className="badge b-violet"><Lock className="icone-inline" /> Compte sensible</span>}
            {fiche.comptePersonnel && <span className="badge b-blue">Compte du personnel</span>}
            {fiche.idClient ? (
              <Link to={`/clients/${fiche.idClient}`}>
                {fiche.client === fiche.intitule ? 'Fiche client' : fiche.client} · {fiche.numeroClient}
              </Link>
            ) : (
              'Compte propre de la société'
            )}
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {peut('COMPTE.ETAT.CREER') && seance?.ouverte && etat?.actions.map((a) => {
            const Icone = ICONES_ACTION[a];
            return (
              <button key={a} type="button" className={`btn ${a === 'CLOTURE' ? 'danger' : ''}`} onClick={() => setDemande(a)}>
                <Icone /> {a === 'SUSPENSION' ? 'Suspendre' : a === 'LEVEE' ? 'Lever la suspension' : 'Clôturer'}
              </button>
            );
          })}
          {peut('COMPTE.BLOCAGE.CREER') && seance?.ouverte && (fiche.statut === 'OPERATIONNEL' || fiche.statut === 'SUSPENDU') && (
            <button type="button" className="btn" onClick={() => setBlocage(true)}><LockKeyhole /> Bloquer</button>
          )}
          <MenuDocumentsCompte compte={fiche} choisir={setEdition} />
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      {etat?.demande && (
        <div className="banner warn">
          <AlertTriangle />
          <span>
            Demande de {LIBELLES_ACTION[etat.demande.action].toLowerCase()} {etat.demande.numero}{' '}
            {etat.demande.statut === 'REJETEE' ? 'rejetée, à reprendre par son auteur' : 'en attente de validation'}.{' '}
            <Link to={`/suspensions-clotures?onglet=${etat.demande.statut}`} style={{ textDecoration: 'underline' }}>Voir la demande</Link>
          </span>
        </div>
      )}
      {fiche.statut === 'SUSPENDU' && (
        <div className="banner warn">
          <AlertTriangle /> Compte suspendu depuis le {jour(fiche.dateSuspension)} : il reste consultable et refuse toute nouvelle opération (RGM-026).
        </div>
      )}
      {fiche.suspensOuverts > 0 && (
        <div className="banner warn">
          <AlertTriangle />
          <span>
            {fiche.suspensOuverts} suspens de reprise ouvert{fiche.suspensOuverts > 1 ? 's' : ''} sur ce compte : écart entre Atlantis et le détail de ses mouvements, à régulariser.
            {peut('COMPTE.SUSPENS.CONSULTER') && (
              <> <Link to="/suspens" style={{ textDecoration: 'underline' }}>Voir les suspens</Link></>
            )}
          </span>
        </div>
      )}
      {ecarts > 0 && (
        <div className="banner danger">
          <AlertTriangle /> {ecarts} ligne{ecarts > 1 ? 's' : ''} dont le solde enregistré diffère de la somme des mouvements (RGM-105).
        </div>
      )}

      {erreurSynthese && <div className="banner warn"><AlertTriangle /> Indicateurs indisponibles : {erreurSynthese}</div>}
      {synthese ? (
        <>
          <IndicateursCompte s={synthese} />
          <CaracteristiquesCompte s={synthese} />
        </>
      ) : (
      <div className="kpi-strip">
        <div className="kpi-tile">
          <Wallet />
          <div>
            <div className={`kpi-val ${solde < 0 ? 'neg' : ''}`}>{nombre(solde)} <small>FCFA</small></div>
            <div className="kpi-lbl">Solde espèces</div>
          </div>
        </div>
        <div className="kpi-tile">
          <Banknote />
          <div>
            <div className="kpi-val">{nombre(disponible)} <small>FCFA</small></div>
            <div className="kpi-lbl">Espèces disponibles</div>
          </div>
        </div>
        <div className="kpi-tile">
          <Layers />
          <div>
            <div className="kpi-val">{lignesTitres}</div>
            <div className="kpi-lbl">Lignes en portefeuille</div>
          </div>
        </div>
      </div>
      )}

      <div className="card liquid">
        <div className="card-head gradient">
          <div className="tabs inline" style={{ flexWrap: 'wrap' }}>
            {onglets.filter((o) => !o.droit || peut(o.droit)).map(({ id: o, libelle, icone: Icone, nombre: n }) => (
              <button key={o} className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => choisirOnglet(o)}>
                <Icone /> {libelle} {n !== undefined && <span className="count">{n}</span>}
              </button>
            ))}
          </div>
        </div>
        <div ref={corps} style={{ minHeight: hauteurMin }}>
        <div ref={contenu}>
        {onglet === 'portefeuille' && <Positions fiche={fiche} synthese={synthese} exporter={exporter && (() => exporter('positions'))} />}
        {onglet === 'especes' && (
          <>
            {synthese && <IndicateursEspeces s={synthese} numero={fiche.numero} />}
            <MouvementsEspeces fiche={fiche} exporter={exporter && ((f) => exporter('mouvements-especes', f))} />
          </>
        )}
        {onglet === 'titres' && <MouvementsTitres fiche={fiche} exporter={exporter && ((f) => exporter('mouvements-titres', f))} />}
        {onglet === 'ordres' && <OrdresCompte idCompte={fiche.id} />}
        {onglet === 'transactions' && <TransactionsCompte idCompte={fiche.id} />}
        {onglet === 'bareme' && (synthese ? <BaremeCompte s={synthese} /> : <div className="card-body small muted">{erreurSynthese ?? 'Chargement…'}</div>)}
        {onglet === 'facturation' && <FacturationCompte idCompte={fiche.id} />}
        {onglet === 'dossier' && (
          <>
            <Informations fiche={fiche} />
            {peut('DOCUMENT.PIECES.CONSULTER') && (
              <div className="card-body"><Documents typeEntite="COMPTE_TITRE" idEntite={fiche.id} titre="Pièces du compte" carte={false} /></div>
            )}
          </>
        )}
        {onglet === 'historique' && <Historique chemin={`/comptes/${fiche.id}/historique`} />}
        </div>
        </div>
      </div>

      {demande && (
        <DemandeEtatCompte
          idCompte={fiche.id}
          action={demande}
          fermer={() => setDemande(null)}
          enregistre={(r) => {
            setDemande(null);
            setInfo(`${r.numero} enregistrée : le compte change d’état à la validation.`);
            chargerEtat();
          }}
        />
      )}
      {blocage && (
        <DemandeBlocageFormulaire
          idCompte={fiche.id}
          fermer={() => setBlocage(false)}
          enregistre={(r) => {
            setBlocage(false);
            setInfo(`${r.numero} enregistrée : le blocage prend effet à la validation.`);
          }}
        />
      )}
      {edition === 'ATTESTATION_CLOTURE' && <AttestationClotureApercu idCompte={fiche.id} fermer={() => setEdition(null)} />}
      {edition && edition !== 'ATTESTATION_CLOTURE' && <DocumentCompteApercu idCompte={fiche.id} modele={edition} fermer={() => setEdition(null)} />}
    </div>
  );
}
