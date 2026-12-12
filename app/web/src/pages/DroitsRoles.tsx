import { AlertTriangle, Info, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { appel, messageErreur, type DroitProfil, type Profil } from '../api';
import { useSession } from '../session';

const normaliser = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

type Etat = 'TOUS' | 'ACCORDES' | 'RETIRES';

export default function DroitsRoles() {
  const { moi, peut, recharger } = useSession();
  const [profils, setProfils] = useState<Profil[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [droits, setDroits] = useState<DroitProfil[]>([]);
  const [filtre, setFiltre] = useState('');
  const [module, setModule] = useState('');
  const [etat, setEtat] = useState<Etat>('TOUS');
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<Profil[]>('/profils').then((p) => {
      setProfils(p);
      setCode((c) => c ?? p[0]?.code ?? null);
    }, (e) => setErreur(messageErreur(e)));
  }, []);

  const charger = useCallback(async () => {
    if (!code) return;
    try {
      setDroits(await appel<DroitProfil[]>(`/profils/${code}/droits`));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [code]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const detenu = Boolean(code && moi?.profils.includes(code));
  const modifiable = peut('ADMIN.ROLES.GERER') && !detenu;
  const profil = profils.find((p) => p.code === code);

  const basculer = async (d: DroitProfil) => {
    setErreur(null);
    try {
      await appel(`/profils/${code}/droits`, { corps: { fonctionnalite: d.code, autorise: !d.autorise } });
      await charger();
      await recharger();
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const feuilles = useMemo(() => droits.filter((d) => !d.regroupement), [droits]);
  const tousModules = useMemo(() => [...new Set(feuilles.map((d) => d.module ?? 'Autres'))], [feuilles]);

  const visibles = useMemo(() => {
    const q = normaliser(filtre.trim());
    return feuilles.filter((d) =>
      (!module || (d.module ?? 'Autres') === module)
      && (etat === 'TOUS' || (etat === 'ACCORDES') === d.autorise)
      && (!q || normaliser(d.libelle).includes(q) || normaliser(d.code).includes(q)));
  }, [feuilles, filtre, module, etat]);

  const modules = tousModules.filter((m) => visibles.some((d) => (d.module ?? 'Autres') === m));
  const filtreActif = Boolean(filtre.trim() || module || etat !== 'TOUS');

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Droits des rôles</h1>
          <div className="muted">
            Droits de chaque rôle par écran et par action (EXF-022). Les attributions initiales sont une proposition à faire valider par la conformité.
          </div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="grid" style={{ gridTemplateColumns: '280px minmax(0, 1fr)', alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h3>Rôles</h3></div>
          <div className="card-body flush">
            {profils.map((p) => (
              <button
                key={p.code}
                className={`user-menu-item ${p.code === code ? 'active' : ''}`}
                style={{ borderRadius: 0 }}
                onClick={() => setCode(p.code)}
              >
                <div>
                  <div className="bold small">{p.intitule}</div>
                  <div className="xs muted mono">{p.code}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h3>{profil?.intitule ?? '—'}</h3>
            {detenu && <span className="badge b-amber">Vous détenez ce rôle</span>}
          </div>
          <div className="filtres-droits">
            <div className="search grow">
              <Search />
              <input
                value={filtre}
                onChange={(e) => setFiltre(e.target.value)}
                placeholder="Rechercher un droit par libellé ou code (ex. SEANCE, valider)…"
                aria-label="Filtrer les droits"
              />
            </div>
            <select className="input" style={{ width: 200 }} value={module} onChange={(e) => setModule(e.target.value)} aria-label="Module">
              <option value="">Tous les modules</option>
              {tousModules.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <select className="input" style={{ width: 150 }} value={etat} onChange={(e) => setEtat(e.target.value as Etat)} aria-label="État">
              <option value="TOUS">Tous</option>
              <option value="ACCORDES">Accordés</option>
              <option value="RETIRES">Non accordés</option>
            </select>
            {filtreActif && (
              <button type="button" className="btn sm warning" onClick={() => { setFiltre(''); setModule(''); setEtat('TOUS'); }}>
                Effacer
              </button>
            )}
          </div>
          <div className="card-body stack">
            {profil?.description && <div className="small muted">{profil.description}</div>}
            {detenu && peut('ADMIN.ROLES.GERER') && (
              <div className="banner info"><Info /> Un autre administrateur doit modifier les droits d’un rôle que vous détenez.</div>
            )}
            {filtreActif && (
              <div className="xs muted">{visibles.length} droit{visibles.length > 1 ? 's' : ''} sur {feuilles.length}</div>
            )}
            {modules.map((m) => (
              <div key={m}>
                <div className="nav-section" style={{ color: 'var(--muted)', padding: '4px 0' }}>{m}</div>
                {visibles
                  .filter((d) => (d.module ?? 'Autres') === m)
                  .map((d) => (
                    <div key={d.code} className="row-between" style={{ padding: '7px 0', borderBottom: '1px dashed var(--border)' }}>
                      <div>
                        <div className="small">{d.libelle}</div>
                        <div className="xs muted mono">{d.code}</div>
                      </div>
                      <button
                        className={`switch ${d.autorise ? 'on' : ''}`}
                        disabled={!modifiable}
                        title={d.autorise ? 'Retirer' : 'Accorder'}
                        onClick={() => basculer(d)}
                      />
                    </div>
                  ))}
              </div>
            ))}
            {filtreActif && visibles.length === 0 && (
              <div className="small muted">Aucun droit ne correspond aux filtres.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
