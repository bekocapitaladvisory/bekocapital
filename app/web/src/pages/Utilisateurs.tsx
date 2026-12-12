import { AlertTriangle, Building2, KeyRound, Plus, Search, UserCheck, UserPlus, UserX, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import MenuChoix from '../components/MenuChoix';
import { appel, messageErreur as message, type Agence, type Profil, type Utilisateur } from '../api';
import { dateHeure as dateCourte } from '../format';
import { libelleCourt, teinteRole } from '../roles';
import { useSession } from '../session';

type Filtre = 'actifs' | 'inactifs' | 'tous';
const SANS_AGENCE = '';

export default function Utilisateurs() {
  const { moi, peut } = useSession();
  const [utilisateurs, setUtilisateurs] = useState<Utilisateur[]>([]);
  const [profils, setProfils] = useState<Profil[]>([]);
  const [agences, setAgences] = useState<Agence[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [creation, setCreation] = useState(false);
  const [provisoire, setProvisoire] = useState<{ login: string; motDePasse: string } | null>(null);
  const [activation, setActivation] = useState<Utilisateur | null>(null);
  const gererUtilisateurs = peut('ADMIN.UTILISATEURS.GERER');
  const gererRoles = peut('ADMIN.ROLES.GERER');
  const [filtre, setFiltre] = useState<Filtre>('actifs');
  const [recherche, setRecherche] = useState('');
  const terme = normaliser(recherche.trim());
  const filtres = utilisateurs.filter((u) => filtre === 'tous' || u.actif === (filtre === 'actifs'));
  const visibles = terme
    ? filtres.filter((u) =>
        normaliser(
          [u.login, u.prenom, u.nom, u.fonction, u.agence?.libelle, ...u.profils.flatMap((a) => [a.code, a.intitule])].filter(Boolean).join(' '),
        ).includes(terme),
      )
    : filtres;
  const agencesActives = agences.filter((a) => a.actif);

  const charger = useCallback(async () => {
    try {
      setUtilisateurs(await appel<Utilisateur[]>('/utilisateurs'));
      setAgences(await appel<Agence[]>('/agences'));
      if (peut('ADMIN.ROLES.CONSULTER')) setProfils(await appel<Profil[]>('/profils'));
    } catch (e) {
      setErreur(message(e));
    }
  }, [peut]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const action = async (f: () => Promise<void>) => {
    setErreur(null);
    try {
      await f();
      await charger();
    } catch (e) {
      setErreur(message(e));
    }
  };

  const reinitialiser = (u: Utilisateur) =>
    action(async () => {
      if (!confirm(`Attribuer un mot de passe provisoire à ${u.login} ? Ses sessions ouvertes seront fermées.`)) return;
      const r = await appel<{ motDePasseProvisoire: string }>(`/utilisateurs/${u.id}/mot-de-passe-provisoire`, { corps: {} });
      setProvisoire({ login: u.login, motDePasse: r.motDePasseProvisoire });
    });

  const attribuer = (u: Utilisateur, codeProfil: string) =>
    action(async () => {
      await appel(`/utilisateurs/${u.id}/profils`, { corps: { codeProfil } });
    });

  const retirer = (u: Utilisateur, idAffectation: number, intitule: string) =>
    action(async () => {
      if (!confirm(`Retirer le rôle « ${intitule} » à ${u.login} à compter d’aujourd’hui ?`)) return;
      await appel(`/utilisateurs/${u.id}/profils/${idAffectation}/cloture`, { corps: {} });
    });

  const rattacher = (u: Utilisateur, valeur: string) =>
    action(async () => {
      await appel(`/utilisateurs/${u.id}/agence`, { methode: 'PUT', corps: { idAgence: valeur === SANS_AGENCE ? null : Number(valeur) } });
    });

  const compte = (f: Filtre) => utilisateurs.filter((u) => f === 'tous' || u.actif === (f === 'actifs')).length;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Utilisateurs et rôles</h1>
          <div className="muted">
            {compte('actifs')} comptes actifs. Personne ne peut modifier ses propres rôles, son mot de passe provisoire ni l’activation de son compte.
          </div>
        </div>
        {gererUtilisateurs && (
          <div className="row">
            <button className="btn primary" onClick={() => setCreation(true)}>
              <UserPlus /> Nouvel utilisateur
            </button>
          </div>
        )}
      </div>

      {erreur && (
        <div className="banner danger">
          <AlertTriangle /> {erreur}
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <div className="row" style={{ gap: 12 }}>
            <label className="search users-search">
              <Search />
              <input placeholder="Rechercher un login, un nom, un rôle ou une agence" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
            </label>
            <div className="seg">
              {(['actifs', 'inactifs', 'tous'] as const).map((f) => (
                <button key={f} className={filtre === f ? 'on' : ''} onClick={() => setFiltre(f)}>
                  {{ actifs: 'Actifs', inactifs: 'Inactifs', tous: 'Tous' }[f]} <span className="faint">{compte(f)}</span>
                </button>
              ))}
            </div>
          </div>
          <span className="small muted">{visibles.length} affichés</span>
        </div>
        <div className="table-wrap">
          <table className="tbl users-tbl">
            <thead>
              <tr>
                <th>Utilisateur</th>
                <th>Rôles</th>
                <th>Agence</th>
                <th>État</th>
                <th>Dernière connexion</th>
                {gererUtilisateurs && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {visibles.map((u) => {
                const soiMeme = u.login === moi?.login;
                const nom = [u.prenom, u.nom].filter(Boolean).join(' ');
                const modifiable = gererRoles && !soiMeme;
                const disponibles = profils.filter((p) => !u.profils.some((a) => a.code === p.code));
                return (
                  <tr key={u.id} className={u.actif ? '' : 'inactif'}>
                    <td>
                      <div className="user-cell">
                        <span className="avatar">{initiales(nom || u.login)}</span>
                        <div>
                          <div className="cell-title">
                            {nom}
                            {soiMeme && <span className="badge b-gold xs">Vous</span>}
                          </div>
                          <div className="cell-sub mono">{u.login}{u.fonction && ` · ${u.fonction}`}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="roles">
                        {u.profils.map((a) => (
                          <span key={a.idAffectation} className={`role-chip ${teinteRole(a.code)}`} title={`${a.intitule} (${a.code})`}>
                            {libelleCourt(a.intitule)}
                            {modifiable && (
                              <button className="role-remove" aria-label={`Retirer ${a.intitule}`} onClick={() => retirer(u, a.idAffectation, a.intitule)}>
                                <X />
                              </button>
                            )}
                          </span>
                        ))}
                        {!u.profils.length && !modifiable && <span className="faint small">Aucun rôle</span>}
                        {modifiable && disponibles.length > 0 && (
                          <MenuChoix
                            classe="role-add"
                            declencheur={<><Plus /> Rôle</>}
                            options={disponibles.map((p) => ({ valeur: p.code, libelle: p.intitule, detail: p.code, pastille: teinteRole(p.code) }))}
                            choisir={(code) => attribuer(u, code)}
                          />
                        )}
                      </div>
                    </td>
                    <td>
                      {gererUtilisateurs && (agencesActives.length > 0 || u.agence) ? (
                        <MenuChoix
                          classe={u.agence ? 'agence-chip' : 'role-add'}
                          titre="Agence de rattachement"
                          declencheur={u.agence ? <><Building2 /> {u.agence.libelle}</> : <><Plus /> Agence</>}
                          options={[
                            ...agencesActives.filter((a) => a.id !== u.agence?.id).map((a) => ({ valeur: String(a.id), libelle: a.libelle, detail: a.code })),
                            ...(u.agence ? [{ valeur: SANS_AGENCE, libelle: 'Aucune agence' }] : []),
                          ]}
                          choisir={(v) => rattacher(u, v)}
                        />
                      ) : u.agence ? (
                        <span className="agence-chip statique"><Building2 /> {u.agence.libelle}</span>
                      ) : (
                        <span className="faint small">—</span>
                      )}
                    </td>
                    <td>
                      {!u.actif ? (
                        <span className="badge b-grey"><span className="dot" />Inactif</span>
                      ) : !u.aUnMotDePasse ? (
                        <span className="badge b-amber"><span className="dot" />Sans mot de passe</span>
                      ) : u.doitChangerMotDePasse ? (
                        <span className="badge b-blue"><span className="dot" />Provisoire</span>
                      ) : (
                        <span className="badge b-green"><span className="dot" />Actif</span>
                      )}
                    </td>
                    <td className="small muted tnum">{u.derniereConnexion ? dateCourte(u.derniereConnexion) : 'Jamais'}</td>
                    {gererUtilisateurs && (
                      <td className="col-actions">
                        {!soiMeme && (
                          <div className="row actions">
                            {u.actif && (
                              <button className="btn sm warning" onClick={() => reinitialiser(u)} title="Attribuer un mot de passe provisoire">
                                <KeyRound /> <span className="btn-label">Mot de passe provisoire</span>
                              </button>
                            )}
                            {u.actif ? (
                              <button className="btn sm danger icone" onClick={() => setActivation(u)} title="Désactiver le compte">
                                <UserX />
                              </button>
                            ) : (
                              <button className="btn sm success" onClick={() => setActivation(u)} title="Réactiver le compte">
                                <UserCheck /> <span className="btn-label">Réactiver</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {!visibles.length && (
                <tr>
                  <td colSpan={gererUtilisateurs ? 6 : 5} className="muted" style={{ textAlign: 'center', padding: 32 }}>
                    {terme ? `Aucun utilisateur ne correspond à « ${recherche} ».` : 'Aucun utilisateur dans cette liste.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {creation && (
        <CreationUtilisateur
          fermer={() => setCreation(false)}
          cree={async (login, motDePasse) => {
            setCreation(false);
            setProvisoire({ login, motDePasse });
            await charger();
          }}
        />
      )}

      {activation && (
        <ChangementActivation
          utilisateur={activation}
          fermer={() => setActivation(null)}
          fait={async () => {
            setActivation(null);
            await charger();
          }}
        />
      )}

      {provisoire && (
        <div className="overlay center">
          <div className="modal">
            <div className="modal-head">
              <h3>Mot de passe provisoire</h3>
            </div>
            <div className="modal-body stack">
              <div>
                Transmettez ce mot de passe à <span className="mono">{provisoire.login}</span> par un canal sûr. Il ne sera plus affiché et devra être changé à la première connexion.
              </div>
              <div className="mono" style={{ fontSize: 18, padding: 12, background: 'var(--bg)', borderRadius: 8, textAlign: 'center' }}>
                {provisoire.motDePasse}
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn primary" onClick={() => setProvisoire(null)}>J’ai transmis le mot de passe</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const normaliser = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const initiales = (nom: string) =>
  nom
    .split(/[\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((m) => m[0]!.toUpperCase())
    .join('');

function ChangementActivation({ utilisateur: u, fermer, fait }: { utilisateur: Utilisateur; fermer: () => void; fait: () => void }) {
  const desactiver = u.actif;
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await appel(`/utilisateurs/${u.id}/activation`, { corps: { actif: !desactiver, motif: motif.trim() } });
      fait();
    } catch (err) {
      setErreur(message(err));
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{desactiver ? 'Désactiver' : 'Réactiver'} le compte {u.login}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className={`banner ${desactiver ? 'warn' : 'info'}`}>
            {desactiver ? <UserX /> : <UserCheck />}
            <div>
              {desactiver
                ? 'Le compte ne pourra plus se connecter, et ses sessions ouvertes sont fermées immédiatement. Ses rôles et son historique sont conservés.'
                : 'Le compte pourra de nouveau se connecter avec ses rôles en cours.'}
            </div>
          </div>
          <div className="field">
            <label>Motif</label>
            <textarea
              className="textarea"
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              placeholder={desactiver ? 'Départ, absence prolongée, compte compromis…' : 'Retour, réintégration…'}
              minLength={5}
              maxLength={500}
              required
              autoFocus
            />
            <span className="hint">Inscrit au journal d’audit.</span>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className={`btn ${desactiver ? 'danger' : 'primary'}`} disabled={envoi || motif.trim().length < 5}>
            {desactiver ? <><UserX /> Désactiver</> : <><UserCheck /> Réactiver</>}
          </button>
        </div>
      </form>
    </div>
  );
}

function CreationUtilisateur({ fermer, cree }: { fermer: () => void; cree: (login: string, motDePasse: string) => void }) {
  const [champs, setChamps] = useState({ login: '', nom: '', prenom: '', email: '', fonction: '' });
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof champs) => (e: { target: { value: string } }) => setChamps({ ...champs, [k]: e.target.value });

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      const corps = Object.fromEntries(Object.entries(champs).map(([k, v]) => [k, v.trim() || null]));
      const r = await appel<{ motDePasseProvisoire: string }>('/utilisateurs', { corps });
      cree(champs.login.trim(), r.motDePasseProvisoire);
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>Nouvel utilisateur</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Login</label>
            <input className="input" value={champs.login} onChange={maj('login')} required autoFocus />
          </div>
          <div className="form-grid g-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>Nom</label>
              <input className="input" value={champs.nom} onChange={maj('nom')} required />
            </div>
            <div className="field">
              <label>Prénom</label>
              <input className="input" value={champs.prenom} onChange={maj('prenom')} />
            </div>
          </div>
          <div className="field">
            <label>E-mail</label>
            <input className="input" type="email" value={champs.email} onChange={maj('email')} />
          </div>
          <div className="field">
            <label>Fonction</label>
            <input className="input" value={champs.fonction} onChange={maj('fonction')} />
          </div>
          <div className="small muted">Les rôles et l’agence s’attribuent ensuite dans la liste.</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary"><Plus /> Créer</button>
        </div>
      </form>
    </div>
  );
}
