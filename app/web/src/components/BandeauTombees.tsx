import { CalendarClock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { bandeauTombees, type BandeauTombees as Bandeau } from '../api';
import { jour, nombre } from '../format';
import { useSession } from '../session';

/** Le bandeau se relit au fil de la journée : un paiement validé en sort. */
const RAFRAICHISSEMENT = 10 * 60_000;

const echeance = (j: number) => (j === 0 ? 'aujourd’hui' : j === 1 ? 'demain' : `dans ${j} jours`);

/** Bandeau défilant de l'écran commun (EXF-040) : prochaines tombées de coupons non payées. */
export default function BandeauTombees() {
  const { peut } = useSession();
  const navigate = useNavigate();
  const [b, setB] = useState<Bandeau | null>(null);

  useEffect(() => {
    const lire = () => bandeauTombees().then(setB, () => setB(null));
    void lire();
    const t = setInterval(lire, RAFRAICHISSEMENT);
    return () => clearInterval(t);
  }, []);

  if (!b?.tombees.length) return null;
  const accessible = peut('REFERENTIEL.TITRES.CONSULTER');
  const reste = b.nombre - b.tombees.length;
  const elements = (
    <>
      {b.tombees.map((t) => (
        <span key={t.id} className="bandeau-element">
          <b>{jour(t.dateEcheance)}</b> · {t.titre} · coupon {nombre(t.interets)} FCFA
          {t.capitalRembourse > 0 && <> + capital {nombre(t.capitalRembourse)} FCFA</>}
          <em>{echeance(t.joursRestants)}</em>
        </span>
      ))}
      {reste > 0 && <span className="bandeau-element">et {reste} autre{reste > 1 ? 's' : ''}</span>}
    </>
  );

  return (
    <div
      className={`bandeau-tombees ${accessible ? 'cliquable' : ''}`}
      role={accessible ? 'link' : undefined}
      title={accessible ? 'Ouvrir le calendrier des tombées' : undefined}
      onClick={accessible ? () => navigate('/tombees') : undefined}
    >
      <span className="bandeau-libelle"><CalendarClock /> {b.nombre} tombée{b.nombre > 1 ? 's' : ''} sous {b.horizon} jours</span>
      <div className="bandeau-defile" aria-live="off">
        <div className="bandeau-piste" style={{ animationDuration: `${Math.max(30, b.tombees.length * 9)}s` }}>
          <span className="bandeau-copie">{elements}</span>
          <span aria-hidden="true" className="bandeau-copie">{elements}</span>
        </div>
      </div>
    </div>
  );
}
