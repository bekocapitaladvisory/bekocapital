import { useState } from 'react';
import { URL_LOGO } from '../api';

/** Logo BEKO (établissement) ; repli sur la marque « B » si le fichier est absent. */
export default function LogoMarque({ variant = 'full' }: { variant?: 'full' | 'icon' }) {
  const [absent, setAbsent] = useState(false);
  if (absent) return <div className="brand-mark">B</div>;

  const erreur = () => setAbsent(true);

  if (variant === 'icon') {
    return (
      <div className="brand-logo-icon">
        <img src={URL_LOGO} alt="" onError={erreur} />
      </div>
    );
  }

  return <img className="brand-logo" src={URL_LOGO} alt="" onError={erreur} />;
}