import {
  AlertTriangle, Ban, Calculator, CheckCircle, FileText, HandCoins, Plus, Receipt, RefreshCw, Search, ShieldOff, Trash2, Undo2, XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ETATS_AVOIRS,
  ETATS_EXONERATIONS,
  ETATS_FACTURES,
  LIBELLES_RUBRIQUES,
  ONGLETS_CAMPAGNES,
  annulerAvoir,
  annulerCampagne,
  annulerExoneration,
  apercuCampagne,
  compteursFacturation,
  creditableFacture,
  creerCampagne,
  listerAvoirs,
  saisirAvoir,
  validerAvoir,
  detailDroitsSeance,
  droitsJournaliers,
  exclureFacture,
  ficheCampagne,
  listerCampagnes,
  listerExonerations,
  listerFactures,
  messageErreur,
  optionsExoneration,
  preleverFacture,
  rattraperDroitsGarde,
  recalculerCampagne,
  rejeterCampagne,
  saisirExoneration,
  validerCampagne,
  validerExoneration,
  editerEtat,
  editionsArchivees,
  fichierEdition,
  type Avoir,
  type Campagne,
  type EtatAvoir,
  type RubriqueCreditable,
  type CibleExoneration,
  type CompteursFacturation,
  type EtatExoneration,
  type EtatFacture,
  type Exoneration,
  type Facture,
  type FactureCalculee,
  type FicheCampagne,
  type LigneDroitJour,
  type OngletCampagne,
  type Page,
  type SituationCompte,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';
import { Visionneuse } from '../reporting/Bibliotheque';

const ETAT_FACTURE = 'DROIT_DE_GARDE_FACTURE_CLIENT';

type Vue = 'campagnes' | 'factures' | 'avoirs' | 'journalier' | 'exonerations';
const VUES: { code: Vue; libelle: string }[] = [
  { code: 'campagnes', libelle: 'Campagnes' },
  { code: 'factures', libelle: 'Factures' },
  { code: 'avoirs', libelle: 'Avoirs' },
  { code: 'journalier', libelle: 'Calcul quotidien' },
  { code: 'exonerations', libelle: 'Exonérations' },
];

const LIBELLES_CAMPAGNE: Record<OngletCampagne, string> = { EN_ATTENTE: 'En attente', REJETEE: 'Rejetées', VALIDEE: 'Facturées', ANNULEE: 'Annulées' };
const BADGES_CAMPAGNE: Record<OngletCampagne, string> = { EN_ATTENTE: 'badge b-amber', REJETEE: 'badge b-red', VALIDEE: 'badge b-green', ANNULEE: 'badge b-grey' };
export const LIBELLES_FACTURE: Record<EtatFacture, string> = { A_REGLER: 'À régler', REGLEE: 'Réglées', ANNULEE: 'Annulées' };
export const STATUTS_FACTURE: Record<string, { libelle: string; badge: string }> = {
  EN_ATTENTE: { libelle: 'Provisoire', badge: 'badge b-amber' },
  VALIDEE: { libelle: 'À régler', badge: 'badge b-blue' },
  REGLEE: { libelle: 'Réglée', badge: 'badge b-green' },
  ANNULEE: { libelle: 'Annulée', badge: 'badge b-grey' },
};
const LIBELLES_EXONERATION: Record<EtatExoneration, string> = { EN_ATTENTE: 'En attente', VALIDEE: 'Validées', ANNULEE: 'Annulées' };
const LIBELLES_AVOIR: Record<EtatAvoir, string> = { EN_ATTENTE: 'En attente', REGLEE: 'Validés', ANNULEE: 'Annulés' };
const LIBELLES_CIBLE: Record<CibleExoneration, string> = {
  COMPTE: 'Compte', GROUPE: 'Groupe de clients', TITRE: 'Titre', COMPTE_TITRE: 'Titre dans un compte',
};

const taux = (t: number | null) => (t == null ? '—' : `${t.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} %`);
const rubrique = (code: string) => LIBELLES_RUBRIQUES[code] ?? code;

export default function Facturation() {
  const { peut, seance } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const vue = (lire('vue') || 'campagnes') as Vue;
  const [compteurs, setCompteurs] = useState<CompteursFacturation | null>(null);
  const [nouvelle, setNouvelle] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [cle, setCle] = useState(0);
  const saisir = peut('FACTURATION.SAISIR');
  const seanceOuverte = Boolean(seance?.ouverte);

  const rafraichir = () => {
    compteursFacturation().then(setCompteurs, () => undefined);
    setCle((k) => k + 1);
  };
  useEffect(() => {
    compteursFacturation().then(setCompteurs, () => undefined);
  }, [vue]);

  const badgeVue: Partial<Record<Vue, number>> = {
    campagnes: compteurs?.EN_ATTENTE, factures: compteurs?.A_REGLER, avoirs: compteurs?.AVOIRS, exonerations: compteurs?.EXONERATIONS,
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Facturation des droits de garde</h1>
          <div className="muted">
            Droits de garde, conservation DCU et gestion sous mandat, calculés chaque jour de séance sur la valeur du portefeuille
            (taux annuel du barème × jours écoulés / 365), puis facturés par campagne avec TVA et prélevés sur le compte espèces.
          </div>
        </div>
        {saisir && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setNouvelle(true)}>
            <Calculator /> Nouvelle campagne
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>
      )}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="segmente">
        {VUES.map((v) => (
          <button key={v.code} type="button" className={vue === v.code ? 'on' : ''} onClick={() => modifier({ vue: v.code, page: 1, onglet: '', fiche: '' })}>
            {v.libelle}{badgeVue[v.code] ? <span className="count">{nombre(badgeVue[v.code])}</span> : null}
          </button>
        ))}
      </div>

      {vue === 'campagnes' && <VueCampagnes key={cle} compteurs={compteurs} seanceOuverte={seanceOuverte} rafraichir={rafraichir} />}
      {vue === 'factures' && <VueFactures key={cle} seanceOuverte={seanceOuverte} rafraichir={rafraichir} />}
      {vue === 'avoirs' && <VueAvoirs key={cle} seanceOuverte={seanceOuverte} rafraichir={rafraichir} />}
      {vue === 'journalier' && <VueJournalier key={cle} />}
      {vue === 'exonerations' && <VueExonerations key={cle} rafraichir={rafraichir} />}

      {nouvelle && (
        <NouvelleCampagne
          dateSeance={seance?.ouverte?.dateSeance}
          fermer={() => setNouvelle(false)}
          enregistre={(r) => {
            setNouvelle(false);
            setInfo(`${r.numero} : ${nombre(r.factures)} factures, ${montant(r.ttc)} TTC, en attente de validation.`);
            modifier({ vue: 'campagnes', onglet: 'EN_ATTENTE', page: 1, fiche: String(r.id) });
            rafraichir();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Campagnes

function VueCampagnes(props: { compteurs: CompteursFacturation | null; seanceOuverte: boolean; rafraichir: () => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletCampagne;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<Page<Campagne> | null>(null);
  const [fiche, setFiche] = useState<FicheCampagne | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const charger = () => listerCampagnes(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheCampagne(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: (r: unknown) => string, rouvrir = true) => {
    if (!fiche) return;
    const id = fiche.campagne.id;
    setOccupe(true);
    setErreur(null);
    try {
      const r = await action();
      setInfo(message(r));
      charger();
      props.rafraichir();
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
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_CAMPAGNES.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_CAMPAGNE[o]} <span className="count">{props.compteurs ? nombre(props.compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° ou libellé de campagne…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Numéro</th><th>Période</th><th className="num">Factures</th><th className="num">TTC</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((c) => (
                  <tr key={c.id} className={idActif === c.id ? 'selected' : ''} onClick={() => ouvrir(c.id)}>
                    <td className="mono nowrap">{c.numero}</td>
                    <td className="nowrap">{jour(c.debut)} – {jour(c.fin)}</td>
                    <td className="num">{nombre(c.factures)}{c.statut === 'VALIDEE' ? <span className="xs muted"> · {nombre(c.reglees)} réglées</span> : null}</td>
                    <td className="num bold nowrap">{nombre(c.ttc)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune campagne dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <DetailCampagne
            key={fiche.campagne.id}
            fiche={fiche}
            valider={peut('FACTURATION.VALIDER') && props.seanceOuverte}
            auteur={peut('FACTURATION.SAISIR') && props.seanceOuverte && fiche.campagne.saisiPar === moi?.login}
            occupe={occupe}
            onValider={() => agir(() => validerCampagne(fiche.campagne.id), (r) => {
              const v = r as { statut: string; emises?: number; reglees?: number; aRegler?: number };
              return v.statut === 'VALIDEE'
                ? `${fiche.campagne.numero} validée : ${nombre(v.emises ?? 0)} factures émises, ${nombre(v.reglees ?? 0)} prélevées, ${nombre(v.aRegler ?? 0)} à régler.`
                : `${fiche.campagne.numero} : niveau validé.`;
            })}
            onRejeter={(m) => agir(() => rejeterCampagne(fiche.campagne.id, m), () => `${fiche.campagne.numero} rejetée.`)}
            onRecalculer={() => agir(() => recalculerCampagne(fiche.campagne.id), () => `${fiche.campagne.numero} recalculée et soumise de nouveau.`)}
            onAnnuler={(m) => agir(() => annulerCampagne(fiche.campagne.id, m), () => `${fiche.campagne.numero} annulée : la période redevient facturable.`, false)}
            onExclure={(f, x) => agir(() => exclureFacture(f.id, x), () => (x ? `Facture du compte ${f.compte ?? ''} écartée.` : `Facture du compte ${f.compte ?? ''} reprise.`))}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez une campagne pour en voir les factures.'}</div>
          </div>
        )}
      </div>
    </>
  );
}

function Rubriques({ lignes }: { lignes: { code: string; base: number | null; taux: number | null; ht: number; tva: number }[] }) {
  return (
    <div className="xs muted">
      {lignes.map((l) => `${rubrique(l.code)} ${taux(l.taux)} : ${nombre(l.ht)}`).join(' · ')}
    </div>
  );
}

function DetailCampagne(props: {
  fiche: FicheCampagne;
  valider: boolean;
  auteur: boolean;
  occupe: boolean;
  onValider: () => void;
  onRejeter: (motif: string) => void;
  onRecalculer: () => void;
  onAnnuler: (motif: string) => void;
  onExclure: (f: Facture, exclue: boolean) => void;
}) {
  const { fiche } = props;
  const c = fiche.campagne;
  const [motif, setMotif] = useState('');
  const sansValidation = !fiche.etapes.some((x) => x.statut === 'VALIDEE');
  const modifiable = props.auteur && (c.statut === 'REJETEE' || (c.statut === 'EN_ATTENTE' && sansValidation));
  const rejet = fiche.etapes.find((x) => x.statut === 'REJETEE');
  const peutValider = c.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible;

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><Receipt /> Campagne de facturation</span>
          <span className={BADGES_CAMPAGNE[c.statut]}>{LIBELLES_CAMPAGNE[c.statut]}</span>
        </div>
        <div className="montant-principal">{montant(c.ttc)}</div>
        <div className="small">
          <span className="mono">{c.numero}</span> · du {jour(c.debut)} au {jour(c.fin)} · HT {nombre(c.ht)} · TVA {nombre(c.tva)}
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Libellé</dt><dd>{c.libelle ?? '—'}</dd>
          <dt>Calculée par</dt><dd>{c.saisiPar} · séance du {jour(c.dateFacturation)}</dd>
          {c.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{c.motifAnnulation}</dd></>)}
        </dl>

        <div className="table-wrap" style={{ maxHeight: 380 }}>
          <table className="tbl dense">
            <thead><tr><th>Compte</th><th className="num">Encours moyen</th><th className="num">TTC</th><th>État</th>{modifiable && <th />}</tr></thead>
            <tbody>
              {fiche.factures.map((f) => (
                <tr key={f.id} className={f.exclue ? 'muted' : ''}>
                  <td>
                    <div className="mono small">{f.compte ?? 'Compte non visible'}{c.statut === 'VALIDEE' && !f.exclue ? ` · ${f.numero}` : ''}</div>
                    <div className="xs muted ellipse">{f.client ?? ''}</div>
                    <Rubriques lignes={f.lignes} />
                  </td>
                  <td className="num nowrap">{f.valorisation == null ? '—' : nombre(f.valorisation)}</td>
                  <td className="num bold nowrap">{nombre(f.ttc)}</td>
                  <td>
                    {f.exclue
                      ? <span className="badge b-grey">Écartée</span>
                      : <span className={STATUTS_FACTURE[f.statut]?.badge ?? 'badge'}>{STATUTS_FACTURE[f.statut]?.libelle ?? f.statut}</span>}
                  </td>
                  {modifiable && (
                    <td>
                      <button type="button" className={`btn sm ${f.exclue ? 'success' : 'warning'}`} disabled={props.occupe} onClick={() => props.onExclure(f, !f.exclue)}>
                        {f.exclue ? <><Undo2 /> Reprendre</> : <><Ban /> Écarter</>}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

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

        {c.statut === 'REJETEE' && rejet && <div className="banner warn small">Rejetée au niveau {rejet.niveau} : {rejet.motif}</div>}

        {peutValider && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn success" disabled={props.occupe} onClick={props.onValider}>
              <CheckCircle /> Valider, émettre et prélever les factures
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
            <button type="button" className="btn info" disabled={props.occupe} onClick={props.onRecalculer}>
              <RefreshCw /> Recalculer sur les droits du jour
            </button>
            {!peutValider && (
              <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
            )}
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.onAnnuler(motif.trim())}>
              <Trash2 /> Annuler la campagne
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Factures

/** PDF d'une facture ou d'un avoir : l'édition archivée si elle existe, sinon éditée et archivée une fois. */
export function usePdfPiece(setErreur: (m: string | null) => void) {
  const { peut } = useSession();
  const [occupe, setOccupe] = useState<string | null>(null);
  const [vue, setVue] = useState<{ titre: string; url: string; nom: string } | null>(null);
  const ouvrir = async (numero: string, titre: string) => {
    setOccupe(numero);
    setErreur(null);
    try {
      let [edition] = await editionsArchivees(ETAT_FACTURE, { nom: 'Numero', valeur: numero });
      if (!edition && !peut('REPORTING.EDITER')) {
        setErreur('Cette pièce n’a pas encore été éditée : un utilisateur habilité à éditer les états doit l’archiver.');
        return;
      }
      edition ??= await editerEtat(ETAT_FACTURE, { Numero: numero });
      setVue({ titre, url: await fichierEdition(edition.id), nom: edition.nomFichier });
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(null);
    }
  };
  const fermer = () => {
    if (vue) URL.revokeObjectURL(vue.url);
    setVue(null);
  };
  return { ouvrir, fermer, vue, occupe, autorise: peut('REPORTING.CONSULTER') };
}

function VueFactures(props: { seanceOuverte: boolean; rafraichir: () => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const etat = (lire('onglet') || 'A_REGLER') as EtatFacture;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<Page<Facture> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState<number | null>(null);
  const [avoir, setAvoir] = useState<Facture | null>(null);
  const pdf = usePdfPiece(setErreur);
  const prelevable = etat === 'A_REGLER' && peut('FACTURATION.SAISIR') && props.seanceOuverte;
  const creditable = etat !== 'ANNULEE' && peut('FACTURATION.SAISIR') && props.seanceOuverte;
  const imprimable = (f: Facture) => pdf.autorise && (etat !== 'ANNULEE' || f.avoirs > 0);
  const actions = prelevable || creditable || pdf.autorise;

  const charger = () => listerFactures(etat, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [etat, recherche, page]);

  const prelever = async (f: Facture) => {
    setOccupe(f.id);
    setErreur(null);
    try {
      const r = await preleverFacture(f.id);
      setInfo(`${r.numero} prélevée (${r.operation}).`);
      charger();
      props.rafraichir();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(null);
    }
  };

  return (
    <div className="card">
      <div className="tabs">
        {ETATS_FACTURES.map((o) => (
          <button key={o} type="button" className={`tab ${etat === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
            {LIBELLES_FACTURE[o]}
          </button>
        ))}
      </div>
      <div className="card-head filtres-liste">
        <form className="search grow" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisieRecherche.trim(), page: 1 }); }}>
          <Search />
          <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° de facture, compte ou client…" />
        </form>
      </div>
      {erreur && <div className="banner danger" style={{ margin: 12 }}><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok" style={{ margin: 12 }}><CheckCircle /> {info}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Facture</th><th>Compte</th><th>Période</th><th className="num">HT</th><th className="num">TVA</th><th className="num">TTC</th>
              <th>Règlement</th>{actions && <th />}
            </tr>
          </thead>
          <tbody>
            {liste?.lignes.map((f) => (
              <tr key={f.id}>
                <td>
                  <div className="mono small">{f.numero}</div>
                  <div className="xs muted">{jour(f.dateFacture)} · {f.campagne ?? ''}</div>
                </td>
                <td>
                  <div className="mono small">{f.compte ?? '—'}</div>
                  <div className="xs muted ellipse">{f.client ?? ''}</div>
                  <Rubriques lignes={f.lignes} />
                </td>
                <td className="nowrap small">{jour(f.debut)} – {jour(f.fin)}</td>
                <td className="num nowrap">{nombre(f.ht)}</td>
                <td className="num nowrap">{nombre(f.tva)}</td>
                <td className="num nowrap">
                  <div className="bold">{nombre(f.ttc)}</div>
                  {f.avoirs > 0 && (
                    <div className="xs muted">
                      avoirs −{nombre(f.avoirs)}{f.statut === 'VALIDEE' ? <> · reste <strong>{nombre(f.ttc - f.avoirs)}</strong></> : null}
                    </div>
                  )}
                </td>
                <td className="small">
                  {f.operationReglement ? <><span className="mono">{f.operationReglement}</span> · {jour(f.dateReglement)}</> : '—'}
                  {f.avoirEnAttente && <div><span className="badge b-amber">Avoir en attente</span></div>}
                </td>
                {actions && (
                  <td className="nowrap">
                    {imprimable(f) && (
                      <button type="button" className="btn sm info" disabled={pdf.occupe === f.numero} onClick={() => pdf.ouvrir(f.numero, `Facture ${f.numero}`)}>
                        <FileText /> PDF
                      </button>
                    )}
                    {creditable && !f.avoirEnAttente && (
                      <button type="button" className="btn sm" onClick={() => setAvoir(f)} style={{ marginLeft: 6 }}>
                        <Undo2 /> Avoir
                      </button>
                    )}
                    {prelevable && (
                      <button type="button" className="btn sm success" disabled={occupe === f.id} onClick={() => prelever(f)} style={{ marginLeft: 6 }}>
                        <HandCoins /> Prélever
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune facture dans cet onglet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
      {pdf.vue && <Visionneuse {...pdf.vue} fermer={pdf.fermer} />}
      {avoir && (
        <NouvelAvoir
          facture={avoir}
          fermer={() => setAvoir(null)}
          enregistre={(ttc) => {
            setAvoir(null);
            setInfo(`Avoir de ${montant(ttc)} sur la facture ${avoir.numero} saisi : il s’applique une fois validé par un autre utilisateur.`);
            charger();
            props.rafraichir();
          }}
        />
      )}
    </div>
  );
}

function NouvelAvoir(props: { facture: Facture; fermer: () => void; enregistre: (ttc: number) => void }) {
  const f = props.facture;
  const [rubriques, setRubriques] = useState<RubriqueCreditable[] | null>(null);
  const [montants, setMontants] = useState<Record<string, string>>({});
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    creditableFacture(f.id).then((r) => {
      setRubriques(r.rubriques);
      setMontants(Object.fromEntries(r.rubriques.map((x) => [x.code, x.resteHt > 0 ? String(x.resteHt) : ''])));
    }, (e) => setErreur(messageErreur(e)));
  }, [f.id]);

  const lignes = (rubriques ?? []).flatMap((r) => {
    const ht = Math.round(Number(montants[r.code]?.replace(/\s/g, '').replace(',', '.') || 0));
    if (!ht) return [];
    return [{ ...r, ht, tva: ht === r.resteHt ? r.resteTva : Math.min(r.resteTva, Math.round((ht * r.tauxTva) / 100)) }];
  });
  const total = lignes.reduce((s, l) => s + l.ht + l.tva, 0);
  const excessive = lignes.find((l) => l.ht > l.resteHt || l.ht < 0);
  const integral = Boolean(rubriques?.length) && rubriques!.every((r) => (lignes.find((l) => l.code === r.code)?.ht ?? 0) === r.resteHt);
  const pret = lignes.length > 0 && !excessive && motif.trim().length >= 10;

  const enregistrer = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await saisirAvoir(f.id, { lignes: integral ? null : lignes.map((l) => ({ code: l.code, ht: l.ht })), motif: motif.trim() });
      props.enregistre(r.ttc);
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
          <h3>Avoir sur la facture {f.numero}</h3>
          <div className="muted">
            {f.compte} · {f.client} — {f.statut === 'REGLEE'
              ? 'facture réglée : l’avoir sera remboursé sur le compte espèces du client.'
              : 'facture à régler : l’avoir réduira le montant à prélever, et l’annulera s’il la couvre entièrement.'}
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Rubrique</th><th className="num">Reste à créditer HT</th><th className="num">Avoir HT</th><th className="num">TVA</th></tr>
              </thead>
              <tbody>
                {rubriques?.map((r) => {
                  const l = lignes.find((x) => x.code === r.code);
                  return (
                    <tr key={r.code}>
                      <td className="small">{rubrique(r.code)}</td>
                      <td className="num nowrap">{nombre(r.resteHt)}</td>
                      <td className="num">
                        <input className="input num" style={{ width: 140 }} inputMode="numeric" disabled={r.resteHt <= 0}
                          value={montants[r.code] ?? ''} onChange={(e) => setMontants({ ...montants, [r.code]: e.target.value })} />
                      </td>
                      <td className="num nowrap">{l ? nombre(l.tva) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr><td colSpan={3} className="bold">Montant de l’avoir TTC{integral ? ' (avoir total)' : ''}</td><td className="num bold nowrap">{nombre(total)}</td></tr>
              </tfoot>
            </table>
          </div>
          {excessive && <div className="banner warn"><AlertTriangle /> {rubrique(excessive.code)} : le montant dépasse ce qui reste à créditer.</div>}
          <div className="field">
            <label>Motif *</label>
            <input className="input" value={motif} maxLength={450} onChange={(e) => setMotif(e.target.value)}
              placeholder="Erreur de valorisation, exonération accordée le …" />
            <div className="xs muted">Imprimé sur l’avoir remis au client.</div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={enregistrer}><Undo2 /> Saisir l’avoir</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Avoirs

const ISSUES_AVOIR = { REMBOURSE: 'remboursé sur le compte espèces', IMPUTE: 'déduit de la facture à régler', FACTURE_ANNULEE: 'facture soldée et annulée' };

function VueAvoirs(props: { seanceOuverte: boolean; rafraichir: () => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const statut = (lire('onglet') || 'EN_ATTENTE') as EtatAvoir;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<Page<Avoir> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState<number | null>(null);
  const [annulation, setAnnulation] = useState<{ id: number; motif: string } | null>(null);
  const pdf = usePdfPiece(setErreur);

  const charger = () => listerAvoirs(statut, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [statut, recherche, page]);

  const agir = async (id: number, action: () => Promise<string>) => {
    setOccupe(id);
    setErreur(null);
    try {
      setInfo(await action());
      setAnnulation(null);
      charger();
      props.rafraichir();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(null);
    }
  };
  const valider = (x: Avoir) => agir(x.id, async () => {
    const r = await validerAvoir(x.id);
    return `Avoir ${r.numero} validé : ${montant(r.ttc)} ${ISSUES_AVOIR[r.issue]}${r.operation ? ` (${r.operation})` : ''}.`;
  });

  return (
    <div className="card">
      <div className="tabs">
        {ETATS_AVOIRS.map((o) => (
          <button key={o} type="button" className={`tab ${statut === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
            {LIBELLES_AVOIR[o]}
          </button>
        ))}
      </div>
      <div className="card-head filtres-liste">
        <form className="search grow" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisieRecherche.trim(), page: 1 }); }}>
          <Search />
          <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° d’avoir, de facture, compte ou client…" />
        </form>
        <div className="xs muted">Un avoir se saisit depuis l’onglet Factures, sur une facture à régler ou réglée.</div>
      </div>
      {!props.seanceOuverte && statut === 'EN_ATTENTE' && (
        <div className="banner warn" style={{ margin: 12 }}><AlertTriangle /> Aucune séance ouverte : un avoir ne se valide pas (RGM-015).</div>
      )}
      {erreur && <div className="banner danger" style={{ margin: 12 }}><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok" style={{ margin: 12 }}><CheckCircle /> {info}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Avoir</th><th>Facture</th><th>Compte</th><th>Motif</th><th className="num">HT</th><th className="num">TVA</th><th className="num">TTC</th><th />
            </tr>
          </thead>
          <tbody>
            {liste?.lignes.map((x) => (
              <tr key={x.id}>
                <td>
                  <div className="mono small">{x.numero}</div>
                  <div className="xs muted">{jour(x.dateAvoir)} · {x.saisiPar}</div>
                </td>
                <td>
                  <div className="mono small">{x.facture}</div>
                  <span className={STATUTS_FACTURE[x.statutFacture]?.badge ?? 'badge'}>{STATUTS_FACTURE[x.statutFacture]?.libelle ?? x.statutFacture}</span>
                </td>
                <td>
                  <div className="mono small">{x.compte ?? '—'}</div>
                  <div className="xs muted ellipse">{x.client ?? ''}</div>
                  <Rubriques lignes={x.lignes} />
                </td>
                <td className="small">
                  <div className="ellipse" style={{ maxWidth: 280 }} title={x.motif}>{x.motif}</div>
                  {x.statut === 'REGLEE' && (
                    <div className="xs muted">{x.operation ? <>Remboursé · <span className="mono">{x.operation}</span></> : 'Déduit de la facture'}</div>
                  )}
                </td>
                <td className="num nowrap">{nombre(x.ht)}</td>
                <td className="num nowrap">{nombre(x.tva)}</td>
                <td className="num bold nowrap">{nombre(x.ttc)}</td>
                <td className="nowrap">
                  {x.statut === 'EN_ATTENTE' && (
                    <div className="row" style={{ gap: 6 }}>
                      {peut('FACTURATION.VALIDER') && x.saisiPar !== moi?.login && (
                        <button type="button" className="btn sm success" disabled={occupe === x.id || !props.seanceOuverte} onClick={() => valider(x)}>
                          <CheckCircle /> Valider
                        </button>
                      )}
                      {peut('FACTURATION.SAISIR') && (
                        <button type="button" className="btn sm danger" disabled={occupe === x.id} onClick={() => setAnnulation({ id: x.id, motif: '' })}>
                          <XCircle /> Annuler
                        </button>
                      )}
                    </div>
                  )}
                  {x.statut === 'REGLEE' && pdf.autorise && (
                    <button type="button" className="btn sm info" disabled={pdf.occupe === x.numero} onClick={() => pdf.ouvrir(x.numero, `Avoir ${x.numero}`)}>
                      <FileText /> PDF
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun avoir dans cet onglet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
      {pdf.vue && <Visionneuse {...pdf.vue} fermer={pdf.fermer} />}

      {annulation && (
        <div className="overlay center">
          <div className="modal">
            <div className="modal-head"><h3>Annuler l’avoir</h3></div>
            <div className="modal-body">
              <input className="input" autoFocus value={annulation.motif} onChange={(e) => setAnnulation({ ...annulation, motif: e.target.value })}
                placeholder="Motif (10 caractères au moins)" />
            </div>
            <div className="modal-foot">
              <span className="grow" />
              <button type="button" className="btn close" onClick={() => setAnnulation(null)}>Fermer</button>
              <button type="button" className="btn danger" disabled={annulation.motif.trim().length < 10 || occupe === annulation.id}
                onClick={() => agir(annulation.id, async () => {
                  await annulerAvoir(annulation.id, annulation.motif.trim());
                  return 'Avoir annulé.';
                })}>
                <Ban /> Annuler l’avoir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Calcul quotidien

function VueJournalier() {
  const { peut } = useSession();
  const [donnees, setDonnees] = useState<Awaited<ReturnType<typeof droitsJournaliers>> | null>(null);
  const [choisie, setChoisie] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Page<LigneDroitJour> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  const charger = () => droitsJournaliers().then(setDonnees, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, []);
  useEffect(() => {
    setDetail(null);
    if (choisie != null) detailDroitsSeance(choisie, page).then(setDetail, (e) => setErreur(messageErreur(e)));
  }, [choisie, page]);

  const rattraper = async () => {
    setOccupe(true);
    setErreur(null);
    try {
      const r = await rattraperDroitsGarde();
      setInfo(`${nombre(r.seances)} séances calculées, ${nombre(r.lignes)} lignes de droits.`);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="stack">
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      {donnees && (
        <div className="row-between banner">
          <span>
            Droits non facturés : <strong>{montant(donnees.nonFacture.total)}</strong> TTC
            {donnees.nonFacture.depuis ? ` depuis la séance du ${jour(donnees.nonFacture.depuis)}` : ''}.
            {donnees.enRetard > 0 && <> {nombre(donnees.enRetard)} séances clôturées ne sont pas encore calculées.</>}
          </span>
          {donnees.enRetard > 0 && peut('FACTURATION.SAISIR') && (
            <button type="button" className="btn warning sm" disabled={occupe} onClick={rattraper}><RefreshCw /> Calculer les séances en retard</button>
          )}
        </div>
      )}
      <div className="especes-grille">
        <div className="card">
          <div className="card-head"><strong>Séances</strong></div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Séance</th><th className="num">Comptes</th><th className="num">Valorisation</th><th className="num">TTC</th></tr></thead>
              <tbody>
                {donnees?.seances.map((s) => (
                  <tr key={s.id} className={choisie === s.id ? 'selected' : ''} onClick={() => { setChoisie(s.id); setPage(1); }}>
                    <td className="nowrap">
                      {jour(s.dateSeance)}{' '}
                      {s.statut === 'OUVERTE'
                        ? <span className="badge b-blue">Ouverte</span>
                        : s.calcule ? null : <span className="badge b-amber">Non calculée</span>}
                    </td>
                    <td className="num">{nombre(s.comptes)}</td>
                    <td className="num nowrap">{nombre(s.valorisation)}</td>
                    <td className="num bold nowrap">{nombre(s.total, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card detail-mouvement">
          {choisie == null ? (
            <div className="card-body small muted">Sélectionnez une séance pour voir ses droits par compte et par titre.</div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead>
                    <tr><th>Compte · titre</th><th className="num">Valorisation</th><th className="num">Garde</th><th className="num">DCU</th><th className="num">Gestion</th><th className="num">TTC</th></tr>
                  </thead>
                  <tbody>
                    {detail?.lignes.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <div className="mono small">{l.compte ?? 'Compte non visible'} · {l.titre}</div>
                          <div className="xs muted ellipse">{nombre(l.quantite)} × {l.cours == null ? '—' : nombre(l.cours, 2)}{l.facture ? ` · ${l.facture}` : ''}</div>
                        </td>
                        <td className="num nowrap">{nombre(l.valorisation)}</td>
                        <td className="num nowrap">{nombre(l.droitGarde, 2)}</td>
                        <td className="num nowrap">{nombre(l.comval + l.comActif, 2)}</td>
                        <td className="num nowrap">{nombre(l.gestion, 2)}</td>
                        <td className="num bold nowrap">{nombre(l.total, 2)}</td>
                      </tr>
                    ))}
                    {detail && detail.lignes.length === 0 && (
                      <tr><td colSpan={6} className="muted small" style={{ textAlign: 'center', padding: 24 }}>Aucun droit pour cette séance.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {detail && <Pagination page={page} suivante={detail.suivante} changer={setPage} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Exonérations

function VueExonerations(props: { rafraichir: () => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const statut = (lire('onglet') || 'EN_ATTENTE') as EtatExoneration;
  const [liste, setListe] = useState<Page<Exoneration> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [saisie, setSaisie] = useState(false);
  const [annulation, setAnnulation] = useState<{ id: number; motif: string } | null>(null);

  const charger = () => listerExonerations(statut, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [statut, page]);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    setErreur(null);
    try {
      await action();
      setInfo(message);
      setAnnulation(null);
      charger();
      props.rafraichir();
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const cible = (x: Exoneration) =>
    x.typeCible === 'GROUPE' ? x.groupe : x.typeCible === 'TITRE' ? x.titre : x.typeCible === 'COMPTE_TITRE' ? `${x.compte ?? '—'} · ${x.titre}` : x.compte;

  return (
    <div className="card">
      <div className="row-between" style={{ paddingRight: 12 }}>
        <div className="tabs">
          {ETATS_EXONERATIONS.map((o) => (
            <button key={o} type="button" className={`tab ${statut === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
              {LIBELLES_EXONERATION[o]}
            </button>
          ))}
        </div>
        {peut('FACTURATION.SAISIR') && (
          <button type="button" className="btn primary sm" onClick={() => setSaisie(true)}><Plus /> Nouvelle exonération</button>
        )}
      </div>
      {erreur && <div className="banner danger" style={{ margin: 12 }}><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok" style={{ margin: 12 }}><CheckCircle /> {info}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Cible</th><th>Rubrique</th><th>Période</th><th>Motif</th><th>Saisie</th><th /></tr></thead>
          <tbody>
            {liste?.lignes.map((x) => (
              <tr key={x.id}>
                <td>
                  <div className="small">{cible(x) ?? '—'}</div>
                  <div className="xs muted">{LIBELLES_CIBLE[x.typeCible]}</div>
                </td>
                <td className="small">{x.rubrique ? rubrique(x.rubrique) : 'Toutes les rubriques'}</td>
                <td className="nowrap small">{jour(x.dateDebut)} – {x.dateFin ? jour(x.dateFin) : 'sans fin'}</td>
                <td className="small"><div className="ellipse" style={{ maxWidth: 320 }}>{x.motif ?? '—'}</div></td>
                <td className="xs muted">{x.saisiPar}{x.validePar ? ` · validée par ${x.validePar}` : ''}</td>
                <td className="nowrap">
                  {x.statut === 'EN_ATTENTE' && (
                    <div className="row" style={{ gap: 6 }}>
                      {peut('FACTURATION.VALIDER') && x.saisiPar !== moi?.login && (
                        <button type="button" className="btn sm success" onClick={() => agir(() => validerExoneration(x.id), 'Exonération validée.')}>
                          <CheckCircle /> Valider
                        </button>
                      )}
                      {peut('FACTURATION.SAISIR') && (
                        <button type="button" className="btn sm danger" onClick={() => setAnnulation({ id: x.id, motif: '' })}><XCircle /> Annuler</button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucune exonération dans cet onglet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}

      {annulation && (
        <div className="overlay center">
          <div className="modal">
            <div className="modal-head"><h3>Annuler l’exonération</h3></div>
            <div className="modal-body">
              <input className="input" autoFocus value={annulation.motif} onChange={(e) => setAnnulation({ ...annulation, motif: e.target.value })}
                placeholder="Motif (10 caractères au moins)" />
            </div>
            <div className="modal-foot">
              <span className="grow" />
              <button type="button" className="btn close" onClick={() => setAnnulation(null)}>Fermer</button>
              <button type="button" className="btn danger" disabled={annulation.motif.trim().length < 10}
                onClick={() => agir(() => annulerExoneration(annulation.id, annulation.motif.trim()), 'Exonération annulée.')}>
                <ShieldOff /> Annuler l’exonération
              </button>
            </div>
          </div>
        </div>
      )}
      {saisie && (
        <NouvelleExoneration
          fermer={() => setSaisie(false)}
          enregistree={() => {
            setSaisie(false);
            setInfo('Exonération saisie : elle s’applique une fois validée par un autre utilisateur.');
            modifier({ onglet: 'EN_ATTENTE', page: 1 });
            charger();
            props.rafraichir();
          }}
        />
      )}
    </div>
  );
}

function NouvelleExoneration(props: { fermer: () => void; enregistree: () => void }) {
  const [options, setOptions] = useState<Awaited<ReturnType<typeof optionsExoneration>> | null>(null);
  const [typeCible, setTypeCible] = useState<CibleExoneration>('COMPTE');
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [groupe, setGroupe] = useState('');
  const [titre, setTitre] = useState('');
  const [codeRubrique, setCodeRubrique] = useState('');
  const [dateDebut, setDateDebut] = useState('');
  const [dateFin, setDateFin] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    optionsExoneration().then(setOptions, (e) => setErreur(messageErreur(e)));
  }, []);

  const veutCompte = typeCible === 'COMPTE' || typeCible === 'COMPTE_TITRE';
  const veutTitre = typeCible === 'TITRE' || typeCible === 'COMPTE_TITRE';
  const pret = dateDebut && motif.trim().length >= 10 && (!veutCompte || compte) && (!veutTitre || titre) && (typeCible !== 'GROUPE' || groupe);

  const enregistrer = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      await saisirExoneration({
        typeCible,
        idCompteTitre: veutCompte ? compte!.idCompteTitre : null,
        idGroupeClient: typeCible === 'GROUPE' ? Number(groupe) : null,
        idTitre: veutTitre ? Number(titre) : null,
        codeRubrique: codeRubrique || null,
        dateDebut,
        dateFin: dateFin || null,
        motif: motif.trim(),
      });
      props.enregistree();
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
          <h3>Nouvelle exonération de facturation</h3>
          <div className="muted">S’ajoute aux exonérations des fiches (comptes du personnel, titres non facturables) ; validée par un autre utilisateur (RGM-065).</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="tabs">
            {(Object.keys(LIBELLES_CIBLE) as CibleExoneration[]).map((c) => (
              <button key={c} type="button" className={`tab ${typeCible === c ? 'on' : ''}`} onClick={() => setTypeCible(c)}>{LIBELLES_CIBLE[c]}</button>
            ))}
          </div>
          {veutCompte && (compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} />)}
          <div className="form-grid">
            {typeCible === 'GROUPE' && (
              <div className="field">
                <label>Groupe de clients *</label>
                <select className="input" value={groupe} onChange={(e) => setGroupe(e.target.value)}>
                  <option value="">—</option>
                  {options?.groupes.map((g) => <option key={g.id} value={g.id}>{g.libelle}</option>)}
                </select>
              </div>
            )}
            {veutTitre && (
              <div className="field">
                <label>Titre *</label>
                <select className="input" value={titre} onChange={(e) => setTitre(e.target.value)}>
                  <option value="">—</option>
                  {options?.titres.map((t) => <option key={t.id} value={t.id}>{t.code} · {t.libelle}</option>)}
                </select>
              </div>
            )}
            <div className="field">
              <label>Rubrique</label>
              <select className="input" value={codeRubrique} onChange={(e) => setCodeRubrique(e.target.value)}>
                <option value="">Toutes les rubriques</option>
                {options?.rubriques.map((r) => <option key={r.code} value={r.code}>{rubrique(r.code)}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Du *</label>
              <input className="input" type="date" value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} />
            </div>
            <div className="field">
              <label>Au</label>
              <input className="input" type="date" value={dateFin} onChange={(e) => setDateFin(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Motif et justificatif *</label>
            <input className="input" value={motif} maxLength={500} onChange={(e) => setMotif(e.target.value)} placeholder="Convention du …, décision de la direction du …" />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={enregistrer}><FileText /> Enregistrer</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Nouvelle campagne

function NouvelleCampagne(props: {
  dateSeance: string | undefined;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string; factures: number; ttc: number }) => void;
}) {
  const annee = (props.dateSeance ?? new Date().toISOString()).slice(0, 4);
  const veille = props.dateSeance
    ? new Date(Date.parse(`${props.dateSeance}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    : '';
  const [debut, setDebut] = useState(`${annee}-01-01`);
  const [fin, setFin] = useState(veille);
  const [libelle, setLibelle] = useState('');
  const [apercu, setApercu] = useState<Awaited<ReturnType<typeof apercuCampagne>> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  useEffect(() => setApercu(null), [debut, fin]);

  const voir = async () => {
    setErreur(null);
    setOccupe(true);
    try {
      setApercu(await apercuCampagne({ debut, fin }));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const lancer = async () => {
    setErreur(null);
    setOccupe(true);
    try {
      props.enregistre(await creerCampagne({ debut, fin, libelle: libelle.trim() || null }));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Nouvelle campagne de droits de garde</h3>
          <div className="muted">
            Période close avant la séance ouverte. Les séances clôturées non encore calculées le sont d’abord ; chaque compte reçoit une
            facture provisoire, numérotée et prélevée à la validation.
          </div>
        </div>
        <div className="modal-body stack">
          <div className="form-grid">
            <div className="field"><label>Du *</label><input className="input" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} /></div>
            <div className="field"><label>Au *</label><input className="input" type="date" value={fin} onChange={(e) => setFin(e.target.value)} /></div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder={`Droits de garde ${annee}`} />
            </div>
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {apercu && (
            <>
              <div className="small">
                Du {jour(apercu.debut)} au {jour(apercu.fin)} · <strong>{nombre(apercu.totaux.factures)}</strong> factures ·
                HT {montant(apercu.totaux.ht)} · TVA {montant(apercu.totaux.tva)} · <strong>TTC {montant(apercu.totaux.ttc)}</strong>
                {apercu.rattrapage.seances > 0 && <> · {nombre(apercu.rattrapage.seances)} séances à calculer d’abord</>}
              </div>
              {apercu.factures.length > 0 ? (
                <div className="table-wrap" style={{ maxHeight: 340 }}>
                  <table className="tbl dense">
                    <thead><tr><th>Compte</th><th className="num">Encours moyen</th><th className="num">HT</th><th className="num">TVA</th><th className="num">TTC</th></tr></thead>
                    <tbody>
                      {apercu.factures.map((f: FactureCalculee) => (
                        <tr key={f.idCompteTitre}>
                          <td>
                            <div className="mono small">{f.compte ?? 'Compte non visible'}</div>
                            <div className="xs muted ellipse">{f.client ?? ''}</div>
                            <Rubriques lignes={f.lignes} />
                          </td>
                          <td className="num nowrap">{nombre(f.valorisation)}</td>
                          <td className="num nowrap">{nombre(f.ht)}</td>
                          <td className="num nowrap">{nombre(f.tva)}</td>
                          <td className="num bold nowrap">{nombre(f.ttc)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="banner warn small"><AlertTriangle /> Aucun droit à facturer sur cette période : vérifiez le barème (Groupes et barèmes).</div>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn info" disabled={!debut || !fin || occupe} onClick={voir}><Search /> Aperçu</button>
          <button type="button" className="btn primary" disabled={!apercu || apercu.factures.length === 0 || occupe} onClick={lancer}>
            <Calculator /> Lancer la campagne
          </button>
        </div>
      </div>
    </div>
  );
}
