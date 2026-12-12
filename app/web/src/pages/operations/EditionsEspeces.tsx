import { AlertTriangle, Download, Repeat2 } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  apercuRecuMouvementEspeces,
  exporterJournalMouvementsEspeces,
  exporterSituationVersementsRetraits,
  journalMouvementsEspeces,
  messageErreur,
  situationVersementsRetraits,
  tirerRecuMouvementEspeces,
  type CategorieMouvement,
  type JournalMouvements,
  type LigneEditionEspeces,
  type LigneSituation,
  type RecuMouvement,
  type SituationVersementsRetraits,
  type VueSituation,
} from '../../api';
import { Apercu, EnTeteEdition, useEdition, useEnteteEdition, type Critere } from '../../components/Impression';
import { dateHeure, jour, montant, nombre } from '../../format';

/** Éditions des mouvements espèces (EXF-143) : journal, situation des versements et retraits, reçu de caisse. */

const CATEGORIES: { code: CategorieMouvement | ''; libelle: string }[] = [
  { code: '', libelle: 'Tous les mouvements' },
  { code: 'APL', libelle: 'Apports' },
  { code: 'RTL', libelle: 'Retraits' },
  { code: 'AUTRES', libelle: 'Autres mouvements' },
];

const libelleType = (x: LigneEditionEspeces) =>
  x.extourne ? `Extourne de ${x.extourneDe ?? '—'}` : x.typeLibelle;
const reglement = (x: LigneEditionEspeces) =>
  [x.modeReglementLibelle ?? x.modeReglement, x.numeroCheque && `n° ${x.numeroCheque}`, x.banque].filter(Boolean).join(' · ');
const periode = (du: string, au: string) => (du === au ? `le ${jour(du)}` : `du ${jour(du)} au ${jour(au)}`);

/** Période de l'édition ; par défaut le jour de la séance ouverte. */
function usePeriode(jourDefaut: string) {
  const [du, setDu] = useState(jourDefaut);
  const [au, setAu] = useState(jourDefaut);
  return { du, au, setDu, setAu, valide: Boolean(du && au && du <= au) };
}

function ChampsPeriode({ p }: { p: ReturnType<typeof usePeriode> }) {
  return (
    <>
      <div className="field">
        <label>Du</label>
        <input type="date" value={p.du} max={p.au || undefined} onChange={(e) => p.setDu(e.target.value)} required />
      </div>
      <div className="field">
        <label>Au</label>
        <input type="date" value={p.au} min={p.du || undefined} onChange={(e) => p.setAu(e.target.value)} required />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function EditionJournal({ jourDefaut, fermer }: { jourDefaut: string; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const p = usePeriode(jourDefaut);
  const [categorie, setCategorie] = useState<CategorieMouvement | ''>('');
  const [donnees, setDonnees] = useState<{ journal: JournalMouvements; le: Date } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const criteres = { du: p.du, au: p.au, categorie: categorie || undefined };
  const afficher = (e?: FormEvent) => {
    e?.preventDefault();
    if (!p.valide) return;
    setCharge(true);
    journalMouvementsEspeces(criteres).then(
      (journal) => { setDonnees({ journal, le: new Date() }); setErreur(null); },
      (x) => { setDonnees(null); setErreur(messageErreur(x)); },
    ).finally(() => setCharge(false));
  };
  useEffect(() => afficher(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const j = donnees?.journal;
  const libelleCategorie = CATEGORIES.find((c) => c.code === (j?.criteres.categorie ?? ''))!.libelle;
  const feuille = j && (
    <>
      <EnTeteEdition
        entete={entete}
        titre="Journal des mouvements espèces"
        criteres={[['Période', periode(j.criteres.du, j.criteres.au)], ['Mouvements', `${libelleCategorie.toLowerCase()}, validés`]]}
        edition={edition(donnees.le)}
      />
      <table className="edition-table">
        <thead>
          <tr>
            <th>Date</th><th>Numéro</th><th>Compte · client</th><th>Opération · libellé</th><th>Règlement</th>
            <th className="num">Débit</th><th className="num">Crédit</th><th>Écriture</th>
          </tr>
        </thead>
        <tbody>
          {j.lignes.map((x) => (
            <tr key={x.id}>
              <td className="nowrap">{jour(x.dateOperation)}{x.dateValeur !== x.dateOperation && <div className="faint">val. {jour(x.dateValeur)}</div>}</td>
              <td className="nowrap mono">{x.numero}{x.numeroPiece && <div className="faint">{x.numeroPiece}</div>}</td>
              <td><span className="mono">{x.compte}</span><div>{x.client ?? '—'}</div></td>
              <td>{libelleType(x)}<div className="faint">{x.libelle ?? ''}</div></td>
              <td>{reglement(x) || '—'}</td>
              <td className="num nowrap">{x.sens === 'DEBIT' ? nombre(x.montant) : ''}</td>
              <td className="num nowrap">{x.sens === 'CREDIT' ? nombre(x.montant) : ''}</td>
              <td className="nowrap mono">{x.pieceComptable ?? '—'}{x.journal && <div className="faint">{x.journal}</div>}</td>
            </tr>
          ))}
          {j.lignes.length === 0 && <tr><td colSpan={8} className="vide">Aucun mouvement validé sur la période.</td></tr>}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5}>{nombre(j.totaux.nombre)} mouvement{j.totaux.nombre > 1 ? 's' : ''} · solde de la période {montant(j.totaux.credit - j.totaux.debit)}</td>
            <td className="num nowrap">{nombre(j.totaux.debit)}</td>
            <td className="num nowrap">{nombre(j.totaux.credit)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      <p className="edition-note">
        Mouvements validés, par date d’opération. Une extourne figure à sa date, sous le numéro du mouvement qu’elle contre-passe.
        Les mouvements repris d’Atlantis n’ont pas d’écriture dans BEKO.
      </p>
    </>
  );

  return (
    <Apercu
      titre="Journal des mouvements"
      sousTitre="Mouvements validés sur les comptes espèces des clients, sur une période."
      paysage
      fermer={fermer}
      feuille={charge ? null : feuille}
      messageVide={charge ? 'Chargement…' : erreur ?? 'Choisissez une période.'}
      barre={
        <form className="form-grid criteres-edition" onSubmit={afficher}>
          <ChampsPeriode p={p} />
          <div className="field">
            <label>Mouvements</label>
            <select value={categorie} onChange={(e) => setCategorie(e.target.value as CategorieMouvement | '')}>
              {CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.libelle}</option>)}
            </select>
          </div>
          <button className="btn" disabled={!p.valide || charge}>Afficher</button>
          {erreur && <div className="banner danger span-all"><AlertTriangle /> {erreur}</div>}
        </form>
      }
      actions={
        <button type="button" className="btn info" disabled={!p.valide}
          onClick={() => exporterJournalMouvementsEspeces(criteres).catch((x) => setErreur(messageErreur(x)))}>
          <Download /> CSV
        </button>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TableSituation({ titre, lignes, total }: { titre: string; lignes: LigneSituation[]; total: number }) {
  return (
    <section className="edition-section">
      <h3>{titre}</h3>
      <table className="edition-table">
        <thead>
          <tr><th>Date</th><th>Numéro</th><th>Compte · client</th><th>Type de client</th><th>Règlement</th><th>N° pièce</th><th className="num">Montant</th></tr>
        </thead>
        <tbody>
          {lignes.map((x) => (
            <tr key={x.id}>
              <td className="nowrap">{jour(x.dateOperation)}</td>
              <td className="nowrap mono">{x.numero}{x.extourne && <div className="faint">extourne de {x.extourneDe}</div>}</td>
              <td><span className="mono">{x.compte}</span><div>{x.client ?? '—'}</div></td>
              <td>{x.typeClient ?? '—'}</td>
              <td>{reglement(x) || '—'}</td>
              <td>{x.numeroPiece ?? ''}</td>
              <td className="num nowrap">{nombre(x.montantSigne)}</td>
            </tr>
          ))}
          {lignes.length === 0 && <tr><td colSpan={7} className="vide">Aucun mouvement.</td></tr>}
        </tbody>
        <tfoot>
          <tr><td colSpan={6}>Total {titre.toLowerCase()} · {nombre(lignes.length)} mouvement{lignes.length > 1 ? 's' : ''}</td><td className="num nowrap">{nombre(total)}</td></tr>
        </tfoot>
      </table>
    </section>
  );
}

export function EditionSituation({ jourDefaut, fermer }: { jourDefaut: string; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const p = usePeriode(jourDefaut);
  const [vue, setVue] = useState<VueSituation>('DETAIL');
  const [donnees, setDonnees] = useState<{ s: SituationVersementsRetraits; le: Date } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const afficher = (e?: FormEvent, v = vue) => {
    e?.preventDefault();
    if (!p.valide) return;
    setCharge(true);
    situationVersementsRetraits(p.du, p.au, v).then(
      (s) => { setDonnees({ s, le: new Date() }); setErreur(null); },
      (x) => { setDonnees(null); setErreur(messageErreur(x)); },
    ).finally(() => setCharge(false));
  };
  useEffect(() => afficher(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const s = donnees?.s;
  const criteres: Critere[] = s ? [
    ['Période', periode(s.criteres.du, s.criteres.au)],
    ['Présentation', s.vue === 'DETAIL' ? 'détail des mouvements' : 'total par compte'],
  ] : [];
  const feuille = s && (
    <>
      <EnTeteEdition entete={entete} titre="Situation des versements et retraits" criteres={criteres} edition={edition(donnees.le)} />
      <div className="edition-synthese">
        <div><span>Versements</span><strong>{montant(s.totaux.versements)}</strong></div>
        <div><span>Retraits</span><strong>{montant(s.totaux.retraits)}</strong></div>
        <div><span>Solde net</span><strong>{montant(s.totaux.net)}</strong></div>
        <div><span>Mouvements</span><strong>{nombre(s.totaux.nombre)}</strong></div>
      </div>
      {s.vue === 'DETAIL' ? (
        <>
          <TableSituation titre="Versements" lignes={s.versements} total={s.totaux.versements} />
          <TableSituation titre="Retraits" lignes={s.retraits} total={s.totaux.retraits} />
        </>
      ) : (
        <table className="edition-table">
          <thead>
            <tr><th>Compte</th><th>Client</th><th>Type de client</th><th className="num">Mvts</th><th className="num">Versements</th><th className="num">Retraits</th><th className="num">Net</th></tr>
          </thead>
          <tbody>
            {s.comptes.map((c) => (
              <tr key={c.compte}>
                <td className="mono nowrap">{c.compte}</td><td>{c.client ?? '—'}</td><td>{c.typeClient ?? '—'}</td>
                <td className="num">{nombre(c.nombre)}</td><td className="num nowrap">{nombre(c.versements)}</td>
                <td className="num nowrap">{nombre(c.retraits)}</td><td className="num nowrap">{nombre(c.net)}</td>
              </tr>
            ))}
            {s.comptes.length === 0 && <tr><td colSpan={7} className="vide">Aucun versement ni retrait sur la période.</td></tr>}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>{nombre(s.comptes.length)} compte{s.comptes.length > 1 ? 's' : ''}</td>
              <td className="num">{nombre(s.totaux.nombre)}</td><td className="num nowrap">{nombre(s.totaux.versements)}</td>
              <td className="num nowrap">{nombre(s.totaux.retraits)}</td><td className="num nowrap">{nombre(s.totaux.net)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <p className="edition-note">
        Apports (versements) et retraits de liquidités validés, par date d’opération. Une extourne est déduite de la
        catégorie du mouvement qu’elle contre-passe, à sa propre date.
      </p>
    </>
  );

  return (
    <Apercu
      titre="Situation des versements et retraits"
      sousTitre="Apports et retraits de liquidités validés sur une période, en détail ou par compte."
      fermer={fermer}
      feuille={charge ? null : feuille}
      messageVide={charge ? 'Chargement…' : erreur ?? 'Choisissez une période.'}
      barre={
        <form className="form-grid criteres-edition" onSubmit={afficher}>
          <ChampsPeriode p={p} />
          <div className="field">
            <label>Présentation</label>
            <div className="seg">
              <button type="button" className={vue === 'DETAIL' ? 'on' : ''} onClick={() => { setVue('DETAIL'); afficher(undefined, 'DETAIL'); }}>Détail</button>
              <button type="button" className={vue === 'COMPTE' ? 'on' : ''} onClick={() => { setVue('COMPTE'); afficher(undefined, 'COMPTE'); }}>Par compte</button>
            </div>
          </div>
          <button className="btn" disabled={!p.valide || charge}>Afficher</button>
          {erreur && <div className="banner danger span-all"><AlertTriangle /> {erreur}</div>}
        </form>
      }
      actions={
        <button type="button" className="btn info" disabled={!p.valide}
          onClick={() => exporterSituationVersementsRetraits(p.du, p.au, vue).catch((x) => setErreur(messageErreur(x)))}>
          <Download /> CSV
        </button>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Espèces au guichet : reçu de caisse ; sinon, avis de crédit ou de débit du compte. */
const titreRecu = (r: RecuMouvement) =>
  r.modeReglement === 'ESP' ? 'Reçu de caisse' : r.sens === 'CREDIT' ? 'Avis de crédit' : 'Avis de débit';

function Exemplaire({ r, pour, entete }: { r: RecuMouvement; pour: string; entete: ReturnType<typeof useEnteteEdition> }) {
  const ligne = (l: string, v: ReactNode) => (<><dt>{l}</dt><dd>{v}</dd></>);
  return (
    <section className="recu">
      <EnTeteEdition entete={entete} titre={titreRecu(r)} compact>
        <div className="mono numero">N° {r.numero}</div>
        <div className={r.duplicata ? 'duplicata' : ''}>{r.duplicata ? `Duplicata (tirage n° ${r.exemplaire})` : 'Original'}</div>
      </EnTeteEdition>
      <dl className="recu-champs">
        {ligne('Date d’opération', `${jour(r.dateOperation)} · valeur ${jour(r.dateValeur)}`)}
        {ligne('Compte', <><span className="mono">{r.compte}</span> · {r.client ?? r.intitule}</>)}
        {ligne('Adresse', r.adresse || '—')}
        {r.telephone && ligne('Téléphone', r.telephone)}
        {ligne('Opération', r.extourne ? `Extourne du mouvement ${r.extourneDe} (${r.typeOrigineLibelle ?? ''})` : r.typeLibelle)}
        {ligne('Règlement', reglement(r) || '—')}
        {ligne('Libellé', r.libelle ?? '—')}
        {r.numeroPiece && ligne('N° de pièce', r.numeroPiece)}
      </dl>
      <div className="recu-montant">
        <span>Montant</span>
        <strong>{montant(r.montant)}</strong>
        <em>{r.sens === 'CREDIT' ? 'à votre crédit' : 'à votre débit'}</em>
      </div>
      <p className="recu-lettres">
        Arrêté le présent {titreRecu(r).toLowerCase()} à la somme de <strong>{r.montantEnLettres}</strong>, {r.sens === 'CREDIT' ? 'portée au crédit' : 'portée au débit'} du compte.
      </p>
      <div className="recu-pied">
        <div>Validé {r.validePar ? `par ${r.validePar}` : ''}{r.valideLe ? ` le ${dateHeure(r.valideLe)}` : ''}{r.pieceComptable ? ` · écriture ${r.pieceComptable}` : ''}</div>
        <div className="signatures">
          <div>Le client</div>
          <div>Pour {entete?.raisonSociale ?? 'la société'}</div>
        </div>
        <div className="pour">Exemplaire {pour}</div>
      </div>
    </section>
  );
}

/** Reçu d'un mouvement validé, en deux exemplaires sur une page : client et société. L'impression est un tirage tracé. */
export function RecuCaisse({ id, fermer }: { id: number; fermer: () => void }) {
  const entete = useEnteteEdition();
  const [recu, setRecu] = useState<RecuMouvement | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    apercuRecuMouvementEspeces(id).then(setRecu, (e) => setErreur(messageErreur(e)));
  }, [id]);

  const tirer = async () => {
    try {
      setRecu(await tirerRecuMouvementEspeces(id));
      setErreur(null);
    } catch (e) {
      setErreur(messageErreur(e));
      throw e;
    }
  };

  return (
    <Apercu
      titre={recu ? `${titreRecu(recu)} ${recu.numero}` : 'Reçu de caisse'}
      sousTitre={
        recu?.duplicata ? (
          <><Repeat2 size={14} /> Déjà tiré {recu.exemplaire - 1} fois : ce tirage sera un duplicata.</>
        ) : 'Premier tirage : l’original. Chaque impression est inscrite à l’historique du mouvement.'
      }
      fermer={fermer}
      feuille={recu && (
        <div className="recu-page">
          <Exemplaire r={recu} pour="client" entete={entete} />
          <div className="decoupe" />
          <Exemplaire r={recu} pour={entete?.raisonSociale ?? 'société'} entete={entete} />
        </div>
      )}
      messageVide={erreur ?? 'Chargement…'}
      avantImpression={tirer}
    />
  );
}
