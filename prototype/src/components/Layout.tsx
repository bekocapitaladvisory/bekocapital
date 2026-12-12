import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3, Building2, Calculator, CalendarDays, ChevronDown, ClipboardCheck, FileSpreadsheet, Gavel,
  Globe2, Landmark, LayoutDashboard, LineChart, LogOut, PieChart, PlusCircle, Scale, Search, ShieldCheck, Users,
} from 'lucide-react';
import { USERS } from '../data/mock';
import { useStore } from '../state/store';
import { fdate, TODAY } from '../lib/format';
import { Toasts } from './ui';

export const P2_MODULES = [
  { slug: 'ordres', label: 'Ordres de bourse', icon: BarChart3, ref: 'FON-06' },
  { slug: 'adjudications', label: 'Adjudications OTA/BTA', icon: Gavel, ref: 'FON-07' },
  { slug: 'gestion-actifs', label: 'Gestion d’actifs', icon: PieChart, ref: 'FON-09' },
  { slug: 'pricing', label: 'Pricing & courbe', icon: LineChart, ref: 'FON-10' },
  { slug: 'comptabilite', label: 'Comptabilité & facturation', icon: FileSpreadsheet, ref: 'FON-08' },
  { slug: 'reporting', label: 'Reporting réglementaire', icon: Landmark, ref: 'FON-14' },
];

export default function Layout() {
  const { user, setUserId, operations, notify } = useStore();
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const pending = operations.filter((o) => ['DEMANDE_CLIENT', 'SAISIE', 'VALIDEE_N1'].includes(o.status)).length;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const link = (to: string, label: string, Icon: typeof Users, extra?: ReactNode, end = false) => (
    <NavLink to={to} end={end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
      <Icon /> {label} {extra}
    </NavLink>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name">BEKO CAPITAL</div>
            <div className="brand-sub">Conservation · SDB · Gestion d’actifs</div>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-section">Pilotage</div>
          {link('/app', 'Tableau de bord', LayoutDashboard, null, true)}
          <div className="nav-section">Référentiels</div>
          {link('/app/clients', 'Clients & comptes', Users)}
          {link('/app/instruments', 'Instruments financiers', Building2)}
          <div className="nav-section">Opérations</div>
          {link('/app/operations/nouvelle', 'Nouvelle opération', PlusCircle)}
          {link('/app/validation', 'Corbeille de validation', ClipboardCheck, pending ? <span className="count">{pending}</span> : null)}
          {link('/app/rapprochements', 'Rapprochements', Scale)}
          <div className="nav-section">Outils & contrôle</div>
          {link('/app/simulateur', 'Simulateur OTA / BTA', Calculator)}
          {link('/app/conformite', 'Conformité LBC-FT', ShieldCheck)}
          <div className="nav-section">Marchés & gestion · phase 2</div>
          {P2_MODULES.map((m) => (
            <NavLink key={m.slug} to={`/app/${m.slug}`} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <m.icon /> {m.label} <span className="phase">P2</span>
            </NavLink>
          ))}
          <div className="nav-section">Clients</div>
          <NavLink to="/extranet" className="nav-link"><Globe2 /> Voir l’extranet client</NavLink>
        </nav>
        <div className="sidebar-foot">
          Prototype de démonstration · v0.1<br />Données entièrement fictives
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <form
            className="search"
            onSubmit={(e) => {
              e.preventDefault();
              navigate(`/app/clients?q=${encodeURIComponent(q)}`);
            }}
          >
            <Search size={16} />
            <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, n° de compte, pièce d’identité, ISIN…" />
            <span className="kbd">⌘K</span>
          </form>
          <span className="demo-pill">Démo · données fictives</span>
          <div className="grow" />
          <div className="as-of"><CalendarDays size={15} /> Arrêté du <b className="tnum" style={{ color: 'var(--text)' }}>{fdate(TODAY)}</b></div>
          <div className="user-switch">
            <button className="user-btn" onClick={() => setMenu((m) => !m)}>
              <div className="avatar">{user.initials}</div>
              <div style={{ textAlign: 'left' }}>
                <div className="small bold">{user.name}</div>
                <div className="xs muted">{user.roleLabel}</div>
              </div>
              <ChevronDown size={15} className="muted" />
            </button>
            {menu && (
              <div className="user-menu" onMouseLeave={() => setMenu(false)}>
                <div className="xs muted" style={{ padding: '6px 8px' }}>Changer d’utilisateur (démonstration du contrôle « quatre yeux »)</div>
                {USERS.map((u) => (
                  <button
                    type="button"
                    key={u.id}
                    className={`user-menu-item ${u.id === user.id ? 'active' : ''}`}
                    onClick={() => {
                      setUserId(u.id);
                      setMenu(false);
                      notify(`Connecté en tant que ${u.name} · ${u.roleLabel}`, 'info');
                    }}
                  >
                    <div className="avatar">{u.initials}</div>
                    <div>
                      <div className="small bold">{u.name}</div>
                      <div className="xs muted">{u.roleLabel}</div>
                    </div>
                  </button>
                ))}
                <div style={{ borderTop: '1px solid var(--border)', margin: '6px 0' }} />
                <button type="button" className="user-menu-item" onClick={() => navigate('/')}>
                  <LogOut size={16} className="muted" /> <span className="small">Se déconnecter</span>
                </button>
              </div>
            )}
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
      <Toasts />
    </div>
  );
}
