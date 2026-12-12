import { Search } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';

export interface OptionMenu {
  valeur: string;
  libelle: string;
  /** Ligne d'explication sous le libellé. */
  description?: string;
  /** Rubrique sous laquelle l'option est rangée ; les options d'une même rubrique doivent se suivre. */
  groupe?: string;
  /** Texte secondaire aligné à droite (code…). */
  detail?: string;
  /** Classe de couleur de la pastille (r-blue…). */
  pastille?: string;
}

const HAUTEUR_MAX = 360;
const LARGEUR = 340;
const MARGE = 8;
/** Au-delà, la liste s'ouvre avec un champ de recherche. */
const SEUIL_RECHERCHE = 8;

const normaliser = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Bouton qui ouvre une liste de choix ; se ferme au clic extérieur, à Échap, au défilement. */
export default function MenuChoix({
  declencheur,
  classe,
  titre,
  options,
  choisir,
}: {
  declencheur: ReactNode;
  classe: string;
  titre?: string;
  options: OptionMenu[];
  choisir: (valeur: string) => void;
}) {
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [filtre, setFiltre] = useState('');
  const zone = useRef<HTMLDivElement>(null);
  const recherche = options.length > SEUIL_RECHERCHE;

  const basculer = () => {
    if (position) return setPosition(null);
    setFiltre('');
    const r = zone.current!.getBoundingClientRect();
    // Le menu est placé par rapport à la fenêtre pour ne pas être rogné par un tableau qui défile.
    const enHaut = window.innerHeight - r.bottom < HAUTEUR_MAX && r.top > HAUTEUR_MAX;
    const left = r.left + LARGEUR > window.innerWidth - MARGE ? Math.max(MARGE, r.right - LARGEUR) : r.left;
    setPosition(enHaut ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  };

  useEffect(() => {
    if (!position) return;
    const fermer = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setPosition(null);
      } else if (!(e.target instanceof Node && zone.current?.contains(e.target))) {
        setPosition(null);
      }
    };
    document.addEventListener('mousedown', fermer);
    document.addEventListener('keydown', fermer);
    window.addEventListener('scroll', fermer, true);
    window.addEventListener('resize', fermer);
    return () => {
      document.removeEventListener('mousedown', fermer);
      document.removeEventListener('keydown', fermer);
      window.removeEventListener('scroll', fermer, true);
      window.removeEventListener('resize', fermer);
    };
  }, [position]);

  const f = normaliser(filtre.trim());
  const visibles = f
    ? options.filter((o) => normaliser(`${o.libelle} ${o.description ?? ''} ${o.groupe ?? ''}`).includes(f))
    : options;

  const valider = (valeur: string) => {
    setPosition(null);
    choisir(valeur);
  };

  return (
    <div className="role-add-wrap" ref={zone}>
      <button className={`${classe}${position ? ' on' : ''}`} onClick={basculer} aria-expanded={Boolean(position)} title={titre}>
        {declencheur}
      </button>
      {position && (
        <div className="role-menu" role="menu" style={{ ...position, width: LARGEUR, maxHeight: HAUTEUR_MAX }}>
          {recherche && (
            <label className="role-menu-recherche">
              <Search />
              <input
                autoFocus
                value={filtre}
                placeholder="Rechercher…"
                onChange={(e) => setFiltre(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && visibles[0] && valider(visibles[0].valeur)}
              />
            </label>
          )}
          {visibles.map((o, i) => (
            <Fragment key={o.valeur}>
              {o.groupe && o.groupe !== visibles[i - 1]?.groupe && <div className="role-menu-groupe">{o.groupe}</div>}
              <button role="menuitem" className="role-menu-item" onClick={() => valider(o.valeur)}>
                {o.pastille !== undefined && <span className={`role-dot ${o.pastille}`} />}
                <span className="grow">
                  {o.libelle}
                  {o.description && <small>{o.description}</small>}
                </span>
                {o.detail && <span className="mono faint">{o.detail}</span>}
              </button>
            </Fragment>
          ))}
          {visibles.length === 0 && <div className="role-menu-vide">Aucun résultat</div>}
        </div>
      )}
    </div>
  );
}
