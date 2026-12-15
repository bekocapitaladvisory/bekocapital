import { AlertTriangle, Download, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { messageErreur, type Page } from '../../api';
import {
  exporterHistorique,
  listerHistorique,
  parametresHistoriques,
  type CumulEspeces,
  type FiltreHistorique,
  type Historique,
  type LigneEspeces,
  type LigneHistorique,
  type LigneTitres,
} from '../../api/conformite';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, nombre } from '../../format';
import { useSession } from '../../session';

const ONGLETS: { cle: Historique; libelle: string; aide: string }[] = [
  {
    cle: 'MOINS_VALUES', libelle: 'Ventes en moins-value',
    aide: 'Ventes de titres à un prix inférieur au coût moyen pondéré du client. Le montant filtre la moins-value minimale.',
  },
  {
    cle: 'VENTES_RAPIDES', libelle: 'Ventes dans un délai',
    aide: 'Ventes de titres entrés sur le compte (achat, souscription, transfert) au plus tard le nombre de jours indiqué avant la vente.',
  },
  { cle: 'ACHATS', libelle: 'Achats au-delà d’un montant', aide: 'Achats et souscriptions dont le montant brut atteint le montant indiqué.' },
  { cle: 'ESPECES', libelle: 'Apports et retraits', aide: 'Apports ou retraits de liquidités dont le montant atteint le montant indiqué.' },
  {
    cle: 'CUMULS', libelle: 'Cumuls par client',
    aide: 'Apports et retraits de liquidités cumulés par client sur la période ; un client paraît quand l’un des deux cumuls atteint le montant.',
  },
];

/** Montant proposé par défaut : le seuil déclaratif, sauf pour les ventes. */
const AVEC_SEUIL: Historique[] = ['ACHATS', 'ESPECES', 'CUMULS'];

const somme = (n: number | null | undefined, devise?: string) => (n == null ? '—' : `${nombre(n)}${devise && devise !== 'XAF' ? ` ${devise}` : ''}`);

export default function HistoriquesTransactions() {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (ONGLETS.find((o) => o.cle === lire('onglet'))?.cle ?? 'MOINS_VALUES') as Historique;
  const [defauts, setDefauts] = useState<{ du: string; au: string; seuil: number | null; delai: number } | null>(null);
  const [liste, setListe] = useState<(Page<LigneHistorique> & { du: string; au: string }) | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [export_, setExport] = useState(false);

  const montantUrl = lire('montant');
  const filtre: FiltreHistorique = {
    du: lire('du') || undefined,
    au: lire('au') || undefined,
    recherche: lire('q') || undefined,
    montant: montantUrl !== '' ? Number(montantUrl) : AVEC_SEUIL.includes(onglet) ? defauts?.seuil ?? undefined : undefined,
    delai: onglet === 'VENTES_RAPIDES' ? Number(lire('delai') || defauts?.delai || 30) : undefined,
    sens: onglet === 'ESPECES' ? ((lire('sens') || undefined) as FiltreHistorique['sens']) : undefined,
  };
  const cle = JSON.stringify({ onglet, filtre, page });

  const [saisie, setSaisie] = useState({ q: '', du: '', au: '', montant: '', delai: '' });
  useEffect(() => {
    setSaisie({ q: lire('q'), du: lire('du'), au: lire('au'), montant: montantUrl, delai: lire('delai') });
  }, [lire('q'), lire('du'), lire('au'), montantUrl, lire('delai')]);

  useEffect(() => {
    parametresHistoriques().then(setDefauts, (e) => setErreur(messageErreur(e)));
  }, []);
  useEffect(() => {
    if (!defauts) return;
    setListe(null);
    setErreur(null);
    listerHistorique(onglet, filtre, page).then(setListe, (e) => setErreur(messageErreur(e)));
  }, [cle, defauts]);

  const filtrer = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.q.trim(), du: saisie.du, au: saisie.au, montant: saisie.montant.trim(), delai: saisie.delai.trim() });
  };
  const exporter = async () => {
    setExport(true);
    try {
      await exporterHistorique(onglet, filtre);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setExport(false);
    }
  };

  const aide = ONGLETS.find((o) => o.cle === onglet)!.aide;
  const voitEspeces = peut('ESPECES.MOUVEMENTS.CONSULTER');

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Historiques des transactions</h1>
          <div className="muted">
            Opérations validées des clients, extournes écartées, à examiner pour la lutte contre le blanchiment. Par défaut, les trois
            derniers mois jusqu’à la séance{defauts ? ` du ${jour(defauts.au)}` : ''}
            {defauts?.seuil ? `, au-delà du seuil déclaratif de ${nombre(defauts.seuil)} FCFA` : ''}.
          </div>
        </div>
        <button type="button" className="btn" onClick={exporter} disabled={export_ || !liste?.lignes.length}><Download /> Exporter (CSV)</button>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card">
        <div className="tabs">
          {ONGLETS.map((o) => (
            <button key={o.cle} type="button" className={`tab ${onglet === o.cle ? 'on' : ''}`}
              onClick={() => modifier({ onglet: o.cle === 'MOINS_VALUES' ? '' : o.cle, montant: '', delai: '', sens: '' })}>
              {o.libelle}
            </button>
          ))}
        </div>
        <form className="card-head filtres-legendes" onSubmit={filtrer}>
          <label className="champ client">
            <span>Client ou compte</span>
            <div className="search">
              <Search />
              <input value={saisie.q} onChange={(e) => setSaisie({ ...saisie, q: e.target.value })} placeholder="Code, numéro ou nom…" />
            </div>
          </label>
          <div className="champ">
            <span>Période</span>
            <div className="periode">
              <input className="input date" type="date" value={saisie.du} title="Du" onChange={(e) => setSaisie({ ...saisie, du: e.target.value })} />
              <span>→</span>
              <input className="input date" type="date" value={saisie.au} title="Au" onChange={(e) => setSaisie({ ...saisie, au: e.target.value })} />
            </div>
          </div>
          <label className="champ">
            <span>{onglet === 'MOINS_VALUES' ? 'Moins-value minimale' : 'Montant minimal'}</span>
            <input className="input montant" type="number" min={0} step="any" value={saisie.montant}
              placeholder={AVEC_SEUIL.includes(onglet) && defauts?.seuil ? nombre(defauts.seuil) : 'Tous'}
              onChange={(e) => setSaisie({ ...saisie, montant: e.target.value })} />
          </label>
          {onglet === 'VENTES_RAPIDES' && (
            <label className="champ">
              <span>Délai (jours)</span>
              <input className="input delai" type="number" min={0} max={3650} value={saisie.delai}
                placeholder={String(defauts?.delai ?? 30)} onChange={(e) => setSaisie({ ...saisie, delai: e.target.value })} />
            </label>
          )}
          {onglet === 'ESPECES' && (
            <label className="champ">
              <span>Sens</span>
              <select className="input sens" value={lire('sens')} onChange={(e) => modifier({ sens: e.target.value })}>
                <option value="">Apports et retraits</option>
                <option value="APPORT">Apports</option>
                <option value="RETRAIT">Retraits</option>
              </select>
            </label>
          )}
          <button type="submit" className="btn sm"><Search /> Filtrer</button>
        </form>
        <div className="card-head xs muted">
          {aide}
          {liste ? ` Période du ${jour(liste.du)} au ${jour(liste.au)}.` : ''}
          {filtre.montant != null ? ` Montant minimal : ${nombre(filtre.montant)}.` : ''}
        </div>
        <div className="table-wrap">
          <Tableau onglet={onglet} lignes={liste?.lignes ?? null} voitEspeces={voitEspeces} />
        </div>
        {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
      </div>
    </div>
  );
}

function Client(props: { l: { idClient: number; codeClient: string; nomClient: string; compte?: string; idCompte?: number } }) {
  return (
    <td>
      <Link to={`/clients/${props.l.idClient}`} className="mono small">{props.l.codeClient}</Link>
      <div className="xs muted ellipse-large">{props.l.nomClient}</div>
      {props.l.compte && <Link to={`/comptes/${props.l.idCompte}`} className="xs mono">{props.l.compte}</Link>}
    </td>
  );
}

function Titre(props: { l: LigneTitres }) {
  return (
    <td>
      <span className="mono small">{props.l.codeTitre}</span>
      <div className="xs muted ellipse-large">{props.l.titre}</div>
    </td>
  );
}

function Vide(props: { colonnes: number; children: ReactNode }) {
  return <tr><td colSpan={props.colonnes} className="vide-cell muted">{props.children}</td></tr>;
}

function Tableau(props: { onglet: Historique; lignes: LigneHistorique[] | null; voitEspeces: boolean }) {
  const { onglet, lignes } = props;
  const vide = lignes && lignes.length === 0;

  if (onglet === 'CUMULS') {
    const l = (lignes ?? []) as CumulEspeces[];
    return (
      <table className="tbl dense">
        <thead>
          <tr>
            <th>Client</th><th>Devise</th><th className="num">Apports</th><th className="num">Total des apports</th>
            <th className="num">Retraits</th><th className="num">Total des retraits</th><th>Période</th>
          </tr>
        </thead>
        <tbody>
          {l.map((x) => (
            <tr key={`${x.id}-${x.devise}`}>
              <Client l={x} />
              <td className="small">{x.devise}</td>
              <td className="num tnum">{nombre(x.nombreApports)}</td>
              <td className="num tnum bold">{nombre(x.apports)}</td>
              <td className="num tnum">{nombre(x.nombreRetraits)}</td>
              <td className="num tnum bold">{nombre(x.retraits)}</td>
              <td className="small nowrap tnum">{jour(x.premiere)} → {jour(x.derniere)}</td>
            </tr>
          ))}
          {vide && <Vide colonnes={7}>Aucun client n’atteint ce montant sur la période.</Vide>}
        </tbody>
      </table>
    );
  }

  if (onglet === 'ESPECES') {
    const l = (lignes ?? []) as LigneEspeces[];
    return (
      <table className="tbl dense">
        <thead>
          <tr><th>Date</th><th>Opération</th><th>Sens</th><th>Client</th><th className="num">Montant</th><th>Libellé</th></tr>
        </thead>
        <tbody>
          {l.map((x) => (
            <tr key={x.id}>
              <td className="small nowrap tnum">{jour(x.date)}</td>
              <td className="mono small">
                {props.voitEspeces ? <Link to={`/operations/especes?fiche=${x.id}`}>{x.numero}</Link> : x.numero}
              </td>
              <td>{x.sens === 'APPORT' ? <span className="badge b-green">Apport</span> : <span className="badge b-amber">Retrait</span>}</td>
              <Client l={x} />
              <td className="num tnum bold">{somme(x.montantBrut, x.devise)}</td>
              <td className="small ellipse-large">{x.libelle ?? '—'}</td>
            </tr>
          ))}
          {vide && <Vide colonnes={6}>Aucun mouvement de ce montant sur la période.</Vide>}
        </tbody>
      </table>
    );
  }

  const l = (lignes ?? []) as LigneTitres[];
  return (
    <table className="tbl dense">
      <thead>
        <tr>
          <th>Date</th><th>Opération</th><th>Client</th><th>Titre</th><th className="num">Quantité</th><th className="num">Prix</th>
          {onglet === 'MOINS_VALUES' && <><th className="num">CMP</th><th className="num">Moins-value</th></>}
          {onglet === 'VENTES_RAPIDES' && <><th className="num">Montant brut</th><th>Entrée des titres</th><th className="num">Jours</th></>}
          {onglet === 'ACHATS' && <th className="num">Montant brut</th>}
        </tr>
      </thead>
      <tbody>
        {l.map((x) => (
          <tr key={x.id}>
            <td className="small nowrap tnum">{jour(x.date)}</td>
            <td className="mono small">{x.numero}<div className="xs muted">{x.typeLibelle}</div></td>
            <Client l={x} />
            <Titre l={x} />
            <td className="num tnum">{nombre(x.quantite)}</td>
            <td className="num tnum">{somme(x.prix)}</td>
            {onglet === 'MOINS_VALUES' && (
              <>
                <td className="num tnum">
                  {nombre(x.cmp ?? null, 2)}
                  {x.cmpEstime && <div className="xs muted" title="Moyenne pondérée des entrées valorisées avant la vente : la transaction ne porte pas de CMP.">estimé</div>}
                </td>
                <td className="num tnum bold">{somme(x.resultat, x.devise)}</td>
              </>
            )}
            {onglet === 'VENTES_RAPIDES' && (
              <>
                <td className="num tnum">{somme(x.montantBrut, x.devise)}</td>
                <td className="small">
                  {jour(x.dateEntree ?? null)} · {x.natureEntree}
                  <div className="xs muted mono">{x.operationEntree} · {nombre(x.quantiteEntree ?? null)} titres</div>
                </td>
                <td className="num tnum bold">{x.jours}</td>
              </>
            )}
            {onglet === 'ACHATS' && <td className="num tnum bold">{somme(x.montantBrut, x.devise)}</td>}
          </tr>
        ))}
        {vide && (
          <Vide colonnes={9}>
            {onglet === 'MOINS_VALUES' ? 'Aucune vente en moins-value sur la période.'
              : onglet === 'VENTES_RAPIDES' ? 'Aucune vente dans ce délai sur la période.' : 'Aucun achat de ce montant sur la période.'}
          </Vide>
        )}
      </tbody>
    </table>
  );
}
