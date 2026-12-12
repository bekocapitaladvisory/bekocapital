import { AlertTriangle, ArrowRight, Lock } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { appel, ErreurApi } from '../api';
import type { SeanceCourante } from '../api/seances';
import GlobeConnexion from '../components/GlobeConnexion';
import LogoMarque from '../components/LogoMarque';
import { jour } from '../format';
import { useSession } from '../session';

export default function Connexion() {
  const { moi, recharger } = useSession();
  const navigate = useNavigate();
  const [login, setLogin] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [seance, setSeance] = useState<SeanceCourante | null>(null);

  useEffect(() => {
    appel<SeanceCourante>('/auth/accueil').then(setSeance).catch(() => setSeance(null));
  }, []);

  if (moi) return <Navigate to={moi.doitChangerMotDePasse ? '/mot-de-passe' : '/'} replace />;

  const ligneSeance = seance?.ouverte
    ? `Séance ouverte du ${jour(seance.ouverte.dateSeance)}.`
    : seance
      ? `Aucune séance ouverte${seance.derniere ? ` — dernière séance : ${jour(seance.derniere.dateSeance)}` : ''}.`
      : null;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await appel<{ doitChangerMotDePasse: boolean }>('/auth/connexion', { corps: { login, motDePasse } });
      await recharger();
      navigate(r.doitChangerMotDePasse ? '/mot-de-passe' : '/', { replace: true });
    } catch (err) {
      setErreur(err instanceof ErreurApi ? err.message : 'Serveur injoignable.');
      setMotDePasse('');
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="login">
      <header className="login-entete">
        <span className="login-entete-logo">
          <LogoMarque />
        </span>
        <div className="brand-name login-entete-titre">BEKO CAPITAL ADVISORY S.A.</div>
        <div className="brand-sub">Société de Bourse agréée COSUMAF-SDB-03/2021</div>
        <h1 className="login-hero">Un seul système pour conserver, traiter et rendre compte.</h1>
        <div className="login-sous-titre" aria-label="Contexte">
          <p>Portefeuilles, marché et comptabilité pour la séance de bourse en cours.</p>
          {ligneSeance && <p className="login-seance">{ligneSeance}</p>}
        </div>
      </header>

      <section className="login-art">
        <div className="login-art-stage">
          <GlobeConnexion className="login-globe" />
        </div>
        <div className="login-art-pied">© {new Date().getFullYear()} BEKO Capital Advisory S.A. · Douala</div>
      </section>

      <section className="login-panel">
        <form className="login-card stack" style={{ gap: 16 }} onSubmit={soumettre}>
          <div className="login-card-tete">
            <span className="login-mobile-logo"><LogoMarque /></span>
            <h2>Connexion</h2>
            <div className="muted">Espace intranet du personnel.</div>
          </div>
          {erreur && (
            <div className="banner danger">
              <AlertTriangle /> {erreur}
            </div>
          )}
          <div className="field">
            <label htmlFor="login">Identifiant</label>
            <input id="login" className="input" autoComplete="username" autoFocus value={login} onChange={(e) => setLogin(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="mdp">Mot de passe</label>
            <input id="mdp" className="input" type="password" autoComplete="current-password" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} required />
          </div>
          <button className="btn primary block login-bouton" disabled={envoi}>
            {envoi ? 'Connexion…' : <>Se connecter <ArrowRight /></>}
          </button>
          <div className="row xs muted login-note" style={{ gap: 6 }}>
            <Lock size={13} /> Toutes les connexions sont journalisées. Le compte est verrouillé après plusieurs échecs.
          </div>
        </form>
      </section>
    </div>
  );
}