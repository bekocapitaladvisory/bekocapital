import { AlertTriangle, Building2, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { appel, messageErreur as message, type Agence } from '../api';
import { useSession } from '../session';

export default function Agences() {
  const { peut } = useSession();
  const gerer = peut('ADMIN.REFERENTIELS.GERER');
  const [agences, setAgences] = useState<Agence[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<Agence | 'nouvelle' | null>(null);

  const charger = useCallback(async () => {
    try {
      setAgences(await appel<Agence[]>('/agences'));
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Agences</h1>
          <div className="muted">
            Agences de la société : rattachement des utilisateurs (EXF-300) et composition du numéro de compte (préfixe, suffixe, longueur).
          </div>
        </div>
        {gerer && (
          <div className="row">
            <button className="btn primary" onClick={() => setEdition('nouvelle')}>
              <Plus /> Nouvelle agence
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card">
        {agences && !agences.length ? (
          <div className="vide">
            <Building2 />
            <div className="bold">Aucune agence</div>
            <div className="muted small">Atlantis n’en déclarait aucune. Créez l’agence principale pour y rattacher les utilisateurs.</div>
            {gerer && (
              <button className="btn primary" onClick={() => setEdition('nouvelle')}>
                <Plus /> Créer une agence
              </button>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Libellé</th>
                  <th>Numérotation des comptes</th>
                  <th>Adresse</th>
                  <th className="num">Utilisateurs</th>
                  <th>État</th>
                  {gerer && <th className="col-actions" />}
                </tr>
              </thead>
              <tbody>
                {agences?.map((a) => (
                  <tr key={a.id} className={a.actif ? '' : 'inactif'}>
                    <td className="mono bold">{a.code}</td>
                    <td className="cell-title">{a.libelle}</td>
                    <td className="small">
                      {a.prefixe || a.suffixe || a.longueur ? (
                        <span className="mono">
                          {a.prefixe ?? ''}
                          <span className="faint">{'0'.repeat(Math.max(1, Math.min(a.longueur ?? 6, 12)))}</span>
                          {a.suffixe ?? ''}
                        </span>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                    <td className="small muted">{a.adresse ?? '—'}</td>
                    <td className="num tnum">{a.utilisateurs}</td>
                    <td>
                      {a.actif ? <span className="badge b-green"><span className="dot" />Active</span> : <span className="badge b-grey"><span className="dot" />Inactive</span>}
                    </td>
                    {gerer && (
                      <td className="col-actions">
                        <button className="btn sm warning" onClick={() => setEdition(a)}>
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
      </div>

      {edition && (
        <EditionAgence
          agence={edition === 'nouvelle' ? null : edition}
          fermer={() => setEdition(null)}
          fait={async () => {
            setEdition(null);
            await charger();
          }}
        />
      )}
    </div>
  );
}

function EditionAgence({ agence, fermer, fait }: { agence: Agence | null; fermer: () => void; fait: () => void }) {
  const [champs, setChamps] = useState({
    code: agence?.code ?? '',
    libelle: agence?.libelle ?? '',
    prefixe: agence?.prefixe ?? '',
    suffixe: agence?.suffixe ?? '',
    longueur: agence?.longueur?.toString() ?? '',
    adresse: agence?.adresse ?? '',
  });
  const [actif, setActif] = useState(agence?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof champs) => (e: { target: { value: string } }) => setChamps({ ...champs, [k]: e.target.value });

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      code: champs.code.trim().toUpperCase(),
      libelle: champs.libelle.trim(),
      prefixe: champs.prefixe.trim() || null,
      suffixe: champs.suffixe.trim() || null,
      longueur: champs.longueur ? Number(champs.longueur) : null,
      adresse: champs.adresse.trim() || null,
    };
    try {
      if (agence) await appel(`/agences/${agence.id}`, { methode: 'PUT', corps: { ...corps, actif } });
      else await appel('/agences', { corps });
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{agence ? `Modifier l’agence ${agence.code}` : 'Nouvelle agence'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '140px 1fr' }}>
            <div className="field">
              <label>Code</label>
              <input className="input mono" value={champs.code} onChange={maj('code')} required maxLength={32} autoFocus={!agence} placeholder="SIEGE" />
            </div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={champs.libelle} onChange={maj('libelle')} required maxLength={255} placeholder="Siège — Douala" />
            </div>
          </div>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <div className="field">
              <label>Préfixe</label>
              <input className="input mono" value={champs.prefixe} onChange={maj('prefixe')} maxLength={16} />
            </div>
            <div className="field">
              <label>Suffixe</label>
              <input className="input mono" value={champs.suffixe} onChange={maj('suffixe')} maxLength={16} />
            </div>
            <div className="field">
              <label>Longueur</label>
              <input className="input" type="number" min={1} max={32} value={champs.longueur} onChange={maj('longueur')} />
            </div>
          </div>
          <span className="hint small muted" style={{ marginTop: -8 }}>Composition des numéros de compte de l’agence (paramètres SDB d’Atlantis, à confirmer en conception).</span>
          <div className="field">
            <label>Adresse</label>
            <textarea className="textarea" value={champs.adresse} onChange={maj('adresse')} maxLength={512} />
          </div>
          {agence && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Agence active</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Une agence inactive ne peut plus recevoir de nouveaux utilisateurs ; les rattachements existants restent.
                </span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{agence ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
