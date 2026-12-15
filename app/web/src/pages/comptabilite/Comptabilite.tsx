import {
  AlertTriangle, BookOpen, CheckCircle, Info, Download, FilePlus2, FileSpreadsheet, FileText, FileUp, Lock, LockOpen, Pencil, Plus, Search, Trash2, Undo2, XCircle,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { apercuEtat, exporterEtat, messageErreur, type Page } from '../../api';
import {
  ETATS_COMPTABLES,
  balanceGenerale,
  balanceTiers,
  grandLivre,
  journalComptable,
  type ApercuANouveaux,
  type BalanceGenerale,
  type BalanceTiers,
  type CritereEtatComptable,
  type EtatComptable,
  type GrandLivre,
  type JournalComptable,
  type MontantsBalance,
  AXES_AFFECTATION,
  COMPOSANTES_AFFECTABLES,
  LIBELLES_COMPOSANTE,
  LIBELLES_TYPE_JOURNAL,
  enregistrerAffectation,
  exporterSchemas,
  importerSchemas,
  listerAffectations,
  terminerAffectation,
  valeursAxes,
  type Affectation,
  type AxeAffectation,
  STATUTS_LOT,
  TYPES_JOURNAL,
  annulerLot,
  apercuANouveaux,
  apercuExport,
  cloturerPeriode,
  compteursCompta,
  contrePasserPiece,
  controlesCompta,
  creerANouveaux,
  creerLot,
  creerPiece,
  enregistrerCompteGeneral,
  enregistrerJournal,
  enregistrerVersionSchema,
  ficheLot,
  fichePiece,
  listerComptesGeneraux,
  listerJournaux,
  listerLots,
  listerPeriodes,
  listerPieces,
  listerSchemas,
  modifierPiece,
  optionsCompta,
  ouvrirExercice,
  rouvrirPeriode,
  supprimerPiece,
  telechargerLot,
  typesSansSchema,
  validerLot,
  validerPiece,
  type ApercuExport,
  type CompteGeneral,
  type CompteOption,
  type CompteursCompta,
  type ControlesCompta,
  type FiltrePieces,
  type Journal,
  type LignePiece,
  type LotExport,
  type OptionsCompta,
  type PeriodeComptable,
  type Piece,
  type SaisieCompteGeneral,
  type Schema,
  type Sens,
  type StatutLot,
  type StatutPiece,
  type TypeJournal,
  type TypeSansSchema,
} from '../../api/comptabilite';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, jour, nombre } from '../../format';
import { useSession } from '../../session';
import { Visionneuse } from '../reporting/Bibliotheque';

type Vue = 'ecritures' | 'etats' | 'plan' | 'journaux' | 'schemas' | 'affectations' | 'periodes' | 'exports' | 'controles';
const VUES: { code: Vue; libelle: string }[] = [
  { code: 'ecritures', libelle: 'Écritures' },
  { code: 'etats', libelle: 'États' },
  { code: 'plan', libelle: 'Plan de comptes' },
  { code: 'journaux', libelle: 'Journaux' },
  { code: 'schemas', libelle: 'Schémas' },
  { code: 'affectations', libelle: 'Affectations' },
  { code: 'periodes', libelle: 'Périodes' },
  { code: 'exports', libelle: 'Exports vers Sage' },
  { code: 'controles', libelle: 'Contrôles' },
];

const STATUTS: Record<StatutPiece, { libelle: string; badge: string }> = {
  BROUILLON: { libelle: 'Brouillon', badge: 'badge b-amber' },
  VALIDEE: { libelle: 'Validée', badge: 'badge b-green' },
  EXPORTEE: { libelle: 'Exportée', badge: 'badge b-blue' },
};
const STATUTS_LOTS: Record<StatutLot, { libelle: string; onglet: string; badge: string }> = {
  EN_ATTENTE: { libelle: 'En attente', onglet: 'En attente', badge: 'badge b-amber' },
  VALIDE: { libelle: 'Exporté', onglet: 'Exportés', badge: 'badge b-green' },
  ANNULE: { libelle: 'Annulé', onglet: 'Annulés', badge: 'badge b-grey' },
};

const somme = (n: number) => nombre(n, 4);
const montantSaisi = (v: string) => {
  const n = Number(v.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10_000) / 10_000 : 0;
};
const libelleCompte = (c: CompteOption) => `${c.numero} — ${c.libelle}`;

/** Quand la fiche passe sous la liste (écran étroit), l'ouvrir la fait défiler jusqu'à elle. */
function useDefilementFiche(cle: number | null | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cle && window.matchMedia('(max-width: 1180px)').matches) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [cle]);
  return ref;
}

/** Options des formulaires, chargées une fois par écran. */
function useOptions() {
  const [options, setOptions] = useState<OptionsCompta | null>(null);
  useEffect(() => {
    optionsCompta().then(setOptions, () => undefined);
  }, []);
  return options;
}

/** Choix d'un compte de détail parmi les comptes actifs, par numéro ou intitulé. */
function ChoixCompte(props: { comptes: CompteOption[]; valeur: number | null; changer: (id: number | null) => void; requis?: boolean }) {
  const actuel = props.comptes.find((c) => c.id === props.valeur);
  const [saisie, setSaisie] = useState(actuel ? libelleCompte(actuel) : '');
  useEffect(() => {
    if (actuel) setSaisie(libelleCompte(actuel));
  }, [actuel?.id]);
  return (
    <input
      className="input mono"
      list="comptes-detail"
      value={saisie}
      required={props.requis}
      placeholder="N° ou intitulé…"
      onChange={(e) => {
        setSaisie(e.target.value);
        const numero = e.target.value.split(' — ')[0]!.trim();
        props.changer(props.comptes.find((c) => c.numero === numero)?.id ?? null);
      }}
    />
  );
}

function ListeComptes({ comptes }: { comptes: CompteOption[] }) {
  return (
    <datalist id="comptes-detail">
      {comptes.map((c) => <option key={c.id} value={libelleCompte(c)} />)}
    </datalist>
  );
}

export default function Comptabilite() {
  const { peut } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const vue = (lire('vue') || 'ecritures') as Vue;
  const [compteurs, setCompteurs] = useState<CompteursCompta | null>(null);
  const [cle, setCle] = useState(0);

  const rafraichir = () => {
    compteursCompta().then(setCompteurs, () => undefined);
    setCle((k) => k + 1);
  };
  useEffect(() => {
    compteursCompta().then(setCompteurs, () => undefined);
  }, [vue]);

  const anomalies = compteurs ? compteurs.desequilibrees + compteurs.operationsSansEcriture : 0;
  const badgeVue: Partial<Record<Vue, number>> = {
    ecritures: compteurs?.brouillons, exports: compteurs?.lotsEnAttente, controles: anomalies,
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Comptabilité</h1>
          <div className="muted">
            Chaque opération validée produit sa pièce selon le schéma de son type (RGM-075). La comptabilité y ajoute ses pièces manuelles,
            validées par une seconde personne, clôture les périodes et remet les écritures à Sage Saari par lots Excel.
          </div>
        </div>
      </div>

      {compteurs && (compteurs.aExporter > 0 || anomalies > 0) && (
        <div className={`banner ${anomalies ? 'warn' : 'info'} small`}>
          <AlertTriangle />
          {nombre(compteurs.aExporter)} pièce(s) validée(s) à exporter
          {compteurs.desequilibrees > 0 && <> · {nombre(compteurs.desequilibrees)} pièce(s) déséquilibrée(s)</>}
          {compteurs.operationsSansEcriture > 0 && <> · {nombre(compteurs.operationsSansEcriture)} opération(s) validée(s) sans écriture</>}
        </div>
      )}

      <div className="segmente">
        {VUES.map((v) => (
          <button key={v.code} type="button" className={vue === v.code ? 'on' : ''}
            onClick={() => modifier({ vue: v.code, page: 1, onglet: '', fiche: '', q: '', compte: '', journal: '', du: '', au: '', etat: '', regroupement: '' })}>
            {v.libelle}{badgeVue[v.code] ? <span className="count">{nombre(badgeVue[v.code])}</span> : null}
          </button>
        ))}
      </div>

      {vue === 'ecritures' && <VueEcritures key={cle} rafraichir={rafraichir} />}
      {vue === 'etats' && <VueEtats key={cle} />}
      {vue === 'plan' && <VuePlan key={cle} parametrer={peut('COMPTA.PARAMETRER')} />}
      {vue === 'journaux' && <VueJournaux key={cle} parametrer={peut('COMPTA.PARAMETRER')} />}
      {vue === 'schemas' && <VueSchemas key={cle} parametrer={peut('COMPTA.PARAMETRER')} />}
      {vue === 'affectations' && <VueAffectations key={cle} parametrer={peut('COMPTA.PARAMETRER')} />}
      {vue === 'periodes' && <VuePeriodes key={cle} rafraichir={rafraichir} />}
      {vue === 'exports' && <VueExports key={cle} rafraichir={rafraichir} />}
      {vue === 'controles' && <VueControles key={cle} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Écritures

const ONGLETS_PIECES: { code: '' | StatutPiece; libelle: string }[] = [
  { code: '', libelle: 'Toutes' },
  { code: 'BROUILLON', libelle: 'Brouillons' },
  { code: 'VALIDEE', libelle: 'Validées' },
  { code: 'EXPORTEE', libelle: 'Exportées' },
];

function VueEcritures(props: { rafraichir: () => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const options = useOptions();
  const filtre: FiltrePieces = {
    statut: (lire('onglet') || undefined) as StatutPiece | undefined,
    origine: (lire('origine') || undefined) as FiltrePieces['origine'],
    idJournal: lire('journal') ? Number(lire('journal')) : undefined,
    debut: lire('du') || undefined,
    fin: lire('au') || undefined,
    compte: lire('compte') || undefined,
    recherche: lire('q') || undefined,
  };
  const cleFiltre = JSON.stringify(filtre);
  const [saisieRecherche, setSaisieRecherche] = useState(filtre.recherche ?? '');
  const [saisieCompte, setSaisieCompte] = useState(filtre.compte ?? '');
  const [liste, setListe] = useState<Page<Piece> | null>(null);
  const [fiche, setFiche] = useState<{ piece: Piece; lignes: LignePiece[] } | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [edition, setEdition] = useState<{ piece: Piece; lignes: LignePiece[] } | 'nouvelle' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);
  const refFiche = useDefilementFiche(fiche?.piece.id);

  const charger = () => listerPieces(filtre, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [cleFiltre, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await fichePiece(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: (r: unknown) => string, rouvrir: number | null) => {
    setOccupe(true);
    setErreur(null);
    try {
      const r = await action();
      setInfo(message(r));
      charger();
      props.rafraichir();
      if (rouvrir) await ouvrir(rouvrir);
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
    modifier({ q: saisieRecherche.trim(), compte: saisieCompte.trim(), page: 1 });
  };

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="compta-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_PIECES.map((o) => (
              <button key={o.code} type="button" className={`tab ${(filtre.statut ?? '') === o.code ? 'on' : ''}`} onClick={() => modifier({ onglet: o.code, page: 1 })}>
                {o.libelle}
              </button>
            ))}
            <span className="grow" />
            {peut('COMPTA.SAISIR') && (
              <button type="button" className="btn sm primary" style={{ alignSelf: 'center', marginRight: 8 }} onClick={() => setEdition('nouvelle')}>
                <FilePlus2 /> Nouvelle pièce
              </button>
            )}
          </div>
          <form className="card-head filtres-liste compta-filtres" onSubmit={rechercher}>
            <div className="search grow">
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° de pièce, libellé, opération…" />
            </div>
            <input className="input mono" style={{ width: 110 }} value={saisieCompte} onChange={(e) => { setSaisieCompte(e.target.value); if (!e.target.value.trim()) modifier({ compte: '' }); }} placeholder="Compte…" title="Numéro ou début de numéro (706, 4731…)" />
            <select className="input" value={filtre.idJournal ?? ''} onChange={(e) => modifier({ journal: e.target.value, page: 1 })}>
              <option value="">Tous journaux</option>
              {options?.journaux.map((j) => <option key={j.id} value={j.id}>{j.code} · {j.libelle}</option>)}
            </select>
            <select className="input" value={filtre.origine ?? ''} onChange={(e) => modifier({ origine: e.target.value, page: 1 })}>
              <option value="">Toutes origines</option>
              <option value="OPERATION">Opérations</option>
              <option value="MANUELLE">Manuelles</option>
            </select>
            <input className="input" type="date" value={filtre.debut ?? ''} onChange={(e) => modifier({ du: e.target.value, page: 1 })} title="Du" />
            <input className="input" type="date" value={filtre.fin ?? ''} onChange={(e) => modifier({ au: e.target.value, page: 1 })} title="Au" />
            <button type="submit" className="btn sm"><Search /> Filtrer</button>
          </form>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Pièce</th><th>Date</th><th>Jl</th><th>Libellé</th><th className="num">Montant</th><th>Statut</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((p) => (
                  <tr key={p.id} className={idActif === p.id ? 'selected' : ''} onClick={() => ouvrir(p.id)}>
                    <td className="nowrap">
                      <div className="mono small">{p.numero}</div>
                      <div className="xs muted">{p.origine === 'MANUELLE' ? 'Manuelle' : p.operation ?? ''}</div>
                    </td>
                    <td className="nowrap small tnum">{jour(p.dateEcriture)}</td>
                    <td className="mono small">{p.journal}</td>
                    <td><div className="small ellipse-large">{p.libelle ?? '—'}</div></td>
                    <td className={`num nowrap ${p.ecart !== 0 ? 'neg' : ''}`}>{somme(p.debit)}</td>
                    <td>
                      <span className={STATUTS[p.statut].badge}>{STATUTS[p.statut].libelle}</span>
                      {p.ecart !== 0 && p.statut !== 'BROUILLON' && <span className="badge b-red">Écart</span>}
                    </td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="vide-cell muted">Aucune pièce pour ces critères.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div ref={refFiche} className="fiche-compta">
        {fiche ? (
          <DetailPiece
            key={fiche.piece.id}
            fiche={fiche}
            occupe={occupe}
            auteur={fiche.piece.saisiPar === moi?.login}
            onModifier={() => setEdition(fiche)}
            onSupprimer={() => agir(() => supprimerPiece(fiche.piece.id), () => `Brouillon ${fiche.piece.numero} supprimé.`, null)}
            onValider={() => agir(() => validerPiece(fiche.piece.id), (r) => `Pièce validée sous le numéro ${(r as { numero: string }).numero}.`, fiche.piece.id)}
            onContrePasser={(dateEcriture, motif) => agir(
              () => contrePasserPiece(fiche.piece.id, { dateEcriture, motif }),
              (r) => `Contre-passation ${(r as { numero: string }).numero} saisie en brouillon : elle attend la validation d’une autre personne.`,
              null,
            )}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez une pièce pour en voir les lignes.'}</div>
          </div>
        )}
        </div>
      </div>

      {edition && options && (
        <EditeurPiece
          options={options}
          existante={edition === 'nouvelle' ? null : edition}
          fermer={() => setEdition(null)}
          enregistre={(r) => {
            setEdition(null);
            setInfo(`${r.numero} enregistrée en brouillon${r.equilibree ? '' : ' : elle doit être équilibrée avant sa validation'}.`);
            charger();
            props.rafraichir();
            void ouvrir(r.id);
          }}
        />
      )}
    </>
  );
}

function DetailPiece(props: {
  fiche: { piece: Piece; lignes: LignePiece[] };
  occupe: boolean;
  auteur: boolean;
  onModifier: () => void;
  onSupprimer: () => void;
  onValider: () => void;
  onContrePasser: (date: string, motif: string) => void;
}) {
  const { peut } = useSession();
  const { piece: p, lignes } = props.fiche;
  const [motif, setMotif] = useState('');
  const [date, setDate] = useState(aujourdhui());
  const [confirmer, setConfirmer] = useState(false);
  const brouillon = p.statut === 'BROUILLON';
  const equilibree = p.ecart === 0 && p.debit > 0 && p.lignes >= 2;
  const peutContrePasser = p.origine === 'MANUELLE' && !brouillon && !p.contrepasseePar && peut('COMPTA.SAISIR');

  return (
    <div className="card detail-mouvement">
      <div className={`mouvement-entete ${p.origine === 'MANUELLE' ? 'retrait' : ''}`}>
        <div className="row-between">
          <span className="type"><BookOpen /> {p.origine === 'MANUELLE' ? 'Pièce manuelle' : `Pièce de l’opération ${p.operation ?? ''}`}</span>
          <span className={STATUTS[p.statut].badge}>{STATUTS[p.statut].libelle}</span>
        </div>
        <div className="montant-principal">{somme(p.debit)}</div>
        <div className="small"><span className="mono">{p.numero}</span> · {jour(p.dateEcriture)} · journal {p.journal}</div>
      </div>
      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Libellé</dt><dd>{p.libelle ?? '—'}</dd>
          {p.typeOperation && (<><dt>Opération</dt><dd><span className="mono">{p.operation}</span> · {p.typeOperationLibelle}</dd></>)}
          {(p.numeroPiece || p.reference) && (<><dt>Référence</dt><dd>{[p.numeroPiece, p.reference].filter(Boolean).join(' · ')}</dd></>)}
          {p.origine === 'MANUELLE' && (<><dt>Saisie par</dt><dd>{p.saisiPar ?? p.creePar ?? '—'}</dd></>)}
          {p.validePar && (<><dt>Validée par</dt><dd>{p.validePar}{p.valideLe ? ` · ${new Date(p.valideLe).toLocaleString('fr-FR')}` : ''}</dd></>)}
          {p.contrepassee && (<><dt>Contre-passe</dt><dd className="mono">{p.contrepassee}</dd></>)}
          {p.contrepasseePar && (<><dt>Contre-passée par</dt><dd className="mono">{p.contrepasseePar}</dd></>)}
          {p.export && (<><dt>Lot d’export</dt><dd className="mono">{p.export}</dd></>)}
        </dl>

        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Compte</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.id}>
                  <td>
                    <div className="mono small">{l.compte}</div>
                    <div className="xs muted">{l.compteLibelle}</div>
                    {(l.libelle && l.libelle !== p.libelle) && <div className="xs">{l.libelle}</div>}
                    {l.tiers && <div className="xs muted">Tiers : {l.tiers}</div>}
                    {l.idTiers && !l.tiers && <div className="xs muted">Tiers non visible</div>}
                  </td>
                  <td className="num nowrap">{l.debit ? somme(l.debit) : ''}</td>
                  <td className="num nowrap">{l.credit ? somme(l.credit) : ''}</td>
                </tr>
              ))}
              <tr className="total">
                <td className="bold">Total</td>
                <td className="num bold nowrap">{somme(p.debit)}</td>
                <td className="num bold nowrap">{somme(p.credit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {p.ecart !== 0 && <div className="banner warn small"><AlertTriangle /> Écart de {somme(Math.abs(p.ecart))} entre débit et crédit.</div>}

        {brouillon && props.auteur && peut('COMPTA.SAISIR') && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn info" disabled={props.occupe} onClick={props.onModifier}><Pencil /> Modifier</button>
            {confirmer ? (
              <button type="button" className="btn danger" disabled={props.occupe} onClick={props.onSupprimer}><Trash2 /> Confirmer la suppression</button>
            ) : (
              <button type="button" className="btn danger" disabled={props.occupe} onClick={() => setConfirmer(true)}><Trash2 /> Supprimer</button>
            )}
          </div>
        )}
        {brouillon && peut('COMPTA.VALIDER') && (
          props.auteur
            ? <div className="xs muted">Vous avez saisi cette pièce : une autre personne la valide (quatre yeux).</div>
            : (
              <button type="button" className="btn success" disabled={props.occupe || !equilibree} onClick={props.onValider}>
                <CheckCircle /> Valider la pièce
              </button>
            )
        )}
        {brouillon && !equilibree && <div className="xs muted">La pièce doit porter au moins deux lignes et un débit égal au crédit pour être validée.</div>}

        {peutContrePasser && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-titre">Contre-passer</div>
            <div className="row" style={{ gap: 8 }}>
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <input className="input grow" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif (10 caractères au moins)" />
            </div>
            <button type="button" className="btn warning" disabled={props.occupe || motif.trim().length < 10 || !date} onClick={() => props.onContrePasser(date, motif.trim())}>
              <Undo2 /> Saisir la contre-passation
            </button>
          </div>
        )}
        {p.origine === 'OPERATION' && !p.contrepasseePar && (
          <div className="xs muted">Une pièce d’opération se corrige en contre-passant l’opération elle-même, depuis son écran.</div>
        )}
      </div>
    </div>
  );
}

interface LigneEditee { cle: number; idCompteGeneral: number | null; debit: string; credit: string; libelle: string }

function EditeurPiece(props: {
  options: OptionsCompta;
  existante: { piece: Piece; lignes: LignePiece[] } | null;
  fermer: () => void;
  enregistre: (r: { id: number; numero: string; equilibree: boolean }) => void;
}) {
  const e = props.existante;
  const od = props.options.journaux.find((j) => j.code === 'OD');
  const [idJournal, setIdJournal] = useState<number>(e?.piece.idJournal ?? od?.id ?? props.options.journaux[0]?.id ?? 0);
  const [date, setDate] = useState(e?.piece.dateEcriture ?? aujourdhui());
  const [libelle, setLibelle] = useState(e?.piece.libelle ?? '');
  const [numeroPiece, setNumeroPiece] = useState(e?.piece.numeroPiece ?? '');
  const [reference, setReference] = useState(e?.piece.reference ?? '');
  const compteur = useRef(0);
  const vide = (): LigneEditee => ({ cle: ++compteur.current, idCompteGeneral: null, debit: '', credit: '', libelle: '' });
  const [lignes, setLignes] = useState<LigneEditee[]>(() => e
    ? e.lignes.map((l) => ({
      cle: ++compteur.current, idCompteGeneral: l.idCompteGeneral, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '',
      libelle: l.libelle && l.libelle !== e.piece.libelle ? l.libelle : '',
    }))
    : [vide(), vide()]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  const debit = lignes.reduce((t, l) => t + montantSaisi(l.debit), 0);
  const credit = lignes.reduce((t, l) => t + montantSaisi(l.credit), 0);
  const ecart = Math.round((debit - credit) * 10_000) / 10_000;
  const changer = (cle: number, champ: Partial<LigneEditee>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...champ } : l)));

  const enregistrer = async (ev: FormEvent) => {
    ev.preventDefault();
    const pleines = lignes.filter((l) => l.idCompteGeneral || montantSaisi(l.debit) || montantSaisi(l.credit));
    if (pleines.some((l) => !l.idCompteGeneral)) {
      setErreur('Chaque ligne désigne un compte de détail du plan : choisissez-le dans la liste.');
      return;
    }
    if (pleines.some((l) => (montantSaisi(l.debit) > 0) === (montantSaisi(l.credit) > 0))) {
      setErreur('Chaque ligne porte un montant au débit ou au crédit, pas les deux.');
      return;
    }
    setErreur(null);
    setOccupe(true);
    const corps = {
      idJournal, dateEcriture: date, libelle: libelle.trim(), numeroPiece: numeroPiece.trim() || null, reference: reference.trim() || null,
      lignes: pleines.map((l) => ({ idCompteGeneral: l.idCompteGeneral!, debit: montantSaisi(l.debit), credit: montantSaisi(l.credit), libelle: l.libelle.trim() || null })),
    };
    try {
      props.enregistre(await (e ? modifierPiece(e.piece.id, corps) : creerPiece(corps)));
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={enregistrer}>
        <div className="modal-head">
          <h3>{e ? `Modifier le brouillon ${e.piece.numero}` : 'Nouvelle pièce manuelle'}</h3>
          <div className="muted">
            La pièce est enregistrée en brouillon, puis validée par une autre personne une fois équilibrée ; elle reçoit alors son numéro définitif.
          </div>
        </div>
        <div className="modal-body stack">
          <ListeComptes comptes={props.options.comptes} />
          <div className="form-grid">
            <div className="field">
              <label>Journal *</label>
              <select className="input" value={idJournal} onChange={(x) => setIdJournal(Number(x.target.value))}>
                {props.options.journaux.map((j) => <option key={j.id} value={j.id}>{j.code} · {j.libelle}</option>)}
              </select>
            </div>
            <div className="field"><label>Date *</label><input className="input" type="date" required value={date} onChange={(x) => setDate(x.target.value)} /></div>
            <div className="field"><label>N° de pièce justificative</label><input className="input" maxLength={64} value={numeroPiece} onChange={(x) => setNumeroPiece(x.target.value)} /></div>
            <div className="field"><label>Référence</label><input className="input" maxLength={64} value={reference} onChange={(x) => setReference(x.target.value)} /></div>
          </div>
          <div className="field">
            <label>Libellé *</label>
            <input className="input" required maxLength={255} value={libelle} onChange={(x) => setLibelle(x.target.value)} placeholder="Objet de l’écriture" />
            {libelle.length > 35 && <div className="xs muted">Sage ne garde que les 35 premiers caractères du libellé d’une ligne.</div>}
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th style={{ width: '42%' }}>Compte *</th><th>Libellé de la ligne</th><th className="num">Débit</th><th className="num">Crédit</th><th /></tr></thead>
              <tbody>
                {lignes.map((l) => (
                  <tr key={l.cle}>
                    <td><ChoixCompte comptes={props.options.comptes} valeur={l.idCompteGeneral} changer={(id) => changer(l.cle, { idCompteGeneral: id })} /></td>
                    <td><input className="input" maxLength={255} value={l.libelle} onChange={(x) => changer(l.cle, { libelle: x.target.value })} placeholder="Libellé de la pièce" /></td>
                    <td><input className="input num" inputMode="decimal" value={l.debit} onChange={(x) => changer(l.cle, { debit: x.target.value, credit: x.target.value ? '' : l.credit })} /></td>
                    <td><input className="input num" inputMode="decimal" value={l.credit} onChange={(x) => changer(l.cle, { credit: x.target.value, debit: x.target.value ? '' : l.debit })} /></td>
                    <td>
                      <button type="button" className="btn sm" title="Retirer la ligne" disabled={lignes.length <= 1} onClick={() => setLignes((ls) => ls.filter((y) => y.cle !== l.cle))}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
                <tr className="total">
                  <td>
                    <button type="button" className="btn sm" onClick={() => setLignes((ls) => [...ls, vide()])}><Plus /> Ajouter une ligne</button>
                  </td>
                  <td className="bold" style={{ textAlign: 'right' }}>Total</td>
                  <td className="num bold nowrap">{somme(debit)}</td>
                  <td className="num bold nowrap">{somme(credit)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          <div className={`small ${ecart === 0 && debit > 0 ? 'pos' : 'neg'}`}>
            {ecart === 0 && debit > 0 ? 'Pièce équilibrée.' : `Écart débit − crédit : ${somme(ecart)}. Le brouillon s’enregistre, mais ne se valide qu’équilibré.`}
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe || !libelle.trim() || !date}><CheckCircle /> Enregistrer le brouillon</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// États comptables

const LIBELLES_ETAT = Object.entries(ETATS_COMPTABLES) as [EtatComptable, (typeof ETATS_COMPTABLES)[EtatComptable]][];
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const m = (v: number) => (v ? somme(v) : '');

function CellulesMontants({ x, gras }: { x: MontantsBalance; gras?: boolean }) {
  const c = `num nowrap${gras ? ' bold' : ''}`;
  return (
    <>
      <td className={c}>{m(x.reportDebit)}</td><td className={c}>{m(x.reportCredit)}</td>
      <td className={c}>{m(x.mouvementDebit)}</td><td className={c}>{m(x.mouvementCredit)}</td>
      <td className={c}>{m(x.soldeDebit)}</td><td className={c}>{m(x.soldeCredit)}</td>
    </>
  );
}
const EN_TETES_MONTANTS = (
  <>
    <th className="num">Report débit</th><th className="num">Report crédit</th>
    <th className="num">Mouv. débit</th><th className="num">Mouv. crédit</th>
    <th className="num">Solde débiteur</th><th className="num">Solde créditeur</th>
  </>
);

/** Définition de chaque état, pour un lecteur qui ne connaît pas la comptabilité (`COMPTABILITE_EXPLIQUEE_SIMPLEMENT.md`). */
const DEFINITIONS_ETAT: Record<EtatComptable, string> = {
  balance: 'pour chaque compte, ce qu’il y avait au début de la période, ce qui est entré, ce qui est sorti, et ce qui reste à la fin.',
  'grand-livre': 'compte par compte, toutes les lignes écrites, une par une, dans l’ordre des dates, avec le solde après chaque ligne.',
  'balance-tiers': 'pour chaque client ou autre personne (banque, État…), ce qu’il a dans chaque compte : ce qu’il doit à BEKO ou ce que BEKO lui doit.',
  journal: 'les pièces d’un cahier (Caisse, une banque, Opérations diverses…) dans l’ordre où elles ont été écrites ; la centralisation en donne les totaux par journal et par mois.',
};

type ResultatEtat =
  | { etat: 'balance'; donnees: BalanceGenerale }
  | { etat: 'grand-livre'; donnees: GrandLivre }
  | { etat: 'balance-tiers'; donnees: BalanceTiers }
  | { etat: 'journal'; donnees: JournalComptable };

function VueEtats() {
  const { peut } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const options = useOptions();
  const etat = (lire('etat') || 'balance') as EtatComptable;
  const ajd = aujourdhui();
  const debut = lire('du') || `${ajd.slice(0, 4)}-01-01`;
  const fin = lire('au') || ajd;
  const compte = lire('compte');
  const idJournal = lire('journal') ? Number(lire('journal')) : undefined;
  const regroupement = Number(lire('regroupement')) || 0;
  const [saisieCompte, setSaisieCompte] = useState(compte);
  const [resultat, setResultat] = useState<ResultatEtat | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [vue, setVue] = useState<{ titre: string; url: string; nom: string } | null>(null);

  const avecCompte = etat !== 'journal';
  const avecJournal = etat === 'grand-livre' || etat === 'journal';
  const critere: CritereEtatComptable = {
    debut, fin, compte: avecCompte ? compte || undefined : undefined,
    idJournal: avecJournal ? idJournal : undefined, regroupement: etat === 'balance' && regroupement ? regroupement : undefined,
  };
  const cle = JSON.stringify([etat, critere]);

  useEffect(() => {
    setSaisieCompte(compte);
  }, [compte]);
  useEffect(() => {
    let actif = true;
    setErreur(null);
    setOccupe(true);
    const charge: Promise<ResultatEtat> =
      etat === 'balance' ? balanceGenerale(critere).then((donnees) => ({ etat, donnees }))
        : etat === 'grand-livre' ? grandLivre(critere).then((donnees) => ({ etat, donnees }))
          : etat === 'balance-tiers' ? balanceTiers(critere).then((donnees) => ({ etat, donnees }))
            : journalComptable(critere).then((donnees) => ({ etat, donnees }));
    charge.then((r) => { if (actif) setResultat(r); }, (e) => { if (actif) { setResultat(null); setErreur(messageErreur(e)); } })
      .finally(() => { if (actif) setOccupe(false); });
    return () => { actif = false; };
  }, [cle]);

  const parametresBibliotheque = () => {
    const p: Record<string, string> = { DateDebut: debut, DateFin: fin };
    if (critere.compte) p.Compte = critere.compte;
    if (critere.idJournal) p.Journal = options?.journaux.find((j) => j.id === critere.idJournal)?.code ?? '';
    if (critere.regroupement) p.Regroupement = String(critere.regroupement);
    return p;
  };
  const pdf = async () => {
    setErreur(null);
    try {
      const url = await apercuEtat(ETATS_COMPTABLES[etat].code, parametresBibliotheque());
      setVue({ titre: ETATS_COMPTABLES[etat].libelle, url, nom: `${ETATS_COMPTABLES[etat].code.toLowerCase()}.pdf` });
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };
  const excel = () => exporterEtat(ETATS_COMPTABLES[etat].code, parametresBibliotheque(), 'xlsx').catch((e) => setErreur(messageErreur(e)));
  const voirCompte = (numero: string) => modifier({ etat: 'grand-livre', compte: numero, regroupement: '' });
  const r = resultat?.etat === etat ? resultat : null;

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="card">
        <div className="tabs">
          {LIBELLES_ETAT.map(([code, e]) => (
            <button key={code} type="button" className={`tab ${etat === code ? 'on' : ''}`} onClick={() => modifier({ etat: code })}>{e.libelle}</button>
          ))}
        </div>
        <form className="card-head filtres-liste compta-filtres" onSubmit={(e) => { e.preventDefault(); modifier({ compte: saisieCompte.trim() }); }}>
          <label className="small">Du</label>
          <input className="input" type="date" value={debut} onChange={(e) => modifier({ du: e.target.value })} />
          <label className="small">au</label>
          <input className="input" type="date" value={fin} onChange={(e) => modifier({ au: e.target.value })} />
          {avecCompte && (
            <input className="input mono" style={{ width: 120 }} value={saisieCompte} onChange={(e) => { setSaisieCompte(e.target.value); if (!e.target.value.trim()) modifier({ compte: '' }); }}
              onBlur={() => saisieCompte.trim() !== compte && modifier({ compte: saisieCompte.trim() })} placeholder="Compte…" title="Numéro ou début de numéro (5, 706, 4731…)" />
          )}
          {avecJournal && (
            <select className="input" value={idJournal ?? ''} onChange={(e) => modifier({ journal: e.target.value })}>
              <option value="">Tous journaux</option>
              {options?.journaux.map((j) => <option key={j.id} value={j.id}>{j.code} · {j.libelle}</option>)}
            </select>
          )}
          {etat === 'balance' && (
            <select className="input" value={regroupement} onChange={(e) => modifier({ regroupement: e.target.value === '0' ? '' : e.target.value })}>
              <option value={0}>Comptes de détail</option>
              <option value={2}>Regroupés sur 2 chiffres</option>
              <option value={3}>Regroupés sur 3 chiffres</option>
              <option value={4}>Regroupés sur 4 chiffres</option>
            </select>
          )}
          <span className="grow" />
          {peut('REPORTING.CONSULTER') && (
            <>
              <button type="button" className="btn sm" disabled={occupe} onClick={pdf}><FileText /> PDF</button>
              <button type="button" className="btn sm" disabled={occupe} onClick={excel}><FileSpreadsheet /> Excel</button>
            </>
          )}
        </form>
        <div className="compta-aide">
          <Info />
          <span><b>{ETATS_COMPTABLES[etat].libelle} :</b> {DEFINITIONS_ETAT[etat]}</span>
        </div>
        <div className="small muted card-body" style={{ paddingBlock: 8 }}>
          Pièces validées ou exportées. Report : tout ce qui précède la période pour les comptes de bilan (classes 1 à 5), depuis le début de
          l’exercice pour les comptes de gestion (classes 6 à 8). Les soldes d’ouverture tenus dans Sage n’y figurent pas.
        </div>
        <div className="table-wrap" style={occupe && r ? { opacity: 0.5, transition: 'opacity .15s' } : undefined}>
          {!r ? <div className="card-body small muted">{occupe ? 'Chargement…' : ''}</div>
            : r.etat === 'balance' ? <TableBalance b={r.donnees} filtre={Boolean(critere.compte)} voirCompte={voirCompte} />
              : r.etat === 'grand-livre' ? <TableGrandLivre g={r.donnees} />
                : r.etat === 'balance-tiers' ? <TableBalanceTiers b={r.donnees} />
                  : <TableJournal j={r.donnees} />}
        </div>
      </div>
      {vue && <Visionneuse titre={vue.titre} url={vue.url} nom={vue.nom} fermer={() => { URL.revokeObjectURL(vue.url); setVue(null); }} />}
    </>
  );
}

function TableBalance({ b, filtre, voirCompte }: { b: BalanceGenerale; filtre: boolean; voirCompte: (numero: string) => void }) {
  if (!b.lignes.length) return <div className="card-body small muted">Aucune écriture sur la période.</div>;
  return (
    <>
      {!filtre && !b.equilibree && <div className="banner warn small" style={{ margin: 12 }}><AlertTriangle /> La balance n’est pas équilibrée : voyez l’onglet Contrôles.</div>}
      <table className="tbl dense">
        <thead><tr><th>Compte</th><th>Intitulé</th>{EN_TETES_MONTANTS}</tr></thead>
        <tbody>
          {b.classes.map((c) => (
            <Fragment key={c.classe}>
              <tr className="rubrique"><td colSpan={8} className="bold small">Classe {c.classe} · {c.libelle}</td></tr>
              {b.lignes.filter((x) => x.classe === c.classe).map((x) => (
                <tr key={x.numero}>
                  <td className="mono small">
                    {b.regroupement ? x.numero : <button type="button" className="lien mono" onClick={() => voirCompte(x.numero)} title="Grand livre du compte">{x.numero}</button>}
                  </td>
                  <td className="small">{x.libelle || '—'}</td>
                  <CellulesMontants x={x} />
                </tr>
              ))}
              <tr className="total"><td colSpan={2} className="bold small">Total classe {c.classe}</td><CellulesMontants x={c} gras /></tr>
            </Fragment>
          ))}
          <tr className="total"><td colSpan={2} className="bold">Total général · {nombre(b.lignes.length)} comptes</td><CellulesMontants x={b.total} gras /></tr>
        </tbody>
      </table>
    </>
  );
}

function TableGrandLivre({ g }: { g: GrandLivre }) {
  if (!g.comptes.length) return <div className="card-body small muted">Aucune écriture sur la période.</div>;
  return (
    <table className="tbl dense">
      <thead><tr><th>Date</th><th>Pièce</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th></tr></thead>
      <tbody>
        {g.comptes.map((c) => (
          <Fragment key={c.numero}>
            <tr className="rubrique"><td colSpan={6} className="bold small"><span className="mono">{c.numero}</span> · {c.libelle}</td></tr>
            <tr>
              <td /><td className="small muted" colSpan={2}>Report</td>
              <td className="num nowrap">{c.report > 0 ? m(c.report) : ''}</td><td className="num nowrap">{c.report < 0 ? m(-c.report) : ''}</td>
              <td className="num nowrap">{somme(c.report)}</td>
            </tr>
            {c.lignes.map((x, i) => (
              <tr key={`${x.idPiece}-${i}`}>
                <td className="small tnum nowrap">{jour(x.date)}</td>
                <td className="nowrap"><Link className="mono small" to={`/comptabilite?vue=ecritures&fiche=${x.idPiece}`}>{x.piece}</Link> <span className="xs muted">{x.journal}</span></td>
                <td className="small">{x.libelle ?? '—'}{x.tiers && <span className="xs muted"> · {x.tiers}</span>}</td>
                <td className="num nowrap">{m(x.debit)}</td><td className="num nowrap">{m(x.credit)}</td>
                <td className="num nowrap">{somme(x.solde)}</td>
              </tr>
            ))}
            <tr className="total">
              <td colSpan={3} className="bold small">Total {c.numero}</td>
              <td className="num bold nowrap">{m(c.debit)}</td><td className="num bold nowrap">{m(c.credit)}</td>
              <td className="num bold nowrap">{somme(c.solde)}</td>
            </tr>
          </Fragment>
        ))}
        <tr className="total">
          <td colSpan={3} className="bold">Total · {nombre(g.comptes.length)} comptes, {nombre(g.total.lignes)} lignes</td>
          <td className="num bold nowrap">{m(g.total.debit)}</td><td className="num bold nowrap">{m(g.total.credit)}</td><td />
        </tr>
      </tbody>
    </table>
  );
}

function TableBalanceTiers({ b }: { b: BalanceTiers }) {
  if (!b.lignes.length) return <div className="card-body small muted">Aucune écriture sur un tiers pendant la période.</div>;
  return (
    <table className="tbl dense">
      <thead><tr><th>Code</th><th>Tiers</th>{EN_TETES_MONTANTS}</tr></thead>
      <tbody>
        {b.comptes.map((c) => (
          <Fragment key={c.compte}>
            <tr className="rubrique"><td colSpan={8} className="bold small"><span className="mono">{c.compte}</span> · {c.compteLibelle}</td></tr>
            {b.lignes.filter((x) => x.compte === c.compte).map((x) => (
              <tr key={`${x.compte}-${x.code ?? '~'}`}>
                <td className="mono small">{x.code ?? ''}</td>
                <td className={`small${x.visible ? '' : ' muted'}`}>{x.tiers}</td>
                <CellulesMontants x={x} />
              </tr>
            ))}
            <tr className="total"><td colSpan={2} className="bold small">Total {c.compte} · {nombre(c.tiers)} tiers</td><CellulesMontants x={c} gras /></tr>
          </Fragment>
        ))}
        <tr className="total"><td colSpan={2} className="bold">Total général</td><CellulesMontants x={b.total} gras /></tr>
      </tbody>
    </table>
  );
}

function TableJournal({ j }: { j: JournalComptable }) {
  if (!j.pieces.length) return <div className="card-body small muted">Aucune écriture sur la période.</div>;
  return (
    <>
      <table className="tbl dense">
        <thead><tr><th>Date</th><th>Pièce · compte</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
        <tbody>
          {j.pieces.map((p) => (
            <Fragment key={p.idPiece}>
              <tr className="rubrique">
                <td className="small tnum nowrap">{jour(p.date)}</td>
                <td className="nowrap"><Link className="mono small" to={`/comptabilite?vue=ecritures&fiche=${p.idPiece}`}>{p.piece}</Link> <span className="xs muted">{p.journal}</span></td>
                <td className="small bold" colSpan={3}>{p.libelle ?? '—'}</td>
              </tr>
              {p.lignes.map((l, i) => (
                <tr key={i}>
                  <td /><td className="mono small">{l.compte}</td>
                  <td className="small">{l.libelle || l.compteLibelle}{l.tiers && <span className="xs muted"> · {l.tiers}</span>}</td>
                  <td className="num nowrap">{m(l.debit)}</td><td className="num nowrap">{m(l.credit)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          <tr className="total">
            <td colSpan={3} className="bold">Total · {nombre(j.total.pieces)} pièces</td>
            <td className="num bold nowrap">{m(j.total.debit)}</td><td className="num bold nowrap">{m(j.total.credit)}</td>
          </tr>
        </tbody>
      </table>
      <div className="section-titre" style={{ margin: '16px 12px 6px' }}>Centralisation par journal et par mois</div>
      <table className="tbl dense">
        <thead><tr><th>Journal</th><th>Mois</th><th className="num">Pièces</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
        <tbody>
          {j.centralisation.map((c) => (
            <tr key={`${c.journal}-${c.mois}`}>
              <td className="small"><span className="mono bold">{c.journal}</span> {c.journalLibelle}</td>
              <td className="small">{MOIS_COURTS[Number(c.mois.slice(5, 7)) - 1]} {c.mois.slice(0, 4)}</td>
              <td className="num">{nombre(c.pieces)}</td>
              <td className="num nowrap">{m(c.debit)}</td><td className="num nowrap">{m(c.credit)}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={2} className="bold">Total</td><td className="num bold">{nombre(j.total.pieces)}</td>
            <td className="num bold nowrap">{m(j.total.debit)}</td><td className="num bold nowrap">{m(j.total.credit)}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Plan de comptes

const CLASSES = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const CLASSES_COMPTES: Record<string, string> = {
  1: 'Ressources durables', 2: 'Actif immobilisé', 3: 'Stocks', 4: 'Tiers', 5: 'Trésorerie', 6: 'Charges', 7: 'Produits',
  8: 'Autres charges et produits', 9: 'Engagements et analytique',
};

function VuePlan(props: { parametrer: boolean }) {
  const { lire, page, modifier } = useFiltresUrl();
  const options = useOptions();
  const classe = lire('classe');
  const type = lire('type') as '' | 'DETAIL' | 'TOTAL';
  const inactifs = lire('inactifs') === '1';
  const recherche = lire('q');
  const [saisie, setSaisie] = useState(recherche);
  const [liste, setListe] = useState<Page<CompteGeneral> | null>(null);
  const [edition, setEdition] = useState<CompteGeneral | 'nouveau' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const charger = () => listerComptesGeneraux({ recherche: recherche || undefined, classe: classe || undefined, type: type || undefined, inactifs }, page)
    .then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [classe, type, inactifs, recherche, page]);

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="card">
        <div className="tabs">
          <button type="button" className={`tab ${!classe ? 'on' : ''}`} onClick={() => modifier({ classe: '', page: 1 })}>Toutes classes</button>
          {CLASSES.map((c) => (
            <button key={c} type="button" className={`tab ${classe === c ? 'on' : ''}`} onClick={() => modifier({ classe: c, page: 1 })}>Classe {c}</button>
          ))}
        </div>
        <form className="card-head filtres-liste" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisie.trim(), page: 1 }); }}>
          <div className="search grow">
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Début du numéro ou intitulé…" />
          </div>
          <select className="input" value={type} onChange={(e) => modifier({ type: e.target.value, page: 1 })}>
            <option value="">Total et détail</option>
            <option value="DETAIL">Comptes de détail</option>
            <option value="TOTAL">Comptes de total</option>
          </select>
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={inactifs} onChange={(e) => modifier({ inactifs: e.target.checked ? '1' : '', page: 1 })} /> Inactifs
          </label>
          {props.parametrer && <button type="button" className="btn sm primary" onClick={() => setEdition('nouveau')}><Plus /> Nouveau compte</button>}
        </form>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead>
              <tr>
                <th>Numéro</th><th>Intitulé</th><th>Nature</th><th>Rattaché à</th>
                <th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th><th />
              </tr>
            </thead>
            <tbody>
              {liste?.lignes.map((c) => {
                const solde = c.debit - c.credit;
                return (
                  <tr key={c.id} className={c.actif ? '' : 'muted'}>
                    <td className={`mono small ${c.typeCompte === 'TOTAL' ? 'bold' : ''}`}>{c.numero}</td>
                    <td className={c.typeCompte === 'TOTAL' ? 'bold small' : 'small'}>
                      {c.libelle}
                      {!c.actif && <span className="badge b-grey" style={{ marginLeft: 6 }}>Inactif</span>}
                      {c.lignesSchema > 0 && <span className="badge xs b-violet" style={{ marginLeft: 6 }} title="Compte utilisé par un schéma comptable">Schéma</span>}
                    </td>
                    <td className="small">{options?.natures.find((n) => n.code === c.natureCompte)?.libelle ?? c.natureCompte ?? '—'}</td>
                    <td className="mono small">{c.rattache ?? '—'}</td>
                    <td className="num nowrap">{c.lignes ? somme(c.debit) : ''}</td>
                    <td className="num nowrap">{c.lignes ? somme(c.credit) : ''}</td>
                    <td className="num nowrap bold">
                      {c.lignes ? (
                        <Link to={`/comptabilite?vue=ecritures&compte=${encodeURIComponent(c.numero)}`} title="Voir les pièces du compte">
                          {somme(Math.abs(solde))} {solde > 0 ? 'D' : solde < 0 ? 'C' : ''}
                        </Link>
                      ) : ''}
                    </td>
                    <td>{props.parametrer && <button type="button" className="btn sm" onClick={() => setEdition(c)}><Pencil /></button>}</td>
                  </tr>
                );
              })}
              {liste && liste.lignes.length === 0 && <tr><td colSpan={8} className="vide-cell muted">Aucun compte.</td></tr>}
            </tbody>
          </table>
        </div>
        {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
      </div>
      {edition && options && (
        <EditeurCompte
          options={options}
          compte={edition === 'nouveau' ? null : edition}
          fermer={() => setEdition(null)}
          enregistre={(numero) => {
            setEdition(null);
            setInfo(`Compte ${numero} enregistré.`);
            charger();
          }}
        />
      )}
    </>
  );
}

function EditeurCompte(props: { options: OptionsCompta; compte: CompteGeneral | null; fermer: () => void; enregistre: (numero: string) => void }) {
  const c = props.compte;
  const [s, setS] = useState<SaisieCompteGeneral>({
    numero: c?.numero ?? '', libelle: c?.libelle ?? '', abrege: c?.abrege ?? null, idCompteRattache: c?.idCompteRattache ?? null,
    natureCompte: c?.natureCompte ?? null, typeCompte: c?.typeCompte ?? 'DETAIL', actif: c?.actif ?? true,
  });
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const fige = Boolean(c && (c.lignes > 0 || c.lignesSchema > 0));
  const totaux = props.options.comptesTotal.filter((t) => t.id !== c?.id);
  const parentSuggere = useMemo(
    () => [...totaux].filter((t) => s.numero.startsWith(t.numero.replace(/0+$/, '')) && t.numero.replace(/0+$/, '').length > 0)
      .sort((a, b) => b.numero.replace(/0+$/, '').length - a.numero.replace(/0+$/, '').length)[0],
    [s.numero],
  );

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setOccupe(true);
    try {
      const r = await enregistrerCompteGeneral(c?.id ?? null, s);
      props.enregistre(r.numero);
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={enregistrer}>
        <div className="modal-head">
          <h3>{c ? `Compte ${c.numero}` : 'Nouveau compte général'}</h3>
          {fige && <div className="muted small">Compte mouvementé ou utilisé par un schéma : son numéro et son type ne changent plus.</div>}
        </div>
        <div className="modal-body stack">
          <div className="form-grid">
            <div className="field">
              <label>Numéro *</label>
              <input className="input mono" required disabled={fige} value={s.numero} onChange={(e) => setS({ ...s, numero: e.target.value.toUpperCase().replace(/\s/g, '') })} />
            </div>
            <div className="field">
              <label>Type *</label>
              <select className="input" disabled={fige} value={s.typeCompte} onChange={(e) => setS({ ...s, typeCompte: e.target.value as 'DETAIL' | 'TOTAL' })}>
                <option value="DETAIL">Détail (mouvementé)</option>
                <option value="TOTAL">Total (regroupement)</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>Intitulé *</label>
            <input className="input" required maxLength={255} value={s.libelle} onChange={(e) => setS({ ...s, libelle: e.target.value })} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Abrégé</label>
              <input className="input" maxLength={64} value={s.abrege ?? ''} onChange={(e) => setS({ ...s, abrege: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Nature</label>
              <select className="input" value={s.natureCompte ?? ''} onChange={(e) => setS({ ...s, natureCompte: e.target.value || null })}>
                <option value="">Aucune</option>
                {props.options.natures.map((n) => <option key={n.code} value={n.code}>{n.libelle}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <label>Compte de total</label>
            <select className="input" value={s.idCompteRattache ?? ''} onChange={(e) => setS({ ...s, idCompteRattache: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Aucun</option>
              {totaux.map((t) => <option key={t.id} value={t.id}>{libelleCompte(t)}</option>)}
            </select>
            {parentSuggere && parentSuggere.id !== s.idCompteRattache && (
              <button type="button" className="btn sm" style={{ alignSelf: 'start' }} onClick={() => setS({ ...s, idCompteRattache: parentSuggere.id })}>
                Rattacher à {parentSuggere.numero}
              </button>
            )}
          </div>
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={s.actif} onChange={(e) => setS({ ...s, actif: e.target.checked })} /> Compte actif
          </label>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe}><CheckCircle /> Enregistrer</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Journaux

function VueJournaux(props: { parametrer: boolean }) {
  const options = useOptions();
  const [journaux, setJournaux] = useState<Journal[] | null>(null);
  const [edition, setEdition] = useState<Journal | 'nouveau' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const charger = () => listerJournaux().then(setJournaux, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, []);

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="card">
        <div className="card-head row-between">
          <div className="small muted">
            Le code est celui de Sage (6 caractères au plus). Un journal de banque ou de caisse porte le compte de trésorerie qu’il mouvemente :
            une pièce qui touche ce compte va dans ce journal plutôt que dans celui du schéma.
          </div>
          {props.parametrer && <button type="button" className="btn sm primary" onClick={() => setEdition('nouveau')}><Plus /> Nouveau journal</button>}
        </div>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Code</th><th>Intitulé</th><th>Type</th><th>Compte de trésorerie</th><th className="num">Pièces</th><th className="num">Schémas</th><th /></tr></thead>
            <tbody>
              {journaux?.map((j) => (
                <tr key={j.id}>
                  <td className="mono bold">{j.code}</td>
                  <td>{j.libelle}</td>
                  <td className="small">{j.typeJournal ? LIBELLES_TYPE_JOURNAL[j.typeJournal] : '—'}</td>
                  <td className="small">
                    {j.contrepartie
                      ? <><span className="mono">{j.contrepartie}</span> <span className="muted">{j.contrepartieLibelle}</span></>
                      : j.typeJournal === 'BANQUE' || j.typeJournal === 'CAISSE' ? <span className="badge b-amber">À préciser (Q-14)</span> : '—'}
                  </td>
                  <td className="num">{nombre(j.pieces)}</td>
                  <td className="num">{nombre(j.schemas)}</td>
                  <td>{props.parametrer && <button type="button" className="btn sm" onClick={() => setEdition(j)}><Pencil /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {edition && options && (
        <EditeurJournal
          options={options}
          journal={edition === 'nouveau' ? null : edition}
          fermer={() => setEdition(null)}
          enregistre={(code) => {
            setEdition(null);
            setInfo(`Journal ${code} enregistré.`);
            charger();
          }}
        />
      )}
    </>
  );
}

function EditeurJournal(props: { options: OptionsCompta; journal: Journal | null; fermer: () => void; enregistre: (code: string) => void }) {
  const j = props.journal;
  const [code, setCode] = useState(j?.code ?? '');
  const [libelle, setLibelle] = useState(j?.libelle ?? '');
  const [typeJournal, setTypeJournal] = useState<TypeJournal>(j?.typeJournal ?? 'OPERATIONS_DIVERSES');
  const [idContrepartie, setIdContrepartie] = useState<number | null>(j?.idCompteContrepartie ?? null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const tresorerie = typeJournal === 'BANQUE' || typeJournal === 'CAISSE';
  const comptes = props.options.comptes.filter((c) => c.classe === '5');

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setOccupe(true);
    try {
      const r = await enregistrerJournal(j?.id ?? null, { code, libelle: libelle.trim(), typeJournal, idCompteContrepartie: tresorerie ? idContrepartie : null });
      props.enregistre(r.code);
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={enregistrer}>
        <div className="modal-head"><h3>{j ? `Journal ${j.code}` : 'Nouveau journal'}</h3></div>
        <div className="modal-body stack">
          <div className="form-grid">
            <div className="field">
              <label>Code Sage *</label>
              <input className="input mono" required maxLength={6} disabled={Boolean(j && j.pieces > 0)} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))} />
            </div>
            <div className="field">
              <label>Type *</label>
              <select className="input" value={typeJournal} onChange={(e) => setTypeJournal(e.target.value as TypeJournal)}>
                {TYPES_JOURNAL.map((t) => <option key={t} value={t}>{LIBELLES_TYPE_JOURNAL[t]}</option>)}
              </select>
            </div>
          </div>
          <div className="field"><label>Intitulé *</label><input className="input" required maxLength={255} value={libelle} onChange={(e) => setLibelle(e.target.value)} /></div>
          {tresorerie && (
            <div className="field">
              <label>Compte de trésorerie (classe 5)</label>
              <select className="input" value={idContrepartie ?? ''} onChange={(e) => setIdContrepartie(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Non renseigné</option>
                {comptes.map((c) => <option key={c.id} value={c.id}>{libelleCompte(c)}</option>)}
              </select>
            </div>
          )}
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe || !code || !libelle.trim()}><CheckCircle /> Enregistrer</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Schémas

function VueSchemas(props: { parametrer: boolean }) {
  const { lire, modifier } = useFiltresUrl();
  const options = useOptions();
  const recherche = lire('q');
  const historique = lire('historique') === '1';
  const [saisie, setSaisie] = useState(recherche);
  const [schemas, setSchemas] = useState<Schema[] | null>(null);
  const [manquants, setManquants] = useState<TypeSansSchema[] | null>(null);
  const [edition, setEdition] = useState<{ type: { id: number; code: string; libelle: string }; base: Schema | null } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [tousManquants, setTousManquants] = useState(false);
  const [import_, setImport] = useState(false);

  const charger = () => {
    listerSchemas(recherche || undefined, historique).then(setSchemas, (e) => setErreur(messageErreur(e)));
    typesSansSchema().then(setManquants, () => undefined);
  };
  useEffect(() => {
    charger();
  }, [recherche, historique]);

  const utilises = manquants?.filter((t) => t.operations > 0 || t.saisissable) ?? [];
  const affiches = tousManquants ? manquants ?? [] : utilises;

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      {manquants && manquants.length > 0 && (
        <div className="card">
          <div className="card-head row-between">
            <div>
              <h3>Types d’opération sans schéma</h3>
              <div className="small muted">
                {nombre(manquants.length)} types doivent produire une écriture et n’ont pas de schéma : leurs opérations sont refusées à la validation
                (RGM-075). {utilises.length
                  ? `${nombre(utilises.length)} ont déjà des opérations ou sont proposés à la saisie.`
                  : 'Aucun n’a d’opération ni n’est proposé à la saisie : ils attendent les modules qui les produiront.'}
              </div>
            </div>
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={tousManquants} onChange={(e) => setTousManquants(e.target.checked)} /> Tous les types
            </label>
          </div>
          {affiches.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 260 }}>
              <table className="tbl dense">
                <thead><tr><th>Type</th><th className="num">Opérations</th><th className="num">En attente</th><th /></tr></thead>
                <tbody>
                  {affiches.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <span className="mono small">{t.code}</span> <span className="small">{t.libelle}</span>
                        {t.saisissable && <span className="badge b-amber" style={{ marginLeft: 6 }}>Proposé à la saisie</span>}
                      </td>
                      <td className="num">{nombre(t.operations)}</td>
                      <td className={`num ${t.enAttente ? 'neg bold' : ''}`}>{nombre(t.enAttente)}</td>
                      <td>{props.parametrer && <button type="button" className="btn sm primary" onClick={() => setEdition({ type: t, base: null })}><Plus /> Rédiger</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <form className="card-head filtres-liste" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisie.trim() }); }}>
          <div className="search grow">
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Schéma ou type d’opération…" />
          </div>
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={historique} onChange={(e) => modifier({ historique: e.target.checked ? '1' : '' })} /> Versions passées
          </label>
          <button type="button" className="btn sm" title="Les schémas en vigueur, au format de l’import"
            onClick={() => exporterSchemas().catch((e) => setErreur(messageErreur(e)))}><Download /> Exporter</button>
          {props.parametrer && <button type="button" className="btn sm" onClick={() => setImport(true)}><FileUp /> Importer</button>}
        </form>
        <div className="card-body stack">
          {schemas?.map((s) => (
            <div key={s.id} className={`schema-compta ${s.enVigueur ? '' : 'passe'}`}>
              <div className="row-between">
                <div>
                  <span className="mono bold">{s.code}</span> · <span className="mono small">{s.typeOperation}</span> {s.typeLibelle}
                  <div className="xs muted">
                    Journal {s.journal} · depuis le {jour(s.dateDebut)}{s.dateFin ? ` jusqu’au ${jour(s.dateFin)}` : ''} · {s.libelle}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {s.enVigueur ? <span className="badge b-green">En vigueur</span> : s.dateDebut > aujourdhui() ? <span className="badge b-blue">À venir</span> : <span className="badge b-grey">Passée</span>}
                  {props.parametrer && !s.dateFin && (
                    <button type="button" className="btn sm" onClick={() => setEdition({ type: { id: s.idTypeOperation, code: s.typeOperation, libelle: s.typeLibelle }, base: s })}>
                      <Pencil /> Nouvelle version
                    </button>
                  )}
                </div>
              </div>
              <table className="tbl dense" style={{ marginTop: 6 }}>
                <thead><tr><th>Sens</th><th>Compte</th><th>Part de l’opération</th><th>Libellé</th></tr></thead>
                <tbody>
                  {s.lignes.map((l) => (
                    <tr key={l.ordre}>
                      <td><span className={`badge xs ${l.sens === 'DEBIT' ? 'b-blue' : 'b-violet'}`}>{l.sens === 'DEBIT' ? 'Débit' : 'Crédit'}</span></td>
                      <td className="small">
                        <span className="mono">{l.compte}</span> <span className="muted">{l.compteLibelle}</span>
                        {l.compteNonResident && <div className="xs muted">Non-résident : <span className="mono">{l.compteNonResident}</span></div>}
                      </td>
                      <td className="small">{LIBELLES_COMPOSANTE[l.composante] ?? l.composante}</td>
                      <td className="small">{l.libelle ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {schemas && schemas.length === 0 && <div className="muted small">Aucun schéma.</div>}
        </div>
      </div>

      {edition && options && (
        <EditeurSchema
          options={options}
          type={edition.type}
          base={edition.base}
          fermer={() => setEdition(null)}
          enregistre={(r) => {
            setEdition(null);
            setInfo(`${r.code} : ${r.remplacee ? 'version remplacée' : 'nouvelle version'} en vigueur au ${jour(r.dateDebut)}.`);
            charger();
          }}
        />
      )}
      {import_ && (
        <ImportSchemas
          fermer={() => setImport(false)}
          enregistre={(versions) => {
            setImport(false);
            setInfo(`${nombre(versions.length)} schéma(s) importé(s) : ${versions.map((v) => `${v.type} au ${jour(v.dateDebut)}${v.remplacee ? ' (remplacé)' : ''}`).join(', ')}.`);
            charger();
          }}
        />
      )}
    </>
  );
}

function ImportSchemas(props: { fermer: () => void; enregistre: (versions: { type: string; dateDebut: string; remplacee: boolean }[]) => void }) {
  const [fichier, setFichier] = useState<{ nomFichier: string; contenu: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [survol, setSurvol] = useState(false);
  const choisir = async (f: File | undefined) => {
    setErreur(null);
    setFichier(f ? { nomFichier: f.name, contenu: await f.text() } : null);
  };
  const importer = async () => {
    if (!fichier) return;
    setOccupe(true);
    setErreur(null);
    try {
      props.enregistre((await importerSchemas(fichier)).versions);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Importer des schémas</h3>
          <div className="muted">
            Une ligne par ligne de schéma ; les lignes d’un même type d’opération forment une nouvelle version, datée, comme à la saisie.
            Le fichier passe en entier ou pas du tout. Partez de l’export des schémas en vigueur, corrigez-le, puis déposez-le.
          </div>
        </div>
        <div className="modal-body stack">
          <div className="small mono muted">type_operation;journal;date_debut;libelle;sens;composante;compte;compte_non_resident;libelle_ligne</div>
          <label
            className={`depot-fichier ${survol ? 'survol' : ''} ${fichier ? 'choisi' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => { e.preventDefault(); setSurvol(false); void choisir(e.dataTransfer.files[0]); }}
          >
            <input type="file" accept=".csv,.txt,text/csv" onChange={(e) => void choisir(e.target.files?.[0])} />
            <FileUp />
            {fichier
              ? <span><strong>{fichier.nomFichier}</strong><span className="small muted"> · cliquer pour changer</span></span>
              : <span><strong>Schémas en CSV</strong><span className="small muted"> · sens DEBIT ou CREDIT, dates JJ/MM/AAAA, comptes de détail du plan</span></span>}
          </label>
          {erreur && <div className="banner danger" style={{ whiteSpace: 'pre-line' }}><AlertTriangle /> <span>{erreur}</span></div>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={occupe || !fichier} onClick={importer}><FileUp /> Importer</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Affectations par axe

const RESIDENCES: { code: string; libelle: string; valeur: boolean | null }[] = [
  { code: 'tous', libelle: 'Résidents et non-résidents', valeur: null },
  { code: 'oui', libelle: 'Résidents', valeur: true },
  { code: 'non', libelle: 'Non-résidents', valeur: false },
];
const libelleResidence = (r: boolean | null) => RESIDENCES.find((x) => x.valeur === r)!.libelle;

function VueAffectations(props: { parametrer: boolean }) {
  const { lire, modifier } = useFiltresUrl();
  const options = useOptions();
  const axe = (lire('axe') || undefined) as AxeAffectation | undefined;
  const historique = lire('historique') === '1';
  const [liste, setListe] = useState<Affectation[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [ajout, setAjout] = useState(false);
  const [aTerminer, setATerminer] = useState<Affectation | null>(null);
  const charger = () => listerAffectations(historique, axe).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => { void charger(); }, [axe, historique]);
  const fait = (message: string) => {
    setAjout(false);
    setATerminer(null);
    setInfo(message);
    void charger();
  };

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="card">
        <div className="card-head row-between">
          <div>
            <h3>Comptes affectés par axe</h3>
            <div className="small muted">
              Une affectation remplace le compte du schéma, sur les lignes de sa part d’opération, pour les opérations d’un type de personne, ou sur un
              titre d’un type, d’une catégorie ou d’une société émettrice. La plus précise l’emporte : société, catégorie, type de titre, type de
              personne ; puis celle propre à la résidence du client. Les comptes de trésorerie des banques se tiennent dans Paramètres SDB.
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <select className="input" value={axe ?? ''} onChange={(e) => modifier({ axe: e.target.value })}>
              <option value="">Tous les axes</option>
              {AXES_AFFECTATION.map((a) => <option key={a.code} value={a.code}>{a.libelle}</option>)}
            </select>
            <label className="row small nowrap" style={{ gap: 6 }}>
              <input type="checkbox" checked={historique} onChange={(e) => modifier({ historique: e.target.checked ? '1' : '' })} /> Terminées comprises
            </label>
            {props.parametrer && <button type="button" className="btn sm primary nowrap" onClick={() => setAjout(true)}><Plus /> Affecter</button>}
          </div>
        </div>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Axe</th><th>Valeur</th><th>Résidence</th><th>Part de l’opération</th><th>Compte</th><th>Période</th><th>Par</th>{props.parametrer && <th />}</tr></thead>
            <tbody>
              {liste?.map((a) => (
                <tr key={a.id} className={a.enVigueur ? '' : 'muted'}>
                  <td className="small">{AXES_AFFECTATION.find((x) => x.code === a.axe)?.libelle}</td>
                  <td><span className="mono small">{a.valeur}</span> <span className="small">{a.libelleValeur ?? ''}</span></td>
                  <td className="small">{libelleResidence(a.resident)}</td>
                  <td className="small">{LIBELLES_COMPOSANTE[a.composante] ?? a.composante}</td>
                  <td className="small"><span className="mono">{a.compte}</span> <span className="muted">{a.libelleCompte}</span></td>
                  <td className="small nowrap">
                    {jour(a.dateDebut)} → {a.dateFin ? jour(a.dateFin) : 'sans fin'}
                    {!a.enVigueur && <span className="badge b-grey" style={{ marginLeft: 6 }}>{a.dateFin && a.dateFin < aujourdhui() ? 'Terminée' : 'À venir'}</span>}
                  </td>
                  <td className="small">{a.par ?? '—'}</td>
                  {props.parametrer && <td className="num">{!a.dateFin && <button type="button" className="btn sm" onClick={() => setATerminer(a)}>Terminer</button>}</td>}
                </tr>
              ))}
              {liste && liste.length === 0 && (
                <tr><td colSpan={8} className="vide-cell muted">Aucune affectation : chaque ligne prend le compte de son schéma.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {ajout && options && <EditeurAffectation options={options} axe={axe} fermer={() => setAjout(false)} fait={fait} />}
      {aTerminer && <FinAffectation affectation={aTerminer} fermer={() => setATerminer(null)} fait={fait} />}
    </>
  );
}

function EditeurAffectation(props: { options: OptionsCompta; axe?: AxeAffectation; fermer: () => void; fait: (message: string) => void }) {
  const [valeurs, setValeurs] = useState<Record<AxeAffectation, { code: string; libelle: string }[]> | null>(null);
  const [axe, setAxe] = useState<AxeAffectation>(props.axe ?? 'TYPE_PERSONNE');
  const [valeur, setValeur] = useState('');
  const [residence, setResidence] = useState('tous');
  const [composante, setComposante] = useState<(typeof COMPOSANTES_AFFECTABLES)[number]>('PRINCIPAL');
  const [compte, setCompte] = useState<number | null>(null);
  const [debut, setDebut] = useState(aujourdhui());
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  useEffect(() => { valeursAxes().then(setValeurs, (e) => setErreur(messageErreur(e))); }, []);
  const choix = valeurs?.[axe] ?? [];
  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    if (!compte || !valeur) return;
    setOccupe(true);
    setErreur(null);
    try {
      const r = await enregistrerAffectation({ axe, valeur, resident: RESIDENCES.find((x) => x.code === residence)!.valeur, composante, idCompteGeneral: compte, dateDebut: debut });
      const numero = props.options.comptes.find((c) => c.id === compte)?.numero;
      props.fait(r.inchange ? 'Cette affectation est déjà en vigueur.' : `${valeur} · ${LIBELLES_COMPOSANTE[composante]} : compte ${numero} à compter du ${jour(debut)}.`);
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };
  return (
    <div className="overlay center">
      <form className="modal" onSubmit={enregistrer}>
        <div className="modal-head">
          <h3>Affecter un compte</h3>
          <div className="muted">Remplace une affectation de même clé à compter de la date ; les pièces déjà passées gardent leur compte.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid">
            <label className="field">
              <span className="small">Axe</span>
              <select className="input" value={axe} onChange={(e) => { setAxe(e.target.value as AxeAffectation); setValeur(''); }}>
                {AXES_AFFECTATION.map((a) => <option key={a.code} value={a.code}>{a.libelle}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="small">Valeur</span>
              <select className="input" value={valeur} onChange={(e) => setValeur(e.target.value)} required>
                <option value="">{valeurs && !choix.length ? 'Aucune valeur' : '— Choisir —'}</option>
                {choix.map((v) => <option key={v.code} value={v.code}>{v.libelle} ({v.code})</option>)}
              </select>
            </label>
            <label className="field">
              <span className="small">Résidence du client</span>
              <select className="input" value={residence} onChange={(e) => setResidence(e.target.value)}>
                {RESIDENCES.map((r) => <option key={r.code} value={r.code}>{r.libelle}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="small">Part de l’opération</span>
              <select className="input" value={composante} onChange={(e) => setComposante(e.target.value as typeof composante)}>
                {COMPOSANTES_AFFECTABLES.map((c) => <option key={c} value={c}>{LIBELLES_COMPOSANTE[c] ?? c}</option>)}
              </select>
            </label>
            <label className="field span-2">
              <span className="small">Compte</span>
              <ChoixCompte comptes={props.options.comptes} valeur={compte} changer={setCompte} requis />
              <ListeComptes comptes={props.options.comptes} />
            </label>
            <label className="field">
              <span className="small">À compter du</span>
              <input className="input" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} required />
            </label>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe || !compte || !valeur}>Affecter</button>
        </div>
      </form>
    </div>
  );
}

function FinAffectation(props: { affectation: Affectation; fermer: () => void; fait: (message: string) => void }) {
  const a = props.affectation;
  const [fin, setFin] = useState(aujourdhui() < a.dateDebut ? a.dateDebut : aujourdhui());
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const terminer = async () => {
    setOccupe(true);
    setErreur(null);
    try {
      await terminerAffectation(a.id, fin);
      props.fait(`${a.valeur} · ${LIBELLES_COMPOSANTE[a.composante]} : le compte du schéma reprend après le ${jour(fin)}.`);
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Terminer l’affectation</h3>
          <div className="muted">{a.valeur} · {LIBELLES_COMPOSANTE[a.composante]} · compte {a.compte}</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <label className="field">
            <span className="small">Dernier jour (compris)</span>
            <input className="input" type="date" value={fin} min={a.dateDebut} onChange={(e) => setFin(e.target.value)} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={occupe || !fin} onClick={terminer}>Terminer</button>
        </div>
      </div>
    </div>
  );
}

interface LigneSchemaEditee { cle: number; idCompteGeneral: number | null; idCompteNonResident: number | null; sens: Sens; composante: string; libelle: string }

function EditeurSchema(props: {
  options: OptionsCompta;
  type: { id: number; code: string; libelle: string };
  base: Schema | null;
  fermer: () => void;
  enregistre: (r: { code: string; dateDebut: string; remplacee: boolean }) => void;
}) {
  const b = props.base;
  const od = props.options.journaux.find((j) => j.code === 'OD');
  const [libelle, setLibelle] = useState(b?.libelle ?? props.type.libelle);
  const [idJournal, setIdJournal] = useState(b?.idJournal ?? od?.id ?? props.options.journaux[0]?.id ?? 0);
  const [dateDebut, setDateDebut] = useState(aujourdhui());
  const compteur = useRef(0);
  const [lignes, setLignes] = useState<LigneSchemaEditee[]>(() => (b?.lignes.length
    ? b.lignes.map((l) => ({ cle: ++compteur.current, idCompteGeneral: l.idCompteGeneral, idCompteNonResident: l.idCompteNonResident, sens: l.sens, composante: l.composante, libelle: l.libelle ?? '' }))
    : [
      { cle: ++compteur.current, idCompteGeneral: null, idCompteNonResident: null, sens: 'DEBIT', composante: 'PRINCIPAL', libelle: '' },
      { cle: ++compteur.current, idCompteGeneral: null, idCompteNonResident: null, sens: 'CREDIT', composante: 'TRESORERIE', libelle: '' },
    ]));
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const changer = (cle: number, champ: Partial<LigneSchemaEditee>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...champ } : l)));

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    if (lignes.some((l) => !l.idCompteGeneral)) {
      setErreur('Chaque ligne désigne un compte de détail : choisissez-le dans la liste.');
      return;
    }
    setErreur(null);
    setOccupe(true);
    try {
      props.enregistre(await enregistrerVersionSchema({
        idTypeOperation: props.type.id, libelle: libelle.trim(), idJournal, dateDebut,
        lignes: lignes.map((l) => ({ idCompteGeneral: l.idCompteGeneral!, idCompteNonResident: l.idCompteNonResident, sens: l.sens, composante: l.composante, libelle: l.libelle.trim() || null })),
      }));
    } catch (x) {
      setErreur(messageErreur(x));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={enregistrer}>
        <div className="modal-head">
          <h3>{b ? `Nouvelle version de ${b.code}` : `Schéma de ${props.type.code}`} · {props.type.libelle}</h3>
          <div className="muted">
            La version entre en vigueur à sa date ; la précédente s’arrête la veille. Les pièces déjà écrites gardent la version qui les a produites.
            Chaque ligne porte une part de l’opération : le montant de la ligne est celui que l’opération fournit pour cette part.
          </div>
        </div>
        <div className="modal-body stack">
          <ListeComptes comptes={props.options.comptes} />
          <div className="form-grid">
            <div className="field"><label>Libellé *</label><input className="input" required maxLength={255} value={libelle} onChange={(e) => setLibelle(e.target.value)} /></div>
            <div className="field">
              <label>Journal *</label>
              <select className="input" value={idJournal} onChange={(e) => setIdJournal(Number(e.target.value))}>
                {props.options.journaux.map((j) => <option key={j.id} value={j.id}>{j.code} · {j.libelle}</option>)}
              </select>
            </div>
            <div className="field"><label>En vigueur au *</label><input className="input" type="date" required value={dateDebut} onChange={(e) => setDateDebut(e.target.value)} /></div>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Sens</th><th style={{ width: '34%' }}>Compte *</th><th>Part de l’opération</th><th>Compte non-résident</th><th>Libellé</th><th /></tr></thead>
              <tbody>
                {lignes.map((l) => (
                  <tr key={l.cle}>
                    <td>
                      <select className="input" value={l.sens} onChange={(e) => changer(l.cle, { sens: e.target.value as Sens })}>
                        <option value="DEBIT">Débit</option>
                        <option value="CREDIT">Crédit</option>
                      </select>
                    </td>
                    <td><ChoixCompte comptes={props.options.comptes} valeur={l.idCompteGeneral} changer={(id) => changer(l.cle, { idCompteGeneral: id })} /></td>
                    <td>
                      <select className="input" value={l.composante} onChange={(e) => changer(l.cle, { composante: e.target.value })}>
                        {props.options.composantes.map((c) => <option key={c} value={c}>{LIBELLES_COMPOSANTE[c] ?? c}</option>)}
                      </select>
                    </td>
                    <td><ChoixCompte comptes={props.options.comptes} valeur={l.idCompteNonResident} changer={(id) => changer(l.cle, { idCompteNonResident: id })} /></td>
                    <td><input className="input" maxLength={255} value={l.libelle} onChange={(e) => changer(l.cle, { libelle: e.target.value })} /></td>
                    <td>
                      <button type="button" className="btn sm" disabled={lignes.length <= 2} onClick={() => setLignes((ls) => ls.filter((y) => y.cle !== l.cle))}><Trash2 /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn sm" style={{ alignSelf: 'start' }}
            onClick={() => setLignes((ls) => [...ls, { cle: ++compteur.current, idCompteGeneral: null, idCompteNonResident: null, sens: 'CREDIT', composante: 'COMMISSION', libelle: '' }])}>
            <Plus /> Ajouter une ligne
          </button>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="submit" className="btn primary" disabled={occupe || !libelle.trim() || !dateDebut}><CheckCircle /> Enregistrer la version</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Périodes

const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

function VuePeriodes(props: { rafraichir: () => void }) {
  const { peut } = useSession();
  const options = useOptions();
  const { lire, modifier } = useFiltresUrl();
  const exercice = Number(lire('exercice')) || Number(aujourdhui().slice(0, 4));
  const [periodes, setPeriodes] = useState<PeriodeComptable[] | null>(null);
  const [erreur, setErreur] = useState<{ message: string; details: string[] } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [reouverture, setReouverture] = useState<PeriodeComptable | null>(null);
  const [motif, setMotif] = useState('');
  const [exercices, setExercices] = useState<number[]>([]);
  const [reprise, setReprise] = useState(false);
  const [repris, setRepris] = useState<{ id: number; numero: string; lignes: number } | null>(null);

  useEffect(() => {
    if (options) setExercices(options.exercices);
  }, [options]);
  const charger = () => listerPeriodes(exercice).then(setPeriodes, (e) => setErreur({ message: messageErreur(e), details: [] }));
  useEffect(() => {
    charger();
  }, [exercice]);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      setReouverture(null);
      setMotif('');
      charger();
      props.rafraichir();
    } catch (e) {
      const details = (e as { details?: string[] }).details ?? [];
      setErreur({ message: (e as Error).message ?? messageErreur(e), details });
    } finally {
      setOccupe(false);
    }
  };

  const prochain = exercices.length ? Math.max(...exercices) + 1 : Number(aujourdhui().slice(0, 4));
  const derniereCloturee = periodes?.filter((p) => p.statut === 'CLOTUREE').at(-1);
  const premiereOuverte = periodes?.find((p) => p.statut === 'OUVERTE');

  return (
    <>
      {erreur && (
        <div className="banner danger">
          <AlertTriangle />
          <div>
            {erreur.message}
            {erreur.details.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{erreur.details.map((d) => <li key={d}>{d}</li>)}</ul>}
          </div>
        </div>
      )}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      {repris && (
        <div className="banner ok">
          <CheckCircle />
          <span>
            Reprise des soldes enregistrée en brouillon <Link className="mono" to={`/comptabilite?vue=ecritures&fiche=${repris.id}`}>{repris.numero}</Link> ({nombre(repris.lignes)} lignes) :
            une autre personne la valide dans l’onglet Écritures.
          </span>
        </div>
      )}
      <div className="card">
        <div className="card-head row-between">
          <div className="row" style={{ gap: 8 }}>
            <label className="small muted">Exercice</label>
            <select className="input" value={exercice} onChange={(e) => modifier({ exercice: e.target.value })}>
              {(exercices.includes(exercice) ? exercices : [...exercices, exercice].sort()).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {peut('COMPTA.SAISIR') && (
              <button type="button" className="btn sm" onClick={() => { setRepris(null); setReprise(true); }}><FileUp /> Reprendre les soldes de Sage</button>
            )}
            {peut('COMPTA.PARAMETRER') && (
              <button type="button" className="btn sm" disabled={occupe}
                onClick={() => agir(async () => { await ouvrirExercice(prochain); modifier({ exercice: String(prochain) }); setExercices((x) => [...x, prochain]); }, `Exercice ${prochain} ouvert : douze périodes mensuelles.`)}>
                <Plus /> Ouvrir l’exercice {prochain}
              </button>
            )}
          </div>
        </div>
        <div className="small muted card-body" style={{ paddingTop: 0 }}>
          Les périodes se clôturent dans l’ordre, sans brouillon, sans pièce déséquilibrée, sans opération validée qui attende son écriture, et
          jamais pendant qu’une séance de la période est ouverte. Rien ne s’écrit plus dans une période clôturée ; seule la dernière se rouvre, avec un motif.
        </div>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead>
              <tr><th>Période</th><th>Du</th><th>Au</th><th>Statut</th><th className="num">Pièces</th><th className="num">Brouillons</th><th className="num">À exporter</th><th className="num">Total débit</th><th /></tr>
            </thead>
            <tbody>
              {periodes?.map((p) => (
                <tr key={p.id}>
                  <td className="bold">{MOIS[p.periode - 1]} {p.exercice}</td>
                  <td className="small tnum">{jour(p.debut)}</td>
                  <td className="small tnum">{jour(p.fin)}</td>
                  <td>
                    {p.statut === 'OUVERTE' ? <span className="badge b-green">Ouverte</span> : <span className="badge b-grey">Clôturée</span>}
                    {p.statut === 'CLOTUREE' && p.modifiePar && <div className="xs muted">par {p.modifiePar}</div>}
                  </td>
                  <td className="num">{p.pieces ? nombre(p.pieces) : ''}</td>
                  <td className={`num ${p.brouillons ? 'neg bold' : ''}`}>{p.brouillons ? nombre(p.brouillons) : ''}</td>
                  <td className="num">{p.aExporter ? nombre(p.aExporter) : ''}</td>
                  <td className="num nowrap">{p.debit ? somme(p.debit) : ''}</td>
                  <td className="nowrap">
                    {peut('COMPTA.CLOTURER') && p.id === premiereOuverte?.id && (
                      <button type="button" className="btn sm warning" disabled={occupe} onClick={() => agir(() => cloturerPeriode(p.id), `${MOIS[p.periode - 1]} ${p.exercice} clôturée.`)}>
                        <Lock /> Clôturer
                      </button>
                    )}
                    {peut('COMPTA.CLOTURER') && p.id === derniereCloturee?.id && (
                      <button type="button" className="btn sm" disabled={occupe} onClick={() => setReouverture(p)}><LockOpen /> Rouvrir</button>
                    )}
                  </td>
                </tr>
              ))}
              {periodes && periodes.length === 0 && <tr><td colSpan={9} className="vide-cell muted">Aucune période pour cet exercice.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {reouverture && (
        <div className="overlay center">
          <div className="modal">
            <div className="modal-head">
              <h3>Rouvrir {MOIS[reouverture.periode - 1]} {reouverture.exercice}</h3>
              <div className="muted">Des pièces pourront de nouveau s’y écrire. Les pièces déjà exportées restent figées.</div>
            </div>
            <div className="modal-body">
              <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de la réouverture (10 caractères au moins)" />
            </div>
            <div className="modal-foot">
              <span className="grow" />
              <button type="button" className="btn close" onClick={() => setReouverture(null)}>Annuler</button>
              <button type="button" className="btn primary" disabled={occupe || motif.trim().length < 10}
                onClick={() => agir(() => rouvrirPeriode(reouverture.id, motif.trim()), `${MOIS[reouverture.periode - 1]} ${reouverture.exercice} rouverte.`)}>
                <LockOpen /> Rouvrir
              </button>
            </div>
          </div>
        </div>
      )}
      {reprise && (
        <RepriseSoldes
          fermer={() => setReprise(false)}
          enregistre={(r) => { setReprise(false); setRepris(r); charger(); props.rafraichir(); }}
        />
      )}
    </>
  );
}

/** Reprise de la balance de Sage à la bascule en pièce d'à-nouveaux (Q-88) : aperçu, puis brouillon à faire valider. */
function RepriseSoldes(props: { fermer: () => void; enregistre: (r: { id: number; numero: string; lignes: number }) => void }) {
  const [date, setDate] = useState(aujourdhui());
  const [ventiler, setVentiler] = useState(true);
  const [fichier, setFichier] = useState<{ nomFichier: string; contenu: string } | null>(null);
  const [apercu, setApercu] = useState<ApercuANouveaux | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [survol, setSurvol] = useState(false);

  useEffect(() => {
    setApercu(null);
    setErreur(null);
    if (!fichier || !date) return;
    let actif = true;
    setOccupe(true);
    apercuANouveaux({ dateEcriture: date, ventiler, fichier })
      .then((a) => { if (actif) setApercu(a); }, (e) => { if (actif) setErreur(messageErreur(e)); })
      .finally(() => { if (actif) setOccupe(false); });
    return () => { actif = false; };
  }, [fichier, date, ventiler]);

  const choisir = async (f: File | undefined) => setFichier(f ? { nomFichier: f.name, contenu: await f.text() } : null);
  const creer = async () => {
    if (!fichier) return;
    setOccupe(true);
    setErreur(null);
    try {
      props.enregistre(await creerANouveaux({ dateEcriture: date, ventiler, fichier }));
    } catch (e) {
      const details = (e as { details?: string[] }).details;
      setErreur([messageErreur(e), ...(details ?? [])].join(' '));
    } finally {
      setOccupe(false);
    }
  };
  const a = apercu;

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Reprendre les soldes de Sage</h3>
          <div className="muted">
            La balance de Sage au jour de la bascule devient une pièce d’à-nouveaux, en brouillon, qu’une autre personne valide. Elle n’est jamais
            remise à Sage, qui tient déjà ces soldes. Une seule reprise par exercice : on la corrige en la contre-passant.
          </div>
        </div>
        <div className="modal-body stack">
          <div className="form-grid">
            <div className="field">
              <label>Date de la pièce *</label>
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <span className="xs muted">Premier jour dans la nouvelle application : les soldes sont ceux de la veille au soir.</span>
            </div>
            <label className="row small" style={{ gap: 6, alignSelf: 'center' }}>
              <input type="checkbox" checked={ventiler} onChange={(e) => setVentiler(e.target.checked)} />
              Ventiler le compte {a?.clients?.compte ?? '47310000'} par client, d’après leurs comptes espèces
            </label>
          </div>
          <label
            className={`depot-fichier ${survol ? 'survol' : ''} ${fichier ? 'choisi' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => { e.preventDefault(); setSurvol(false); void choisir(e.dataTransfer.files[0]); }}
          >
            <input type="file" accept=".csv,.txt,text/csv" onChange={(e) => void choisir(e.target.files?.[0])} />
            <FileUp />
            {fichier
              ? <span><strong>{fichier.nomFichier}</strong><span className="small muted"> · cliquer pour changer</span></span>
              : <span><strong>Balance de Sage en CSV</strong><span className="small muted"> · colonnes Compte, Intitulé, Débit, Crédit (ou Solde débiteur, Solde créditeur)</span></span>}
          </label>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {occupe && !a && <div className="small muted">Lecture du fichier…</div>}
          {a && (
            <>
              {a.bloquants.length > 0 && (
                <div className="banner danger">
                  <AlertTriangle />
                  <ul style={{ margin: 0, paddingLeft: 18 }}>{a.bloquants.map((b) => <li key={b}>{b}</li>)}</ul>
                </div>
              )}
              {a.anterieures > 0 && (
                <div className="banner warn small">
                  <AlertTriangle /> {nombre(a.anterieures)} pièce(s) de l’exercice sont datées avant le {jour(a.dateEcriture)} : vérifiez que la balance de Sage
                  ne les contient pas déjà.
                </div>
              )}
              {a.clients && a.clients.ecart !== 0 && (
                <div className="banner warn small">
                  <AlertTriangle /> Le compte {a.clients.compte} vaut {somme(a.clients.sage)} dans Sage et {somme(a.clients.total)} dans les comptes espèces des
                  clients : l’écart de {somme(a.clients.ecart)} reste sur une ligne sans client, à justifier.
                </div>
              )}
              <div className="small">
                <strong>{nombre(a.piece.lignes)}</strong> ligne(s) dans le journal {a.journal?.code ?? '—'} · débit {somme(a.piece.debit)} · crédit {somme(a.piece.credit)}
                {a.ignorees.length > 0 && <span className="muted"> · {nombre(a.ignorees.length)} ligne(s) du fichier écartée(s) (titres, totaux)</span>}
              </div>
              {a.erreurs.length > 0 && (
                <div className="table-wrap" style={{ maxHeight: 160 }}>
                  <table className="tbl dense">
                    <thead><tr><th className="num">Ligne</th><th>À corriger</th></tr></thead>
                    <tbody>{a.erreurs.map((x) => <tr key={x.ligne}><td className="num">{x.ligne}</td><td className="small">{x.motif}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
              <div className="compta-grille-2">
                <div className="table-wrap">
                  <table className="tbl dense">
                    <thead><tr><th>Classe</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
                    <tbody>
                      {a.classes.map((c) => (
                        <tr key={c.classe}>
                          <td className="small">{c.classe} · {CLASSES_COMPTES[c.classe] ?? ''}</td>
                          <td className="num nowrap">{c.debit ? somme(c.debit) : ''}</td><td className="num nowrap">{c.credit ? somme(c.credit) : ''}</td>
                        </tr>
                      ))}
                      <tr className="total"><td className="bold">Total · {nombre(a.comptes.length)} comptes</td><td className="num bold nowrap">{somme(a.piece.debit)}</td><td className="num bold nowrap">{somme(a.piece.credit)}</td></tr>
                    </tbody>
                  </table>
                </div>
                {a.clients && (
                  <div className="table-wrap" style={{ maxHeight: 260 }}>
                    <table className="tbl dense">
                      <thead><tr><th>Client</th><th className="num">Solde espèces</th></tr></thead>
                      <tbody>
                        {a.clients.lignes.map((c) => (
                          <tr key={c.code}><td className="small"><span className="mono">{c.code}</span> <span className={c.visible ? '' : 'muted'}>{c.nom}</span></td><td className="num nowrap">{somme(c.solde)}</td></tr>
                        ))}
                        {a.clients.lignes.length === 0 && <tr><td colSpan={2} className="small muted">Aucun client n’a de solde la veille.</td></tr>}
                        <tr className="total"><td className="bold">{nombre(a.clients.lignes.length)} client(s)</td><td className="num bold nowrap">{somme(a.clients.total)}</td></tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{a ? `Empreinte ${a.fichier.empreinte.slice(0, 12)}…` : ''}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={occupe || !a?.pret} onClick={creer}><FilePlus2 /> Créer le brouillon</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Exports vers Sage

function VueExports(props: { rafraichir: () => void }) {
  const { peut, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const statut = (lire('onglet') || 'EN_ATTENTE') as StatutLot;
  const [liste, setListe] = useState<Page<LotExport> | null>(null);
  const [fiche, setFiche] = useState<Awaited<ReturnType<typeof ficheLot>> | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [motif, setMotif] = useState('');
  const jeton = useRef(0);
  const refFiche = useDefilementFiche(fiche?.lot.id);

  const charger = () => listerLots(statut, page).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    charger();
  }, [statut, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    setMotif('');
    try {
      const f = await ficheLot(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: (r: unknown) => string, onglet: StatutLot) => {
    if (!fiche) return;
    const id = fiche.lot.id;
    setOccupe(true);
    setErreur(null);
    try {
      const r = await action();
      setInfo(message(r));
      props.rafraichir();
      modifier({ onglet, page: 1, fiche: String(id) });
      if (onglet === statut) {
        charger();
        await ouvrir(id);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const lot = fiche?.lot;
  const auteur = lot?.creePar === moi?.login;

  return (
    <>
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <div className="compta-grille">
        <div className="card">
          <div className="tabs">
            {STATUTS_LOT.map((s) => (
              <button key={s} type="button" className={`tab ${statut === s ? 'on' : ''}`} onClick={() => modifier({ onglet: s, page: 1, fiche: '' })}>
                {STATUTS_LOTS[s].onglet}
              </button>
            ))}
            <span className="grow" />
            {peut('COMPTA.SAISIR') && (
              <button type="button" className="btn sm primary" style={{ alignSelf: 'center', marginRight: 8 }} onClick={() => setNouveau(true)}>
                <FileSpreadsheet /> Préparer un lot
              </button>
            )}
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Lot</th><th>Période</th><th>Préparé par</th><th className="num">Pièces</th></tr></thead>
              <tbody>
                {liste?.lignes.map((l) => (
                  <tr key={l.id} className={idActif === l.id ? 'selected' : ''} onClick={() => ouvrir(l.id)}>
                    <td><div className="mono small">{l.numero}</div><div className="xs muted">{l.libelle ?? ''}</div></td>
                    <td className="small nowrap">{jour(l.debut)} – {jour(l.fin)}</td>
                    <td className="small">{l.creePar}</td>
                    <td className="num">{l.statut === 'EN_ATTENTE' ? '—' : nombre(l.pieces ?? 0)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <tr><td colSpan={4} className="vide-cell muted">Aucun lot dans cet onglet.</td></tr>}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div ref={refFiche} className="fiche-compta">
        {fiche && lot ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete">
              <div className="row-between">
                <span className="type"><FileSpreadsheet /> Lot d’export vers Sage</span>
                <span className={STATUTS_LOTS[lot.statut].badge}>{STATUTS_LOTS[lot.statut].libelle}</span>
              </div>
              <div className="montant-principal">{nombre(fiche.totaux.pieces)} pièce(s)</div>
              <div className="small"><span className="mono">{lot.numero}</span> · du {jour(lot.debut)} au {jour(lot.fin)}</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Débit</dt><dd className="tnum">{somme(fiche.totaux.debit)}</dd>
                <dt>Crédit</dt><dd className="tnum">{somme(fiche.totaux.credit)}</dd>
                <dt>Préparé par</dt><dd>{lot.creePar} · {new Date(lot.creeLe).toLocaleString('fr-FR')}</dd>
                {lot.validePar && (<><dt>Validé par</dt><dd>{lot.validePar}{lot.valideLe ? ` · ${new Date(lot.valideLe).toLocaleString('fr-FR')}` : ''}</dd></>)}
                {lot.annulePar && (<><dt>Annulé par</dt><dd>{lot.annulePar}{lot.motifAnnulation ? ` : ${lot.motifAnnulation}` : ''}</dd></>)}
              </dl>
              {lot.statut === 'EN_ATTENTE' && (
                <div className="xs muted">Aperçu : les pièces validées de la période à cet instant. Le lot les fige à sa validation.</div>
              )}
              <div className="table-wrap" style={{ maxHeight: 300 }}>
                <table className="tbl dense">
                  <thead><tr><th>Pièce</th><th>Jl</th><th className="num">Montant</th></tr></thead>
                  <tbody>
                    {fiche.pieces.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link className="mono small" to={`/comptabilite?vue=ecritures&fiche=${p.id}`}>{p.numero}</Link>
                          <div className="xs muted">{jour(p.dateEcriture)} · {p.libelle ?? ''}</div>
                        </td>
                        <td className="mono small">{p.journal}</td>
                        <td className={`num nowrap ${p.ecart ? 'neg' : ''}`}>{somme(p.debit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {lot.fichier && (
                <button type="button" className="btn info" onClick={() => telechargerLot(lot.id).catch((e) => setErreur(messageErreur(e)))}>
                  <Download /> {lot.fichier}
                </button>
              )}
              {lot.statut === 'EN_ATTENTE' && peut('COMPTA.VALIDER') && (
                auteur
                  ? <div className="xs muted">Vous avez préparé ce lot : une autre personne le valide.</div>
                  : (
                    <button type="button" className="btn success" disabled={occupe || fiche.totaux.pieces === 0}
                      onClick={() => agir(() => validerLot(lot.id), (r) => {
                        const v = r as { numero: string; pieces: number; lignes: number };
                        return `${v.numero} exporté : ${nombre(v.pieces)} pièces, ${nombre(v.lignes)} lignes. Le fichier est prêt pour Sage.`;
                      }, 'VALIDE')}>
                      <CheckCircle /> Valider et produire le fichier
                    </button>
                  )
              )}
              {lot.statut !== 'ANNULE' && peut('COMPTA.SAISIR') && (
                <div className="stack" style={{ gap: 8 }}>
                  {lot.statut === 'VALIDE' && (
                    <div className="xs muted">N’annulez un lot exporté que si Sage a refusé le fichier : ses pièces redeviendront exportables.</div>
                  )}
                  <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
                  <button type="button" className="btn danger" disabled={occupe || motif.trim().length < 10}
                    onClick={() => agir(() => annulerLot(lot.id, motif.trim()), (r) => {
                      const v = r as { numero: string; liberees: number };
                      return `${v.numero} annulé${v.liberees ? ` : ${nombre(v.liberees)} pièce(s) redeviennent exportables` : ''}.`;
                    }, 'ANNULE')}>
                    <XCircle /> Annuler le lot
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez un lot pour en voir les pièces.'}</div>
          </div>
        )}
        </div>
      </div>
      {nouveau && (
        <NouveauLot
          fermer={() => setNouveau(false)}
          enregistre={(r) => {
            setNouveau(false);
            setInfo(`${r.numero} préparé : ${nombre(r.pieces)} pièces. Il attend la validation d’une autre personne.`);
            props.rafraichir();
            modifier({ onglet: 'EN_ATTENTE', page: 1, fiche: String(r.id) });
            if (statut === 'EN_ATTENTE') {
              charger();
              void ouvrir(r.id);
            }
          }}
        />
      )}
    </>
  );
}

function NouveauLot(props: { fermer: () => void; enregistre: (r: { id: number; numero: string; pieces: number }) => void }) {
  const ajd = aujourdhui();
  const moisPrecedent = new Date(Date.UTC(Number(ajd.slice(0, 4)), Number(ajd.slice(5, 7)) - 2, 1));
  const [debut, setDebut] = useState(moisPrecedent.toISOString().slice(0, 10));
  const [fin, setFin] = useState(new Date(Date.UTC(moisPrecedent.getUTCFullYear(), moisPrecedent.getUTCMonth() + 1, 0)).toISOString().slice(0, 10));
  const [libelle, setLibelle] = useState('');
  const [apercu, setApercu] = useState<ApercuExport | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  useEffect(() => {
    setApercu(null);
    if (!debut || !fin || fin < debut) return;
    let actif = true;
    apercuExport(debut, fin).then((a) => { if (actif) setApercu(a); }, (e) => { if (actif) setErreur(messageErreur(e)); });
    return () => { actif = false; };
  }, [debut, fin]);

  const preparer = async () => {
    setErreur(null);
    setOccupe(true);
    try {
      props.enregistre(await creerLot({ debut, fin, libelle: libelle.trim() || null }));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Préparer un lot d’export vers Sage</h3>
          <div className="muted">Le lot reprend les pièces validées de la période, pas encore exportées. Une autre personne le valide : le fichier Excel est alors produit et les pièces figées.</div>
        </div>
        <div className="modal-body stack">
          <div className="form-grid">
            <div className="field"><label>Du *</label><input className="input" type="date" value={debut} onChange={(e) => setDebut(e.target.value)} /></div>
            <div className="field"><label>Au *</label><input className="input" type="date" value={fin} onChange={(e) => setFin(e.target.value)} /></div>
          </div>
          <div className="field"><label>Libellé</label><input className="input" maxLength={255} value={libelle} onChange={(e) => setLibelle(e.target.value)} placeholder="Écritures de novembre" /></div>
          {apercu && (
            <div className="stack small" style={{ gap: 6 }}>
              <div><strong>{nombre(apercu.pieces)}</strong> pièce(s) · débit {somme(apercu.debit)} · crédit {somme(apercu.credit)}</div>
              {apercu.desequilibrees.length > 0 && <div className="banner danger small"><AlertTriangle /> Pièces déséquilibrées : {apercu.desequilibrees.join(', ')}</div>}
              {apercu.brouillons > 0 && <div className="banner warn small"><AlertTriangle /> {nombre(apercu.brouillons)} brouillon(s) sur la période ne partiront pas.</div>}
              {apercu.sansEcriture > 0 && <div className="banner warn small"><AlertTriangle /> {nombre(apercu.sansEcriture)} opération(s) validée(s) sans écriture sur la période.</div>}
              {apercu.periodesOuvertes > 0 && <div className="xs muted">La période n’est pas clôturée : des pièces pourront encore s’y ajouter et partiront dans un lot suivant.</div>}
            </div>
          )}
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn primary" disabled={occupe || !apercu || apercu.pieces === 0} onClick={preparer}><FileSpreadsheet /> Préparer le lot</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Contrôles

function VueControles() {
  const [c, setC] = useState<ControlesCompta | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    controlesCompta().then(setC, (e) => setErreur(messageErreur(e)));
  }, []);
  if (erreur) return <div className="banner danger"><AlertTriangle /> {erreur}</div>;
  if (!c) return <div className="muted small">Chargement…</div>;
  const sansEcriture = c.operationsSansEcriture.filter((o) => !o.exemption);
  const exemptees = c.operationsSansEcriture.filter((o) => o.exemption);
  const utilises = c.typesSansSchema.filter((t) => t.operations > 0 || t.saisissable);

  const Etat = ({ ok, texte }: { ok: boolean; texte: string }) => (
    <span className={`badge ${ok ? 'b-green' : 'b-red'}`}>{ok ? 'Conforme' : texte}</span>
  );

  return (
    <div className="grille-2">
      <div className="card">
        <div className="card-head row-between"><h3>Pièces déséquilibrées</h3><Etat ok={!c.desequilibrees.length} texte={`${c.desequilibrees.length} écart(s)`} /></div>
        <div className="card-body small">
          {c.desequilibrees.length ? (
            <ul className="liste-simple">
              {c.desequilibrees.map((d) => (
                <li key={d.id}><Link className="mono" to={`/comptabilite?vue=ecritures&fiche=${d.id}`}>{d.numero}</Link> · écart {somme(d.ecart)}</li>
              ))}
            </ul>
          ) : <span className="muted">Toutes les pièces validées ont un débit égal au crédit.</span>}
        </div>
      </div>

      <div className="card">
        <div className="card-head row-between"><h3>Opérations validées sans écriture</h3><Etat ok={!sansEcriture.length} texte={`${sansEcriture.length} opération(s)`} /></div>
        <div className="card-body small stack" style={{ gap: 6 }}>
          {sansEcriture.length ? (
            <ul className="liste-simple">
              {sansEcriture.map((o) => <li key={o.idOperation}><span className="mono">{o.numero}</span> · {o.typeLibelle} · {jour(o.dateOperation)}</li>)}
            </ul>
          ) : <span className="muted">Chaque opération validée dans BEKO a sa pièce (RGM-075). Les opérations reprises d’Atlantis n’en ont pas.</span>}
          {exemptees.length > 0 && (
            <div className="xs muted">
              {nombre(exemptees.length)} exemptée(s) : {exemptees.map((o) => o.numero).join(', ')}. {exemptees[0]!.exemption}.
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head row-between"><h3>Brouillons en attente</h3><Etat ok={!c.brouillons.length} texte={`${c.brouillons.length} brouillon(s)`} /></div>
        <div className="card-body small">
          {c.brouillons.length ? (
            <ul className="liste-simple">
              {c.brouillons.map((b) => (
                <li key={b.id}>
                  <Link className="mono" to={`/comptabilite?vue=ecritures&fiche=${b.id}`}>{b.numero}</Link> · {jour(b.dateEcriture)} · {b.libelle ?? ''} · {b.saisiPar ?? ''}
                </li>
              ))}
            </ul>
          ) : <span className="muted">Aucune pièce manuelle n’attend sa validation.</span>}
        </div>
      </div>

      <div className="card">
        <div className="card-head row-between">
          <h3>Périodes échues encore ouvertes</h3>
          <span className={`badge ${c.periodesEchuesOuvertes.length ? 'b-amber' : 'b-green'}`}>{c.periodesEchuesOuvertes.length ? `${c.periodesEchuesOuvertes.length} à clôturer` : 'À jour'}</span>
        </div>
        <div className="card-body small">
          {c.periodesEchuesOuvertes.length ? (
            <>
              {c.periodesEchuesOuvertes.map((p) => `${MOIS[p.periode - 1]} ${p.exercice}`).join(', ')}.{' '}
              <Link to={`/comptabilite?vue=periodes&exercice=${c.periodesEchuesOuvertes[0]!.exercice}`}>Clôturer</Link>
            </>
          ) : <span className="muted">Toutes les périodes passées sont clôturées.</span>}
        </div>
      </div>

      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <div className="card-head row-between">
          <h3>Types d’opération sans schéma</h3>
          <span className={`badge ${utilises.some((t) => t.enAttente) ? 'b-red' : utilises.length ? 'b-amber' : 'b-green'}`}>
            {nombre(c.typesSansSchema.length)} type(s), dont {nombre(utilises.length)} utilisé(s) ou proposé(s) à la saisie
          </span>
        </div>
        <div className="card-body small">
          {utilises.length ? (
            <ul className="liste-simple">
              {utilises.map((t) => (
                <li key={t.id}>
                  <span className="mono">{t.code}</span> {t.libelle} · {t.operations ? `${nombre(t.operations)} opération(s)` : 'proposé à la saisie'}
                  {t.enAttente > 0 && <strong className="neg"> · {nombre(t.enAttente)} en attente : leur validation sera refusée</strong>}
                </li>
              ))}
            </ul>
          ) : <span className="muted">Aucun type sans schéma n’a d’opération ni n’est proposé à la saisie : ils recevront leur schéma avec les modules qui les produiront (Q-89).</span>}
          <div style={{ marginTop: 8 }}><Link to="/comptabilite?vue=schemas">Rédiger les schémas</Link></div>
        </div>
      </div>
    </div>
  );
}
