import { AlertTriangle, Bell, Building2, CheckCircle2, ExternalLink, FileCheck2, Landmark, Pencil, Plus, Save, ShieldCheck, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  affecterCompteBanque,
  ajouterExigenceDocument,
  changerExigenceDocument,
  creerPersonne,
  exigencesDocument,
  listerBanquesTresorerie,
  listerPersonnel,
  lireIdentification,
  messageErreur as message,
  modifierIdentification,
  modifierPersonne,
  optionsSdb,
  type BanqueTresorerie,
  type ExigencesDocument,
  type Identification,
  type OptionsSdb,
  type Personne,
} from '../../api';
import { jour } from '../../format';
import { useSession } from '../../session';
import BaremesSdb from './BaremesSdb';

const ONGLETS = [
  { id: 'identification', libelle: 'Identification' },
  { id: 'baremes', libelle: 'Barèmes et groupes' },
  { id: 'banques', libelle: 'Banques' },
  { id: 'personnel', libelle: 'Personnel' },
  { id: 'pieces', libelle: 'Pièces exigées' },
] as const;
type Onglet = (typeof ONGLETS)[number]['id'];

/** Onglets d'Atlantis déjà couverts par d'autres écrans (EXF-290). */
const AILLEURS = [
  { vers: '/administration/agences', libelle: 'Agences', icone: Building2, droit: 'ADMIN.REFERENTIELS.CONSULTER' },
  { vers: '/administration/validation', libelle: 'Règles SDB', icone: ShieldCheck, droit: 'ADMIN.VALIDATION.CONSULTER' },
  { vers: '/administration/alertes', libelle: 'Configuration des alertes', icone: Bell, droit: 'ADMIN.ALERTES.CONSULTER' },
];

export default function ParametresSdb() {
  const { peut } = useSession();
  const [parametres, setParametres] = useSearchParams();
  const onglet = (ONGLETS.find((o) => o.id === parametres.get('onglet'))?.id ?? 'identification') as Onglet;
  const [options, setOptions] = useState<OptionsSdb | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    optionsSdb().then(setOptions, (e) => setErreur(message(e)));
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Paramètres SDB</h1>
          <div className="muted">
            Identité de la société de bourse, barèmes tarifaires, banques et leur compte de trésorerie, personnel (EXF-290), pièces exigées à
            l’ouverture d’un compte (RGM-025). Agences,
            règles et alertes ont leurs propres écrans.
          </div>
        </div>
        <div className="row liens-ailleurs">
          {AILLEURS.filter((a) => peut(a.droit)).map((a) => (
            <Link key={a.vers} to={a.vers} className="btn sm violet">
              <a.icone /> {a.libelle} <ExternalLink className="faint" />
            </Link>
          ))}
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="tabs inline onglets-defilants">
        {ONGLETS.map((o) => (
          <button key={o.id} className={`tab ${o.id === onglet ? 'on' : ''}`} onClick={() => setParametres({ onglet: o.id }, { replace: true })}>
            {o.libelle}
          </button>
        ))}
      </div>

      {options && onglet === 'identification' && <OngletIdentification options={options} gerer={peut('REFERENTIEL.PARAMETRES.GERER')} />}
      {options && onglet === 'baremes' && (
        <BaremesSdb options={options} gererGroupes={peut('REFERENTIEL.PARAMETRES.GERER')} tarifer={peut('REFERENTIEL.BAREMES.GERER')} />
      )}
      {options && onglet === 'banques' && <OngletBanques options={options} gerer={peut('COMPTA.BANQUES.GERER')} />}
      {options && onglet === 'personnel' && <OngletPersonnel options={options} gerer={peut('REFERENTIEL.PARAMETRES.GERER')} />}
      {onglet === 'pieces' && <OngletPieces gerer={peut('REFERENTIEL.PARAMETRES.GERER')} />}
    </div>
  );
}

const CHAMPS_IDENTIFICATION: { cle: keyof Identification; libelle: string; requis?: boolean; type?: string; large?: boolean }[] = [
  { cle: 'raisonSociale', libelle: 'Raison sociale', requis: true, large: true },
  { cle: 'codeDepositaire', libelle: 'Code dépositaire', requis: true },
  { cle: 'codeSociete', libelle: 'Code société' },
  { cle: 'numeroAgrement', libelle: 'Numéro d’agrément', requis: true },
  { cle: 'dateAgrement', libelle: 'Date d’agrément', requis: true, type: 'date' },
  { cle: 'rccm', libelle: 'Registre du commerce' },
  { cle: 'capitalSocial', libelle: 'Capital social (XAF)', type: 'number' },
  { cle: 'adresse', libelle: 'Adresse géographique', requis: true, large: true },
  { cle: 'adressePostale', libelle: 'Adresse postale', requis: true },
  { cle: 'ville', libelle: 'Ville' },
  { cle: 'telephones', libelle: 'Téléphones' },
  { cle: 'email', libelle: 'Courriel', type: 'email' },
  { cle: 'siteWeb', libelle: 'Site web' },
];

function OngletIdentification({ options, gerer }: { options: OptionsSdb; gerer: boolean }) {
  const [ident, setIdent] = useState<Identification | null>(null);
  const [champs, setChamps] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState(false);

  const charger = useCallback(async () => {
    try {
      const i = await lireIdentification();
      setIdent(i);
      setChamps(Object.fromEntries(Object.entries(i).map(([k, v]) => [k, v == null ? '' : String(v)])));
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  const modifie = ident && Object.entries(champs).some(([k, v]) => v !== ((ident as unknown as Record<string, unknown>)[k] ?? '').toString());
  const maj = (k: string) => (e: { target: { value: string } }) => {
    setSucces(false);
    setChamps({ ...champs, [k]: e.target.value });
  };

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const v = (k: string) => champs[k]?.trim() || null;
    try {
      await modifierIdentification({
        raisonSociale: v('raisonSociale')!, formeJuridique: v('formeJuridique'), numeroAgrement: v('numeroAgrement'),
        dateAgrement: v('dateAgrement'), codeDepositaire: v('codeDepositaire'), codeSociete: v('codeSociete'), rccm: v('rccm'),
        capitalSocial: v('capitalSocial') == null ? null : Number(v('capitalSocial')), adresse: v('adresse'),
        adressePostale: v('adressePostale'), ville: v('ville'), telephones: v('telephones'), email: v('email'), siteWeb: v('siteWeb'),
        idMarche: Number(champs.idMarche),
      });
      setSucces(true);
      await charger();
    } catch (err) {
      setErreur(message(err));
    }
  };

  if (!ident) return erreur ? <div className="banner danger"><AlertTriangle /> {erreur}</div> : null;

  return (
    <form className="card" onSubmit={enregistrer}>
      <div className="card-head gradient">
        <div>
          <h3>{ident.raisonSociale}</h3>
          <div className="small muted">Repris dans les éditions, les avis et les déclarations (EXD-018).</div>
        </div>
        {gerer && (
          <button className="btn primary sm" disabled={!modifie}>
            <Save /> Enregistrer
          </button>
        )}
      </div>
      <div className="stack" style={{ padding: 18 }}>
        {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        {succes && <div className="banner ok"><CheckCircle2 /> Identification enregistrée.</div>}
        <div className="form-grid trois">
          {CHAMPS_IDENTIFICATION.map((c) => (
            <div key={c.cle} className="field" style={c.large ? { gridColumn: 'span 2' } : undefined}>
              <label>{c.libelle}{c.requis && ' *'}</label>
              <input
                className="input"
                type={c.type ?? 'text'}
                value={champs[c.cle] ?? ''}
                onChange={maj(c.cle)}
                required={c.requis}
                disabled={!gerer}
                min={c.type === 'number' ? 0 : undefined}
              />
            </div>
          ))}
          <div className="field">
            <label>Forme juridique</label>
            <select className="select" value={champs.formeJuridique ?? ''} onChange={maj('formeJuridique')} disabled={!gerer}>
              <option value="">—</option>
              {options.formesJuridiques.map((f) => <option key={f.code} value={f.code}>{f.libelle}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Marché boursier *</label>
            <select className="select" value={champs.idMarche ?? ''} onChange={maj('idMarche')} required disabled={!gerer}>
              <option value="">—</option>
              {options.marches.map((m) => <option key={m.id} value={m.id}>{m.libelle}{m.actif ? '' : ' (inactif)'}</option>)}
            </select>
            <span className="hint small muted">Son calendrier s’ajoute à celui de la société pour les jours de séance.</span>
          </div>
          <div className="field">
            <label>Devise système</label>
            <input className="input" value={`${ident.deviseSysteme} — ${ident.libelleDevise}`} disabled />
            <span className="hint small muted">Fixée à l’installation : toute la comptabilité en dépend.</span>
          </div>
        </div>
      </div>
    </form>
  );
}

function OngletBanques({ options, gerer }: { options: OptionsSdb; gerer: boolean }) {
  const [banques, setBanques] = useState<BanqueTresorerie[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<BanqueTresorerie | null>(null);

  const charger = useCallback(async () => {
    try {
      setBanques(await listerBanquesTresorerie());
    } catch (e) {
      setErreur(message(e));
    }
  }, []);
  useEffect(() => {
    void charger();
  }, [charger]);

  const sansCompte = banques?.filter((b) => b.actif && !b.compteGeneral).length ?? 0;

  return (
    <div className="card">
      <div className="card-head gradient">
        <div>
          <h3>Banques et comptes de trésorerie</h3>
          <div className="small muted">
            Le back office choisit la banque d’un chèque ou d’un virement dans la liste des sociétés ; son compte de trésorerie porte la
            ligne de banque de l’écriture. La comptabilité tient cette correspondance.
          </div>
        </div>
      </div>
      {erreur && <div className="banner danger" style={{ margin: 16 }}><AlertTriangle /> {erreur}</div>}
      {sansCompte > 0 && (
        <div className="banner warn" style={{ margin: 16 }}>
          <AlertTriangle /> {sansCompte} banque{sansCompte > 1 ? 's n’ont' : ' n’a'} pas de compte de trésorerie : le back office ne peut pas
          la choisir pour un chèque ou un virement.
        </div>
      )}
      {banques && !banques.length ? (
        <div className="vide">
          <Landmark />
          <div className="bold">Aucune banque</div>
          <div className="muted small">Les banques se déclarent dans Sociétés, avec le rôle Banque.</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Banque</th>
                <th>Compte de trésorerie</th>
                <th>Depuis</th>
                {gerer && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {banques?.map((b) => (
                <tr key={b.id} className={b.actif ? '' : 'inactif'}>
                  <td><span className="bold">{b.libelle}</span> <span className="small muted mono">{b.sigle ?? b.code}</span></td>
                  <td className="small">
                    {b.compteGeneral ? <><span className="mono">{b.compteGeneral}</span> {b.libelleCompte}</> : <span className="faint">Non relié</span>}
                  </td>
                  <td className="small">{b.depuis ? jour(b.depuis) : '—'}</td>
                  {gerer && (
                    <td className="col-actions">
                      <button className="btn sm warning" onClick={() => setEdition(b)}><Pencil /> {b.compteGeneral ? 'Modifier' : 'Relier'}</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edition && (
        <EditionBanque
          banque={edition}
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

function EditionBanque({ banque, options, fermer, fait }: { banque: BanqueTresorerie; options: OptionsSdb; fermer: () => void; fait: () => void }) {
  const [idCompte, setIdCompte] = useState(banque.idCompteGeneral?.toString() ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  // Seuls les comptes de détail (8 chiffres) reçoivent des écritures ; les comptes de regroupement ne sont pas proposés.
  const comptes = options.comptesGeneraux.filter((g) => g.numero.length >= 8);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      await affecterCompteBanque(banque.id, Number(idCompte));
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>{banque.libelle}</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Compte de trésorerie *</label>
            <select className="select" value={idCompte} onChange={(e) => setIdCompte(e.target.value)} required autoFocus>
              <option value="">—</option>
              {comptes.map((g) => <option key={g.id} value={g.id}>{g.numero} — {g.libelle}</option>)}
            </select>
            <span className="hint small muted">
              Il s’applique aux opérations de la séance ouverte et des suivantes ; les écritures déjà passées gardent leur compte.
            </span>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" disabled={!idCompte || idCompte === banque.idCompteGeneral?.toString()}><Save /> Enregistrer</button>
        </div>
      </form>
    </div>
  );
}

function OngletPersonnel({ options, gerer }: { options: OptionsSdb; gerer: boolean }) {
  const [personnel, setPersonnel] = useState<Personne[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<Personne | 'nouvelle' | null>(null);
  const [inactifs, setInactifs] = useState(false);

  const charger = useCallback(async () => {
    try {
      setPersonnel(await listerPersonnel());
    } catch (e) {
      setErreur(message(e));
    }
  }, []);
  useEffect(() => {
    void charger();
  }, [charger]);

  const nbInactifs = personnel?.filter((p) => !p.actif).length ?? 0;
  const visibles = personnel?.filter((p) => inactifs || p.actif);

  return (
    <div className="card">
      <div className="card-head gradient">
        <div>
          <h3>Personnel de la société</h3>
          <div className="small muted">
            Signataires et contacts cités dans les éditions. Le lien avec un utilisateur rattache la personne à son compte d’accès (EXF-301).
          </div>
        </div>
        <div className="row">
          {nbInactifs > 0 && (
            <label className="row small" style={{ gap: 8 }}>
              <button type="button" className={`switch ${inactifs ? 'on' : ''}`} onClick={() => setInactifs(!inactifs)} aria-pressed={inactifs} />
              {nbInactifs} parti{nbInactifs > 1 ? 's' : ''}
            </label>
          )}
          {gerer && <button className="btn primary sm" onClick={() => setEdition('nouvelle')}><Plus /> Ajouter</button>}
        </div>
      </div>
      {erreur && <div className="banner danger" style={{ margin: 16 }}><AlertTriangle /> {erreur}</div>}
      {visibles && !visibles.length ? (
        <div className="vide"><Users /><div className="bold">Aucune personne</div></div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Fonction</th>
                <th>Utilisateur lié</th>
                <th>État</th>
                {gerer && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {visibles?.map((p) => (
                <tr key={p.id} className={p.actif ? '' : 'inactif'}>
                  <td className="cell-title"><span className="bold">{p.nom}</span> {p.prenom}</td>
                  <td className="small">{p.fonction ?? '—'}</td>
                  <td className="mono small">{p.login ?? <span className="faint">—</span>}</td>
                  <td>{p.actif ? <span className="badge b-green"><span className="dot" />En poste</span> : <span className="badge b-grey"><span className="dot" />Parti</span>}</td>
                  {gerer && (
                    <td className="col-actions">
                      <button className="btn sm warning" onClick={() => setEdition(p)}><Pencil /> Modifier</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edition && (
        <EditionPersonne
          personne={edition === 'nouvelle' ? null : edition}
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

function EditionPersonne({ personne, options, fermer, fait }: { personne: Personne | null; options: OptionsSdb; fermer: () => void; fait: () => void }) {
  const [p, setP] = useState({
    nom: personne?.nom ?? '',
    prenom: personne?.prenom ?? '',
    fonction: personne?.fonction ?? '',
    idUtilisateur: personne?.idUtilisateur?.toString() ?? '',
  });
  const [actif, setActif] = useState(personne?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof p) => (e: { target: { value: string } }) => setP({ ...p, [k]: e.target.value });

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      nom: p.nom.trim(), prenom: p.prenom.trim() || null, fonction: p.fonction.trim() || null,
      idUtilisateur: p.idUtilisateur ? Number(p.idUtilisateur) : null,
    };
    try {
      if (personne) await modifierPersonne(personne.id, { ...corps, actif });
      else await creerPersonne(corps);
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>{personne ? `${personne.nom} ${personne.prenom ?? ''}` : 'Nouvelle personne'}</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Nom *</label>
              <input className="input" value={p.nom} onChange={maj('nom')} required maxLength={128} autoFocus />
            </div>
            <div className="field">
              <label>Prénom</label>
              <input className="input" value={p.prenom} onChange={maj('prenom')} maxLength={128} />
            </div>
          </div>
          <div className="field">
            <label>Fonction</label>
            <input className="input" value={p.fonction} onChange={maj('fonction')} maxLength={128} />
          </div>
          <div className="field">
            <label>Utilisateur lié</label>
            <select className="select" value={p.idUtilisateur} onChange={maj('idUtilisateur')}>
              <option value="">Aucun</option>
              {options.utilisateurs.map((u) => <option key={u.id} value={u.id}>{u.nom || u.login} ({u.login})</option>)}
            </select>
          </div>
          {personne && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">En poste</span>
                <span className="small muted" style={{ display: 'block' }}>Une personne partie n’est plus proposée comme signataire ; les éditions passées la gardent.</span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{personne ? 'Enregistrer' : <><Plus /> Ajouter</>}</button>
        </div>
      </form>
    </div>
  );
}

const PERSONNES = { PP: 'Personnes physiques', PM: 'Personnes morales' };

/** Pièces exigées (RGM-025) : une pièce obligatoire absente ou expirée rend le dossier incomplet et bloque l'ouverture du compte. */
function OngletPieces({ gerer }: { gerer: boolean }) {
  const [donnees, setDonnees] = useState<ExigencesDocument | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ajout, setAjout] = useState({ idTypeDocument: '', typePersonne: '', typeCompte: '' });
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(async () => {
    try {
      setDonnees(await exigencesDocument());
    } catch (e) {
      setErreur(message(e));
    }
  }, []);
  useEffect(() => {
    void charger();
  }, [charger]);

  const agir = async (action: () => Promise<unknown>) => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      await charger();
    } catch (e) {
      setErreur(message(e));
    } finally {
      setOccupe(false);
    }
  };

  const ajouter = (e: FormEvent) => {
    e.preventDefault();
    void agir(async () => {
      await ajouterExigenceDocument({
        idTypeDocument: Number(ajout.idTypeDocument),
        typePersonne: (ajout.typePersonne || null) as 'PP' | 'PM' | null,
        typeCompte: ajout.typeCompte || null,
      });
      setAjout({ idTypeDocument: '', typePersonne: '', typeCompte: '' });
    });
  };
  const libelleCompte = (code: string | null) => (code ? donnees?.typesCompte.find((t) => t.code === code)?.libelle ?? code : 'Tous');

  return (
    <div className="card">
      <div className="card-head gradient">
        <div>
          <h3>Pièces exigées à l’ouverture</h3>
          <div className="small muted">
            Une pièce obligatoire absente ou expirée rend le dossier incomplet : la demande d’ouverture ne part pas en validation et la
            fiche client le signale. Les types de pièce se gèrent dans les tables de référence.
          </div>
        </div>
      </div>
      {erreur && <div className="banner danger" style={{ margin: 16 }}><AlertTriangle /> {erreur}</div>}
      {donnees && !donnees.exigences.length ? (
        <div className="vide"><FileCheck2 /><div className="bold">Aucune pièce exigée</div></div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Pièce</th><th>Personnes</th><th>Type de compte</th><th>Exigence</th>{gerer && <th className="col-actions" />}</tr></thead>
            <tbody>
              {donnees?.exigences.map((x) => (
                <tr key={x.id} className={x.obligatoire && x.typeActif ? '' : 'inactif'}>
                  <td className="cell-title">{x.typeDocument}{!x.typeActif && <span className="badge b-grey" style={{ marginLeft: 6 }}>type désactivé</span>}</td>
                  <td className="small">{x.typePersonne ? PERSONNES[x.typePersonne] : 'Toutes'}</td>
                  <td className="small">{libelleCompte(x.typeCompte)}</td>
                  <td>{x.obligatoire ? <span className="badge b-green"><span className="dot" />Obligatoire</span> : <span className="badge b-grey"><span className="dot" />Levée</span>}</td>
                  {gerer && (
                    <td className="col-actions">
                      <button className={`btn sm ${x.obligatoire ? 'danger' : 'success'}`} disabled={occupe} onClick={() => agir(() => changerExigenceDocument(x.id, !x.obligatoire))}>
                        {x.obligatoire ? 'Lever' : 'Rendre obligatoire'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {gerer && donnees && (
        <form className="card-body row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }} onSubmit={ajouter}>
          <div className="field grow">
            <label>Pièce</label>
            <select className="select" required value={ajout.idTypeDocument} onChange={(e) => setAjout({ ...ajout, idTypeDocument: e.target.value })}>
              <option value="">Choisir…</option>
              {donnees.types.map((t) => <option key={t.id} value={t.id}>{t.libelle}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Personnes</label>
            <select className="select" value={ajout.typePersonne} onChange={(e) => setAjout({ ...ajout, typePersonne: e.target.value })}>
              <option value="">Toutes</option>
              <option value="PP">{PERSONNES.PP}</option>
              <option value="PM">{PERSONNES.PM}</option>
            </select>
          </div>
          <div className="field">
            <label>Type de compte</label>
            <select className="select" value={ajout.typeCompte} onChange={(e) => setAjout({ ...ajout, typeCompte: e.target.value })}>
              <option value="">Tous</option>
              {donnees.typesCompte.map((t) => <option key={t.code} value={t.code}>{t.libelle}</option>)}
            </select>
          </div>
          <button className="btn primary" disabled={occupe}><Plus /> Exiger cette pièce</button>
        </form>
      )}
    </div>
  );
}
