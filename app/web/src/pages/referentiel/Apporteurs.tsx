import { AlertTriangle, Handshake, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  creerApporteur,
  listerApporteurs,
  messageErreur,
  modifierApporteur,
  optionsApporteurs,
  type Apporteur,
  type OptionsApporteurs,
} from '../../api';
import { useSession } from '../../session';

export default function Apporteurs() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.SOCIETES.GERER');
  const [apporteurs, setApporteurs] = useState<Apporteur[] | null>(null);
  const [options, setOptions] = useState<OptionsApporteurs | null>(null);
  const [edition, setEdition] = useState<Apporteur | 'nouveau' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      const [a, o] = await Promise.all([listerApporteurs(), optionsApporteurs()]);
      setApporteurs(a);
      setOptions(o);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Apporteurs d’affaires</h1>
          <div className="muted">
            Personnes qui apportent des clients à la société de bourse. L’apporteur se choisit sur le compte titre (EXD-004) ;
            un apporteur désactivé reste sur les comptes qu’il a apportés.
          </div>
        </div>
        {gerer && (
          <div className="row">
            <button className="btn primary" onClick={() => setEdition('nouveau')} disabled={!options}>
              <Plus /> Nouvel apporteur
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card">
        {apporteurs && !apporteurs.length ? (
          <div className="vide">
            <Handshake />
            <div className="bold">Aucun apporteur d’affaires</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Société</th>
                  <th>Groupe de clients</th>
                  <th>Téléphones</th>
                  <th>Courriel</th>
                  <th className="num">Comptes apportés</th>
                  <th>État</th>
                  {gerer && <th className="col-actions" />}
                </tr>
              </thead>
              <tbody>
                {apporteurs?.map((a) => (
                  <tr key={a.id} className={a.actif ? '' : 'inactif'}>
                    <td className="cell-title">{[a.nom, a.prenom].filter(Boolean).join(' ')}</td>
                    <td className="small">{a.societe ?? '—'}</td>
                    <td className="small">{a.groupe ?? '—'}</td>
                    <td className="small">{a.telephones ?? '—'}</td>
                    <td className="small muted">{a.email ?? '—'}</td>
                    <td className="num tnum">{a.comptes}</td>
                    <td>{a.actif ? <span className="badge b-green"><span className="dot" />Actif</span> : <span className="badge b-grey"><span className="dot" />Inactif</span>}</td>
                    {gerer && (
                      <td className="col-actions">
                        <button className="btn sm warning" onClick={() => setEdition(a)} disabled={!options}>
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

      {edition && options && (
        <EditionApporteur
          apporteur={edition === 'nouveau' ? null : edition}
          options={options}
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

function EditionApporteur({
  apporteur,
  options,
  fermer,
  fait,
}: {
  apporteur: Apporteur | null;
  options: OptionsApporteurs;
  fermer: () => void;
  fait: () => void;
}) {
  const [v, setV] = useState({
    nom: apporteur?.nom ?? '',
    prenom: apporteur?.prenom ?? '',
    idSociete: apporteur?.idSociete?.toString() ?? '',
    idGroupeClient: apporteur?.idGroupeClient?.toString() ?? '',
    telephones: apporteur?.telephones ?? '',
    email: apporteur?.email ?? '',
    adresse: apporteur?.adresse ?? '',
  });
  const [actif, setActif] = useState(apporteur?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      nom: v.nom.trim(),
      prenom: v.prenom.trim() || null,
      idSociete: v.idSociete ? Number(v.idSociete) : null,
      idGroupeClient: v.idGroupeClient ? Number(v.idGroupeClient) : null,
      telephones: v.telephones.trim() || null,
      email: v.email.trim() || null,
      adresse: v.adresse.trim() || null,
    };
    try {
      if (apporteur) await modifierApporteur(apporteur.id, { ...corps, actif });
      else await creerApporteur(corps);
      fait();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{apporteur ? `Modifier ${[apporteur.nom, apporteur.prenom].filter(Boolean).join(' ')}` : 'Nouvel apporteur d’affaires'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Nom<span className="neg"> *</span></label>
              <input className="input" value={v.nom} onChange={maj('nom')} required maxLength={255} autoFocus={!apporteur} />
            </div>
            <div className="field">
              <label>Prénom</label>
              <input className="input" value={v.prenom} onChange={maj('prenom')} maxLength={255} />
            </div>
            <div className="field">
              <label>Société</label>
              <select className="select" value={v.idSociete} onChange={maj('idSociete')}>
                <option value="">—</option>
                {options.societes.filter((s) => s.actif || String(s.id) === v.idSociete).map((s) => (
                  <option key={s.id} value={s.id}>{s.libelle}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Groupe de clients</label>
              <select className="select" value={v.idGroupeClient} onChange={maj('idGroupeClient')}>
                <option value="">—</option>
                {options.groupes.map((g) => <option key={g.id} value={g.id}>{g.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Téléphones</label>
              <input className="input" value={v.telephones} onChange={maj('telephones')} maxLength={128} placeholder="Mobile / fixe" />
            </div>
            <div className="field">
              <label>Courriel</label>
              <input className="input" type="email" value={v.email} onChange={maj('email')} maxLength={255} />
            </div>
          </div>
          <div className="field">
            <label>Adresse</label>
            <textarea className="textarea" value={v.adresse} onChange={maj('adresse')} maxLength={512} />
          </div>
          {apporteur && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Apporteur actif</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Un apporteur inactif n’est plus proposé à l’ouverture d’un compte ; il reste sur les comptes existants.
                </span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{apporteur ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
