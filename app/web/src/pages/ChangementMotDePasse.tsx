import { AlertTriangle, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { appel, ErreurApi } from '../api';
import { useSession } from '../session';

export default function ChangementMotDePasse() {
  const { moi, chargement, recharger, deconnecter } = useSession();
  const navigate = useNavigate();
  const [ancien, setAncien] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<{ message: string; details: string[] } | null>(null);
  const [envoi, setEnvoi] = useState(false);

  if (chargement) return null;
  if (!moi) return <Navigate to="/connexion" replace />;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    if (nouveau !== confirmation) {
      setErreur({ message: 'La confirmation ne correspond pas au nouveau mot de passe.', details: [] });
      return;
    }
    setErreur(null);
    setEnvoi(true);
    try {
      await appel('/auth/changement-mot-de-passe', { corps: { ancien, nouveau } });
      await recharger();
      navigate('/', { replace: true });
    } catch (err) {
      setErreur(err instanceof ErreurApi ? { message: err.message, details: err.details } : { message: 'Serveur injoignable.', details: [] });
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="login-panel" style={{ minHeight: '100vh' }}>
      <form className="login-card stack" style={{ gap: 18 }} onSubmit={soumettre}>
        <div>
          <h2 style={{ fontSize: 22 }}>Changer le mot de passe</h2>
          <div className="muted" style={{ marginTop: 4 }}>
            {moi.doitChangerMotDePasse
              ? 'Votre mot de passe est provisoire ou a expiré : choisissez-en un nouveau pour continuer.'
              : 'Choisissez un nouveau mot de passe.'}
          </div>
        </div>
        {erreur && (
          <div className="banner danger">
            <AlertTriangle />
            <div>
              {erreur.message}
              {erreur.details.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{erreur.details.map((d) => <li key={d}>{d}</li>)}</ul>}
            </div>
          </div>
        )}
        <div className="field">
          <label htmlFor="ancien">Mot de passe actuel</label>
          <input id="ancien" className="input" type="password" autoComplete="current-password" value={ancien} onChange={(e) => setAncien(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="nouveau">Nouveau mot de passe</label>
          <input id="nouveau" className="input" type="password" autoComplete="new-password" value={nouveau} onChange={(e) => setNouveau(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="confirmation">Confirmation</label>
          <input id="confirmation" className="input" type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required />
        </div>
        <button className="btn primary block" style={{ height: 42 }} disabled={envoi}>
          <KeyRound /> Enregistrer
        </button>
        <button
          type="button"
          className="btn close"
          onClick={async () => {
            await deconnecter();
            navigate('/connexion');
          }}
        >
          Se déconnecter
        </button>
      </form>
    </div>
  );
}
