import { AlertTriangle, Ban, CheckCircle, Eye, FileText, Mail, Pencil, Plus, RefreshCw, RotateCcw, Search, Send, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  annulerEnvoi,
  apercuDestinataires,
  bibliotheque,
  compteursMailing,
  envoisMail,
  ficheMail,
  fichierEdition,
  messageErreur,
  modelesMail,
  modifierModeleMail,
  ONGLETS_MAILING,
  parametresMailing,
  programmerEnvoi,
  relancerEnvoi,
  type ApercuDestinataires,
  type Cible,
  type EnvoiMail,
  type EtatBibliotheque,
  type FicheMail,
  type ModeleMail,
  type OngletMailing,
  type Page,
  type ParametresMailing,
  type TypeEnvoi,
} from '../../api';
import Pagination from '../../components/Pagination';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';
import { Visionneuse } from './Bibliotheque';

type Onglet = OngletMailing | 'MODELES';

const LIBELLES_ONGLET: Record<Onglet, string> = {
  BOITE: 'Boîte d’envoi', ENVOYE: 'Envoyés', NON_ENVOYE: 'Non envoyés', ANNULE: 'Annulés', MODELES: 'Modèles',
};
const LIBELLES_TYPE: Record<TypeEnvoi, string> = { PUBLIC: 'Message public', PRIVE: 'Mail privé', DIFFUSION: 'Diffusion d’état' };
const STATUTS: Record<string, { libelle: string; badge: string }> = {
  EN_ATTENTE: { libelle: 'En attente', badge: 'b-amber' },
  EN_COURS: { libelle: 'En cours', badge: 'b-blue' },
  ENVOYE: { libelle: 'Envoyé', badge: 'b-green' },
  NON_ENVOYE: { libelle: 'Non envoyé', badge: 'b-red' },
  ECHEC: { libelle: 'Échec', badge: 'b-red' },
  ANNULE: { libelle: 'Annulé', badge: 'b-grey' },
};
const Statut = ({ s }: { s: string }) => <span className={`badge ${STATUTS[s]?.badge ?? 'b-grey'}`}>{STATUTS[s]?.libelle ?? s}</span>;

const enTexte = (m: string | null) => (m ?? '').replace(/<br\s*\/?>/gi, '\n');
const valeurCritere = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? jour(v) : v);
/** Un état qui désigne une seule pièce (facture, avis numéroté) ne part que par mail privé. */
const unePiece = (e: EtatBibliotheque) => !e.parametres.some((p) => p.nom === 'NumeroCompte') || e.parametres.some((p) => p.nom === 'Numero');
const planification = (e: Pick<EnvoiMail, 'dateEnvoi' | 'heureEnvoi'>) => (e.dateEnvoi ? `${jour(e.dateEnvoi)}${e.heureEnvoi ? ` à ${e.heureEnvoi}` : ''}` : 'Dès que possible');

// ---------------------------------------------------------------------------------------------------------------

function Composer({ modeles, etats, fermer, programme }: {
  modeles: ModeleMail[];
  etats: EtatBibliotheque[];
  fermer: () => void;
  programme: (texte: string) => void;
}) {
  const { seance } = useSession();
  const dateDefaut = seance?.ouverte?.dateSeance ?? seance?.derniere?.dateSeance ?? '';
  const [modele, setModele] = useState('');
  const [type, setType] = useState<TypeEnvoi>('DIFFUSION');
  const [codeEtat, setCodeEtat] = useState('');
  const [parametres, setParametres] = useState<Record<string, string>>({});
  const [objet, setObjet] = useState('');
  const [message, setMessage] = useState('');
  const [tous, setTous] = useState(false);
  const [gestion, setGestion] = useState<'' | 'MANDAT' | 'LIBRE'>('');
  const [comptes, setComptes] = useState('');
  const [differe, setDiffere] = useState(false);
  const [dateEnvoi, setDateEnvoi] = useState('');
  const [heureEnvoi, setHeureEnvoi] = useState('08:00');
  const [apercu, setApercu] = useState<ApercuDestinataires | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [encours, setEncours] = useState(false);

  const envoyables = useMemo(() => etats.filter((e) => e.envoyable && e.actif && e.disponible), [etats]);
  const etat = envoyables.find((e) => e.code === codeEtat) ?? null;
  const criteres = etat?.parametres.filter((p) => p.nom !== 'NumeroCompte') ?? [];

  const choisirEtat = (code: string) => {
    setCodeEtat(code);
    const e = envoyables.find((x) => x.code === code);
    const debutDuMois = dateDefaut ? `${dateDefaut.slice(0, 8)}01` : '';
    setParametres(Object.fromEntries((e?.parametres ?? []).filter((p) => p.nom !== 'NumeroCompte').map((p) => [
      p.nom, p.type !== 'DATE' ? '' : p.nom === 'DateDebut' ? debutDuMois : dateDefaut,
    ])));
    if (e && unePiece(e)) { setType('PRIVE'); setTous(false); }
  };

  const choisirModele = (code: string) => {
    setModele(code);
    const m = modeles.find((x) => x.code === code);
    if (!m) return;
    setObjet(m.objet ?? '');
    setMessage(enTexte(m.message));
    const e = m.codeEtat ? envoyables.find((x) => x.code === m.codeEtat) : undefined;
    if (e) {
      setType(unePiece(e) ? 'PRIVE' : 'DIFFUSION');
      choisirEtat(e.code);
    } else {
      setType('PUBLIC');
      setCodeEtat('');
      setParametres({});
    }
  };

  const changerType = (t: TypeEnvoi) => {
    setType(t);
    setApercu(null);
    if (t === 'PUBLIC') { setCodeEtat(''); setParametres({}); }
    if (t === 'PRIVE') setTous(false);
    if (t === 'DIFFUSION' && etat && unePiece(etat)) setCodeEtat('');
  };

  const numeros = comptes.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  const cible = (): Cible => (tous ? { tous: true, gestion: gestion || null } : { comptes: numeros });

  const verifier = async () => {
    setErreur(null);
    try {
      setApercu(await apercuDestinataires(cible(), Boolean(codeEtat)));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const soumettre = async (ev: FormEvent) => {
    ev.preventDefault();
    setErreur(null);
    if (differe && !dateEnvoi) return setErreur('Indiquez la date d’envoi.');
    setEncours(true);
    try {
      const r = await programmerEnvoi({
        type, codeEtat: codeEtat || null, parametres: codeEtat ? parametres : {}, objet, message: message.trim() || null, cible: cible(),
        dateEnvoi: differe ? dateEnvoi : null, heureEnvoi: differe ? heureEnvoi : null,
      });
      programme(`Envoi ${r.numero} programmé pour ${nombre(r.destinataires)} destinataire${r.destinataires > 1 ? 's' : ''}`
        + (r.sansAdresse.length ? ` ; ${r.sansAdresse.length} compte(s) sans adresse électronique écarté(s)` : '')
        + (r.autreMode.length ? ` ; ${r.autreMode.length} compte(s) qui ne reçoivent pas leurs avis par courriel écarté(s)` : '') + '.');
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEncours(false);
    }
  };

  const champs = ['{Titulaire}', '{NumeroCompte}', '{Societe}', ...criteres.map((p) => `{${p.nom}}`)];
  const etatsDuType = envoyables.filter((e) => (type === 'PRIVE' ? true : !unePiece(e)));

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={(e) => void soumettre(e)}>
        <div className="modal-head">
          <h3><Send /> Nouvel envoi</h3>
          <div className="muted">Le courriel part à l’heure dite ; chaque compte d’une diffusion reçoit son propre état, archivé dans la bibliothèque.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

          <div className="form-grid">
            <div className="field">
              <label>Modèle</label>
              <select className="input" value={modele} onChange={(e) => choisirModele(e.target.value)}>
                <option value="">— Sans modèle —</option>
                {modeles.filter((m) => m.actif && m.disponible && m.etatActif !== false).map((m) => (
                  <option key={m.code} value={m.code}>{m.libelle}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Type d’envoi *</label>
              <div className="seg">
                {(['DIFFUSION', 'PRIVE', 'PUBLIC'] as const).map((t) => (
                  <button key={t} type="button" className={type === t ? 'on' : ''} onClick={() => changerType(t)}>{LIBELLES_TYPE[t]}</button>
                ))}
              </div>
            </div>
          </div>

          {type !== 'PUBLIC' && (
            <div className="form-grid">
              <div className="field">
                <label>État joint {type === 'DIFFUSION' ? '*' : ''}</label>
                <select className="input" value={codeEtat} onChange={(e) => choisirEtat(e.target.value)} required={type === 'DIFFUSION'}>
                  <option value="">{type === 'PRIVE' ? '— Aucun —' : '— Choisir —'}</option>
                  {etatsDuType.map((e) => <option key={e.code} value={e.code}>{e.nom}</option>)}
                </select>
              </div>
              {criteres.map((p) => (
                <div className="field" key={p.nom}>
                  <label>{p.libelle} *</label>
                  <input
                    className="input"
                    type={p.type === 'DATE' ? 'date' : p.type === 'NOMBRE' ? 'number' : 'text'}
                    value={parametres[p.nom] ?? ''}
                    onChange={(e) => setParametres((v) => ({ ...v, [p.nom]: e.target.value }))}
                    required
                  />
                </div>
              ))}
            </div>
          )}

          <div className="field">
            <label>Objet *</label>
            <input className="input" value={objet} onChange={(e) => setObjet(e.target.value)} maxLength={255} required />
          </div>
          <div className="field">
            <label>Message</label>
            <textarea className="textarea" rows={6} value={message} onChange={(e) => setMessage(e.target.value)} />
            <span className="hint">
              Champs remplacés pour chaque destinataire : {champs.join(' ')}. La formule d’appel et la signature de la société sont ajoutées.
            </span>
          </div>

          <div className="field">
            <label>Destinataires *</label>
            {type !== 'PRIVE' && (
              <div className="seg" style={{ marginBottom: 8 }}>
                <button type="button" className={!tous ? 'on' : ''} onClick={() => { setTous(false); setApercu(null); }}>Comptes désignés</button>
                <button type="button" className={tous ? 'on' : ''} onClick={() => { setTous(true); setApercu(null); }}><Users /> Tous les clients</button>
              </div>
            )}
            {tous ? (
              <select className="input" value={gestion} onChange={(e) => { setGestion(e.target.value as '' | 'MANDAT' | 'LIBRE'); setApercu(null); }}>
                <option value="">Tous les comptes clients opérationnels (hors compte propre)</option>
                <option value="MANDAT">Comptes sous mandat de gestion</option>
                <option value="LIBRE">Comptes en gestion libre</option>
              </select>
            ) : (
              <textarea
                className="textarea mono"
                rows={type === 'PRIVE' ? 1 : 3}
                placeholder={type === 'PRIVE' ? 'N° de compte' : 'N° de comptes, séparés par des virgules ou des retours à la ligne'}
                value={comptes}
                onChange={(e) => { setComptes(e.target.value); setApercu(null); }}
                required
              />
            )}
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button type="button" className="btn sm info" onClick={() => void verifier()} disabled={!tous && !numeros.length}>
                <Search /> Vérifier les destinataires
              </button>
              {apercu && (
                <span className="small">
                  <b>{nombre(apercu.retenus)}</b> destinataire{apercu.retenus > 1 ? 's' : ''}
                  {apercu.sansAdresse.length > 0 && <span className="neg"> · {apercu.sansAdresse.length} sans adresse</span>}
                  {apercu.autreMode.length > 0 && <span className="neg"> · {apercu.autreMode.length} hors courriel</span>}
                  {apercu.inconnus.length > 0 && <span className="neg"> · inconnu(s) : {apercu.inconnus.join(', ')}</span>}
                </span>
              )}
            </div>
            {apercu && apercu.apercu.length > 0 && (
              <div className="mailing-apercu">
                <table className="tbl dense">
                  <thead><tr><th>Compte</th><th>Titulaire</th><th>Adresse</th><th>Copie</th></tr></thead>
                  <tbody>
                    {apercu.apercu.map((d) => (
                      <tr key={d.numero}>
                        <td className="mono small">{d.numero}</td><td className="small">{d.titulaire}</td>
                        <td className="small">{d.email}</td><td className="small muted">{d.copie ?? '—'}</td>
                      </tr>
                    ))}
                    {apercu.sansAdresse.map((d) => (
                      <tr key={d.numero}>
                        <td className="mono small">{d.numero}</td><td className="small">{d.titulaire}</td>
                        <td colSpan={2} className="small neg">Aucune adresse électronique : écarté</td>
                      </tr>
                    ))}
                    {apercu.autreMode.map((d) => (
                      <tr key={d.numero}>
                        <td className="mono small">{d.numero}</td><td className="small">{d.titulaire}</td>
                        <td colSpan={2} className="small neg">Avis reçus par « {d.mode} » : écarté de l’envoi de l’état</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="field">
            <label className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={differe} onChange={(e) => setDiffere(e.target.checked)} /> Programmer à une date et une heure
            </label>
            {differe && (
              <div className="form-grid">
                <input className="input" type="date" value={dateEnvoi} onChange={(e) => setDateEnvoi(e.target.value)} required />
                <input className="input" type="time" value={heureEnvoi} onChange={(e) => setHeureEnvoi(e.target.value)} required />
              </div>
            )}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn danger" onClick={fermer}><X /> Annuler</button>
          <button className="btn primary" disabled={encours}><Send /> {differe ? 'Programmer' : 'Envoyer'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Fiche({ id, fermer, change }: { id: number; fermer: () => void; change: (texte: string) => void }) {
  const { peut } = useSession();
  const [f, setF] = useState<FicheMail | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [motif, setMotif] = useState<string | null>(null);
  const [vue, setVue] = useState<{ titre: string; url: string; nom: string } | null>(null);

  useEffect(() => {
    ficheMail(id).then(setF, (e) => setErreur(messageErreur(e)));
  }, [id]);

  const ouvrirPdf = async (idEdition: number, compte: string | null) => {
    setErreur(null);
    try {
      setVue({ titre: `${f?.etat ?? 'État'} — ${compte ?? ''}`, url: await fichierEdition(idEdition), nom: `${f?.codeEtat?.toLowerCase() ?? 'etat'}-${compte ?? idEdition}.pdf` });
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };
  const fermerPdf = () => {
    if (vue) URL.revokeObjectURL(vue.url);
    setVue(null);
  };

  const annuler = async (ev: FormEvent) => {
    ev.preventDefault();
    setErreur(null);
    try {
      await annulerEnvoi(id, motif ?? '');
      change(`Envoi ${f?.numero} annulé.`);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };
  const relancer = async () => {
    setErreur(null);
    try {
      const r = await relancerEnvoi(id);
      change(`Envoi ${f?.numero} relancé : ${r.relances} destinataire(s) repartent au prochain passage.`);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  const envoyer = peut('MAILING.ENVOYER');
  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3><Mail /> Envoi {f?.numero ?? '…'} {f && <Statut s={f.statut} />}</h3>
          {f && <div className="muted">{LIBELLES_TYPE[f.type]}{f.etat ? ` · ${f.etat}` : ''} · par {f.expediteur ?? '—'} le {dateHeure(f.creeLe)} · envoi {planification(f).toLowerCase()}</div>}
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {f && (
            <>
              <div className="field">
                <label>Objet</label>
                <div className="small">{f.objet}</div>
              </div>
              {f.parametres && Object.keys(f.parametres).length > 0 && (
                <div className="field">
                  <label>Critères de l’état</label>
                  <div className="small">{Object.entries(f.parametres).map(([k, v]) => `${k} : ${valeurCritere(v)}`).join(' · ')}</div>
                </div>
              )}
              {f.message && (
                <div className="field">
                  <label>Message</label>
                  <div className="small mailing-message">{enTexte(f.message)}</div>
                </div>
              )}
              <div className="mailing-apercu">
                <table className="tbl dense">
                  <thead>
                    <tr><th>Compte</th><th>Titulaire</th><th>Adresse</th><th>Statut</th><th className="num">Essais</th><th>Envoyé le</th><th /></tr>
                  </thead>
                  <tbody>
                    {f.destinataires.map((d) => (
                      <tr key={d.id}>
                        <td className="mono small">{d.compte ?? <span className="muted">masqué</span>}</td>
                        <td className="small">{d.titulaire ?? '—'}</td>
                        <td className="small">
                          {d.email ?? '—'}
                          {d.copie && <div className="xs muted">cc {d.copie}</div>}
                        </td>
                        <td>
                          <Statut s={d.statut} />
                          {d.erreur && <div className={`xs ${d.statut === 'ECHEC' ? 'neg' : 'muted'}`} style={{ maxWidth: 320 }}>{d.erreur}</div>}
                        </td>
                        <td className="num small">{d.tentatives}</td>
                        <td className="small">{dateHeure(d.envoyeLe)}</td>
                        <td className="num">
                          {d.idEdition != null && peut('REPORTING.CONSULTER') && (
                            <button type="button" className="btn sm info" onClick={() => void ouvrirPdf(d.idEdition!, d.compte)}><FileText /> PDF</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {motif !== null && (
                <form id="annulation-envoi" className="field" onSubmit={(e) => void annuler(e)}>
                  <label>Motif de l’annulation *</label>
                  <textarea className="textarea" autoFocus value={motif} onChange={(e) => setMotif(e.target.value)} minLength={3} maxLength={500} required />
                </form>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          {f && envoyer && f.statut === 'NON_ENVOYE' && (
            <button type="button" className="btn warning" onClick={() => void relancer()}><RotateCcw /> Relancer les échecs</button>
          )}
          {f && envoyer && f.statut === 'EN_ATTENTE' && (motif === null
            ? <button type="button" className="btn danger" onClick={() => setMotif('')}><Ban /> Annuler l’envoi</button>
            : <button className="btn danger" form="annulation-envoi"><Ban /> Confirmer l’annulation</button>)}
          <button type="button" className="btn close" onClick={fermer}><X /> Fermer</button>
        </div>
      </div>
      {vue && <Visionneuse {...vue} fermer={fermerPdf} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function EditeurModele({ m, fermer, enregistre }: { m: ModeleMail; fermer: () => void; enregistre: () => void }) {
  const [objet, setObjet] = useState(m.objet ?? '');
  const [message, setMessage] = useState(enTexte(m.message));
  const [actif, setActif] = useState(m.actif);
  const [erreur, setErreur] = useState<string | null>(null);

  const soumettre = async (ev: FormEvent) => {
    ev.preventDefault();
    setErreur(null);
    try {
      await modifierModeleMail(m.code, { objet: objet.trim() || null, message: message.trim() || null, actif });
      enregistre();
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={(e) => void soumettre(e)}>
        <div className="modal-head">
          <h3><Pencil /> {m.libelle}</h3>
          <div className="muted">{m.etat ? `Joint l’état « ${m.etat} ».` : 'Message sans état joint.'} La modification est journalisée.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Objet</label>
            <input className="input" value={objet} onChange={(e) => setObjet(e.target.value)} maxLength={255} />
          </div>
          <div className="field">
            <label>Message</label>
            <textarea className="textarea" rows={8} value={message} onChange={(e) => setMessage(e.target.value)} />
            <span className="hint">Champs : {'{Titulaire}'} {'{NumeroCompte}'} {'{Societe}'} et les critères de l’état, par exemple {'{Date}'}.</span>
          </div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={actif} onChange={(e) => setActif(e.target.checked)} /> Modèle proposé à la composition
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn danger" onClick={fermer}><X /> Annuler</button>
          <button className="btn primary"><CheckCircle /> Enregistrer</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export default function Mailing() {
  const { peut } = useSession();
  const [reglage, setReglage] = useState<ParametresMailing | null>(null);
  const [onglet, setOnglet] = useState<Onglet>('BOITE');
  const [compteurs, setCompteurs] = useState<Record<OngletMailing, number> | null>(null);
  const [envois, setEnvois] = useState<Page<EnvoiMail> | null>(null);
  const [page, setPage] = useState(1);
  const [saisie, setSaisie] = useState('');
  const [recherche, setRecherche] = useState('');
  const [modeles, setModeles] = useState<ModeleMail[]>([]);
  const [etats, setEtats] = useState<EtatBibliotheque[]>([]);
  const [composer, setComposer] = useState(false);
  const [fiche, setFiche] = useState<number | null>(null);
  const [edite, setEdite] = useState<ModeleMail | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      const [c, e] = await Promise.all([
        compteursMailing(),
        onglet === 'MODELES' ? Promise.resolve(null) : envoisMail({ onglet, recherche: recherche || undefined, page }),
      ]);
      setCompteurs(c);
      setEnvois(e);
    } catch (err) {
      setErreur(messageErreur(err));
    }
  }, [onglet, recherche, page]);
  useEffect(() => void charger(), [charger]);

  const chargerModeles = useCallback(() => modelesMail().then(setModeles, (e) => setErreur(messageErreur(e))), []);
  useEffect(() => {
    parametresMailing().then(setReglage, () => setReglage(null));
    void chargerModeles();
    if (peut('REPORTING.CONSULTER')) bibliotheque().then((b) => setEtats(b.etats), () => setEtats([]));
  }, [chargerModeles]);

  // La boîte d'envoi suit le passage du serveur, chaque minute.
  useEffect(() => {
    if (onglet !== 'BOITE') return;
    const t = setInterval(() => void charger(), 30_000);
    return () => clearInterval(t);
  }, [onglet, charger]);

  const changerOnglet = (o: Onglet) => {
    setOnglet(o);
    setPage(1);
  };
  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    setRecherche(saisie.trim());
    setPage(1);
  };
  const apres = (texte: string) => {
    setComposer(false);
    setFiche(null);
    setInfo(texte);
    void charger();
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Mailing</h1>
          <div className="muted">
            Messages et états envoyés aux clients par courriel (EXF-270, EXF-271). Le serveur envoie la boîte chaque minute ; un destinataire
            en échec est retenté {reglage?.tentativesMax ?? 3} fois avant de passer dans les non envoyés, d’où l’envoi se relance (RGM-077).
          </div>
        </div>
        {peut('MAILING.ENVOYER') && (
          <button type="button" className="btn primary" onClick={() => { setInfo(null); setComposer(true); }}><Plus /> Nouvel envoi</button>
        )}
      </div>

      {reglage && !reglage.actif && (
        <div className="banner warn"><AlertTriangle /> L’envoi automatique est arrêté sur ce serveur : les courriels restent dans la boîte d’envoi.</div>
      )}
      {reglage?.actif && reglage.transport === 'fichier' && (
        <div className="banner warn"><AlertTriangle /> Serveur d’essai : aucun courriel ne part, ils sont écrits dans un dossier du serveur.</div>
      )}
      {reglage?.actif && reglage.transport === 'smtp' && reglage.redirection && (
        <div className="banner warn"><AlertTriangle /> Serveur d’essai : tous les courriels sont redirigés vers {reglage.redirection}.</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="card">
        <div className="tabs">
          {([...ONGLETS_MAILING, 'MODELES'] as Onglet[]).map((o) => (
            <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => changerOnglet(o)}>
              {LIBELLES_ONGLET[o]}{' '}
              <span className="count">{o === 'MODELES' ? modeles.length : compteurs ? nombre(compteurs[o]) : '…'}</span>
            </button>
          ))}
        </div>

        {onglet === 'MODELES' ? (
          <div className="card-body flush">
            <table className="tbl dense">
              <thead>
                <tr><th>Modèle</th><th>État joint</th><th>Objet</th><th>Modifié</th><th>Actif</th><th /></tr>
              </thead>
              <tbody>
                {modeles.map((m) => (
                  <tr key={m.code}>
                    <td><div className="small bold">{m.libelle}</div><div className="xs muted mono">{m.code}</div></td>
                    <td className="small">
                      {m.etat ?? '—'}
                      {m.codeEtat && !m.disponible && <span className="badge b-grey" style={{ marginLeft: 4 }}>À venir</span>}
                      {m.codeEtat && m.disponible && m.etatActif === false && <span className="badge b-grey" style={{ marginLeft: 4 }}>État désactivé</span>}
                    </td>
                    <td className="small">{m.objet ?? '—'}</td>
                    <td className="small">{m.modifiePar ?? '—'}<div className="xs muted">{dateHeure(m.modifieLe)}</div></td>
                    <td>{m.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}</td>
                    <td className="num">
                      {peut('MAILING.ADMINISTRER') && (
                        <button type="button" className="btn sm warning" onClick={() => setEdite(m)}><Pencil /> Modifier</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="card-head filtres-liste">
              <form className="search grow" onSubmit={rechercher}>
                <Search />
                <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim() && recherche) { setRecherche(''); setPage(1); } }} placeholder="N° d’envoi, objet…" aria-label="Rechercher un envoi" />
              </form>
              <button type="button" className="btn sm ghost" onClick={() => void charger()}><RefreshCw /> Actualiser</button>
            </div>
            <div className="card-body flush">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th>N°</th><th>Type</th><th>Objet</th><th>Envoi</th><th className="num">Destinataires</th>
                    <th className="num">Envoyés</th><th className="num">Échecs</th><th>Statut</th><th>Programmé par</th><th />
                  </tr>
                </thead>
                <tbody>
                  {(envois?.lignes ?? []).map((e) => (
                    <tr key={e.id}>
                      <td className="mono small">{e.numero}</td>
                      <td className="small">{LIBELLES_TYPE[e.type]}{e.etat && <div className="xs muted">{e.etat}</div>}</td>
                      <td className="small">{e.objet}</td>
                      <td className="small">{planification(e)}</td>
                      <td className="num small">{nombre(e.destinataires)}</td>
                      <td className="num small">{nombre(e.envoyes)}</td>
                      <td className={`num small ${e.echecs ? 'neg' : ''}`}>{nombre(e.echecs)}</td>
                      <td><Statut s={e.statut} /></td>
                      <td className="small">{e.expediteur ?? '—'}<div className="xs muted">{dateHeure(e.creeLe)}</div></td>
                      <td className="num"><button type="button" className="btn sm info" onClick={() => { setInfo(null); setFiche(e.id); }}><Eye /> Détail</button></td>
                    </tr>
                  ))}
                  {envois && !envois.lignes.length && (
                    <tr><td colSpan={10} className="small muted">Aucun envoi{recherche ? ' ne correspond à la recherche' : ''}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {envois && <Pagination page={page} suivante={envois.suivante} changer={setPage} />}
          </>
        )}
      </div>

      {composer && <Composer modeles={modeles} etats={etats} fermer={() => setComposer(false)} programme={apres} />}
      {fiche != null && <Fiche id={fiche} fermer={() => setFiche(null)} change={apres} />}
      {edite && (
        <EditeurModele
          m={edite}
          fermer={() => setEdite(null)}
          enregistre={() => { setEdite(null); setInfo(`Modèle « ${edite.libelle} » enregistré.`); void chargerModeles(); }}
        />
      )}
    </div>
  );
}
