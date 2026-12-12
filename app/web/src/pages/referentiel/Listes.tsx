import { AlertTriangle, ListChecks, Lock, Pencil, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  creerValeur,
  listerDomaines,
  listerValeurs,
  messageErreur as message,
  modifierValeur,
  type DomaineListe,
  type ValeurListe,
} from '../../api';
import { useSession } from '../../session';

const sansAccents = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export default function Listes() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.PARAMETRES.GERER');
  const [parametres, setParametres] = useSearchParams();
  const [domaines, setDomaines] = useState<DomaineListe[] | null>(null);
  const [valeurs, setValeurs] = useState<ValeurListe[] | null>(null);
  const [recherche, setRecherche] = useState('');
  const [inactives, setInactives] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<ValeurListe | 'nouvelle' | null>(null);

  const choisi = parametres.get('liste') ?? domaines?.[0]?.code ?? null;
  const domaine = domaines?.find((d) => d.code === choisi) ?? null;

  const chargerDomaines = useCallback(async () => {
    try {
      setDomaines(await listerDomaines());
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  const chargerValeurs = useCallback(async () => {
    if (!choisi) return;
    setValeurs(null);
    try {
      setValeurs(await listerValeurs(choisi));
    } catch (e) {
      setErreur(message(e));
    }
  }, [choisi]);

  useEffect(() => {
    void chargerDomaines();
  }, [chargerDomaines]);
  useEffect(() => {
    void chargerValeurs();
  }, [chargerValeurs]);

  const themes = useMemo(() => {
    const filtre = sansAccents(recherche.trim());
    const groupes = new Map<string, DomaineListe[]>();
    for (const d of domaines ?? []) {
      if (filtre && !sansAccents(`${d.libelle} ${d.code}`).includes(filtre)) continue;
      groupes.set(d.theme, [...(groupes.get(d.theme) ?? []), d]);
    }
    return [...groupes.entries()];
  }, [domaines, recherche]);

  const visibles = valeurs?.filter((v) => inactives || v.actif) ?? null;
  const nbInactives = valeurs?.filter((v) => !v.actif).length ?? 0;
  const avecTypePersonne = valeurs?.some((v) => v.typePersonne) ?? false;
  const avecNombre = valeurs?.some((v) => v.valeurNumerique != null) ?? false;
  const avecRegulateur = valeurs?.some((v) => v.codeRegulateur) ?? false;
  const avecPeriode = valeurs?.some((v) => v.dateDebut || v.dateFin) ?? false;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Listes de valeurs</h1>
          <div className="muted">
            Les choix proposés dans les fiches clients, comptes, titres et opérations (EXF-293, EXF-294). Un code ne change
            jamais après sa création ; une valeur qui ne sert plus se désactive et reste lisible sur les fiches qui la portent.
          </div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="parametres-grille">
        <aside className="card navigateur-listes">
          <div className="search">
            <Search />
            <input placeholder="Rechercher une liste" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
          </div>
          <div className="navigateur-corps">
            {themes.map(([theme, liste]) => (
              <div key={theme} className="navigateur-theme">
                <div className="navigateur-titre">{theme}</div>
                {liste.map((d) => (
                  <button
                    key={d.code}
                    className={`navigateur-lien ${d.code === choisi ? 'on' : ''}`}
                    onClick={() => {
                      setInactives(false);
                      setParametres({ liste: d.code }, { replace: true });
                    }}
                  >
                    <span className="navigateur-libelle">{d.libelle}</span>
                    {d.verrouille && <Lock className="navigateur-verrou" aria-label="Liste verrouillée" />}
                    <span className="count">{d.actives}</span>
                  </button>
                ))}
              </div>
            ))}
            {domaines && !themes.length && <div className="small muted" style={{ padding: 12 }}>Aucune liste ne correspond.</div>}
          </div>
        </aside>

        <section className="card">
          {domaine && (
            <div className="card-head gradient">
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h3>{domaine.libelle}</h3>
                  <span className="badge b-grey mono">{domaine.code}</span>
                  {domaine.verrouille && <span className="badge b-amber"><Lock /> Verrouillée</span>}
                </div>
                <div className="small muted">{domaine.theme}</div>
              </div>
              <div className="row">
                {nbInactives > 0 && (
                  <label className="row small" style={{ gap: 8 }}>
                    <button type="button" className={`switch ${inactives ? 'on' : ''}`} onClick={() => setInactives(!inactives)} aria-pressed={inactives} />
                    {nbInactives} inactive{nbInactives > 1 ? 's' : ''}
                  </label>
                )}
                {gerer && !domaine.verrouille && (
                  <button className="btn primary sm" onClick={() => setEdition('nouvelle')}>
                    <Plus /> Ajouter une valeur
                  </button>
                )}
              </div>
            </div>
          )}
          {domaine?.verrouille && (
            <div className="banner warn" style={{ margin: '12px 16px 0' }}>
              <Lock /> L’application interprète les codes de cette liste : on peut en renommer et réordonner les valeurs, mais pas en ajouter
              ni en désactiver sans développement.
            </div>
          )}
          {visibles && !visibles.length ? (
            <div className="vide">
              <ListChecks />
              <div className="bold">Liste vide</div>
              <div className="muted small">{gerer && !domaine?.verrouille ? 'Ajoutez la première valeur proposée à la saisie.' : 'Aucune valeur active.'}</div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="num" style={{ width: 56 }}>Ordre</th>
                    <th>Code</th>
                    <th>Libellé</th>
                    {avecTypePersonne && <th>Personne</th>}
                    {avecNombre && <th className="num">Valeur</th>}
                    {avecRegulateur && <th>Code régulateur</th>}
                    {avecPeriode && <th>Période</th>}
                    <th>État</th>
                    {gerer && <th className="col-actions" />}
                  </tr>
                </thead>
                <tbody>
                  {!visibles && (
                    <tr><td colSpan={9} className="vide-cell">Chargement…</td></tr>
                  )}
                  {visibles?.map((v) => (
                    <tr key={v.id} className={v.actif ? '' : 'inactif'}>
                      <td className="num tnum muted">{v.ordre ?? '—'}</td>
                      <td className="mono small">{v.code}</td>
                      <td className="cell-title">{v.libelle}</td>
                      {avecTypePersonne && <td className="small">{v.typePersonne === 'PP' ? 'Physique' : v.typePersonne === 'PM' ? 'Morale' : '—'}</td>}
                      {avecNombre && <td className="num tnum">{v.valeurNumerique ?? '—'}</td>}
                      {avecRegulateur && <td className="mono small">{v.codeRegulateur ?? '—'}</td>}
                      {avecPeriode && <td className="small muted">{periode(v)}</td>}
                      <td>
                        {v.actif ? <span className="badge b-green"><span className="dot" />Active</span> : <span className="badge b-grey"><span className="dot" />Inactive</span>}
                      </td>
                      {gerer && (
                        <td className="col-actions">
                          <button className="btn sm warning" onClick={() => setEdition(v)}>
                            <Pencil /> Modifier
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {edition && domaine && (
        <EditionValeur
          domaine={domaine}
          valeur={edition === 'nouvelle' ? null : edition}
          ordreSuivant={Math.max(0, ...(valeurs ?? []).map((v) => v.ordre ?? 0)) + 1}
          fermer={() => setEdition(null)}
          fait={async () => {
            setEdition(null);
            await Promise.all([chargerValeurs(), chargerDomaines()]);
          }}
        />
      )}
    </div>
  );
}

const dateFr = (d: string) => d.split('-').reverse().join('/');
function periode(v: ValeurListe) {
  if (v.dateDebut && v.dateFin) return `du ${dateFr(v.dateDebut)} au ${dateFr(v.dateFin)}`;
  if (v.dateDebut) return `depuis le ${dateFr(v.dateDebut)}`;
  if (v.dateFin) return `jusqu’au ${dateFr(v.dateFin)}`;
  return '—';
}

function EditionValeur({
  domaine,
  valeur,
  ordreSuivant,
  fermer,
  fait,
}: {
  domaine: DomaineListe;
  valeur: ValeurListe | null;
  ordreSuivant: number;
  fermer: () => void;
  fait: () => void;
}) {
  const [champs, setChamps] = useState({
    code: valeur?.code ?? '',
    libelle: valeur?.libelle ?? '',
    ordre: String(valeur ? (valeur.ordre ?? '') : ordreSuivant),
    typePersonne: valeur?.typePersonne ?? '',
    valeurNumerique: valeur?.valeurNumerique?.toString() ?? '',
    codeRegulateur: valeur?.codeRegulateur ?? '',
    dateDebut: valeur?.dateDebut ?? '',
    dateFin: valeur?.dateFin ?? '',
  });
  const [actif, setActif] = useState(valeur?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof champs) => (e: { target: { value: string } }) => setChamps({ ...champs, [k]: e.target.value });
  const verrouille = domaine.verrouille;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      libelle: champs.libelle.trim(),
      ordre: champs.ordre === '' ? null : Number(champs.ordre),
      typePersonne: (champs.typePersonne || null) as 'PP' | 'PM' | null,
      valeurNumerique: champs.valeurNumerique === '' ? null : Number(champs.valeurNumerique.replace(',', '.')),
      codeRegulateur: champs.codeRegulateur.trim() || null,
      dateDebut: champs.dateDebut || null,
      dateFin: champs.dateFin || null,
    };
    try {
      if (valeur) await modifierValeur(valeur.id, { ...corps, actif });
      else await creerValeur(domaine.code, { ...corps, code: champs.code.trim().toUpperCase() });
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{valeur ? `Modifier « ${valeur.libelle} »` : `Nouvelle valeur — ${domaine.libelle}`}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '160px 1fr 90px' }}>
            <div className="field">
              <label>Code</label>
              <input
                className="input mono"
                value={champs.code}
                onChange={maj('code')}
                required
                maxLength={64}
                disabled={!!valeur}
                autoFocus={!valeur}
                title={valeur ? 'Le code est enregistré sur les fiches : il ne se modifie pas.' : undefined}
              />
            </div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={champs.libelle} onChange={maj('libelle')} required maxLength={255} autoFocus={!!valeur} />
            </div>
            <div className="field">
              <label>Ordre</label>
              <input className="input tnum" type="number" min={0} value={champs.ordre} onChange={maj('ordre')} />
            </div>
          </div>
          {!verrouille && (
            <>
              <div className="form-grid trois">
                <div className="field">
                  <label>Type de personne</label>
                  <select className="select" value={champs.typePersonne} onChange={maj('typePersonne')}>
                    <option value="">Toutes</option>
                    <option value="PP">Personne physique</option>
                    <option value="PM">Personne morale</option>
                  </select>
                </div>
                <div className="field">
                  <label>Valeur numérique</label>
                  <input className="input tnum" inputMode="decimal" value={champs.valeurNumerique} onChange={maj('valeurNumerique')} placeholder="Score, seuil…" />
                </div>
                <div className="field">
                  <label>Code régulateur</label>
                  <input className="input mono" value={champs.codeRegulateur} onChange={maj('codeRegulateur')} maxLength={32} placeholder="COSUMAF, BEAC…" />
                </div>
              </div>
              <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="field">
                  <label>Proposée à partir du</label>
                  <input className="input" type="date" value={champs.dateDebut} onChange={maj('dateDebut')} />
                </div>
                <div className="field">
                  <label>Jusqu’au</label>
                  <input className="input" type="date" value={champs.dateFin} onChange={maj('dateFin')} min={champs.dateDebut || undefined} />
                </div>
              </div>
            </>
          )}
          {valeur && !verrouille && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Valeur active</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Une valeur inactive n’est plus proposée à la saisie ; les fiches qui la portent la gardent.
                </span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{valeur ? 'Enregistrer' : <><Plus /> Ajouter</>}</button>
        </div>
      </form>
    </div>
  );
}
