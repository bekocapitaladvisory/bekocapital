import { AlertTriangle, History, Plus, ShieldCheck, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { appel, avecParametres, messageErreur as message, type PolitiqueValidation, type Profil, type TypeOperation } from '../api';
import { aujourdhui, jour, montant } from '../format';
import { libelleCourt, teinteRole } from '../roles';
import { useSession } from '../session';

const NIVEAUX_MIN = 2;
const NIVEAUX_MAX = 5;

export default function ReglesValidation() {
  const { peut } = useSession();
  const gerer = peut('ADMIN.VALIDATION.GERER');
  const [regles, setRegles] = useState<PolitiqueValidation[] | null>(null);
  const [historique, setHistorique] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [creation, setCreation] = useState(false);
  const jourCourant = aujourdhui();

  const charger = useCallback(async () => {
    try {
      setRegles(await appel<PolitiqueValidation[]>(avecParametres('/validation/politiques', { historique: historique ? 1 : undefined })));
    } catch (e) {
      setErreur(message(e));
    }
  }, [historique]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const clore = async (r: PolitiqueValidation) => {
    const quand =
      r.dateDebut > jourCourant
        ? 'Cette règle à venir sera annulée ; la règle qu’elle devait remplacer, s’il y en a une, reprend'
        : r.dateDebut === jourCourant
          ? 'Cette règle s’appliquera jusqu’à ce soir'
          : 'Cette règle cesse de s’appliquer dès aujourd’hui';
    if (!confirm(`${quand} : « ${r.typeOperation.libelle} » à partir de ${montant(r.montantSeuil)}. Continuer ?`)) return;
    setErreur(null);
    try {
      await appel(`/validation/politiques/${r.id}/cloture`, { corps: {} });
      await charger();
    } catch (e) {
      setErreur(message(e));
    }
  };

  const groupes = useMemo(() => {
    const m = new Map<string, PolitiqueValidation[]>();
    for (const r of regles ?? []) m.set(r.typeOperation.code, [...(m.get(r.typeOperation.code) ?? []), r]);
    return [...m.values()];
  }, [regles]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Règles de validation</h1>
          <div className="muted">Nombre de validations exigées par type d’opération et par montant, et rôle du dernier valideur (RGM-003).</div>
        </div>
        <div className="row">
          <button className={`btn ${historique ? 'on-toggle' : ''}`} onClick={() => setHistorique(!historique)} aria-pressed={historique}>
            <History /> {historique ? 'Masquer l’historique' : 'Afficher l’historique'}
          </button>
          {gerer && (
            <button className="btn primary" onClick={() => setCreation(true)}>
              <Plus /> Nouvelle règle
            </button>
          )}
        </div>
      </div>

      <div className="banner info">
        <ShieldCheck />
        <div>
          Sans règle, toute opération suit la double validation : back office puis middle office, par deux utilisateurs distincts (RGM-001, RGM-002).
          Les seuils déclenchant un niveau de plus restent à fixer par BEKO (ARB-08). Une règle ne se modifie pas : on en crée une nouvelle à partir d’une date,
          qui clôt la précédente la veille.
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {historique && regles && !regles.some((r) => r.dateFin && r.dateFin < jourCourant) && (
        <div className="banner info"><History /> Historique affiché : aucune règle n’a encore été close. Les règles closes apparaîtront ici, avec leur période.</div>
      )}

      <div className="card">
        <div className="table-wrap">
          <table className="tbl regles-tbl">
            <thead>
              <tr>
                <th>Type d’opération</th>
                <th className="num">À partir de</th>
                <th>Validations</th>
                <th>Dernier valideur</th>
                <th>Période</th>
                {gerer && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {groupes.map((groupe) =>
                groupe.map((r, i) => {
                  const close = r.dateFin !== null && r.dateFin < jourCourant;
                  const aVenir = r.dateDebut > jourCourant;
                  return (
                    <tr key={r.id} className={`${close ? 'inactif' : ''} ${i === 0 ? 'groupe-debut' : ''}`}>
                      <td>
                        {i === 0 && (
                          <>
                            <div className="cell-title">{r.typeOperation.libelle}</div>
                            <div className="cell-sub mono">{r.typeOperation.code}</div>
                          </>
                        )}
                      </td>
                      <td className="num tnum bold">{montant(r.montantSeuil)}</td>
                      <td>
                        <div className="niveaux" title={`${r.nombreNiveaux} niveau(x) de validation`}>
                          {Array.from({ length: r.nombreNiveaux }, (_, n) => <span key={n} className="niveau" />)}
                          <span className="small">{r.nombreNiveaux} niveau{r.nombreNiveaux > 1 ? 'x' : ''}</span>
                          {r.nombreNiveaux < NIVEAUX_MIN && (
                            <span className="badge b-amber xs" title="En dessous de la double validation : décision particulière (QUESTIONS_OUVERTES_BEKO, Q-34)">
                              Exception
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {r.profilRequis ? (
                          <span className={`role-chip ${teinteRole(r.profilRequis.code)}`} title={r.profilRequis.intitule}>
                            {libelleCourt(r.profilRequis.intitule)}
                          </span>
                        ) : (
                          <span className="faint small">Circuit standard</span>
                        )}
                      </td>
                      <td className="small">
                        <span className="tnum">
                          {r.dateFin ? `du ${jour(r.dateDebut)} au ${jour(r.dateFin)}` : `depuis le ${jour(r.dateDebut)}`}
                        </span>
                        {aVenir && <span className="badge b-blue xs" style={{ marginLeft: 6 }}>À venir</span>}
                        {close && <span className="badge b-grey xs" style={{ marginLeft: 6 }}>Close</span>}
                      </td>
                      {gerer && (
                        <td className="col-actions">
                          {(r.dateFin === null || aVenir) && (
                            <button className="btn sm danger" onClick={() => clore(r)} title={aVenir ? 'Annuler la règle à venir' : 'Clore la règle'}>
                              <XCircle /> <span className="btn-label">{aVenir ? 'Annuler' : 'Clore'}</span>
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                }),
              )}
              {regles && !regles.length && (
                <tr>
                  <td colSpan={gerer ? 6 : 5} className="muted" style={{ textAlign: 'center', padding: 32 }}>
                    Aucune règle : toutes les opérations suivent la double validation standard.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {creation && (
        <CreationRegle
          fermer={() => setCreation(false)}
          fait={async () => {
            setCreation(false);
            await charger();
          }}
        />
      )}
    </div>
  );
}

function CreationRegle({ fermer, fait }: { fermer: () => void; fait: () => void }) {
  const [types, setTypes] = useState<TypeOperation[]>([]);
  const [profils, setProfils] = useState<Profil[]>([]);
  const [type, setType] = useState('');
  const [seuil, setSeuil] = useState('');
  const [niveaux, setNiveaux] = useState(3);
  const [profil, setProfil] = useState('');
  const [debut, setDebut] = useState(aujourdhui());
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    appel<TypeOperation[]>('/validation/types-operation').then(setTypes, (e) => setErreur(message(e)));
    appel<Profil[]>('/profils').then(setProfils, () => setProfils([]));
  }, []);

  const familles = useMemo(() => {
    const m = new Map<string, TypeOperation[]>();
    for (const t of types) m.set(t.famille ?? 'Autres', [...(m.get(t.famille ?? 'Autres') ?? []), t]);
    return [...m.entries()];
  }, [types]);

  const montantSaisi = Number(seuil.replace(/\s/g, '').replace(',', '.'));
  const valide = type && seuil !== '' && Number.isFinite(montantSaisi) && montantSaisi >= 0;
  const typeChoisi = types.find((t) => t.code === type);
  const profilChoisi = profils.find((p) => p.code === profil);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await appel('/validation/politiques', {
        corps: { codeTypeOperation: type, montantSeuil: montantSaisi, nombreNiveaux: niveaux, codeProfilRequis: profil || null, dateDebut: debut },
      });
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
          <h3>Nouvelle règle de validation</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Type d’opération</label>
            <select className="select" value={type} onChange={(e) => setType(e.target.value)} required autoFocus>
              <option value="">Choisir…</option>
              {familles.map(([famille, liste]) => (
                <optgroup key={famille} label={famille}>
                  {liste.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>À partir d’un montant de</label>
              <div className="input-affix">
                <input className="input num" inputMode="decimal" value={seuil} onChange={(e) => setSeuil(e.target.value)} placeholder="0" required />
                <span>FCFA</span>
              </div>
            </div>
            <div className="field">
              <label>Applicable à partir du</label>
              <input className="input" type="date" min={aujourdhui()} value={debut} onChange={(e) => setDebut(e.target.value)} required />
            </div>
          </div>
          <div className="field">
            <label>Nombre de validations</label>
            <div className="seg">
              {Array.from({ length: NIVEAUX_MAX - NIVEAUX_MIN + 1 }, (_, i) => NIVEAUX_MIN + i).map((n) => (
                <button type="button" key={n} className={niveaux === n ? 'on' : ''} onClick={() => setNiveaux(n)}>
                  {n}
                </button>
              ))}
            </div>
            <span className="hint">Au moins deux : back office puis middle office (RGM-002).</span>
          </div>
          <div className="field">
            <label>Rôle du dernier valideur</label>
            <select className="select" value={profil} onChange={(e) => setProfil(e.target.value)}>
              <option value="">Circuit standard</option>
              {profils.map((p) => <option key={p.code} value={p.code}>{p.intitule}</option>)}
            </select>
          </div>
          {valide && typeChoisi && (
            <div className="banner info">
              <ShieldCheck />
              <div>
                À partir du {jour(debut)}, une opération « {typeChoisi.libelle} » de {montant(montantSaisi)} ou plus exigera {niveaux} validations par des
                utilisateurs distincts{profilChoisi ? `, la dernière par un utilisateur du rôle « ${profilChoisi.intitule} »` : ''}.
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" disabled={!valide || envoi}><Plus /> Créer la règle</button>
        </div>
      </form>
    </div>
  );
}
