import { AlertTriangle, Building, Search, UserRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { appel, avecParametres, messageErreur, type ClientResume, type Page } from '../../api';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { nombre } from '../../format';
import { badgeStatut } from './statuts';

const TYPES = [
  { valeur: '', libelle: 'Tous' },
  { valeur: 'PP', libelle: 'Personnes physiques' },
  { valeur: 'PM', libelle: 'Personnes morales' },
];

export default function Clients() {
  const navigate = useNavigate();
  const { lire, page, modifier } = useFiltresUrl();
  const recherche = lire('q');
  const typePersonne = lire('type');
  const statut = lire('statut');
  const [saisie, setSaisie] = useState(recherche);
  const [statuts, setStatuts] = useState<string[]>([]);
  const [donnees, setDonnees] = useState<Page<ClientResume> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<string[]>('/clients/statuts').then(setStatuts, () => undefined);
  }, []);

  useEffect(() => {
    setErreur(null);
    appel<Page<ClientResume>>(avecParametres('/clients', { page, recherche, typePersonne, statut })).then(setDonnees, (e) =>
      setErreur(messageErreur(e)),
    );
  }, [page, recherche, typePersonne, statut]);

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Clients</h1>
          <div className="muted">Fiches clients reprises d’Atlantis : identité, KYC, comptes et historique des modifications.</div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card liquid">
        <div className="card-head gradient row-between filtres-liste">
          <form className="search" onSubmit={rechercher}>
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="Nom, n° client, n° de compte, pièce d’identité…" />
          </form>
          <div className="row">
            <div className="seg">
              {TYPES.map((t) => (
                <button key={t.valeur} className={typePersonne === t.valeur ? 'on' : ''} onClick={() => modifier({ type: t.valeur })}>
                  {t.libelle}
                </button>
              ))}
            </div>
            <select className="input sm" value={statut} onChange={(e) => modifier({ statut: e.target.value })}>
              <option value="">Tous les statuts</option>
              {statuts.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Client</th><th>Type</th><th>Statut</th><th>Comptes</th><th className="num">Espèces (FCFA)</th></tr>
            </thead>
            <tbody>
              {donnees?.lignes.map((c) => (
                <tr key={c.id} className="click" onClick={() => navigate(`/clients/${c.id}`)}>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <div className={`avatar-tiers ${c.typePersonne === 'PM' ? 'pm' : ''}`}>
                        {c.typePersonne === 'PM' ? <Building /> : <UserRound />}
                      </div>
                      <div>
                        <div className="cell-title">
                          {c.nom} {c.ppe && <span className="badge xs b-violet">PPE</span>}
                        </div>
                        <div className="cell-sub mono">{c.numero}</div>
                      </div>
                    </div>
                  </td>
                  <td className="small">{c.typeClient ?? (c.typePersonne === 'PM' ? 'Personne morale' : 'Personne physique')}</td>
                  <td><span className={badgeStatut(c.statut)}>{c.statut}</span></td>
                  <td className="mono small">{c.comptes ?? '—'}</td>
                  <td className={`num ${c.soldeEspeces < 0 ? 'neg bold' : ''}`}>{nombre(c.soldeEspeces)}</td>
                </tr>
              ))}
              {donnees?.lignes.length === 0 && (
                <tr><td colSpan={5} className="vide-cell muted">Aucun client ne correspond à la recherche.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {donnees && <Pagination page={page} suivante={donnees.suivante} changer={(p) => modifier({ page: p })} />}
      </div>
    </div>
  );
}
