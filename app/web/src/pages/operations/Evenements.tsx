import { AlertTriangle, Banknote, CalendarCheck, CheckCircle, Coins, Gift, Plus, Save, Scissors, Search, Trash2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ONGLETS_EVENEMENT,
  annulerEvenement,
  candidatsEvenement,
  compteursEvenements,
  compteursEcheances,
  corrigerEvenement,
  ficheEvenement,
  listerEvenements,
  messageErreur,
  preparerEvenement,
  rejeterEvenement,
  validerEvenement,
  type FicheEvenement,
  type OngletEvenement,
  type ParametresEvenement,
  type TitreCandidat,
  type TypeEvenement,
} from '../../api';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { EVENEMENTS_ECHEANCES } from '../../fonctionnalites';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import AvisPorteurs from './AvisPorteurs';
import Echeances from './Echeances';

type Vue = 'ECHEANCE' | TypeEvenement;

const VUES: { code: Vue; libelle: string; icone: typeof Coins }[] = [
  { code: 'ECHEANCE', libelle: 'Remboursements d’échéance', icone: CalendarCheck },
  { code: 'REMBOURSEMENT_BON', libelle: 'Remboursements de bons', icone: Banknote },
  { code: 'DIVIDENDE', libelle: 'Dividendes', icone: Coins },
  { code: 'ATTRIBUTION_GRATUITE', libelle: 'Attributions gratuites', icone: Gift },
  { code: 'FRACTIONNEMENT', libelle: 'Fractionnements', icone: Scissors },
];

const DESIGNATION: Record<TypeEvenement, string> = {
  DIVIDENDE: 'paiement de dividende',
  REMBOURSEMENT_BON: 'remboursement de bon',
  ATTRIBUTION_GRATUITE: 'attribution gratuite',
  FRACTIONNEMENT: 'fractionnement',
};

const LIBELLES_ONGLET: Record<OngletEvenement, string> = {
  EN_ATTENTE: 'En attente',
  REJETEE: 'Rejetés',
  VALIDEE: 'Validés',
  ANNULEE: 'Annulés',
};

const BADGES: Record<OngletEvenement, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;
const ouNul = (s: string) => (s.trim() ? enNombre(s) : null);

export default function Evenements() {
  const { peut } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const echeances = EVENEMENTS_ECHEANCES && peut('EVENEMENT.ECHEANCE.CONSULTER');
  const valeurs = peut('EVENEMENT.VALEUR.CONSULTER');
  const vues = VUES.filter((v) => (v.code === 'ECHEANCE' ? echeances : valeurs));
  const demandee = lire('vue') as Vue;
  const vue = vues.some((v) => v.code === demandee) ? demandee : vues[0]?.code ?? 'DIVIDENDE';
  const [attente, setAttente] = useState<Partial<Record<Vue, number>>>({});

  const compter = () => {
    if (valeurs) {
      compteursEvenements().then((c) => setAttente((a) => ({
        ...a, ...Object.fromEntries(Object.entries(c).map(([t, n]) => [t, n.EN_ATTENTE])),
      })), () => undefined);
    }
    if (echeances) compteursEcheances().then((c) => setAttente((a) => ({ ...a, ECHEANCE: c.EN_ATTENTE })), () => undefined);
  };
  useEffect(compter, [valeurs, echeances]);

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Événements sur valeurs</h1>
          <div className="muted">
            Traitements collectifs sur tous les porteurs d’un titre (EXF-180) : répartition automatique à la date de référence,
            contrôle d’égalité avec les montants reçus (RGM-061), puis, à la validation du middle office, une opération par porteur
            avec ses mouvements et sa pièce comptable (RGM-062).
          </div>
        </div>
      </div>

      <div className="segmente">
        {vues.map((v) => (
          <button key={v.code} type="button" className={vue === v.code ? 'on' : ''} onClick={() => modifier({ vue: v.code, page: 1, onglet: '', q: '' })}>
            <v.icone /> {v.libelle}{attente[v.code] ? <span className="count">{nombre(attente[v.code]!)}</span> : null}
          </button>
        ))}
      </div>

      {vue === 'ECHEANCE'
        ? <Echeances integre />
        : <ListeEvenements key={vue} type={vue} changerVue={(t) => modifier({ vue: t, page: 1, onglet: '' })} recompter={compter} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function ListeEvenements(props: { type: TypeEvenement; changerVue: (t: TypeEvenement) => void; recompter: () => void }) {
  const { type } = props;
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletEvenement;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<{ lignes: Record<string, unknown>[]; suivante: boolean } | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletEvenement, number> | null>(null);
  const [fiche, setFiche] = useState<FicheEvenement | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const creer = peut('EVENEMENT.VALEUR.CREER');
  const valider = peut('EVENEMENT.VALEUR.VALIDER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    listerEvenements(type, onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursEvenements().then((c) => setCompteurs(c[type]), () => undefined);
  };
  useEffect(charger, [type, onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheEvenement(id);
      if (t !== jeton.current) return;
      if (f.evenement.type !== type) props.changerVue(f.evenement.type);
      else setFiche(f);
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
      props.recompter();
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

  const colonnes = COLONNES[type];

  return (
    <div className="stack">
      <div className="row-between">
        <div className="muted small">{AIDE[type]}</div>
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Préparer un {DESIGNATION[type]}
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
            {ONGLETS_EVENEMENT.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Numéro, titre, libellé…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Numéro</th><th>{type === 'REMBOURSEMENT_BON' ? 'Échéance' : 'Détachement'}</th><th>Titre</th>
                  {colonnes.map((c) => <th key={c.titre} className="num">{c.titre}</th>)}
                </tr>
              </thead>
              <tbody>
                {liste?.lignes.map((r) => (
                  <tr key={r.id as number} className={idActif === r.id ? 'selected' : ''} onClick={() => ouvrir(r.id as number)}>
                    <td className="mono nowrap">{r.numero as string}{r.repris ? <div className="xs muted">Atlantis</div> : null}</td>
                    <td className="nowrap">{jour((r.dateReference ?? r.dateOperation) as string)}</td>
                    <td>
                      <div className="mono small">{r.titre as string}</div>
                      <div className="xs muted ellipse">{r.titreLibelle as string}</div>
                    </td>
                    {colonnes.map((c) => <td key={c.titre} className="num nowrap">{c.valeur(r)}</td>)}
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={3 + colonnes.length} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun événement dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <Detail
            key={`${fiche.evenement.id}-${fiche.evenement.statut}-${fiche.evenement.montantRecu}`}
            fiche={fiche}
            valider={valider && seanceOuverte}
            creer={creer && seanceOuverte}
            moi={moi?.login ?? null}
            occupe={occupe}
            onValider={() => agir(() => validerEvenement(fiche.evenement.id), `${fiche.evenement.numero} validé : les porteurs sont servis.`, true)}
            onRejeter={(m) => agir(() => rejeterEvenement(fiche.evenement.id, m), `${fiche.evenement.numero} rejeté.`, true)}
            onAnnuler={(m) => agir(() => annulerEvenement(fiche.evenement.id, m), `${fiche.evenement.numero} annulé.`, false)}
            onCorriger={(p) => agir(() => corrigerEvenement(fiche.evenement.id, p), `${fiche.evenement.numero} recalculé et soumis de nouveau.`, true)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez un événement pour en voir la répartition entre les porteurs.'}
            </div>
          </div>
        )}
      </div>

      {formulaire && (
        <Preparation
          type={type}
          fermer={() => setFormulaire(false)}
          enregistre={(r) => {
            setFormulaire(false);
            setInfo(`${r.numero} préparé pour ${r.porteurs} porteur${r.porteurs > 1 ? 's' : ''} : en attente de validation.`);
            setErreur(null);
            props.recompter();
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
    </div>
  );
}

const AIDE: Record<TypeEvenement, string> = {
  DIVIDENDE: 'Dividende brut par titre détenu la veille du détachement ; l’IRCM est retenu au taux du jour de paiement et le net crédité (RGM-063).',
  REMBOURSEMENT_BON: 'À l’échéance du bon, toute la position des porteurs sort à la valeur nominale et le capital est crédité.',
  ATTRIBUTION_GRATUITE: 'N titres nouveaux pour M détenus la veille du détachement ; la partie entière est livrée sans coût, les rompus sont payés si l’émetteur les règle.',
  FRACTIONNEMENT: 'Chaque titre détenu la veille de la date d’effet en devient k ; le coût de la position est conservé et le nominal du titre divisé par k.',
};

const quantite = (v: unknown) => (v != null ? nombre(v as number) : '—');

const COLONNES: Record<TypeEvenement, { titre: string; valeur: (r: Record<string, unknown>) => ReactNode }[]> = {
  DIVIDENDE: [
    { titre: 'Porteurs', valeur: (r) => nombre(r.porteurs as number) },
    { titre: 'Par titre', valeur: (r) => quantite(r.dividendeUnitaire) },
    { titre: 'Brut reçu', valeur: (r) => quantite(r.montantRecu) },
  ],
  REMBOURSEMENT_BON: [
    { titre: 'Porteurs', valeur: (r) => nombre(r.porteurs as number) },
    { titre: 'Nominal', valeur: (r) => quantite(r.valeurNominale) },
    { titre: 'Capital reçu', valeur: (r) => quantite(r.montantRecu) },
  ],
  ATTRIBUTION_GRATUITE: [
    { titre: 'Parité', valeur: (r) => (r.quantiteAttribuee != null ? `${nombre(r.quantiteAttribuee as number)} pour ${nombre(r.quantiteBase as number)}` : '—') },
    { titre: 'Porteurs', valeur: (r) => nombre(r.porteurs as number) },
    { titre: 'Rompus payés', valeur: (r) => quantite(r.montantRecu) },
  ],
  FRACTIONNEMENT: [
    { titre: 'Coefficient', valeur: (r) => (r.coefficient != null ? `× ${nombre(r.coefficient as number)}` : '—') },
    { titre: 'Porteurs', valeur: (r) => nombre(r.porteurs as number) },
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// Paramètres de l'en-tête, communs à la préparation et à la correction

interface Champs {
  dateReference: string; dateValeur: string; libelle: string; exercice: string; dividendeUnitaire: string;
  quantiteAttribuee: string; quantiteBase: string; prixRompu: string; paiementRompus: boolean; coefficient: string;
  montantRecu: string; idBanque: number | null;
}

const CHAMPS_VIDES: Champs = {
  dateReference: '', dateValeur: '', libelle: '', exercice: '', dividendeUnitaire: '', quantiteAttribuee: '1', quantiteBase: '',
  prixRompu: '', paiementRompus: false, coefficient: '2', montantRecu: '', idBanque: null,
};

const versParametres = (c: Champs): ParametresEvenement => ({
  dateReference: c.dateReference || null, dateValeur: c.dateValeur, libelle: c.libelle.trim() || null, exercice: c.exercice.trim() || null,
  dividendeUnitaire: ouNul(c.dividendeUnitaire), quantiteAttribuee: ouNul(c.quantiteAttribuee), quantiteBase: ouNul(c.quantiteBase),
  prixRompu: ouNul(c.prixRompu), paiementRompus: c.paiementRompus, coefficient: ouNul(c.coefficient), montantRecu: ouNul(c.montantRecu),
  idBanque: c.idBanque,
});

const texte = (v: number | null) => (v == null ? '' : String(v));

const depuisFiche = (e: FicheEvenement['evenement']): Champs => ({
  dateReference: e.dateReference ?? '', dateValeur: e.dateValeur ?? '', libelle: e.libelle ?? '', exercice: e.exercice ?? '',
  dividendeUnitaire: texte(e.dividendeUnitaire), quantiteAttribuee: texte(e.quantiteAttribuee), quantiteBase: texte(e.quantiteBase),
  prixRompu: texte(e.prixRompu), paiementRompus: Boolean(e.paiementRompus), coefficient: texte(e.coefficient),
  montantRecu: texte(e.montantRecu), idBanque: e.idBanque,
});

/** Les champs obligatoires du type sont remplis. */
const complet = (type: TypeEvenement, c: Champs) => {
  if (!c.dateValeur) return false;
  switch (type) {
    case 'DIVIDENDE': return Boolean(c.dateReference) && enNombre(c.dividendeUnitaire) > 0;
    case 'ATTRIBUTION_GRATUITE':
      return Boolean(c.dateReference) && enNombre(c.quantiteAttribuee) > 0 && enNombre(c.quantiteBase) > 0
        && (!c.paiementRompus || enNombre(c.prixRompu) > 0);
    case 'FRACTIONNEMENT': return Boolean(c.dateReference) && enNombre(c.coefficient) >= 2;
    default: return true;
  }
};

function ChampsEvenement(props: {
  type: TypeEvenement; champs: Champs; changer: (c: Partial<Champs>) => void;
  banques: { id: number; libelle: string; sigle: string | null; compteGeneral: string | null }[] | null;
}) {
  const { type, champs: c, changer } = props;
  const entree = (cle: keyof Champs, libelle: string, opts: { num?: boolean; date?: boolean; placeholder?: string } = {}) => (
    <div className="field">
      <label>{libelle}</label>
      <input
        className={`input${opts.num ? ' num' : ''}`}
        type={opts.date ? 'date' : 'text'}
        inputMode={opts.num ? 'decimal' : undefined}
        value={c[cle] as string}
        placeholder={opts.placeholder}
        onChange={(e) => changer({ [cle]: e.target.value } as Partial<Champs>)}
      />
    </div>
  );
  return (
    <div className="form-grid">
      {type !== 'REMBOURSEMENT_BON' && entree('dateReference', type === 'FRACTIONNEMENT' ? 'Date d’effet *' : 'Date de détachement *', { date: true })}
      {entree('dateValeur', 'Date de valeur *', { date: true })}
      {type === 'DIVIDENDE' && entree('dividendeUnitaire', 'Dividende brut par titre *', { num: true })}
      {type === 'DIVIDENDE' && entree('exercice', 'Exercice', { placeholder: 'Ex. 2025' })}
      {type === 'ATTRIBUTION_GRATUITE' && entree('quantiteAttribuee', 'Titres attribués (N) *', { num: true })}
      {type === 'ATTRIBUTION_GRATUITE' && entree('quantiteBase', 'Pour titres détenus (M) *', { num: true })}
      {type === 'ATTRIBUTION_GRATUITE' && (
        <label className="switch-row">
          <input type="checkbox" checked={c.paiementRompus} onChange={(e) => changer({ paiementRompus: e.target.checked })} />
          L’émetteur paie les rompus
        </label>
      )}
      {type === 'ATTRIBUTION_GRATUITE' && c.paiementRompus && entree('prixRompu', 'Prix de référence des rompus *', { num: true })}
      {type === 'FRACTIONNEMENT' && entree('coefficient', 'Coefficient (k) *', { num: true })}
      {type !== 'FRACTIONNEMENT' && (
        <div className="field">
          <label>Banque de réception</label>
          <select className="input" value={c.idBanque ?? ''} onChange={(e) => changer({ idBanque: e.target.value ? Number(e.target.value) : null })}>
            <option value="">— Trésorerie du schéma comptable —</option>
            {props.banques?.map((b) => <option key={b.id} value={b.id}>{b.sigle ?? b.libelle}{b.compteGeneral ? ` · ${b.compteGeneral}` : ''}</option>)}
          </select>
        </div>
      )}
      {type !== 'FRACTIONNEMENT' && entree('montantRecu', type === 'REMBOURSEMENT_BON' ? 'Capital reçu' : type === 'DIVIDENDE' ? 'Brut reçu' : 'Rompus reçus', {
        num: true, placeholder: 'Répartition calculée',
      })}
      {entree('libelle', 'Libellé', { placeholder: 'Libellé par défaut' })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Detail(props: {
  fiche: FicheEvenement;
  valider: boolean;
  creer: boolean;
  moi: string | null;
  occupe: boolean;
  onValider: () => void;
  onRejeter: (motif: string) => void;
  onAnnuler: (motif: string) => void;
  onCorriger: (p: ParametresEvenement) => void;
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
  const [champs, setChamps] = useState<Champs>(() => depuisFiche(e));
  const [banques, setBanques] = useState<Parameters<typeof ChampsEvenement>[0]['banques']>(null);
  const [corriger, setCorriger] = useState(false);
  const Icone = VUES.find((v) => v.code === e.type)!.icone;

  useEffect(() => {
    if (corriger && banques == null && e.type !== 'FRACTIONNEMENT') candidatsEvenement(e.type).then((d) => setBanques(d.banques), () => setBanques([]));
  }, [corriger, banques, e.type]);

  const titreMontant = e.type === 'FRACTIONNEMENT' ? `× ${nombre(e.coefficient ?? 0)}` : montant(e.montantRecu ?? 0);
  const div = e.type === 'DIVIDENDE';
  const bon = e.type === 'REMBOURSEMENT_BON';
  const atg = e.type === 'ATTRIBUTION_GRATUITE';

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><Icone /> {VUES.find((v) => v.code === e.type)!.libelle}</span>
          <span className={BADGES[e.statut]}>{e.repris && e.statut === 'EN_ATTENTE' ? 'Repris d’Atlantis' : LIBELLES_ONGLET[e.statut]}</span>
        </div>
        <div className="montant-principal">{titreMontant}</div>
        <div className="small"><span className="mono">{e.numero}</span> · {e.titre} · {e.libelle ?? ''}</div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Titre</dt><dd>{e.titreLibelle}</dd>
          <dt>{bon ? 'Échéance' : e.type === 'FRACTIONNEMENT' ? 'Date d’effet' : 'Détachement'}</dt><dd>{jour(e.dateReference)}</dd>
          {div && (<><dt>Dividende brut</dt><dd>{nombre(e.dividendeUnitaire ?? 0)} par titre{e.exercice ? ` · exercice ${e.exercice}` : ''}</dd></>)}
          {bon && (<><dt>Valeur nominale</dt><dd>{nombre(e.valeurNominale ?? 0)}</dd></>)}
          {atg && (<><dt>Parité</dt><dd>{nombre(e.quantiteAttribuee ?? 0)} pour {nombre(e.quantiteBase ?? 0)} · rompus {e.paiementRompus ? `payés ${nombre(e.prixRompu ?? 0)} le titre` : 'non payés'}</dd></>)}
          {e.type === 'FRACTIONNEMENT' && (<><dt>Nominal avant</dt><dd>{e.valeurNominale != null ? nombre(e.valeurNominale) : '—'}</dd></>)}
          {e.type !== 'FRACTIONNEMENT' && (
            <><dt>Reçu de l’émetteur</dt><dd>{nombre(e.montantRecu ?? 0)} · attendu {nombre(e.montantAttendu ?? 0)} · {e.banque ?? 'trésorerie du schéma'}</dd></>
          )}
          <dt>Valeur</dt><dd>{jour(e.dateValeur ?? e.dateOperation)}</dd>
          <dt>Préparé par</dt><dd>{e.saisiPar}</dd>
          {e.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{e.motifAnnulation}</dd></>)}
        </dl>

        {fiche.ecart !== 0 && e.statut !== 'ANNULEE' && (
          <div className="banner warn small">
            <AlertTriangle /> La répartition diffère du montant reçu de {nombre(fiche.ecart)} (RGM-061) : la validation sera refusée.
          </div>
        )}

        <div>
          <div className="section-titre">Porteurs {bon ? 'au' : 'la veille du'} {jour(e.dateReference)}</div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Compte</th><th className="num">Détenus</th>
                  {div && (<><th className="num">Brut</th><th className="num">IRCM</th><th className="num">Net</th></>)}
                  {bon && (<><th className="num">Remboursés</th><th className="num">Capital</th></>)}
                  {atg && (<><th className="num">Attribués</th><th className="num">Rompu</th><th className="num">Payé</th></>)}
                  {e.type === 'FRACTIONNEMENT' && (<><th className="num">Reçus</th><th className="num">Après</th></>)}
                </tr>
              </thead>
              <tbody>
                {fiche.lignes.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div className="mono small">{l.compte ?? 'Compte non visible'}</div>
                      <div className="xs muted ellipse">{l.client ?? ''}{l.operation ? ` · ${l.operation}` : ''}</div>
                    </td>
                    <td className="num nowrap">{nombre(l.quantiteAvant)}</td>
                    {div && (<><td className="num nowrap">{nombre(l.brut)}</td><td className="num nowrap">{nombre(l.retenue)}</td><td className="num bold nowrap">{nombre(l.net)}</td></>)}
                    {bon && (<><td className="num nowrap">{nombre(l.quantiteAmortie ?? 0)}</td><td className="num bold nowrap">{nombre(l.net)}</td></>)}
                    {atg && (<><td className="num bold nowrap">{nombre(l.quantiteAttribuee ?? 0)}</td><td className="num nowrap">{l.rompu ? nombre(l.rompu) : '—'}</td><td className="num nowrap">{l.net ? nombre(l.net) : '—'}</td></>)}
                    {e.type === 'FRACTIONNEMENT' && (<><td className="num nowrap">{nombre(l.quantiteAttribuee ?? 0)}</td><td className="num bold nowrap">{nombre(l.quantiteApres ?? 0)}</td></>)}
                  </tr>
                ))}
                <tr className="bold">
                  <td>Total</td>
                  <td className="num">{nombre(fiche.totaux.quantiteAvant)}</td>
                  {div && (<><td className="num">{nombre(fiche.totaux.brut)}</td><td className="num">{nombre(fiche.totaux.retenue)}</td><td className="num">{nombre(fiche.totaux.net)}</td></>)}
                  {bon && (<><td className="num">{nombre(fiche.totaux.quantiteAvant)}</td><td className="num">{nombre(fiche.totaux.net)}</td></>)}
                  {atg && (<><td className="num">{nombre(fiche.totaux.quantiteAttribuee)}</td><td className="num">{nombre(fiche.totaux.rompu)}</td><td className="num">{nombre(fiche.totaux.net)}</td></>)}
                  {e.type === 'FRACTIONNEMENT' && (<><td className="num">{nombre(fiche.totaux.quantiteAttribuee)}</td><td className="num">{nombre(fiche.totaux.quantiteApres)}</td></>)}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {e.statut === 'VALIDEE' && <AvisPorteurs type={e.type} numero={e.numero} comptes={fiche.lignes.map((l) => l.compte)} />}

        {corrigeable && !corriger && (
          <button type="button" className="btn warning" disabled={props.occupe} onClick={() => setCorriger(true)}><Save /> Corriger l’en-tête</button>
        )}
        {corrigeable && corriger && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-titre">Correction</div>
            <ChampsEvenement type={e.type} champs={champs} changer={(c) => setChamps((x) => ({ ...x, ...c }))} banques={banques} />
            <button type="button" className="btn primary" disabled={props.occupe || !complet(e.type, champs)} onClick={() => props.onCorriger(versParametres(champs))}>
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
            <button type="button" className="btn primary" disabled={props.occupe || fiche.ecart !== 0} onClick={props.onValider}>
              <CheckCircle /> Valider et servir les porteurs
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
              <Trash2 /> Annuler l’événement
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Preparation(props: {
  type: TypeEvenement; fermer: () => void; enregistre: (r: { id: number; numero: string; porteurs: number }) => void;
}) {
  const { type } = props;
  const [donnees, setDonnees] = useState<Awaited<ReturnType<typeof candidatsEvenement>> | null>(null);
  const [choix, setChoix] = useState<TitreCandidat | null>(null);
  const [champs, setChamps] = useState<Champs>(CHAMPS_VIDES);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const bon = type === 'REMBOURSEMENT_BON';

  useEffect(() => {
    candidatsEvenement(type).then((d) => {
      setDonnees(d);
      setChamps((c) => ({ ...c, dateValeur: d.seance }));
    }, (e) => setErreur(messageErreur(e)));
  }, [type]);

  const soumettre = async () => {
    if (!choix) return;
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await preparerEvenement({ ...versParametres(champs), type, idTitre: choix.id }));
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
          <h3>Préparer un {DESIGNATION[type]}</h3>
          <div className="muted">{bon ? 'Bons arrivés à échéance, ou à échéance dans le mois, encore détenus.' : 'Titres détenus aujourd’hui par au moins un compte.'} {AIDE[type]}</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="table-wrap" style={{ maxHeight: 240 }}>
            <table className="tbl dense">
              <thead>
                <tr><th>Titre</th>{bon && <th>Échéance</th>}<th className="num">Nominal</th><th className="num">Porteurs</th><th className="num">Quantité</th></tr>
              </thead>
              <tbody>
                {donnees?.titres.map((t) => (
                  <tr key={t.id} className={choix?.id === t.id ? 'selected' : ''} onClick={() => setChoix(t)}>
                    <td>
                      <div className="mono small">{t.code}</div>
                      <div className="xs muted ellipse">{t.libelle}</div>
                    </td>
                    {bon && <td className="nowrap">{jour(t.dateFin)}{t.aVenir && <div className="xs muted">à venir</div>}</td>}
                    <td className="num nowrap">{t.valeurNominale != null ? nombre(t.valeurNominale) : '—'}</td>
                    <td className="num">{nombre(t.porteurs)}</td>
                    <td className="num">{nombre(t.quantite)}</td>
                  </tr>
                ))}
                {donnees && donnees.titres.length === 0 && (
                  <tr><td colSpan={bon ? 5 : 4} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun titre à traiter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {choix && <ChampsEvenement type={type} champs={champs} changer={(c) => setChamps((x) => ({ ...x, ...c }))} banques={donnees?.banques ?? null} />}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">
            {choix ? `${choix.code} · ${nombre(choix.porteurs)} porteur${choix.porteurs > 1 ? 's' : ''} aujourd’hui` : 'Choisissez un titre'}
          </span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!choix || !complet(type, champs) || envoi} onClick={soumettre}>Préparer et soumettre</button>
        </div>
      </div>
    </div>
  );
}
