import { AlertTriangle, Bell, Pencil, Shield } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  appel,
  messageErreur as message,
  type ConfigurationAlerte,
  type RegleAlerte,
  type ScenarioLabFt,
} from '../api';
import { montant } from '../format';
import { libelleCourt } from '../roles';
import { useSession } from '../session';

type Onglet = 'seuils' | 'catalogue' | 'scenarios';

export default function Alertes() {
  const { peut } = useSession();
  const gerer = peut('ADMIN.ALERTES.GERER');
  const [onglet, setOnglet] = useState<Onglet>('seuils');
  const [configs, setConfigs] = useState<ConfigurationAlerte[]>([]);
  const [regles, setRegles] = useState<RegleAlerte[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioLabFt[]>([]);
  const [famille, setFamille] = useState('');
  const [editionConfig, setEditionConfig] = useState<ConfigurationAlerte | null>(null);
  const [editionScenario, setEditionScenario] = useState<ScenarioLabFt | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const [etat, setEtat] = useState<'' | 'actives' | 'desactivees'>('');

  const familles = useMemo(() => {
    const parCode = new Map<string, { libelle: string; nombre: number }>();
    for (const r of regles) {
      const f = parCode.get(r.famille) ?? { libelle: r.familleLibelle, nombre: 0 };
      parCode.set(r.famille, { ...f, nombre: f.nombre + 1 });
    }
    return [...parCode.entries()];
  }, [regles]);
  const desactivees = regles.filter((r) => !r.actif).length;
  const reglesFiltrees = regles.filter(
    (r) => (!famille || r.famille === famille) && (etat === '' || r.actif === (etat === 'actives')),
  );

  const charger = useCallback(async () => {
    setErreur(null);
    try {
      if (onglet === 'seuils') setConfigs(await appel<ConfigurationAlerte[]>('/alertes/configuration'));
      else if (onglet === 'catalogue') setRegles(await appel<RegleAlerte[]>('/alertes/catalogue'));
      else setScenarios(await appel<ScenarioLabFt[]>('/alertes/scenarios'));
    } catch (e) {
      setErreur(message(e));
    }
  }, [onglet]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const basculerRegle = async (r: RegleAlerte) => {
    if (!gerer || !confirm(`${r.actif ? 'Désactiver' : 'Activer'} la règle ${r.code} ?`)) return;
    try {
      await appel(`/alertes/catalogue/${r.id}/activation`, { methode: 'POST', corps: { actif: !r.actif } });
      await charger();
    } catch (e) {
      setErreur(message(e));
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Paramétrage des alertes</h1>
          <div className="muted">Seuils client, catalogue des règles ALR et scénarios LAB-FT (EXF-300, Q-17).</div>
        </div>
      </div>

      {erreur && (
        <div className="banner danger">
          <AlertTriangle /> {erreur}
        </div>
      )}

      <div className="card liquid">
        <div className="card-head gradient">
          <div className="tabs inline">
            <button className={`tab ${onglet === 'seuils' ? 'on' : ''}`} onClick={() => setOnglet('seuils')}>
              <Bell /> Seuils client
            </button>
            <button className={`tab ${onglet === 'catalogue' ? 'on' : ''}`} onClick={() => setOnglet('catalogue')}>
              <Shield /> Catalogue ALR ({regles.length ? regles.length - desactivees : '…'} actives)
            </button>
            <button className={`tab ${onglet === 'scenarios' ? 'on' : ''}`} onClick={() => setOnglet('scenarios')}>
              Scénarios LAB-FT
            </button>
          </div>
        </div>

        {onglet === 'seuils' && (
          <div className="card-body flush">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Type</th>
                  <th className="num">Seuil</th>
                  <th>Client</th>
                  <th>État</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {configs.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div className="bold">{c.libelle ?? c.typeAlerte}</div>
                      <div className="xs faint mono">{c.typeAlerte}</div>
                    </td>
                    <td className="num">
                      {c.valeur !== null ? (c.typeValeur === 'NOMBRE' && c.valeur >= 1000 ? montant(c.valeur) : String(c.valeur)) : '—'}
                    </td>
                    <td>{c.alerteClient ? <span className="badge b-blue">Oui</span> : <span className="muted">Non</span>}</td>
                    <td>{c.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}</td>
                    <td className="col-actions">
                      {gerer && (
                        <button className="btn sm warning" onClick={() => setEditionConfig(c)} title="Modifier">
                          <Pencil />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {onglet === 'catalogue' && (
          <>
            <div className="card-body row" style={{ flexWrap: 'wrap' }}>
              <div className="field grow">
                <label>Famille</label>
                <select className="input" value={famille} onChange={(e) => setFamille(e.target.value)}>
                  <option value="">Toutes ({regles.length})</option>
                  {familles.map(([code, f]) => (
                    <option key={code} value={code}>
                      {f.libelle} ({f.nombre})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>État</label>
                <select className="input" value={etat} onChange={(e) => setEtat(e.target.value as typeof etat)}>
                  <option value="">Toutes</option>
                  <option value="actives">Actives</option>
                  <option value="desactivees">Désactivées ({desactivees})</option>
                </select>
              </div>
            </div>
            <div className="card-body flush">
              <table className="tbl regles-tbl">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Libellé</th>
                    <th>Nature</th>
                    <th>Criticité</th>
                    <th className="num">Seuil</th>
                    <th>Destinataires</th>
                    <th className="col-actions" />
                  </tr>
                </thead>
                <tbody>
                  {reglesFiltrees.map((r) => (
                    <tr key={r.id} className={r.actif ? undefined : 'regle-desactivee'}>
                      <td className="mono xs">{r.code}</td>
                      <td>
                        <div className="bold">
                          {r.libelle} {!r.actif && <span className="badge b-grey">Désactivée</span>}
                        </div>
                        <div className="xs faint">{r.familleLibelle}</div>
                      </td>
                      <td>
                        {r.bloquant ? <span className="badge b-red">Bloquant</span> : <span className="badge">{r.nature}</span>}
                      </td>
                      <td>{r.criticite}</td>
                      <td className="num">{r.montantSeuil !== null ? montant(r.montantSeuil) : '—'}</td>
                      <td className="small">
                        {r.destinataires.length
                          ? r.destinataires.map((d) => (
                              <span key={d} className={`role-chip r-violet statique`}>
                                {libelleCourt(d)}
                              </span>
                            ))
                          : '—'}
                      </td>
                      <td className="col-actions">
                        {gerer && (
                          <button className={`btn sm ${r.actif ? 'danger' : 'primary'}`} onClick={() => basculerRegle(r)}>
                            {r.actif ? 'Désactiver' : 'Activer'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {onglet === 'scenarios' && (
          <div className="card-body flush">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Scénario</th>
                  <th className="num">Seuil</th>
                  <th className="num">Période (j)</th>
                  <th className="num">Nb op.</th>
                  <th>État</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {scenarios.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="bold">{s.libelle}</div>
                      <div className="xs faint mono">{s.code}</div>
                    </td>
                    <td className="num">{s.montantSeuil !== null ? montant(s.montantSeuil) : '—'}</td>
                    <td className="num">{s.periodeJours ?? '—'}</td>
                    <td className="num">{s.nombreOperations ?? '—'}</td>
                    <td>{s.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}</td>
                    <td className="col-actions">
                      {gerer && (
                        <button className="btn sm warning" onClick={() => setEditionScenario(s)}>
                          <Pencil />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editionConfig && (
        <EditionSeuil config={editionConfig} fermer={() => setEditionConfig(null)} enregistrer={charger} />
      )}
      {editionScenario && (
        <EditionScenario scenario={editionScenario} fermer={() => setEditionScenario(null)} enregistrer={charger} />
      )}
    </div>
  );
}

function EditionSeuil({
  config,
  fermer,
  enregistrer,
}: {
  config: ConfigurationAlerte;
  fermer: () => void;
  enregistrer: () => Promise<void>;
}) {
  const [valeur, setValeur] = useState(config.valeur !== null ? String(config.valeur) : '');
  const [alerteClient, setAlerteClient] = useState(config.alerteClient);
  const [actif, setActif] = useState(config.actif);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      await appel(`/alertes/configuration/${config.id}`, {
        methode: 'PUT',
        corps: {
          valeur: valeur.trim() === '' ? null : Number(valeur),
          alerteClient,
          actif,
        },
      });
      await enregistrer();
      fermer();
    } catch (err) {
      setErreur(message(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center" onClick={fermer} role="presentation">
      <form className="modal card liquid" onClick={(ev) => ev.stopPropagation()} onSubmit={soumettre}>
        <div className="card-head gradient">
          <h3>{config.libelle ?? config.typeAlerte}</h3>
        </div>
        <div className="card-body stack">
          {erreur && (
            <div className="banner danger">
              <AlertTriangle /> {erreur}
            </div>
          )}
          <div className="field">
            <label>Seuil ({config.typeValeur ?? 'valeur'})</label>
            <input className="input" type="number" min={0} step="any" value={valeur} onChange={(e) => setValeur(e.target.value)} />
          </div>
          <label className="switch-row">
            <input type="checkbox" checked={alerteClient} onChange={(e) => setAlerteClient(e.target.checked)} />
            Alerte visible côté client (extranet)
          </label>
          <label className="switch-row">
            <input type="checkbox" checked={actif} onChange={(e) => setActif(e.target.checked)} />
            Actif
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn close" onClick={fermer}>
              Annuler
            </button>
            <button type="submit" className="btn primary" disabled={envoi}>
              Enregistrer
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function EditionScenario({
  scenario,
  fermer,
  enregistrer,
}: {
  scenario: ScenarioLabFt;
  fermer: () => void;
  enregistrer: () => Promise<void>;
}) {
  const [montant, setMontant] = useState(scenario.montantSeuil !== null ? String(scenario.montantSeuil) : '');
  const [periode, setPeriode] = useState(scenario.periodeJours !== null ? String(scenario.periodeJours) : '');
  const [nombre, setNombre] = useState(scenario.nombreOperations !== null ? String(scenario.nombreOperations) : '');
  const [actif, setActif] = useState(scenario.actif);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    try {
      await appel(`/alertes/scenarios/${scenario.id}`, {
        methode: 'PUT',
        corps: {
          montantSeuil: montant.trim() === '' ? null : Number(montant),
          periodeJours: periode.trim() === '' ? null : Number(periode),
          nombreOperations: nombre.trim() === '' ? null : Number(nombre),
          actif,
        },
      });
      await enregistrer();
      fermer();
    } catch (err) {
      setErreur(message(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center" onClick={fermer} role="presentation">
      <form className="modal card liquid" onClick={(ev) => ev.stopPropagation()} onSubmit={soumettre}>
        <div className="card-head gradient">
          <h3>{scenario.libelle}</h3>
        </div>
        <div className="card-body stack">
          {erreur && (
            <div className="banner danger">
              <AlertTriangle /> {erreur}
            </div>
          )}
          <div className="field">
            <label>Seuil (FCFA)</label>
            <input className="input" type="number" min={0} value={montant} onChange={(e) => setMontant(e.target.value)} />
          </div>
          <div className="field">
            <label>Période (jours)</label>
            <input className="input" type="number" min={1} value={periode} onChange={(e) => setPeriode(e.target.value)} />
          </div>
          <div className="field">
            <label>Nombre d’opérations</label>
            <input className="input" type="number" min={1} value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <label className="switch-row">
            <input type="checkbox" checked={actif} onChange={(e) => setActif(e.target.checked)} />
            Actif
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn close" onClick={fermer}>
              Annuler
            </button>
            <button type="submit" className="btn primary" disabled={envoi}>
              Enregistrer
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
