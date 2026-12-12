import { AlertTriangle, Globe2, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { creerMarche, listerMarches, messageErreur as message, modifierMarche, optionsMarche, type Marche, type OptionsMarche } from '../../api';
import { useSession } from '../../session';

export default function Marches() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.MARCHES.GERER');
  const [marches, setMarches] = useState<Marche[] | null>(null);
  const [options, setOptions] = useState<OptionsMarche | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<Marche | 'nouveau' | null>(null);

  const charger = useCallback(async () => {
    try {
      const [m, o] = await Promise.all([listerMarches(), optionsMarche()]);
      setMarches(m);
      setOptions(o);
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
          <h1>Marchés boursiers</h1>
          <div className="muted">
            Marchés sur lesquels les instruments financiers sont admis. Un marché se crée ici, sans développement (EXF-296) ;
            un marché désactivé garde ses titres mais n’en accepte plus de nouveaux.
          </div>
        </div>
        {gerer && (
          <div className="row">
            <button className="btn primary" onClick={() => setEdition('nouveau')} disabled={!options}>
              <Plus /> Nouveau marché
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card">
        {marches && !marches.length ? (
          <div className="vide">
            <Globe2 />
            <div className="bold">Aucun marché</div>
            <div className="muted small">Déclarez au moins un marché pour pouvoir créer des instruments financiers.</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Libellé</th>
                  <th>Zone</th>
                  <th>Devise</th>
                  <th>Calendrier</th>
                  <th className="num">Titres actifs</th>
                  <th className="num">Titres</th>
                  <th>État</th>
                  {gerer && <th className="col-actions" />}
                </tr>
              </thead>
              <tbody>
                {marches?.map((m) => (
                  <tr key={m.id} className={m.actif ? '' : 'inactif'}>
                    <td className="mono bold">{m.code}</td>
                    <td className="cell-title">{m.libelle}</td>
                    <td className="small muted">{m.zone ?? '—'}</td>
                    <td className="mono">{m.codeDevise}</td>
                    <td className="small">{m.calendrier ?? <span className="faint">Calendrier de la société</span>}</td>
                    <td className="num tnum">{m.titresActifs}</td>
                    <td className="num tnum muted">{m.titres}</td>
                    <td>
                      {m.actif ? <span className="badge b-green"><span className="dot" />Actif</span> : <span className="badge b-grey"><span className="dot" />Inactif</span>}
                    </td>
                    {gerer && (
                      <td className="col-actions">
                        <button className="btn sm warning" onClick={() => setEdition(m)} disabled={!options}>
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
        <EditionMarche
          marche={edition === 'nouveau' ? null : edition}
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

function EditionMarche({ marche, options, fermer, fait }: { marche: Marche | null; options: OptionsMarche; fermer: () => void; fait: () => void }) {
  const [champs, setChamps] = useState({
    code: marche?.code ?? '',
    libelle: marche?.libelle ?? '',
    zone: marche?.zone ?? '',
    codeDevise: marche?.codeDevise ?? options.devises[0]?.code ?? 'XAF',
    idCalendrier: marche?.idCalendrier?.toString() ?? '',
  });
  const [actif, setActif] = useState(marche?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof champs) => (e: { target: { value: string } }) => setChamps({ ...champs, [k]: e.target.value });
  const devises = options.devises.some((d) => d.code === champs.codeDevise)
    ? options.devises
    : [{ code: champs.codeDevise, libelle: 'devise désactivée' }, ...options.devises];

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      code: champs.code.trim().toUpperCase(),
      libelle: champs.libelle.trim(),
      zone: champs.zone.trim() || null,
      codeDevise: champs.codeDevise,
      idCalendrier: champs.idCalendrier ? Number(champs.idCalendrier) : null,
    };
    try {
      if (marche) await modifierMarche(marche.id, { ...corps, actif });
      else await creerMarche(corps);
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{marche ? `Modifier le marché ${marche.code}` : 'Nouveau marché boursier'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '140px 1fr' }}>
            <div className="field">
              <label>Code</label>
              <input className="input mono" value={champs.code} onChange={maj('code')} required maxLength={32} autoFocus={!marche} placeholder="BVMAC" />
            </div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={champs.libelle} onChange={maj('libelle')} required maxLength={255} placeholder="Marché Financier - BVMAC" />
            </div>
          </div>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Zone</label>
              <input className="input" value={champs.zone} onChange={maj('zone')} maxLength={64} placeholder="CEMAC" />
            </div>
            <div className="field">
              <label>Devise de cotation</label>
              <select className="select" value={champs.codeDevise} onChange={maj('codeDevise')} required>
                {devises.map((d) => (
                  <option key={d.code} value={d.code}>{d.code} — {d.libelle}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label>Calendrier de jours ouvrés</label>
            <select className="select" value={champs.idCalendrier} onChange={maj('idCalendrier')}>
              <option value="">Calendrier de la société</option>
              {options.calendriers.map((c) => (
                <option key={c.id} value={c.id}>{c.libelle}</option>
              ))}
            </select>
            <span className="hint small muted">Sert aux contrôles de dates des opérations sur ce marché (EXF-295).</span>
          </div>
          {marche && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Marché actif</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Un marché inactif n’est plus proposé à la création d’un instrument ; ses titres existants restent inchangés.
                </span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
          {marche && marche.actif && !actif && marche.titresActifs > 0 && (
            <div className="banner warn">
              <AlertTriangle /> {marche.titresActifs} titre{marche.titresActifs > 1 ? 's actifs restent' : ' actif reste'} rattaché{marche.titresActifs > 1 ? 's' : ''} à ce marché.
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{marche ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
