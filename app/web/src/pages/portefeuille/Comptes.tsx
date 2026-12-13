import { AlertTriangle, CalendarClock, FileText, Lock, Search, Users, X, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { appel, avecParametres, messageErreur, type CompteResume, type Page } from '../../api';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, nombre } from '../../format';
import { useSession } from '../../session';
import { lienEtat } from './EspaceCompte';
import { badgeStatut } from './statuts';

/** « Afficher les 10 derniers comptes ouverts » (EXF-126). */
const DERNIERS = 10;

/** Éditions transverses du panneau « États clients et comptes » (EXF-128), dans la bibliothèque. */
const ETATS_TRANSVERSES: [string, string][] = [
  ['LISTE_COMPTES_TITRE', 'Liste des comptes titre'],
  ['DOSSIERS_INCOMPLETS', 'Dossiers incomplets par client'],
  ['BAREME_STANDARD', 'Barème tarifaire standard'],
  ['SITUATION_COMPTES_ESPECES', 'Situation des comptes espèces'],
  ['PORTEFEUILLES_CLIENTS', 'Liste des portefeuilles clients'],
  ['COMPTES_DORMANTS', 'Liste des comptes dormants'],
  ['COMPTES_SOUS_PROVISION', 'Comptes n’atteignant pas la provision'],
];

function PanneauEtats() {
  const { peut } = useSession();
  if (!peut('REPORTING.CONSULTER')) return null;
  return (
    <div className="card">
      <div className="card-head"><h3>États clients et comptes</h3><span className="xs faint">Actions sur comptes</span></div>
      <div className="card-body row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {ETATS_TRANSVERSES.map(([code, libelle]) => (
          <Link key={code} className="btn sm" to={lienEtat(code)}><FileText /> {libelle}</Link>
        ))}
        <Link className="btn sm danger" to="/suspensions-clotures"><XCircle /> Clôturer</Link>
      </div>
    </div>
  );
}

export default function Comptes() {
  const navigate = useNavigate();
  const { lire, page, modifier } = useFiltresUrl();
  const recherche = lire('q');
  const statut = lire('statut');
  const typeCompte = lire('type');
  const idClient = Number(lire('client')) || undefined;
  const recents = lire('tri') === 'ouverture';
  const [saisie, setSaisie] = useState(recherche);
  const [filtres, setFiltres] = useState<{ statuts: string[]; types: string[] }>({ statuts: [], types: [] });
  const [donnees, setDonnees] = useState<Page<CompteResume> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<{ statuts: string[]; types: string[] }>('/comptes/filtres').then(setFiltres, () => undefined);
  }, []);

  useEffect(() => {
    setErreur(null);
    appel<Page<CompteResume>>(avecParametres('/comptes', {
      page: recents ? 1 : page, recherche, statut, typeCompte, idClient, tri: recents ? 'ouverture' : undefined,
    })).then(setDonnees, (e) => setErreur(messageErreur(e)));
  }, [page, recherche, statut, typeCompte, idClient, recents]);

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };
  const lignes = recents ? donnees?.lignes.slice(0, DERNIERS) : donnees?.lignes;
  const clientAffiche = idClient && donnees?.lignes[0]?.idClient === idClient ? donnees.lignes[0] : null;

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Comptes</h1>
          <div className="muted">Espace client : recherche par client ou par numéro de compte ; chaque compte s’ouvre sur sa vue à 360°.</div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <PanneauEtats />

      <div className="card liquid">
        <div className="card-head gradient row-between filtres-liste">
          <form className="search" onSubmit={rechercher}>
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° de compte, ancien numéro, titulaire, n° client…" />
          </form>
          <div className="row">
            <button
              type="button"
              className={`btn sm ${recents ? 'primary' : ''}`}
              onClick={() => modifier({ tri: recents ? '' : 'ouverture' })}
              title="Les comptes les plus récemment ouverts, parmi ceux qui répondent aux filtres"
            >
              <CalendarClock /> {DERNIERS} derniers comptes ouverts
            </button>
            <select className="input sm" value={typeCompte} onChange={(e) => modifier({ type: e.target.value })}>
              <option value="">Tous les types</option>
              {filtres.types.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select className="input sm" value={statut} onChange={(e) => modifier({ statut: e.target.value })}>
              <option value="">Tous les statuts</option>
              {filtres.statuts.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        {idClient && (
          <div className="card-body row small" style={{ gap: 8 }}>
            <Users className="icone-inline" />
            Tous les comptes du client {clientAffiche ? <strong>{clientAffiche.client} · {clientAffiche.numeroClient}</strong> : `n° ${idClient}`}
            <button type="button" className="btn sm subtle" onClick={() => modifier({ client: '' })}><X /> Retirer</button>
          </div>
        )}
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Compte</th><th>Titulaire</th><th>Type</th><th>Statut</th><th className="tnum">Ouverture</th>
                <th className="num">Lignes titres</th><th className="num">Espèces (FCFA)</th><th />
              </tr>
            </thead>
            <tbody>
              {lignes?.map((c) => (
                <tr key={c.id} className="click" onClick={() => navigate(`/comptes/${c.id}`)}>
                  <td>
                    <div className="cell-title mono">
                      {c.numero} {c.sensible && <Lock className="icone-inline" aria-label="Compte sensible" />}
                    </div>
                    {c.intitule && c.intitule !== c.client && <div className="cell-sub">{c.intitule}</div>}
                  </td>
                  <td>
                    <div className="small">{c.client ?? 'Compte propre'}</div>
                    {c.numeroClient && <div className="cell-sub mono">{c.numeroClient}</div>}
                  </td>
                  <td className="small">
                    {c.typeCompte ?? '—'}
                    <div className="cell-sub">{c.categorie}</div>
                  </td>
                  <td><span className={badgeStatut(c.statut)}>{c.statut}</span></td>
                  <td className="small tnum">{jour(c.dateOuverture)}</td>
                  <td className="num">{c.lignesTitres}</td>
                  <td className={`num ${c.soldeEspeces < 0 ? 'neg bold' : ''}`}>{nombre(c.soldeEspeces)}</td>
                  <td>
                    {c.idClient && c.idClient !== idClient && (
                      <button
                        type="button"
                        className="btn sm subtle"
                        title="Afficher tous les comptes du client"
                        onClick={(e) => { e.stopPropagation(); setSaisie(''); modifier({ client: c.idClient!, q: '', tri: '' }); }}
                      >
                        <Users /> Comptes du client
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {lignes?.length === 0 && (
                <tr><td colSpan={8} className="vide-cell muted">Aucun compte ne correspond à la recherche.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {donnees && !recents && <Pagination page={page} suivante={donnees.suivante} changer={(p) => modifier({ page: p })} />}
      </div>
    </div>
  );
}
