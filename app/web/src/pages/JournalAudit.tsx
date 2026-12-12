import { AlertTriangle, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { appel, avecParametres, messageErreur, type Connexion, type EvenementAudit, type Page } from '../api';
import { dateHeure, jour } from '../format';

type Onglet = 'evenements' | 'connexions';

interface Filtres {
  du: string;
  au: string;
  login: string;
  action: string;
  entite: string;
  resultat: string;
}

const VIDES: Filtres = { du: '', au: '', login: '', action: '', entite: '', resultat: '' };
const RESULTATS = ['SUCCES', 'ECHEC_MOT_DE_PASSE', 'LOGIN_INCONNU', 'VERROUILLE', 'INACTIF', 'ADRESSE_NON_AUTORISEE', 'SANS_MOT_DE_PASSE'];

export default function JournalAudit() {
  const [onglet, setOnglet] = useState<Onglet>('evenements');
  const [saisie, setSaisie] = useState<Filtres>(VIDES);
  const [filtres, setFiltres] = useState<Filtres>(VIDES);
  const [page, setPage] = useState(1);
  const [evenements, setEvenements] = useState<Page<EvenementAudit> | null>(null);
  const [connexions, setConnexions] = useState<Page<Connexion> | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<string[]>('/audit/actions').then(setActions, () => undefined);
  }, []);

  const charger = useCallback(async () => {
    setErreur(null);
    try {
      const commun = { du: filtres.du, au: filtres.au, login: filtres.login.trim(), page };
      if (onglet === 'evenements') {
        setEvenements(await appel(avecParametres('/audit/evenements', { ...commun, action: filtres.action, entite: filtres.entite.trim() })));
      } else {
        setConnexions(await appel(avecParametres('/audit/connexions', { ...commun, resultat: filtres.resultat })));
      }
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [onglet, filtres, page]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setFiltres(saisie);
  };

  const changerOnglet = (o: Onglet) => {
    setOnglet(o);
    setPage(1);
  };

  const maj = (k: keyof Filtres) => (e: { target: { value: string } }) => setSaisie({ ...saisie, [k]: e.target.value });
  const suivante = onglet === 'evenements' ? evenements?.suivante : connexions?.suivante;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Journal d’audit</h1>
          <div className="muted">Journal inaltérable des actions et des connexions (EXN-023). Les événements d’Atlantis repris sont signalés.</div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card">
        <div className="tabs">
          <button className={`tab ${onglet === 'evenements' ? 'on' : ''}`} onClick={() => changerOnglet('evenements')}>Événements</button>
          <button className={`tab ${onglet === 'connexions' ? 'on' : ''}`} onClick={() => changerOnglet('connexions')}>Connexions</button>
        </div>
        <form className="card-body row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }} onSubmit={rechercher}>
          <div className="field"><label>Du</label><input className="input" type="date" value={saisie.du} onChange={maj('du')} /></div>
          <div className="field"><label>Au</label><input className="input" type="date" value={saisie.au} onChange={maj('au')} /></div>
          <div className="field"><label>Login</label><input className="input" value={saisie.login} onChange={maj('login')} /></div>
          {onglet === 'evenements' ? (
            <>
              <div className="field">
                <label>Action</label>
                <select className="input" value={saisie.action} onChange={maj('action')}>
                  <option value="">Toutes</option>
                  {actions.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <div className="field"><label>Table</label><input className="input" placeholder="tenue.seance" value={saisie.entite} onChange={maj('entite')} /></div>
            </>
          ) : (
            <div className="field">
              <label>Résultat</label>
              <select className="input" value={saisie.resultat} onChange={maj('resultat')}>
                <option value="">Tous</option>
                {RESULTATS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          )}
          <button className="btn primary"><Search /> Rechercher</button>
        </form>
        <div className="table-wrap">
          {onglet === 'evenements' ? (
            <table className="tbl dense">
              <thead>
                <tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th><th>Séance</th><th>Détail</th></tr>
              </thead>
              <tbody>
                {evenements?.lignes.map((e) => (
                  <tr key={e.id}>
                    <td className="small">{dateHeure(e.survenuLe)}</td>
                    <td className="mono">{e.login ?? '—'}</td>
                    <td>
                      <span className="mono">{e.action}</span> {e.atlantis && <span className="badge b-grey">Atlantis</span>}
                    </td>
                    <td className="mono">{e.entite ? `${e.entite}${e.idEntite !== null ? ` #${e.idEntite}` : ''}` : '—'}</td>
                    <td className="small">{jour(e.dateSeance)}</td>
                    <td className="mono small" title={e.detail ?? ''} style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {e.detail ?? ''}
                    </td>
                  </tr>
                ))}
                {evenements?.lignes.length === 0 && <tr><td colSpan={6} className="muted">Aucun événement.</td></tr>}
              </tbody>
            </table>
          ) : (
            <table className="tbl dense">
              <thead>
                <tr><th>Date</th><th>Login</th><th>Adresse</th><th>Résultat</th><th>Déconnexion</th></tr>
              </thead>
              <tbody>
                {connexions?.lignes.map((c) => (
                  <tr key={c.id}>
                    <td className="small">{dateHeure(c.dateConnexion)}</td>
                    <td className="mono">{c.login ?? '—'}</td>
                    <td className="mono">{c.adresseIp ?? '—'}</td>
                    <td><span className={`badge ${c.resultat === 'SUCCES' ? 'b-green' : 'b-red'}`}>{c.resultat}</span></td>
                    <td className="small">{dateHeure(c.dateDeconnexion)}</td>
                  </tr>
                ))}
                {connexions?.lignes.length === 0 && <tr><td colSpan={5} className="muted">Aucune connexion.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
        <div className="card-body row-between">
          <span className="small muted">Page {page}</span>
          <div className="row">
            <button className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft /> Précédente</button>
            <button className="btn sm" disabled={!suivante} onClick={() => setPage(page + 1)}>Suivante <ChevronRight /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
