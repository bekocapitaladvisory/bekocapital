import { AlertTriangle, Building2, Check, History, Pencil, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  creerSociete,
  listerSocietes,
  messageErreur,
  modifierSociete,
  optionsSocietes,
  type OptionsSocietes,
  type SaisieSociete,
  type Societe,
} from '../../api';
import Champs from '../../components/Champs';
import Historique from '../../components/Historique';
import { jour } from '../../format';
import { useSession } from '../../session';

const TEINTE_ROLE: Record<string, string> = {
  EMETTEUR: 'b-gold', BANQUE: 'b-blue', BTCC: 'b-blue', DEPOSITAIRE: 'b-navy',
  SGI: 'b-violet', SGO: 'b-violet', SGP: 'b-violet', SICAV: 'b-violet', CI: 'b-green', APPAFF: 'b-green',
};

function Roles({ roles, options }: { roles: string[]; options: OptionsSocietes | null }) {
  const libelle = (r: string) => options?.roles.find((o) => o.code === r)?.libelle ?? r;
  return (
    <div className="roles-societe">
      {roles.map((r) => <span key={r} className={`badge ${TEINTE_ROLE[r] ?? 'b-grey'}`}>{libelle(r)}</span>)}
    </div>
  );
}

export default function Societes() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.SOCIETES.GERER');
  const [options, setOptions] = useState<OptionsSocietes | null>(null);
  const [role, setRole] = useState<string>('');
  const [saisie, setSaisie] = useState('');
  const [recherche, setRecherche] = useState('');
  const [societes, setSocietes] = useState<Societe[] | null>(null);
  const [selection, setSelection] = useState<number | null>(null);
  const [edition, setEdition] = useState<Societe | 'nouvelle' | null>(null);
  const [historique, setHistorique] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      const [s, o] = await Promise.all([listerSocietes({ role: role || undefined, recherche: recherche || undefined }), optionsSocietes()]);
      setSocietes(s);
      setOptions(o);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [role, recherche]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const choisie = societes?.find((s) => s.id === selection) ?? null;
  const total = societes?.length ?? 0;
  const rolesUtilises = options?.roles.filter((r) => r.societes > 0 || r.actif) ?? [];

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Sociétés</h1>
          <div className="muted">
            Contreparties de la société de bourse : banques, teneurs de compte, dépositaires, émetteurs, sociétés de gestion,
            correspondants (EXD-022). Elles alimentent la source, la destination, le conservateur et la banque des opérations.
          </div>
        </div>
        {gerer && (
          <div className="row">
            <button className="btn primary" onClick={() => setEdition('nouvelle')} disabled={!options}>
              <Plus /> Nouvelle société
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card liquid">
        <div className="card-head gradient">
          <div className="tabs inline onglets-defilants">
            <button className={`tab ${role === '' ? 'on' : ''}`} onClick={() => setRole('')}>Toutes</button>
            {rolesUtilises.map((r) => (
              <button key={r.code} className={`tab ${role === r.code ? 'on' : ''}`} onClick={() => setRole(r.code)}>
                {r.libelle} <span className="count">{r.societes}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="card-body row-between filtres-instruments">
          <span className="small muted">{societes ? `${total} société${total > 1 ? 's' : ''}` : 'Chargement…'}</span>
          <form className="search" onSubmit={(e) => { e.preventDefault(); setRecherche(saisie.trim()); }}>
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) setRecherche(''); }} placeholder="Code, raison sociale, sigle, code banque…" />
          </form>
        </div>
      </div>

      <div className="instruments-grille">
        <div className="card">
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Code</th><th>Société</th><th>Types</th><th>Représentant</th><th>Téléphones</th><th>Code banque</th><th>État</th></tr>
              </thead>
              <tbody>
                {societes?.map((s) => (
                  <tr
                    key={s.id}
                    className={`click ${selection === s.id ? 'selected' : ''} ${s.actif ? '' : 'inactif'}`}
                    onClick={() => { setSelection(s.id); setHistorique(false); }}
                  >
                    <td className="mono small bold">{s.code}</td>
                    <td>
                      <div className="cell-title">{s.raisonSociale}</div>
                      {s.sigle && s.sigle !== s.raisonSociale && <div className="xs faint">{s.sigle}</div>}
                    </td>
                    <td><Roles roles={s.roles} options={options} /></td>
                    <td className="small">{s.representant ?? '—'}</td>
                    <td className="small">{s.telephones ?? '—'}</td>
                    <td className="mono small">{s.codeBanque ?? '—'}</td>
                    <td>{s.actif ? <span className="badge b-green">Active</span> : <span className="badge b-grey">Inactive</span>}</td>
                  </tr>
                ))}
                {societes && !societes.length && <tr><td colSpan={7} className="vide-cell muted">Aucune société.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          {choisie ? (
            <div className="card-body stack">
              <div className="row-between">
                <div>
                  <div className="bold">{choisie.raisonSociale}</div>
                  <div className="small muted mono">{choisie.code}{choisie.sigle ? ` · ${choisie.sigle}` : ''}</div>
                </div>
                {choisie.actif ? <span className="badge b-green">Active</span> : <span className="badge b-grey">Inactive</span>}
              </div>
              <Roles roles={choisie.roles} options={options} />
              <Champs
                champs={[
                  ['Code banque', choisie.codeBanque],
                  ['Secteur d’activité', choisie.secteur ?? choisie.secteurActivite],
                  ['Forme juridique', options?.formesJuridiques.find((f) => f.code === choisie.formeJuridique)?.libelle ?? choisie.formeJuridique],
                  ['Pays', choisie.pays],
                  ['Représentant', [choisie.representant, choisie.fonctionRepresentant].filter(Boolean).join(' — ')],
                  ['Agrément', [choisie.numeroAgrement, choisie.dateAgrement && `du ${jour(choisie.dateAgrement)}`].filter(Boolean).join(' ')],
                  ['Adresse', choisie.adresse],
                  ['Téléphones', choisie.telephones],
                  ['Courriel', choisie.email],
                  ['Site web', choisie.siteWeb],
                  ['Apporteurs d’affaires', choisie.apporteurs || null],
                ]}
              />
              <div className="row">
                {gerer && <button className="btn sm warning" onClick={() => setEdition(choisie)} disabled={!options}><Pencil /> Modifier</button>}
                <button className={`btn sm ${historique ? 'on-toggle' : 'info'}`} onClick={() => setHistorique(!historique)}><History /> Historique</button>
              </div>
              {historique && <Historique chemin={`/societes/${choisie.id}/historique`} />}
            </div>
          ) : (
            <div className="vide">
              <Building2 />
              <div className="muted small">Choisissez une société pour voir sa fiche.</div>
            </div>
          )}
        </div>
      </div>

      {edition && options && (
        <FormulaireSociete
          societe={edition === 'nouvelle' ? null : edition}
          options={options}
          fermer={() => setEdition(null)}
          fait={async (s) => {
            setEdition(null);
            setSelection(s.id);
            await charger();
          }}
        />
      )}
    </div>
  );
}

type Champ = Exclude<keyof SaisieSociete, 'roles' | 'idPays'> | 'idPays';

const VIDE: Record<Champ, string> = {
  code: '', raisonSociale: '', sigle: '', codeBanque: '', formeJuridique: '', secteurActivite: '', representant: '',
  fonctionRepresentant: '', adresse: '', telephones: '', email: '', siteWeb: '', idPays: '', numeroAgrement: '', dateAgrement: '',
};

function FormulaireSociete({
  societe,
  options,
  fermer,
  fait,
}: {
  societe: Societe | null;
  options: OptionsSocietes;
  fermer: () => void;
  fait: (s: Societe) => void;
}) {
  const [v, setV] = useState<Record<Champ, string>>(
    societe ? (Object.fromEntries(Object.keys(VIDE).map((k) => [k, String(societe[k as Champ] ?? '')])) as typeof VIDE) : VIDE,
  );
  const [roles, setRoles] = useState<string[]>(societe?.roles ?? []);
  const [actif, setActif] = useState(societe?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: Champ) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const garderActif = <T extends { code: string; actif: boolean }>(o: T[], actuel: string) => o.filter((x) => x.actif || x.code === actuel);
  const basculer = (r: string) => setRoles(roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r]);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    if (!roles.length) {
      setErreur('Indiquez au moins un type de société.');
      return;
    }
    const saisie = {
      ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() || null])),
      idPays: v.idPays ? Number(v.idPays) : null,
      roles,
    } as unknown as SaisieSociete;
    try {
      fait(societe ? await modifierSociete(societe.id, { ...saisie, actif }) : await creerSociete(saisie));
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const texte = (k: Champ, libelle: string, requis = false, type = 'text') => (
    <div className="field">
      <label>{libelle}{requis && <span className="neg"> *</span>}</label>
      <input className={`input ${k === 'code' || k === 'codeBanque' ? 'mono' : ''}`} type={type} value={v[k]} onChange={maj(k)} required={requis} />
    </div>
  );

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{societe ? `Modifier la société ${societe.code}` : 'Nouvelle société'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <fieldset className="bloc-formulaire">
            <legend>Types de société<span className="neg"> *</span></legend>
            <div className="choix-roles">
              {options.roles.filter((r) => r.actif || roles.includes(r.code)).map((r) => (
                <button
                  key={r.code}
                  type="button"
                  className={`choix-role ${roles.includes(r.code) ? 'on' : ''}`}
                  onClick={() => basculer(r.code)}
                  aria-pressed={roles.includes(r.code)}
                >
                  {roles.includes(r.code) && <Check />} {r.libelle}
                </button>
              ))}
            </div>
            <span className="hint small muted">
              Un rôle ne peut pas être retiré tant que des titres, des comptes ou des OPCVM en dépendent.
            </span>
          </fieldset>
          <fieldset className="bloc-formulaire">
            <legend>Identification</legend>
            <div className="form-grid trois">
              {texte('code', 'Code', true)}
              {texte('raisonSociale', 'Raison sociale', true)}
              {texte('sigle', 'Sigle')}
              {texte('codeBanque', 'Code banque')}
              <div className="field">
                <label>Secteur d’activité</label>
                <select className="input" value={v.secteurActivite} onChange={maj('secteurActivite')}>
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
              {texte('numeroAgrement', 'Numéro d’agrément')}
              {texte('dateAgrement', 'Date d’agrément', false, 'date')}
            </div>
          </fieldset>
          <fieldset className="bloc-formulaire">
            <legend>Représentant et coordonnées</legend>
            <div className="form-grid trois">
              {texte('representant', 'Représentant')}
              {texte('fonctionRepresentant', 'Fonction')}
              {texte('telephones', 'Téléphones')}
              {texte('email', 'Courriel', false, 'email')}
              {texte('siteWeb', 'Site web')}
              {texte('adresse', 'Adresse')}
            </div>
          </fieldset>
          {societe && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Société active</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Une société inactive n’est plus proposée dans les listes de saisie ; ses titres, comptes et opérations restent.
                </span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{societe ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
