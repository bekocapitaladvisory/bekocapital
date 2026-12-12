import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building, Lock, ShieldCheck, UserRound } from 'lucide-react';

export default function Login() {
  const navigate = useNavigate();
  const [space, setSpace] = useState<'intranet' | 'extranet'>('intranet');
  const [step, setStep] = useState<'credentials' | 'otp'>('credentials');
  const otp = ['4', '8', '2', '9', '1', '3'];

  const login = space === 'intranet' ? 'm.atangana' : 'h.ngobassong@email.cm';

  return (
    <div className="login">
      <section className="login-art">
        <div className="row" style={{ gap: 12 }}>
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name">BEKO CAPITAL ADVISORY S.A.</div>
            <div className="brand-sub">Société de Bourse agréée COSUMAF-SDB-03/2021</div>
          </div>
        </div>
        <div className="stack" style={{ gap: 18 }}>
          <h1>Un seul système pour conserver, traiter et rendre compte.</h1>
          <p>
            Tenue de compte-titres dématérialisés, opérations sur OTA et BTA, contrôle « quatre yeux »,
            conformité LBC-FT et extranet client, conformes au marché CEMAC.
          </p>
        </div>
        <div className="stat-strip">
          <div><div className="v">22,3 Md</div><div className="l">XAF conservés</div></div>
          <div><div className="v">N1 + N2</div><div className="l">Validation systématique</div></div>
          <div><div className="v">100 %</div><div className="l">Opérations horodatées</div></div>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-card stack" style={{ gap: 20 }}>
          <div>
            <h2 style={{ fontSize: 22 }}>{step === 'credentials' ? 'Connexion' : 'Vérification en deux étapes'}</h2>
            <div className="muted" style={{ marginTop: 4 }}>
              {step === 'credentials'
                ? 'Choisissez votre espace.'
                : `Code envoyé par SMS au +237 6•• •• •• 78. Valide 5 minutes.`}
            </div>
          </div>

          {step === 'credentials' ? (
            <>
              <div className="space-choice">
                <button type="button" className={`space-opt ${space === 'intranet' ? 'on' : ''}`} onClick={() => setSpace('intranet')}>
                  <Building />
                  <div className="bold" style={{ marginTop: 8 }}>Intranet</div>
                  <div className="xs muted">Back office, middle office, conformité</div>
                </button>
                <button type="button" className={`space-opt ${space === 'extranet' ? 'on' : ''}`} onClick={() => setSpace('extranet')}>
                  <UserRound />
                  <div className="bold" style={{ marginTop: 8 }}>Espace client</div>
                  <div className="xs muted">Portefeuille, documents, demandes</div>
                </button>
              </div>
              <div className="field">
                <label>Identifiant</label>
                <input className="input" value={login} readOnly />
              </div>
              <div className="field">
                <label>Mot de passe</label>
                <input className="input" type="password" value="demonstration" readOnly />
              </div>
              <button className="btn primary block" style={{ height: 42 }} onClick={() => setStep('otp')}>
                Continuer <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <div className="otp">
                {otp.map((d, i) => <input key={i} value={d} readOnly />)}
              </div>
              <button
                className="btn primary block"
                style={{ height: 42 }}
                onClick={() => navigate(space === 'intranet' ? '/app' : '/extranet')}
              >
                <ShieldCheck /> Valider et accéder
              </button>
              <button className="btn ghost" onClick={() => setStep('credentials')}>Retour</button>
            </>
          )}

          <div className="row xs muted" style={{ gap: 6 }}>
            <Lock size={13} /> Session chiffrée · verrouillage après 5 tentatives · déconnexion après 15 min d’inactivité
          </div>
        </div>
      </section>
    </div>
  );
}
