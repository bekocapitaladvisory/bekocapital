import { AlertTriangle, History, Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { creerEmetteur, messageErreur, modifierEmetteur, type Emetteur, type OptionsTitres, type SaisieEmetteur } from '../../api';
import Champs from '../../components/Champs';
import Historique from '../../components/Historique';

export function ListeEmetteurs({
  emetteurs,
  selection,
  choisir,
}: {
  emetteurs: Emetteur[];
  selection: number | null;
  choisir: (id: number) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="tbl dense">
        <thead>
          <tr><th>Code</th><th>Émetteur</th><th>Secteur</th><th className="num">Titres actifs</th><th>État</th></tr>
        </thead>
        <tbody>
          {emetteurs.map((e) => (
            <tr key={e.id} className={`click ${selection === e.id ? 'selected' : ''} ${e.actif ? '' : 'inactif'}`} onClick={() => choisir(e.id)}>
              <td className="mono small bold">{e.code}</td>
              <td>
                <div className="cell-title">{e.raisonSociale}</div>
                {e.sigle && e.sigle !== e.raisonSociale && <div className="xs faint">{e.sigle}</div>}
              </td>
              <td className="small">{e.secteur ?? '—'}</td>
              <td className="num tnum">{e.titresActifs}</td>
              <td>{e.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}</td>
            </tr>
          ))}
          {!emetteurs.length && <tr><td colSpan={5} className="vide-cell muted">Aucun émetteur.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function DetailEmetteur({ e, modifier, peutModifier }: { e: Emetteur; modifier: () => void; peutModifier: boolean }) {
  const [historique, setHistorique] = useState(false);
  return (
    <div className="card-body stack">
      <div className="row-between">
        <div>
          <div className="bold">{e.raisonSociale}</div>
          <div className="small muted mono">{e.code}{e.sigle ? ` · ${e.sigle}` : ''}</div>
        </div>
        {e.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}
      </div>
      <Champs
        champs={[
          ['Secteur d’activité', e.secteur ?? e.secteurActivite],
          ['Forme juridique', e.formeJuridique],
          ['Pays', e.pays],
          ['Représentant', [e.representant, e.fonctionRepresentant].filter(Boolean).join(' — ')],
          ['Adresse', e.adresse],
          ['Téléphones', e.telephones],
          ['Courriel', e.email],
          ['Site web', e.siteWeb],
          ['Titres', `${e.titres} dont ${e.titresActifs} actifs`],
        ]}
      />
      <div className="row">
        {peutModifier && <button className="btn sm warning" onClick={modifier}><Pencil /> Modifier</button>}
        <button className={`btn sm ${historique ? 'on-toggle' : 'info'}`} onClick={() => setHistorique(!historique)}><History /> Historique</button>
      </div>
      {historique && <Historique chemin={`/emetteurs/${e.id}/historique`} />}
    </div>
  );
}

const VIDE: Record<keyof SaisieEmetteur, string> = {
  code: '', raisonSociale: '', sigle: '', formeJuridique: '', secteurActivite: '', representant: '',
  fonctionRepresentant: '', adresse: '', telephones: '', email: '', siteWeb: '', idPays: '',
};

export function FormulaireEmetteur({
  emetteur,
  options,
  fermer,
  fait,
}: {
  emetteur: Emetteur | null;
  options: OptionsTitres;
  fermer: () => void;
  fait: (e: Emetteur) => void;
}) {
  const [v, setV] = useState<Record<keyof SaisieEmetteur, string>>(
    emetteur ? (Object.fromEntries(Object.keys(VIDE).map((k) => [k, String(emetteur[k as keyof Emetteur] ?? '')])) as typeof VIDE) : VIDE,
  );
  const [actif, setActif] = useState(emetteur?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof SaisieEmetteur) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const garderActif = <T extends { code: string; actif: boolean }>(o: T[], actuel: string) => o.filter((x) => x.actif || x.code === actuel);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const saisie = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() || null])) as unknown as SaisieEmetteur;
    saisie.idPays = v.idPays ? Number(v.idPays) : null;
    try {
      fait(emetteur ? await modifierEmetteur(emetteur.id, { ...saisie, actif }) : await creerEmetteur(saisie));
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const texte = (k: keyof SaisieEmetteur, libelle: string, requis = false, classe = '') => (
    <div className={`field ${classe}`}>
      <label>{libelle}{requis && <span className="neg"> *</span>}</label>
      <input className={`input ${k === 'code' ? 'mono' : ''}`} value={v[k]} onChange={maj(k)} required={requis} />
    </div>
  );

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{emetteur ? `Modifier l’émetteur ${emetteur.code}` : 'Nouvel émetteur'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <fieldset className="bloc-formulaire">
            <legend>Identification</legend>
            <div className="form-grid trois">
              {texte('code', 'Code', true)}
              {texte('raisonSociale', 'Nom', true)}
              {texte('sigle', 'Sigle')}
              <div className="field">
                <label>Secteur d’activité<span className="neg"> *</span></label>
                <select className="input" value={v.secteurActivite} onChange={maj('secteurActivite')} required>
                  <option value="">—</option>
                  {garderActif(options.secteurs, v.secteurActivite).map((s) => <option key={s.code} value={s.code}>{s.libelle}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Forme juridique</label>
                <select className="input" value={v.formeJuridique} onChange={maj('formeJuridique')}>
                  <option value="">—</option>
                  {garderActif(options.formesJuridiques, v.formeJuridique).map((s) => <option key={s.code} value={s.code}>{s.libelle}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Pays</label>
                <select className="input" value={v.idPays} onChange={maj('idPays')}>
                  <option value="">—</option>
                  {options.pays.map((p) => <option key={p.id} value={p.id}>{p.libelle}</option>)}
                </select>
              </div>
            </div>
          </fieldset>
          <fieldset className="bloc-formulaire">
            <legend>Représentant et coordonnées</legend>
            <div className="form-grid trois">
              {texte('representant', 'Représentant')}
              {texte('fonctionRepresentant', 'Fonction')}
              {texte('telephones', 'Téléphones')}
              {texte('email', 'Courriel')}
              {texte('siteWeb', 'Site web')}
              {texte('adresse', 'Adresse')}
            </div>
          </fieldset>
          {emetteur && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Émetteur actif</span>
                <span className="small muted" style={{ display: 'block' }}>Un émetteur inactif n’est plus proposé à la création d’un titre ; ses titres restent.</span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{emetteur ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}