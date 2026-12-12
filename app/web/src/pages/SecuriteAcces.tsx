import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe2,
  History,
  KeyRound,
  Lock,
  LockKeyhole,
  Monitor,
  Pencil,
  Plus,
  Power,
  ShieldAlert,
  ShieldCheck,
  Type,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  activerPolitique,
  COMPLEXITES,
  ecartsPlancher,
  enregistrerPlage,
  enregistrerPolitique,
  lireSecuriteAcces,
  messageErreur,
  type Complexite,
  type EtatSecuriteAcces,
  type PlageAdresse,
  type Plancher,
  type Politique,
  type SaisiePolitique,
} from '../api';
import { dateHeure, nombre } from '../format';
import { useSession } from '../session';

const libelleComplexite = (c: Complexite) => COMPLEXITES.find((x) => x.code === c)?.libelle ?? c;

interface Regle {
  icone: ReactNode;
  libelle: string;
  valeur: string;
  ok: boolean;
}

function regles(p: Omit<SaisiePolitique, 'libelle'>, plancher: Plancher): Regle[] {
  return [
    { icone: <Type />, libelle: 'Longueur', valeur: `${p.longueurMin} caractères minimum`, ok: p.longueurMin >= plancher.longueurMin },
    { icone: <KeyRound />, libelle: 'Composition', valeur: libelleComplexite(p.complexite), ok: p.complexite !== 'Libre' },
    {
      icone: <Clock />,
      libelle: 'Expiration',
      valeur: p.dureeVieJours ? `tous les ${p.dureeVieJours} jours` : 'jamais',
      ok: p.dureeVieJours != null && p.dureeVieJours <= plancher.dureeVieMax,
    },
    {
      icone: <Lock />,
      libelle: 'Verrouillage',
      valeur: p.tentativesAvantVerrouillage ? `après ${p.tentativesAvantVerrouillage} échecs` : 'jamais',
      ok: p.tentativesAvantVerrouillage != null && p.tentativesAvantVerrouillage <= plancher.tentativesMax,
    },
    {
      icone: <History />,
      libelle: 'Réutilisation',
      valeur: p.historique ? `${p.historique} derniers refusés` : 'permise',
      ok: p.historique != null && p.historique >= plancher.historiqueMin,
    },
  ];
}

/** Robustesse indicative, de 0 à 100 : règles respectées et marge au-delà du plancher. */
function robustesse(p: Omit<SaisiePolitique, 'libelle'>, plancher: Plancher): number {
  const respectees = regles(p, plancher).filter((r) => r.ok).length;
  if (respectees < 5) return respectees * 12;
  const bonus =
    Math.min(Math.max(p.longueurMin - plancher.longueurMin, 0), 4) * 2.5 +
    (p.complexite === 'AlphaNumLetMajCarSpec' ? 10 : p.complexite === 'AlphaNum' ? 0 : 5);
  return Math.min(100, 80 + Math.round(bonus));
}

const niveau = (score: number) => (score >= 90 ? 'forte' : score >= 80 ? 'bonne' : score >= 36 ? 'moyenne' : 'faible');
const LIBELLE_NIVEAU = { forte: 'Forte', bonne: 'Conforme', moyenne: 'Insuffisante', faible: 'Faible' } as const;

function Jauge({ score }: { score: number }) {
  const n = niveau(score);
  return (
    <div className={`robustesse ${n}`}>
      <div className="robustesse-barre"><span style={{ width: `${score}%` }} /></div>
      <span className="robustesse-lbl">{LIBELLE_NIVEAU[n]}</span>
    </div>
  );
}

export default function SecuriteAcces() {
  const { peut } = useSession();
  const gerer = peut('ADMIN.SECURITE.GERER');
  const [etat, setEtat] = useState<EtatSecuriteAcces | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [edition, setEdition] = useState<Politique | 'nouvelle' | null>(null);
  const [activation, setActivation] = useState<Politique | null>(null);
  const [plage, setPlage] = useState<PlageAdresse | 'nouvelle' | null>(null);

  const charger = useCallback(async () => {
    try {
      setEtat(await lireSecuriteAcces());
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  const basculerPlage = async (p: PlageAdresse) => {
    if (!confirm(`${p.actif ? 'Désactiver' : 'Réactiver'} la plage ${p.debut} – ${p.fin} ?`)) return;
    setErreur(null);
    try {
      await enregistrerPlage(p.id, { debut: p.debut, fin: p.fin, actif: !p.actif });
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  if (!etat) {
    return (
      <div className="stack">
        {erreur ? <div className="banner danger"><AlertTriangle /> {erreur}</div> : <div className="vide">Chargement…</div>}
      </div>
    );
  }

  const active = etat.politiques.find((p) => p.actif) ?? null;
  const plagesActives = etat.plages.filter((p) => p.actif).length;

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Sécurité des accès</h1>
          <div className="muted">Stratégie de mot de passe et postes autorisés à se connecter (EXF-300, EXT-010).</div>
        </div>
        {gerer && (
          <button className="btn primary" onClick={() => setEdition('nouvelle')}>
            <Plus /> Nouvelle stratégie
          </button>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {succes && <div className="banner ok"><CheckCircle2 /> {succes}</div>}

      <div className="kpi-strip">
        <div className="kpi-tile">
          {active?.ecarts.length ? <ShieldAlert /> : <ShieldCheck />}
          <div>
            <div className="kpi-val">{active?.libelle ?? 'Aucune'}</div>
            <div className="kpi-lbl">Stratégie appliquée</div>
          </div>
        </div>
        <div className="kpi-tile">
          <Users />
          <div>
            <div className="kpi-val">{nombre(etat.comptes.actifs)}</div>
            <div className="kpi-lbl">Comptes actifs avec mot de passe</div>
          </div>
        </div>
        <div className="kpi-tile">
          <Clock />
          <div>
            <div className="kpi-val">{nombre(etat.comptes.expires)}</div>
            <div className="kpi-lbl">Mots de passe expirés ou jamais renouvelés</div>
          </div>
        </div>
        <div className="kpi-tile">
          <KeyRound />
          <div>
            <div className="kpi-val">{nombre(etat.comptes.aChanger)}</div>
            <div className="kpi-lbl">Changement imposé à la prochaine connexion</div>
          </div>
        </div>
      </div>

      {active && active.ecarts.length > 0 && (
        <div className="banner warn">
          <ShieldAlert />
          <div>
            <strong>La stratégie appliquée n’atteint pas le plancher de robustesse.</strong>{' '}
            {active.reprise && 'Elle est reprise d’Atlantis telle quelle. '}
            Manque : {active.ecarts.join(' ')} Créez ou modifiez une stratégie conforme, puis activez-la.
          </div>
        </div>
      )}

      <section className="card">
        <div className="card-head gradient">
          <h3><LockKeyhole /> Stratégies de mot de passe <span className="count">{etat.politiques.length}</span></h3>
          <div className="plancher-rappel">
            Plancher : {etat.plancher.longueurMin} caractères, lettres et chiffres, expiration ≤ {etat.plancher.dureeVieMax} j,
            verrouillage ≤ {etat.plancher.tentativesMax} échecs, {etat.plancher.historiqueMin} anciens refusés
          </div>
        </div>
        <div className="strategies">
          {etat.politiques.map((p) => {
            const score = robustesse(p, etat.plancher);
            return (
              <article key={p.id} className={`strategie ${p.actif ? 'active' : ''}`}>
                <header>
                  <div>
                    <div className="strategie-titre">{p.libelle}</div>
                    <div className="strategie-badges">
                      {p.actif && <span className="badge b-green"><Zap /> Appliquée</span>}
                      {p.ecarts.length ? (
                        <span className="badge b-amber">Sous le plancher</span>
                      ) : (
                        <span className="badge b-violet">Conforme</span>
                      )}
                      {p.reprise && <span className="badge b-grey">Atlantis</span>}
                    </div>
                  </div>
                  <Jauge score={score} />
                </header>
                <ul className="regles-mdp">
                  {regles(p, etat.plancher).map((r) => (
                    <li key={r.libelle} className={r.ok ? 'ok' : 'ko'}>
                      {r.icone}
                      <span className="regle-lbl">{r.libelle}</span>
                      <span className="regle-val">{r.valeur}</span>
                      {r.ok ? <CheckCircle2 className="etat" /> : <XCircle className="etat" />}
                    </li>
                  ))}
                </ul>
                <footer>
                  <span className="faint">
                    {p.modifieLe ? `Modifiée le ${dateHeure(p.modifieLe)} par ${p.modifiePar}` : p.reprise ? 'Reprise d’Atlantis' : ''}
                  </span>
                  {gerer && (
                    <div className="row">
                      <button className="btn sm warning" onClick={() => setEdition(p)}><Pencil /> Modifier</button>
                      {!p.actif && (
                        <button
                          className="btn sm primary"
                          disabled={p.ecarts.length > 0}
                          title={p.ecarts.length ? 'Trop faible pour être appliquée' : undefined}
                          onClick={() => setActivation(p)}
                        >
                          <Power /> Appliquer
                        </button>
                      )}
                    </div>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="card-head gradient">
          <h3><Globe2 /> Postes autorisés <span className="count">{plagesActives}</span></h3>
          {gerer && (
            <button className="btn sm sur-fonce" onClick={() => setPlage('nouvelle')}><Plus /> Ajouter une plage</button>
          )}
        </div>
        <div className="poste-courant">
          <Monitor />
          <span>
            Votre poste : <strong className="mono">{etat.adresseCourante}</strong>
          </span>
          {etat.adresseCouranteAutorisee ? (
            <span className="badge b-green">Dans une plage autorisée</span>
          ) : (
            <span className="badge b-amber">Hors des plages</span>
          )}
          <span className="grow" />
          {etat.controlePlages ? (
            <span className="badge b-green"><ShieldCheck /> Contrôle à la connexion actif</span>
          ) : (
            <span className="badge b-amber"><ShieldAlert /> Contrôle désactivé sur ce serveur</span>
          )}
        </div>
        <table className="tbl">
          <thead>
            <tr>
              <th>Première adresse</th>
              <th>Dernière adresse</th>
              <th className="num">Adresses</th>
              <th>Origine</th>
              <th>Dernière modification</th>
              <th>État</th>
              {gerer && <th />}
            </tr>
          </thead>
          <tbody>
            {etat.plages.length === 0 && (
              <tr><td colSpan={7} className="vide-cell">Aucune plage : personne ne peut se connecter tant que le contrôle est actif.</td></tr>
            )}
            {etat.plages.map((p) => (
              <tr key={p.id} className={p.actif ? '' : 'inactif'}>
                <td className="mono">{p.debut}</td>
                <td className="mono">{p.fin}</td>
                <td className="num tnum">{nombre(p.adresses)}</td>
                <td>{p.reprise ? 'Atlantis' : 'BEKO'}</td>
                <td className="faint">{p.modifieLe ? `${dateHeure(p.modifieLe)} · ${p.modifiePar}` : '—'}</td>
                <td>{p.actif ? <span className="badge b-green">Active</span> : <span className="badge b-grey">Inactive</span>}</td>
                {gerer && (
                  <td>
                    <div className="row actions">
                      <button className="btn sm warning icone" title="Modifier" onClick={() => setPlage(p)}><Pencil /></button>
                      <button className={`btn sm icone ${p.actif ? 'danger' : 'success'}`} title={p.actif ? 'Désactiver' : 'Réactiver'} onClick={() => basculerPlage(p)}>
                        <Power />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {edition && (
        <EditionPolitique
          politique={edition === 'nouvelle' ? null : edition}
          plancher={etat.plancher}
          fermer={() => setEdition(null)}
          enregistre={async () => {
            setEdition(null);
            setSucces(null);
            await charger();
          }}
        />
      )}
      {activation && (
        <ActivationPolitique
          politique={activation}
          precedente={active}
          comptes={etat.comptes.actifs}
          plancher={etat.plancher}
          fermer={() => setActivation(null)}
          active={async (forces) => {
            setActivation(null);
            setSucces(
              `« ${activation.libelle} » est appliquée${forces ? ` ; ${nombre(forces)} comptes changeront de mot de passe à leur prochaine connexion` : ''}.`,
            );
            await charger();
          }}
        />
      )}
      {plage && (
        <EditionPlage
          plage={plage === 'nouvelle' ? null : plage}
          fermer={() => setPlage(null)}
          enregistre={async () => {
            setPlage(null);
            await charger();
          }}
        />
      )}
    </div>
  );
}

const nombreOuNull = (v: string) => (v.trim() === '' ? null : Number(v));

function EditionPolitique({
  politique,
  plancher,
  fermer,
  enregistre,
}: {
  politique: Politique | null;
  plancher: Plancher;
  fermer: () => void;
  enregistre: () => Promise<void>;
}) {
  const [libelle, setLibelle] = useState(politique?.libelle ?? '');
  const [longueur, setLongueur] = useState(String(politique?.longueurMin ?? 12));
  const [complexite, setComplexite] = useState<Complexite>(politique?.complexite ?? 'AlphaNumLetMajCarSpec');
  const [vie, setVie] = useState(politique ? String(politique.dureeVieJours ?? '') : '90');
  const [tentatives, setTentatives] = useState(politique ? String(politique.tentativesAvantVerrouillage ?? '') : '5');
  const [historique, setHistorique] = useState(politique ? String(politique.historique ?? '') : '5');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const saisie: SaisiePolitique = {
    libelle: libelle.trim(),
    longueurMin: Number(longueur) || 0,
    complexite,
    dureeVieJours: nombreOuNull(vie),
    tentativesAvantVerrouillage: nombreOuNull(tentatives),
    historique: nombreOuNull(historique),
  };
  const ecarts = ecartsPlancher(saisie, plancher);
  const exemple = COMPLEXITES.find((c) => c.code === complexite)!.exemple;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      await enregistrerPolitique(politique?.id ?? null, saisie);
      await enregistre();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{politique ? `Modifier « ${politique.libelle} »` : 'Nouvelle stratégie de mot de passe'}</h3>
          {politique?.actif && <div className="muted">Stratégie appliquée : la modification vaut dès le prochain changement ou la prochaine connexion.</div>}
        </div>
        <div className="modal-body edition-strategie">
          <div className="stack">
            {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
            <div className="field">
              <label>Libellé *</label>
              <input className="input" value={libelle} onChange={(e) => setLibelle(e.target.value)} required maxLength={255} autoFocus />
            </div>
            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div className="field">
                <label>Longueur minimale *</label>
                <input className="input" type="number" min={6} max={64} value={longueur} onChange={(e) => setLongueur(e.target.value)} required />
              </div>
              <div className="field">
                <label>Expiration (jours)</label>
                <input className="input" type="number" min={1} max={730} value={vie} onChange={(e) => setVie(e.target.value)} placeholder="Jamais" />
              </div>
              <div className="field">
                <label>Verrouillage après (échecs)</label>
                <input className="input" type="number" min={1} max={20} value={tentatives} onChange={(e) => setTentatives(e.target.value)} placeholder="Jamais" />
              </div>
              <div className="field">
                <label>Anciens mots de passe refusés</label>
                <input className="input" type="number" min={0} max={24} value={historique} onChange={(e) => setHistorique(e.target.value)} placeholder="Aucun" />
              </div>
            </div>
            <div className="field">
              <label>Composition</label>
              <div className="choix-complexite">
                {COMPLEXITES.map((c) => (
                  <button
                    type="button"
                    key={c.code}
                    className={complexite === c.code ? 'on' : ''}
                    onClick={() => setComplexite(c.code)}
                  >
                    {c.libelle}
                  </button>
                ))}
              </div>
              <div className="faint">Exemple accepté : <span className="mono">{exemple}</span></div>
            </div>
          </div>
          <aside className="apercu-strategie">
            <div className="apercu-titre">Aperçu</div>
            <Jauge score={robustesse(saisie, plancher)} />
            <ul className="regles-mdp compact">
              {regles(saisie, plancher).map((r) => (
                <li key={r.libelle} className={r.ok ? 'ok' : 'ko'}>
                  {r.icone}
                  <span className="regle-val">{r.valeur}</span>
                  {r.ok ? <CheckCircle2 className="etat" /> : <XCircle className="etat" />}
                </li>
              ))}
            </ul>
            {ecarts.length > 0 ? (
              <div className="banner warn"><ShieldAlert /> Sous le plancher : {ecarts.join(', ')}.</div>
            ) : (
              <div className="banner ok"><ShieldCheck /> Conforme au plancher de robustesse.</div>
            )}
          </aside>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" disabled={envoi || ecarts.length > 0 || !saisie.libelle}>
            {politique ? 'Enregistrer' : <><Plus /> Créer</>}
          </button>
        </div>
      </form>
    </div>
  );
}

function ActivationPolitique({
  politique,
  precedente,
  comptes,
  plancher,
  fermer,
  active,
}: {
  politique: Politique;
  precedente: Politique | null;
  comptes: number;
  plancher: Plancher;
  fermer: () => void;
  active: (comptesForces: number) => Promise<void>;
}) {
  const [forcer, setForcer] = useState(Boolean(precedente?.ecarts.length));
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const confirmer = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await activerPolitique(politique.id, forcer);
      await active(r.comptesForces);
    } catch (err) {
      setErreur(messageErreur(err));
      setEnvoi(false);
    }
  };

  const avant = precedente ? regles(precedente, plancher) : [];
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head"><h3>Appliquer « {politique.libelle} »</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <table className="tbl comparaison-strategie">
            <thead>
              <tr><th /><th>{precedente?.libelle ?? 'Actuelle'}</th><th>{politique.libelle}</th></tr>
            </thead>
            <tbody>
              {regles(politique, plancher).map((r, i) => (
                <tr key={r.libelle}>
                  <td className="faint">{r.libelle}</td>
                  <td className={avant[i]?.ok ? '' : 'ko'}>{avant[i]?.valeur ?? '—'}</td>
                  <td className="ok">{r.valeur}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="switch-row">
            <input type="checkbox" checked={forcer} onChange={(e) => setForcer(e.target.checked)} />
            Imposer un nouveau mot de passe aux {nombre(comptes)} comptes actifs dès leur prochaine connexion
          </label>
          <div className="faint">
            Sans cela, la nouvelle stratégie s’applique au prochain changement de chaque utilisateur ou à l’expiration de son mot de passe.
            Les sessions ouvertes ne sont pas interrompues.
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" onClick={confirmer} disabled={envoi}><Power /> Appliquer</button>
        </div>
      </div>
    </div>
  );
}

function EditionPlage({
  plage,
  fermer,
  enregistre,
}: {
  plage: PlageAdresse | null;
  fermer: () => void;
  enregistre: () => Promise<void>;
}) {
  const [debut, setDebut] = useState(plage?.debut ?? '');
  const [fin, setFin] = useState(plage?.fin ?? '');
  const [erreur, setErreur] = useState<string | null>(null);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      await enregistrerPlage(plage?.id ?? null, { debut: debut.trim(), fin: (fin.trim() || debut).trim(), actif: plage?.actif ?? true });
      await enregistre();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>{plage ? 'Modifier la plage' : 'Nouvelle plage d’adresses'}</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Première adresse *</label>
              <input className="input mono" value={debut} onChange={(e) => setDebut(e.target.value)} placeholder="192.168.1.10" required autoFocus />
            </div>
            <div className="field">
              <label>Dernière adresse</label>
              <input className="input mono" value={fin} onChange={(e) => setFin(e.target.value)} placeholder={debut || 'Même adresse'} />
            </div>
          </div>
          <div className="faint">Adresses IPv4. Un changement qui couperait l’accès à votre propre poste est refusé.</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{plage ? 'Enregistrer' : <><Plus /> Ajouter</>}</button>
        </div>
      </form>
    </div>
  );
}
