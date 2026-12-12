import { AlertOctagon, Bell, CheckCheck, CircleCheck, Info, ShieldAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ErreurApi,
  etatNotifications,
  EVENEMENT_ALERTE,
  EVENEMENT_ECRITURE,
  lienNotification,
  listerNotifications,
  marquerNotificationLue,
  toutMarquerLu,
  type NotificationInterne,
} from './api';
import { depuis } from './format';
import { useSession } from './session';

const INTERVALLE = 30_000;
const DUREE_TOAST = 8_000;

interface Compteurs {
  nonLues: number;
  aTraiter: number;
}

interface Contexte extends Compteurs {
  /** Relit les compteurs (après avoir lu ou marqué des notifications). */
  rafraichir: () => void;
}

const Ctx = createContext<Contexte | null>(null);

export function useNotifications(): Contexte {
  const c = useContext(Ctx);
  if (!c) throw new Error('useNotifications hors de FournisseurNotifications');
  return c;
}

/**
 * Notifications internes (EXF-310) et alertes bloquantes (Q-18) : la cloche interroge l'API toutes les 30 secondes,
 * sans prolonger la session ; les nouvelles arrivées et les refus d'une règle ALR s'affichent en fenêtre surgissante.
 */
export function FournisseurNotifications({ children }: { children: ReactNode }) {
  const { recharger } = useSession();
  const [compteurs, setCompteurs] = useState<Compteurs>({ nonLues: 0, aTraiter: 0 });
  const [toasts, setToasts] = useState<NotificationInterne[]>([]);
  const [alerte, setAlerte] = useState<ErreurApi | null>(null);
  const dernier = useRef<number | undefined>(undefined);
  const arrete = useRef(false);

  const interroger = useCallback(async () => {
    if (arrete.current) return;
    try {
      const e = await etatNotifications(dernier.current);
      setCompteurs({ nonLues: e.nonLues, aTraiter: e.aTraiter });
      if (dernier.current !== undefined && e.nouvelles.length) {
        setToasts((t) => [...e.nouvelles.filter((n) => !t.some((x) => x.id === n.id)).reverse(), ...t].slice(0, 4));
      }
      dernier.current = e.dernier;
    } catch (e) {
      // Session échue : l'interrogation s'arrête et l'écran revient à la connexion.
      if (e instanceof ErreurApi && e.statut === 401) {
        arrete.current = true;
        void recharger();
      }
    }
  }, [recharger]);

  useEffect(() => {
    void interroger();
    const minuterie = window.setInterval(() => document.visibilityState === 'visible' && void interroger(), INTERVALLE);
    let attente: number | undefined;
    const apresEcriture = () => {
      window.clearTimeout(attente);
      attente = window.setTimeout(() => void interroger(), 400);
    };
    const surAlerte = (e: Event) => setAlerte((e as CustomEvent<ErreurApi>).detail);
    const auRetour = () => document.visibilityState === 'visible' && void interroger();
    window.addEventListener(EVENEMENT_ECRITURE, apresEcriture);
    window.addEventListener(EVENEMENT_ALERTE, surAlerte);
    document.addEventListener('visibilitychange', auRetour);
    return () => {
      window.clearInterval(minuterie);
      window.clearTimeout(attente);
      window.removeEventListener(EVENEMENT_ECRITURE, apresEcriture);
      window.removeEventListener(EVENEMENT_ALERTE, surAlerte);
      document.removeEventListener('visibilitychange', auRetour);
    };
  }, [interroger]);

  useEffect(() => {
    if (!toasts.length) return;
    const t = window.setTimeout(() => setToasts((l) => l.slice(0, -1)), DUREE_TOAST);
    return () => window.clearTimeout(t);
  }, [toasts]);

  return (
    <Ctx.Provider value={{ ...compteurs, rafraichir: () => void interroger() }}>
      {children}
      <ToastsNotifications liste={toasts} fermer={(id) => setToasts((l) => l.filter((n) => n.id !== id))} />
      {alerte && <FenetreAlerte erreur={alerte} fermer={() => setAlerte(null)} />}
    </Ctx.Provider>
  );
}

const IconeNature = ({ n }: { n: Pick<NotificationInterne, 'nature' | 'titre'> }) =>
  n.nature === 'ALERTE' ? <ShieldAlert /> : n.nature === 'A_TRAITER' ? <Bell /> : /^Rejet/.test(n.titre) ? <AlertOctagon /> : <CircleCheck />;

const tonNature = (n: Pick<NotificationInterne, 'nature' | 'titre'>) =>
  n.nature === 'ALERTE' ? 'alerte' : n.nature === 'A_TRAITER' ? 'a-traiter' : /^Rejet/.test(n.titre) ? 'rejet' : 'info';

function ToastsNotifications({ liste, fermer }: { liste: NotificationInterne[]; fermer: (id: number) => void }) {
  const navigate = useNavigate();
  if (!liste.length) return null;
  return (
    <div className="toasts notifications" role="status" aria-live="polite">
      {liste.map((n) => {
        const lien = lienNotification(n);
        return (
          <div key={n.id} className={`toast notif ton-${tonNature(n)}`}>
            <IconeNature n={n} />
            <button
              type="button"
              className="notif-corps"
              onClick={() => {
                fermer(n.id);
                void marquerNotificationLue(n.id).catch(() => undefined);
                if (lien) navigate(lien);
              }}
            >
              <strong>{n.titre}</strong>
              {n.message && <span>{n.message}</span>}
            </button>
            <button type="button" className="notif-fermer" aria-label="Fermer" onClick={() => fermer(n.id)}>
              <X />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Refus d'une règle du catalogue ALR : la fenêtre reste affichée jusqu'à ce que l'utilisateur en prenne acte. */
function FenetreAlerte({ erreur, fermer }: { erreur: ErreurApi; fermer: () => void }) {
  const a = erreur.alerte!;
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => e.key === 'Escape' && fermer();
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [fermer]);
  return (
    <div className="overlay center overlay-alerte" onClick={fermer}>
      <div className="modal alerte-bloquante" role="alertdialog" aria-labelledby="alerte-titre" onClick={(e) => e.stopPropagation()}>
        <div className="alerte-bloquante-tete">
          <ShieldAlert />
          <div>
            <div className="alerte-bloquante-code">
              {a.code} · Alerte {a.criticite === 'BLOQUANTE' ? 'bloquante' : a.criticite.toLowerCase()}
            </div>
            <h3 id="alerte-titre">{a.libelle}</h3>
          </div>
        </div>
        <div className="modal-body">
          <p>{[erreur.message, ...erreur.details].join(' ')}</p>
          <p className="small muted">L’opération n’a pas été enregistrée. Le contrôle a été consigné au journal d’audit.</p>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn primary" autoFocus onClick={fermer}>
            J’ai compris
          </button>
        </div>
      </div>
    </div>
  );
}

/** Cloche de l'en-tête : pastille des non lues, panneau des dernières notifications. */
export function Cloche() {
  const { nonLues, aTraiter, rafraichir } = useNotifications();
  const navigate = useNavigate();
  const [ouvert, setOuvert] = useState(false);
  const [seulementNonLues, setSeulementNonLues] = useState(true);
  const [liste, setListe] = useState<NotificationInterne[] | null>(null);
  const [suivante, setSuivante] = useState(false);
  const [erreur, setErreur] = useState(false);
  const cadre = useRef<HTMLDivElement>(null);

  const charger = useCallback(async (avant?: number) => {
    setErreur(false);
    try {
      const p = await listerNotifications(seulementNonLues, avant);
      setListe((l) => (avant && l ? [...l, ...p.lignes] : p.lignes));
      setSuivante(p.suivante);
    } catch {
      setErreur(true);
    }
  }, [seulementNonLues]);

  useEffect(() => {
    if (ouvert) void charger();
  }, [ouvert, charger, nonLues]);

  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: MouseEvent) => !cadre.current?.contains(e.target as Node) && setOuvert(false);
    const echap = (e: KeyboardEvent) => e.key === 'Escape' && setOuvert(false);
    document.addEventListener('mousedown', dehors);
    window.addEventListener('keydown', echap);
    return () => {
      document.removeEventListener('mousedown', dehors);
      window.removeEventListener('keydown', echap);
    };
  }, [ouvert]);

  const choisir = async (n: NotificationInterne) => {
    if (!n.lue) await marquerNotificationLue(n.id).catch(() => undefined);
    rafraichir();
    const lien = lienNotification(n);
    if (lien) {
      setOuvert(false);
      navigate(lien);
    } else {
      setListe((l) => l?.map((x) => (x.id === n.id ? { ...x, lue: true } : x)) ?? null);
    }
  };

  const toutLire = async () => {
    await toutMarquerLu().catch(() => undefined);
    rafraichir();
    void charger();
  };

  const titre = nonLues
    ? `${nonLues} notification${nonLues > 1 ? 's' : ''} non lue${nonLues > 1 ? 's' : ''}${aTraiter ? `, dont ${aTraiter} à traiter` : ''}`
    : 'Notifications';

  return (
    <div className="cloche" ref={cadre}>
      <button type="button" className={`cloche-btn ${ouvert ? 'ouvert' : ''}`} title={titre} aria-label={titre} aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <Bell />
        {nonLues > 0 && <span className={`cloche-pastille ${aTraiter ? 'a-traiter' : ''}`}>{nonLues > 99 ? '99+' : nonLues}</span>}
      </button>
      {ouvert && (
        <div className="cloche-panneau" role="dialog" aria-label="Notifications">
          <div className="cloche-tete">
            <h3>Notifications</h3>
            <div className="cloche-filtre" role="tablist">
              <button type="button" role="tab" aria-selected={seulementNonLues} className={seulementNonLues ? 'actif' : ''} onClick={() => setSeulementNonLues(true)}>
                Non lues{nonLues ? ` (${nonLues})` : ''}
              </button>
              <button type="button" role="tab" aria-selected={!seulementNonLues} className={!seulementNonLues ? 'actif' : ''} onClick={() => setSeulementNonLues(false)}>
                Toutes
              </button>
            </div>
          </div>
          <div className="cloche-liste">
            {erreur && <div className="cloche-vide">Notifications indisponibles pour le moment.</div>}
            {!erreur && liste === null && <div className="cloche-vide">Chargement…</div>}
            {!erreur && liste?.length === 0 && (
              <div className="cloche-vide">
                <CheckCheck />
                {seulementNonLues ? 'Rien en attente : vous êtes à jour.' : 'Aucune notification.'}
              </div>
            )}
            {liste?.map((n) => (
              <button
                type="button"
                key={n.id}
                className={`cloche-item ton-${tonNature(n)} ${n.lue || n.traitee ? 'lue' : ''}`}
                onClick={() => void choisir(n)}
              >
                <span className="cloche-item-icone"><IconeNature n={n} /></span>
                <span className="grow">
                  <span className="cloche-item-titre">{n.titre}</span>
                  {n.message && <span className="cloche-item-message">{n.message}</span>}
                  <span className="cloche-item-meta">
                    {depuis(n.le)}
                    {n.nature === 'A_TRAITER' && (n.traitee ? ' · traité' : ' · à traiter')}
                  </span>
                </span>
                {!n.lue && !n.traitee && <span className="cloche-item-point" aria-label="Non lue" />}
              </button>
            ))}
            {suivante && liste && (
              <button type="button" className="cloche-plus" onClick={() => void charger(liste.at(-1)!.id)}>
                Plus anciennes
              </button>
            )}
          </div>
          <div className="cloche-pied">
            <span className="xs muted">
              <Info /> Les éléments à traiter se ferment dès qu’ils sont validés ou rejetés.
            </span>
            <button type="button" className="btn sm" disabled={!nonLues} onClick={() => void toutLire()}>
              <CheckCheck /> Tout marquer comme lu
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
