import { ArrowLeftRight, Briefcase, ChevronDown, Contact, LayoutDashboard, LogOut, PieChart, TrendingUp, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { jour } from './format';
import { NAVIGATION, type LienNavigation } from './navigation';
import BandeauTombees from './components/BandeauTombees';
import LogoMarque from './components/LogoMarque';
import { Cloche, FournisseurNotifications } from './notifications';
import { useSession } from './session';

function IndicateurSeance() {
  const { seance, peut } = useSession();
  const contenu = seance?.ouverte ? (
    <span className="badge b-green"><span className="dot" /> Séance du {jour(seance.ouverte.dateSeance)} · Ouverte</span>
  ) : (
    <span className="badge b-amber">
      <span className="dot" /> Aucune séance ouverte{seance?.derniere ? ` · dernière : ${jour(seance.derniere.dateSeance)}` : ''}
    </span>
  );
  return peut('SEANCE.CONSULTER') ? <Link to="/seances" title="Séances de bourse">{contenu}</Link> : contenu;
}

interface Raccourci {
  libelle: string;
  icone: LucideIcon;
  ton: 'sky' | 'violet' | 'green' | 'amber' | 'navy' | 'gold';
  /** Absent tant que l'écran n'est pas livré : le raccourci reste affiché, inactif. */
  vers?: string;
  droit?: string;
  vague?: string;
}

/** Les six raccourcis d'Atlantis (EXF-031), aux tonalités des accès rapides de l'accueil. */
const RACCOURCIS: Raccourci[] = [
  { libelle: 'Tableau de bord', icone: LayoutDashboard, ton: 'sky', vers: '/' },
  { libelle: 'Espace client', icone: Contact, ton: 'violet', vers: '/clients', droit: 'CLIENT.FICHE.CONSULTER' },
  { libelle: 'Mouvements', icone: ArrowLeftRight, ton: 'green', vague: 'C' },
  { libelle: 'Ordres de bourse', icone: TrendingUp, ton: 'amber', vers: '/bourse/ordres', droit: 'ORDRE.BOURSE.CONSULTER' },
  { libelle: 'Portefeuille client', icone: Briefcase, ton: 'navy', vers: '/comptes', droit: 'COMPTE.FICHE.CONSULTER' },
  { libelle: 'Portefeuille SDB', icone: PieChart, ton: 'gold', vers: '/portefeuille-sdb', droit: 'COMPTE.PORTEFEUILLE_SDB.CONSULTER' },
];

const TOUCHE = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+';

const enSaisie = (cible: EventTarget | null) =>
  cible instanceof HTMLElement && (cible.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(cible.tagName));

function BarreRaccourcis() {
  const { peut } = useSession();
  const navigate = useNavigate();
  const accessible = (r: Raccourci) => Boolean(r.vers) && (!r.droit || peut(r.droit));

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      const rang = /^Digit([1-6])$/.exec(e.code)?.[1];
      if (!rang || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || enSaisie(e.target)) return;
      const r = RACCOURCIS[Number(rang) - 1]!;
      if (!accessible(r)) return;
      e.preventDefault();
      navigate(r.vers!);
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  return (
    <nav className="raccourcis" aria-label="Raccourcis">
      <div className="raccourcis-dock">
        {RACCOURCIS.map((r, i) => {
          const { libelle, icone: Icone, ton, vers, vague } = r;
          const contenu = (indisponible: boolean) => (
            <>
              <span className="raccourci-icone"><Icone /></span>
              <span className="raccourci-libelle">{libelle}</span>
              {indisponible ? <span className="raccourci-bientot">Bientôt</span> : <kbd>{TOUCHE}{i + 1}</kbd>}
            </>
          );
          if (!accessible(r)) {
            const raison = vers ? 'Vous n’avez pas accès à cet écran' : `Écran à venir (vague ${vague} du plan de livraison)`;
            return (
              <span key={libelle} className={`raccourci ton-${ton} indisponible`} title={raison} aria-disabled="true">
                {contenu(!vers)}
              </span>
            );
          }
          return (
            <NavLink
              key={libelle}
              to={vers!}
              end={vers === '/'}
              title={`${libelle} (${TOUCHE}${i + 1})`}
              className={({ isActive }) => `raccourci ton-${ton} ${isActive ? 'active' : ''}`}
            >
              {contenu(false)}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

const CLE_GROUPES_FERMES = 'beko.menu.groupes-fermes';

const lireGroupesFermes = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLE_GROUPES_FERMES) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const correspond = (vers: string, chemin: string, recherche: string, exact?: boolean) => {
  const [base, requete] = vers.split('?');
  const surChemin = exact ? chemin === base : chemin === base || chemin.startsWith(`${base}/`);
  if (!surChemin || !requete) return surChemin;
  const attendus = new URLSearchParams(requete);
  const actuels = new URLSearchParams(recherche);
  return [...attendus].every(([k, v]) => actuels.get(k) === v);
};

/** Un lien avec paramètres (onglet) l'emporte sur le lien simple vers la même page. */
const liensActifs = (chemin: string, recherche: string) => {
  const tous = NAVIGATION.flatMap((g) => g.liens).filter((l) => correspond(l.vers, chemin, recherche, l.exact));
  const avecRequete = tous.filter((l) => l.vers.includes('?'));
  return new Set((avecRequete.length ? avecRequete : tous).map((l) => l.vers));
};

function MenuLateral() {
  const { peut } = useSession();
  const { pathname, search } = useLocation();
  const actifs = liensActifs(pathname, search);
  const [fermes, setFermes] = useState(lireGroupesFermes);

  const basculer = (id: string) => {
    const suivant = fermes.includes(id) ? fermes.filter((g) => g !== id) : [...fermes, id];
    setFermes(suivant);
    localStorage.setItem(CLE_GROUPES_FERMES, JSON.stringify(suivant));
  };

  return (
    <nav className="nav">
      {NAVIGATION.map((groupe) => {
        const liens = groupe.liens.filter((l) => !l.droits.length || l.droits.some(peut));
        if (!liens.length) return null;
        const courant = liens.some((l) => actifs.has(l.vers));
        const ouvert = !groupe.titre || courant || !fermes.includes(groupe.id);
        return (
          <div key={groupe.id} className={`nav-groupe ${ouvert ? '' : 'ferme'}`}>
            {groupe.titre && (
              <button
                type="button"
                className={`nav-section ${courant ? 'courant' : ''}`}
                onClick={() => !courant && basculer(groupe.id)}
                aria-expanded={ouvert}
                title={courant ? 'Groupe de l’écran affiché' : undefined}
              >
                {groupe.titre}
                {!ouvert && <span className="nav-section-nombre">{liens.length}</span>}
                <ChevronDown className="nav-section-chevron" />
              </button>
            )}
            <div className="nav-groupe-liens">
              {liens.map(({ vers, libelle, icone: Icone, exact }) => (
                <NavLink key={vers} to={vers} end={exact} title={libelle} className={() => `nav-link ${actifs.has(vers) ? 'active' : ''}`}>
                  <Icone /> {libelle}
                </NavLink>
              ))}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export default function Layout() {
  const { moi, deconnecter } = useSession();
  const navigate = useNavigate();
  const initiales = [moi?.prenom, moi?.nom].filter(Boolean).map((m) => m!.charAt(0).toUpperCase()).join('');

  return (
    <FournisseurNotifications>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <LogoMarque variant="icon" />
            <div>
              <div className="brand-name">BEKO CAPITAL</div>
              <div className="brand-sub">Conservation · SDB · Gestion d’actifs</div>
            </div>
          </div>
          <MenuLateral />
        </aside>
        <div className="main">
          <header className="topbar">
            <IndicateurSeance />
            <div className="grow" />
            <Cloche />
            <div className="row">
              <div className="avatar">{initiales || '?'}</div>
              <div className="small">
                <div className="bold">{moi?.login}</div>
                <div className="xs muted">{moi?.profils.join(', ') || 'Aucun rôle'}</div>
              </div>
              <button
                className="btn close sm"
                onClick={async () => {
                  await deconnecter();
                  navigate('/connexion');
                }}
              >
                <LogOut /> Déconnexion
              </button>
            </div>
          </header>
          <BandeauTombees />
          <BarreRaccourcis />
          <main className="content">
            <Outlet />
          </main>
        </div>
      </div>
    </FournisseurNotifications>
  );
}
