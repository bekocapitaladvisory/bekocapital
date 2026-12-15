import { BarChart3, Coins, FileText, Landmark, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  listerFactures,
  listerOrdres,
  listerTransactions,
  messageErreur,
  ETATS_FACTURES,
  type EtatFacture,
  type Facture,
  type OngletOrdreBourse,
  type OngletTransaction,
  type Ordre,
  type Page,
  type SyntheseCompte,
  type TauxCaracteristique,
  type Transaction,
  ONGLETS_TRANSACTION,
  PERIODICITES,
} from '../../api';
import Champs from '../../components/Champs';
import Pagination from '../../components/Pagination';
import { jour, nombre } from '../../format';
import { useSession } from '../../session';
import { BADGES_TRANSACTION, LIBELLES_TRANSACTION, STATUTS_ORDRE } from '../bourse/OrdresBourse';
import { LIBELLES_FACTURE, STATUTS_FACTURE, usePdfPiece } from '../operations/Facturation';
import { Visionneuse } from '../reporting/Bibliotheque';

const COULEURS: Record<string, string> = {
  ACTIONS: 'var(--primary)', OBLIGATIONS: 'var(--teal)', BONS: 'var(--violet)', AUTRES: 'var(--amber)', ESPECES: 'var(--green)',
};
const NIVEAUX: Record<TauxCaracteristique['niveau'], string> = { COMPTE: 'propre au compte', GROUPE: 'du groupe', STANDARD: 'standard' };
const SOURCES: Record<string, string> = { COURS: 'dernier cours', THEORIQUE: 'prix théorique', SOUSCRIPTION: 'prix de souscription', NOMINAL: 'nominal' };

const pourcent = (v: number | null, d = 2) => (v === null ? '—' : `${nombre(v, d)} %`);
const signe = (v: number | null) => (v === null ? '' : v < 0 ? 'neg' : v > 0 ? 'pos' : '');

/** Lien vers un état de la bibliothèque, critères pré-remplis. */
export const lienEtat = (code: string, criteres: Record<string, string> = {}) =>
  `/reporting?${new URLSearchParams({ etat: code, ...criteres })}`;

function Tuile({ icone: Icone, valeur, libelle, classe = '' }: { icone: typeof Wallet; valeur: ReactNode; libelle: string; classe?: string }) {
  return (
    <div className="kpi-tile">
      <Icone />
      <div>
        <div className={`kpi-val ${classe}`}>{valeur}</div>
        <div className="kpi-lbl">{libelle}</div>
      </div>
    </div>
  );
}

/** Indicateurs de tête (EXF-125). */
export function IndicateursCompte({ s }: { s: SyntheseCompte }) {
  const i = s.indicateurs;
  return (
    <div className="kpi-strip indicateurs-compte">
      <Tuile icone={Wallet} valeur={nombre(i.soldeEspeces)} libelle="Solde espèces" classe={signe(i.soldeEspeces)} />
      <Tuile icone={BarChart3} valeur={nombre(i.valorisationTitres)} libelle="Valorisation titres" />
      <Tuile icone={Landmark} valeur={nombre(i.valorisationGlobale)} libelle="Valorisation globale" />
      <Tuile
        icone={TrendingUp}
        valeur={<span title={`Plus-value latente rapportée au coût d’acquisition : ${nombre(i.plusValue)} ${i.devise}`}>{pourcent(i.performance)}</span>}
        libelle="Performance"
        classe={signe(i.performance)}
      />
      <Tuile icone={Coins} valeur={i.devise} libelle="Devise" />
      <Tuile
        icone={ShieldCheck}
        valeur={i.profil ?? <span className="muted">Non évalué</span>}
        libelle={i.dateProfil ? `Profil d’investissement au ${jour(i.dateProfil)}` : 'Profil d’investissement'}
      />
    </div>
  );
}

const taux = (t: TauxCaracteristique | null) =>
  !t ? null : `${t.taux !== null ? `${nombre(t.taux, 4)} %` : `${t.tranches} tranches`} (${NIVEAUX[t.niveau]})`;

/** Caractéristiques du compte (EXF-127). */
export function CaracteristiquesCompte({ s }: { s: SyntheseCompte }) {
  const c = s.caracteristiques;
  return (
    <div className="card">
      <div className="card-head"><h3>Caractéristiques</h3><span className="xs faint">au {jour(s.date)}</span></div>
      <div className="card-body grille-2">
        <Champs champs={[
          ['Ouverture', jour(c.dateOuverture)],
          ['Type de compte', c.typeCompte],
          ['Nature', c.nature],
          ['Mode de gestion', c.modeGestion],
          ['Nationalité', c.nationalite],
          ['Groupe', c.groupe],
        ]} />
        <Champs champs={[
          ['Courtage', taux(c.courtage)],
          ['Droit de garde', taux(c.droitGarde)],
          ['Gestion sous mandat', taux(c.gestionMandat)],
          ['TVA', pourcent(c.tva)],
          ['Solde espèces', `${nombre(s.especes.solde, 2)} ${s.indicateurs.devise}`],
          ['Disponible', `${nombre(s.especes.disponible, 2)} ${s.indicateurs.devise}`],
        ]} />
      </div>
    </div>
  );
}

function Anneau({ parts }: { parts: SyntheseCompte['repartition'] }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const positives = parts.filter((p) => p.valorisation > 0);
  const total = positives.reduce((t, p) => t + p.valorisation, 0);
  let cumul = 0;
  return (
    <svg viewBox="0 0 120 120" width={150} height={150} role="img" aria-label="Répartition par classe d’actifs">
      <g transform="rotate(-90 60 60)">
        <circle cx={60} cy={60} r={r} fill="none" stroke="#eceff3" strokeWidth={16} />
        {total > 0 && positives.map((p) => {
          const l = (p.valorisation / total) * c;
          const arc = (
            <circle key={p.code} cx={60} cy={60} r={r} fill="none" stroke={COULEURS[p.code] ?? 'var(--amber)'} strokeWidth={16}
              strokeDasharray={`${l} ${c - l}`} strokeDashoffset={-cumul} />
          );
          cumul += l;
          return arc;
        })}
      </g>
    </svg>
  );
}

/** Répartition du portefeuille par classe d'actifs (EXF-130). */
export function RepartitionCompte({ s, numero }: { s: SyntheseCompte; numero: string }) {
  const { peut } = useSession();
  return (
    <div className="card-body row" style={{ gap: 32, alignItems: 'center', flexWrap: 'wrap' }}>
      <Anneau parts={s.repartition} />
      <div className="grow" style={{ minWidth: 260 }}>
        {s.repartition.map((p) => (
          <div key={p.code} className="legend-row">
            <span className="swatch" style={{ background: COULEURS[p.code] ?? 'var(--amber)' }} />
            <span>{p.libelle}</span>
            <span className={`num ${p.valorisation < 0 ? 'neg' : ''}`}>{nombre(p.valorisation)} {s.indicateurs.devise}</span>
            <span className="num bold">{pourcent(p.poids, 1)}</span>
          </div>
        ))}
        {!s.repartition.length && <div className="small muted">Compte sans avoir.</div>}
      </div>
      {peut('REPORTING.CONSULTER') && (
        <div className="stack" style={{ gap: 6 }}>
          <Link className="btn sm" to={lienEtat('PORTEFEUILLE_TITRE_SITUATION', { NumeroCompte: numero })}><FileText /> Situation de portefeuille</Link>
          <Link className="btn sm" to={lienEtat('PORTEFEUILLE_TITRE_RELEVE', { NumeroCompte: numero })}><FileText /> Relevé de portefeuille</Link>
        </div>
      )}
    </div>
  );
}

/** Ligne valorisée d'un titre, pour compléter le tableau des positions. */
export type LigneValorisee = SyntheseCompte['lignes'][number];
export const prixLigne = (l: LigneValorisee) => `${nombre(l.cours, 2)} · ${SOURCES[l.source] ?? l.source}`;

/** Indicateurs du compte espèces (EXF-131). */
export function IndicateursEspeces({ s, numero }: { s: SyntheseCompte; numero: string }) {
  const { peut } = useSession();
  const e = s.especes;
  const d = s.indicateurs.devise;
  const tuiles: [string, number, string?][] = [
    ['Solde', e.solde],
    ['Disponible', e.disponible],
    ['Crédits en attente', e.creditEnAttente, 'Opérations créditrices saisies, non encore validées'],
    ['Débits en attente', e.debitEnAttente, 'Opérations débitrices saisies, non encore validées'],
    ['Bloqué', e.bloque, 'Blocages manuels et réservations des opérations en cours'],
    ['Nanti', e.nanti, 'Espèces données en garantie'],
    ['Provision', e.provision, 'Disponible augmenté du découvert autorisé'],
  ];
  return (
    <div className="card-body stack" style={{ gap: 10 }}>
      <div className="indicateurs-especes">
        {tuiles.map(([libelle, v, aide]) => (
          <div key={libelle} className="indicateur-especes" title={aide}>
            <div className="xs muted">{libelle}</div>
            <div className={`bold tnum ${signe(v)}`}>{nombre(v, 2)} <small className="muted">{d}</small></div>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 8 }}>
        {peut('ESPECES.MOUVEMENTS.CONSULTER') && (
          <Link className="btn sm" to={`/operations/especes?q=${encodeURIComponent(numero)}`} title="Saisie, validation, forçage, annulation et extourne des mouvements">
            <Wallet /> Mouvements espèces du compte
          </Link>
        )}
        {peut('REPORTING.CONSULTER') && (
          <Link className="btn sm" to={lienEtat('RELEVE_COMPTE_ESPECES_SOLDE', { NumeroCompte: numero })}><FileText /> Relevé du compte espèces</Link>
        )}
      </div>
    </div>
  );
}

function useListeCompte<T>(charger: (page: number) => Promise<Page<T>>, cle: string) {
  const [page, setPage] = useState(1);
  const [donnees, setDonnees] = useState<Page<T> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(true);
  useEffect(() => setPage(1), [cle]);
  // Les lignes précédentes restent affichées pendant le chargement : vider le tableau raccourcirait la page
  // et ferait sauter le défilement quand on change de segment en bas d'écran.
  useEffect(() => {
    let actif = true;
    setChargement(true);
    setErreur(null);
    charger(page)
      .then((d) => { if (actif) setDonnees(d); }, (e) => { if (actif) setErreur(messageErreur(e)); })
      .finally(() => { if (actif) setChargement(false); });
    return () => { actif = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, page]);
  const attente = chargement && donnees ? { opacity: 0.5, transition: 'opacity .15s' } : undefined;
  return { page, setPage, donnees, erreur, setErreur, attente };
}

const PANNEAUX_ORDRES: { onglet: OngletOrdreBourse; libelle: string }[] = [
  { onglet: 'A_VALIDER', libelle: 'Ordres à valider' },
  { onglet: 'A_TRANSMETTRE', libelle: 'Ordres à transmettre' },
  { onglet: 'AU_MARCHE', libelle: 'Carnet d’ordres' },
  { onglet: 'TERMINES', libelle: 'Historique des ordres' },
];

/** Ordres du compte (EXF-132) : à traiter, carnet au marché, historique ; chaque ordre s'ouvre dans le carnet de la bourse. */
export function OrdresCompte({ idCompte }: { idCompte: number }) {
  const [onglet, setOnglet] = useState<OngletOrdreBourse>('AU_MARCHE');
  const { page, setPage, donnees, erreur, attente } = useListeCompte<Ordre>((p) => listerOrdres(onglet, undefined, p, idCompte), onglet);
  return (
    <>
      <div className="card-body row">
        <div className="seg">
          {PANNEAUX_ORDRES.map((p) => (
            <button key={p.onglet} type="button" className={onglet === p.onglet ? 'on' : ''} onClick={() => setOnglet(p.onglet)}>{p.libelle}</button>
          ))}
        </div>
      </div>
      {erreur && <div className="card-body neg small">{erreur}</div>}
      <div className="table-wrap" style={attente}>
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Ordre</th><th>Reçu le</th><th>Sens</th><th>Titre</th><th className="num">Quantité</th>
              <th className="num">Exécutée</th><th className="num">Limite</th><th>Validité</th><th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((o) => (
              <tr key={o.id}>
                <td><Link className="mono small" to={`/bourse/ordres?onglet=${onglet}&fiche=${o.id}`}>{o.numero}</Link></td>
                <td className="small tnum">{jour(o.dateReception)}</td>
                <td><span className={`badge xs ${o.sens === 'ACHAT' ? 'b-blue' : 'b-violet'}`}>{o.sens === 'ACHAT' ? 'Achat' : 'Vente'}</span></td>
                <td>
                  <div className="small bold">{o.titre}</div>
                  <div className="cell-sub">{o.titreLibelle}</div>
                </td>
                <td className="num">{nombre(o.quantite)}</td>
                <td className="num">{nombre(o.quantiteExecutee)}</td>
                <td className="num">{o.coursLimite === null ? <span className="muted">Au marché</span> : nombre(o.coursLimite, 2)}</td>
                <td className="small">{o.validite === 'JOUR' ? 'Jour' : o.validite === 'DETERMINEE' ? `Au ${jour(o.dateValidite)}` : 'À révocation'}</td>
                <td><span className={`badge ${STATUTS_ORDRE[o.statut]?.badge ?? 'b-grey'}`}>{STATUTS_ORDRE[o.statut]?.libelle ?? o.statut}</span></td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && <tr><td colSpan={9} className="vide-cell muted">Aucun ordre.</td></tr>}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
    </>
  );
}

/** Transactions du compte (EXF-132) : exécutions d'ordres et leur dénouement. */
export function TransactionsCompte({ idCompte }: { idCompte: number }) {
  const [onglet, setOnglet] = useState<OngletTransaction>('VALIDEE');
  const { page, setPage, donnees, erreur, attente } = useListeCompte<Transaction>((p) => listerTransactions(onglet, undefined, p, idCompte), onglet);
  return (
    <>
      <div className="card-body row">
        <div className="seg">
          {ONGLETS_TRANSACTION.map((o) => (
            <button key={o} type="button" className={onglet === o ? 'on' : ''} onClick={() => setOnglet(o)}>{LIBELLES_TRANSACTION[o]}</button>
          ))}
        </div>
      </div>
      {erreur && <div className="card-body neg small">{erreur}</div>}
      <div className="table-wrap" style={attente}>
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Transaction</th><th>Exécution</th><th>Valeur</th><th>Sens</th><th>Titre</th><th className="num">Quantité</th>
              <th className="num">Cours</th><th className="num">Frais</th><th className="num">Net</th><th>Ordre</th><th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((t) => (
              <tr key={t.id}>
                <td><Link className="mono small" to={`/bourse/ordres?vue=transactions&onglet=${onglet}&fiche=${t.id}`}>{t.numero}</Link></td>
                <td className="small tnum">{jour(t.dateExecution)}</td>
                <td className="small tnum">{jour(t.dateValeur)}</td>
                <td><span className={`badge xs ${t.sens === 'ACHAT' ? 'b-blue' : 'b-violet'}`}>{t.sens === 'ACHAT' ? 'Achat' : 'Vente'}</span></td>
                <td>
                  <div className="small bold">{t.titre}</div>
                  <div className="cell-sub">{t.titreLibelle}</div>
                </td>
                <td className="num">{nombre(t.quantite)}</td>
                <td className="num">{nombre(t.cours, 2)}</td>
                <td className="num">{nombre(t.frais, 2)}</td>
                <td className="num bold">{nombre(t.net, 2)}</td>
                <td className="mono small">{t.ordre ?? '—'}</td>
                <td><span className={BADGES_TRANSACTION[t.statut]}>{LIBELLES_TRANSACTION[t.statut]}</span></td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && <tr><td colSpan={11} className="vide-cell muted">Aucune transaction.</td></tr>}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
    </>
  );
}

const borne = (v: number | null) => (v === null ? null : nombre(v));

/** Barème tarifaire applicable au compte, commission par commission (EXF-133). */
export function BaremeCompte({ s }: { s: SyntheseCompte }) {
  return (
    <>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Commission</th><th>Barème</th><th>Périodicité</th><th>Tranche</th>
              <th className="num">Taux</th><th className="num">Forfait</th><th className="num">Minimum</th><th className="num">Maximum</th>
            </tr>
          </thead>
          <tbody>
            {s.bareme.flatMap((b) => b.tranches.map((t, i) => (
              <tr key={`${b.code}-${i}`}>
                {i === 0 && (
                  <>
                    <td rowSpan={b.tranches.length}>
                      <div className="small bold">{b.libelle}</div>
                      <div className="cell-sub mono">{b.code}</div>
                    </td>
                    <td rowSpan={b.tranches.length}>
                      <span className={`badge xs ${b.niveau === 'STANDARD' ? 'b-grey' : b.niveau === 'GROUPE' ? 'b-violet' : 'b-blue'}`}>
                        {b.niveau === 'STANDARD' ? 'Standard' : b.niveau === 'GROUPE' ? 'Groupe' : 'Compte'}
                      </span>
                    </td>
                    <td rowSpan={b.tranches.length} className="small">{PERIODICITES.find((p) => p.code === b.periodicite)?.libelle ?? b.periodicite ?? '—'}</td>
                  </>
                )}
                <td className="small tnum">
                  {t.montantMin === null && t.montantMax === null
                    ? 'Toute assiette'
                    : t.montantMax === null ? `Au-delà de ${borne(t.montantMin)}` : `${borne(t.montantMin) ?? 0} à ${borne(t.montantMax)}`}
                </td>
                <td className="num">{t.taux === null ? '—' : `${nombre(t.taux, 4)} %`}</td>
                <td className="num">{nombre(t.frais, 2)}</td>
                <td className="num">{nombre(t.fraisMin, 2)}</td>
                <td className="num">{nombre(t.fraisMax, 2)}</td>
              </tr>
            )))}
            {!s.bareme.length && <tr><td colSpan={8} className="vide-cell muted">Aucun barème en vigueur.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card-body xs muted">
        Pour chaque commission, le barème propre au compte prime sur celui de son groupe, qui prime sur le barème standard. TVA : {pourcent(s.caracteristiques.tva)}.
      </div>
    </>
  );
}

/** Factures du compte (EXF-133), avec leur pièce PDF. */
export function FacturationCompte({ idCompte }: { idCompte: number }) {
  const [etat, setEtat] = useState<EtatFacture>('A_REGLER');
  const { page, setPage, donnees, erreur, setErreur, attente } = useListeCompte<Facture>((p) => listerFactures(etat, undefined, p, idCompte), etat);
  const pdf = usePdfPiece(setErreur);
  return (
    <>
      <div className="card-body row">
        <div className="seg">
          {ETATS_FACTURES.map((e) => (
            <button key={e} type="button" className={etat === e ? 'on' : ''} onClick={() => setEtat(e)}>{LIBELLES_FACTURE[e]}</button>
          ))}
        </div>
      </div>
      {erreur && <div className="card-body neg small">{erreur}</div>}
      <div className="table-wrap" style={attente}>
        <table className="tbl dense">
          <thead>
            <tr>
              <th>Facture</th><th>Période</th><th>Date</th><th className="num">HT</th><th className="num">TVA</th><th className="num">TTC</th>
              <th className="num">Avoirs</th><th>Règlement</th><th>Statut</th><th />
            </tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((f) => (
              <tr key={f.id}>
                <td>
                  <Link className="mono small" to={`/operations/facturation?vue=factures&onglet=${etat}&q=${encodeURIComponent(f.numero)}`}>{f.numero}</Link>
                  {f.campagne && <div className="cell-sub">{f.campagne}</div>}
                </td>
                <td className="small tnum">{jour(f.debut)} – {jour(f.fin)}</td>
                <td className="small tnum">{jour(f.dateFacture)}</td>
                <td className="num">{nombre(f.ht, 2)}</td>
                <td className="num">{nombre(f.tva, 2)}</td>
                <td className="num bold">{nombre(f.ttc, 2)}</td>
                <td className="num">{f.avoirs ? nombre(f.avoirs, 2) : <span className="num-vide">—</span>}</td>
                <td className="small">
                  {f.dateReglement ? <>{jour(f.dateReglement)}{f.modeReglement && <div className="cell-sub">{f.modeReglement}</div>}</> : '—'}
                </td>
                <td><span className={STATUTS_FACTURE[f.statut]?.badge ?? 'badge b-grey'}>{STATUTS_FACTURE[f.statut]?.libelle ?? f.statut}</span></td>
                <td>
                  {pdf.autorise && (
                    <button type="button" className="btn sm" disabled={pdf.occupe === f.numero} onClick={() => void pdf.ouvrir(f.numero, `Facture ${f.numero}`)}>
                      <FileText /> PDF
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && <tr><td colSpan={10} className="vide-cell muted">Aucune facture.</td></tr>}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
      {pdf.vue && <Visionneuse {...pdf.vue} fermer={pdf.fermer} />}
    </>
  );
}
