import { AlertTriangle, Download, Eye, FileText, Paperclip, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  corrigerDocument, deposerDocument, documents as lireDocuments, messageErreur, retirerDocument, telechargerDocument, typesDocument, urlApercu,
  type DocumentJoint, type EntiteDocument, type TypesDocument,
} from '../api';
import { dateHeure, jour } from '../format';
import { useSession } from '../session';

const APERCU = ['application/pdf', 'image/jpeg', 'image/png'];

export const taille = (octets: number | null) =>
  octets == null ? '—' : octets < 1024 ? `${octets} o` : octets < 1_048_576 ? `${Math.round(octets / 1024)} Ko` : `${(octets / 1_048_576).toFixed(1).replace('.', ',')} Mo`;

/** Ligne de document : type, fichier, validité, dépôt ; actions d'aperçu, de téléchargement et de retrait. */
export function LigneDocument({ d, retirer, corriger, erreur, rattachement }: {
  d: DocumentJoint; retirer: ((d: DocumentJoint) => void) | null; corriger?: ((d: DocumentJoint) => void) | null;
  erreur: (e: string) => void; rattachement?: boolean;
}) {
  const retire = Boolean(d.retireLe);
  return (
    <tr className={retire ? 'muted' : undefined}>
      <td>
        <div className="cell-title">
          {d.typeDocument ?? 'Document'} {d.idPrecedent && !retire && <span className="badge b-blue">corrigée</span>}
        </div>
        <div className="cell-sub">
          {d.nom ?? '—'} · {taille(d.taille)}
          {d.reference && ` · réf. ${d.reference}`}
        </div>
        {d.observations && <div className="cell-sub">{d.observations}</div>}
        {retire && <div className="cell-sub neg">Retiré le {dateHeure(d.retireLe)} par {d.retirePar ?? '—'} : {d.motifRetrait}</div>}
      </td>
      {rattachement && <td className="small mono">{d.rattachement ?? (d.typeEntite === 'TIERS' ? 'Personne' : 'Client')}</td>}
      <td className="small tnum">
        {d.dateFinValidite ? <span className={d.expire && !retire ? 'neg bold' : ''}>{jour(d.dateFinValidite)}</span> : '—'}
        {d.expire && !retire && <div className="cell-sub neg">expirée</div>}
      </td>
      <td className="small">
        {d.atlantis ? 'Reprise Atlantis' : <>{d.deposePar ?? '—'}<div className="cell-sub">{dateHeure(d.deposeLe)}</div></>}
      </td>
      <td className="num">
        <div className="row actions">
          {d.typeMime && APERCU.includes(d.typeMime) && (
            <a className="btn info sm icone" href={urlApercu(d.id)} target="_blank" rel="noopener noreferrer" title="Aperçu"><Eye /></a>
          )}
          <button type="button" className="btn info sm icone" title="Télécharger"
            onClick={() => telechargerDocument(d.id, d.nom).catch((e) => erreur(messageErreur(e)))}>
            <Download />
          </button>
          {corriger && !retire && (
            <button type="button" className="btn warning sm icone" title="Corriger" onClick={() => corriger(d)}><Pencil /></button>
          )}
          {retirer && !retire && (
            <button type="button" className="btn danger sm icone" title="Retirer" onClick={() => retirer(d)}><Trash2 /></button>
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Pièces jointes d'un élément (EXF-230, EXF-231) : liste, dépôt, aperçu, téléchargement, retrait motivé.
 * Masqué sans le droit de consulter les pièces.
 */
export default function Documents({ typeEntite, idEntite, typePersonne, titre = 'Pièces jointes', change, carte = true, joindre = true }: {
  typeEntite: EntiteDocument;
  idEntite: number;
  /** Propose d'abord les types de pièce de cette personne. */
  typePersonne?: 'PP' | 'PM' | null;
  titre?: string;
  /** Appelé après un dépôt ou un retrait (dossier à recontrôler). */
  change?: () => void;
  carte?: boolean;
  /** Faux : les pièces se consultent, se corrigent et se retirent, mais aucune ne s'ajoute ici. */
  joindre?: boolean;
}) {
  const { peut, moi } = useSession();
  const voit = peut('DOCUMENT.PIECES.CONSULTER');
  const [liste, setListe] = useState<DocumentJoint[] | null>(null);
  const [retires, setRetires] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [depot, setDepot] = useState(false);
  const [retrait, setRetrait] = useState<DocumentJoint | null>(null);
  const [correction, setCorrection] = useState<DocumentJoint | null>(null);

  const charger = useCallback(() => {
    if (!voit) return;
    lireDocuments(typeEntite, idEntite).then(setListe, (e) => setErreur(messageErreur(e)));
  }, [voit, typeEntite, idEntite]);

  useEffect(() => {
    setListe(null);
    setErreur(null);
    charger();
  }, [charger]);

  if (!voit) return null;
  const actifs = liste?.filter((d) => !d.retireLe) ?? [];
  const nbRetires = (liste?.length ?? 0) - actifs.length;
  const visibles = retires ? liste ?? [] : actifs;
  const apres = () => {
    charger();
    change?.();
  };

  const contenu = (
    <>
      {erreur && <div className="banner danger small" style={{ margin: carte ? 12 : 0 }}><AlertTriangle /> {erreur}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Pièce</th><th className="tnum">Validité</th><th>Déposée par</th><th /></tr></thead>
          <tbody>
            {visibles.map((d) => (
              <LigneDocument key={d.id} d={d} erreur={setErreur} retirer={peut('DOCUMENT.PIECES.RETIRER') ? setRetrait : null}
                corriger={peut('DOCUMENT.PIECES.DEPOSER') && (peut('DOCUMENT.PIECES.RETIRER') || d.loginDeposePar === moi?.login) ? setCorrection : null} />
            ))}
            {liste && !visibles.length && <tr><td colSpan={4} className="vide-cell muted">Aucune pièce jointe.</td></tr>}
          </tbody>
        </table>
      </div>
      {nbRetires > 0 && (
        <button type="button" className={`btn sm ${retires ? 'on-toggle' : 'info'}`} style={{ margin: 8 }} onClick={() => setRetires(!retires)}>
          {retires ? 'Masquer les pièces retirées' : `Afficher les pièces retirées (${nbRetires})`}
        </button>
      )}
      {depot && (
        <FormulaireDepot typeEntite={typeEntite} idEntite={idEntite} typePersonne={typePersonne ?? null}
          fermer={() => setDepot(false)} fait={() => { setDepot(false); apres(); }} />
      )}
      {retrait && <FormulaireRetrait d={retrait} fermer={() => setRetrait(null)} fait={() => { setRetrait(null); apres(); }} />}
      {correction && (
        <FormulaireCorrection d={correction} typePersonne={typePersonne ?? null}
          fermer={() => setCorrection(null)} fait={() => { setCorrection(null); apres(); }} />
      )}
    </>
  );
  const ajouter = joindre && peut('DOCUMENT.PIECES.DEPOSER') && (
    <button type="button" className="btn sm" onClick={() => setDepot(true)}><Plus /> Joindre une pièce</button>
  );

  if (!carte) {
    return (
      <div className="stack" style={{ gap: 8 }}>
        <div className="row-between">
          <div className="section-titre"><Paperclip className="icone-inline" /> {titre} <span className="badge b-grey">{actifs.length}</span></div>
          {ajouter}
        </div>
        {contenu}
      </div>
    );
  }
  return (
    <div className="card liquid">
      <div className="card-head gradient row-between">
        <h3><Paperclip className="icone-inline" /> {titre} <span className="badge b-grey">{actifs.length}</span></h3>
        {ajouter}
      </div>
      {contenu}
    </div>
  );
}

function FormulaireDepot(props: {
  typeEntite: EntiteDocument; idEntite: number; typePersonne: 'PP' | 'PM' | null; fermer: () => void; fait: () => void;
}) {
  const [types, setTypes] = useState<TypesDocument | null>(null);
  const [fichier, setFichier] = useState<File | null>(null);
  const [idType, setIdType] = useState('');
  const [dateDocument, setDateDocument] = useState('');
  const [finValidite, setFinValidite] = useState('');
  const [reference, setReference] = useState('');
  const [observations, setObservations] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    typesDocument().then(setTypes, (e) => setErreur(messageErreur(e)));
  }, []);

  const proposes = (types?.types ?? []).filter((t) => !props.typePersonne || !t.typePersonne || t.typePersonne === props.typePersonne);
  const tropGros = Boolean(fichier && types && fichier.size > types.tailleMax);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    if (!fichier) return setErreur('Choisissez le fichier.');
    if (!idType) return setErreur('Choisissez le type de pièce.');
    setEnvoi(true);
    setErreur(null);
    try {
      await deposerDocument({
        typeEntite: props.typeEntite, idEntite: props.idEntite, idTypeDocument: Number(idType),
        dateDocument: dateDocument || undefined, dateFinValidite: finValidite || undefined,
        referencePiece: reference.trim() || undefined, observations: observations.trim() || undefined,
      }, fichier);
      props.fait();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3><FileText className="icone-inline" /> Joindre une pièce</h3>
          {types && (
            <div className="small muted">
              Formats {types.extensions.map((x) => x.toUpperCase()).join(', ')} · {Math.round(types.tailleMax / 1_048_576)} Mo au plus.
              Une pièce déposée ne se modifie pas : elle se retire, avec un motif.
            </div>
          )}
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Type de pièce</label>
            <select className="input" value={idType} onChange={(e) => setIdType(e.target.value)} required>
              <option value="">Choisir…</option>
              {proposes.map((t) => <option key={t.id} value={t.id}>{t.libelle}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Fichier</label>
            <input className="input" type="file" required accept={types?.extensions.map((x) => `.${x}`).join(',')}
              onChange={(e) => setFichier(e.target.files?.[0] ?? null)} />
            {fichier && <span className={`hint ${tropGros ? 'neg' : ''}`}>{fichier.name} · {taille(fichier.size)}{tropGros ? ' : trop volumineux' : ''}</span>}
          </div>
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <div className="field grow">
              <label>Date de la pièce</label>
              <input className="input" type="date" value={dateDocument} onChange={(e) => setDateDocument(e.target.value)} />
            </div>
            <div className="field grow">
              <label>Fin de validité</label>
              <input className="input" type="date" value={finValidite} min={dateDocument || undefined} onChange={(e) => setFinValidite(e.target.value)} />
              <span className="hint">Une pièce exigée expirée rend le dossier incomplet.</span>
            </div>
          </div>
          <div className="field">
            <label>Référence</label>
            <input className="input" maxLength={128} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="N° de la pièce, du courrier…" />
          </div>
          <div className="field">
            <label>Observation</label>
            <textarea className="input" rows={2} maxLength={2000} value={observations} onChange={(e) => setObservations(e.target.value)} />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button className="btn primary" disabled={envoi || tropGros}><Paperclip /> Joindre</button>
        </div>
      </form>
    </div>
  );
}

function FormulaireRetrait({ d, fermer, fait }: { d: DocumentJoint; fermer: () => void; fait: () => void }) {
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const motive = motif.trim().length >= 10;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      await retirerDocument(d.id, motif.trim());
      fait();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>Retirer la pièce</h3>
          <div className="small muted">
            {d.typeDocument ?? 'Document'} · {d.nom}. Le fichier reste conservé et la pièce visible parmi les pièces retirées ; elle ne compte plus au dossier.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Motif du retrait</label>
            <textarea className="input" rows={3} maxLength={500} value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="10 caractères au moins" />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={fermer}>Fermer</button>
          <button className="btn danger" disabled={envoi || !motive}><Trash2 /> Retirer</button>
        </div>
      </form>
    </div>
  );
}

/** Corriger une pièce : nouvelle version (même fichier ou nouveau), la précédente est retirée avec le motif (EXF-231). */
function FormulaireCorrection({ d, typePersonne, fermer, fait }: {
  d: DocumentJoint; typePersonne: 'PP' | 'PM' | null; fermer: () => void; fait: () => void;
}) {
  const [types, setTypes] = useState<TypesDocument | null>(null);
  const [idType, setIdType] = useState(d.idTypeDocument ? String(d.idTypeDocument) : '');
  const [fichier, setFichier] = useState<File | null>(null);
  const [dateDocument, setDateDocument] = useState(d.dateDocument ?? '');
  const [finValidite, setFinValidite] = useState(d.dateFinValidite ?? '');
  const [reference, setReference] = useState(d.reference ?? '');
  const [observations, setObservations] = useState(d.observations ?? '');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    typesDocument().then(setTypes, (e) => setErreur(messageErreur(e)));
  }, []);

  const proposes = (types?.types ?? []).filter((t) => !typePersonne || !t.typePersonne || t.typePersonne === typePersonne || t.id === d.idTypeDocument);
  const tropGros = Boolean(fichier && types && fichier.size > types.tailleMax);
  const motive = motif.trim().length >= 10;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      await corrigerDocument(d.id, {
        idTypeDocument: idType ? Number(idType) : undefined, dateDocument: dateDocument || undefined, dateFinValidite: finValidite || undefined,
        referencePiece: reference.trim() || undefined, observations: observations.trim() || undefined, motif: motif.trim(),
      }, fichier);
      fait();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3><Pencil className="icone-inline" /> Corriger la pièce</h3>
          <div className="small muted">
            {d.typeDocument ?? 'Document'} · {d.nom}. Une nouvelle version remplace celle-ci, qui reste conservée parmi les pièces retirées avec votre motif.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Type de pièce</label>
            <select className="input" value={idType} onChange={(e) => setIdType(e.target.value)}>
              <option value="">Non précisé</option>
              {proposes.map((t) => <option key={t.id} value={t.id}>{t.libelle}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Nouveau fichier</label>
            <input className="input" type="file" accept={types?.extensions.map((x) => `.${x}`).join(',')}
              onChange={(e) => setFichier(e.target.files?.[0] ?? null)} />
            <span className={`hint ${tropGros ? 'neg' : ''}`}>
              {fichier ? `${fichier.name} · ${taille(fichier.size)}${tropGros ? ' : trop volumineux' : ''}` : `Sans nouveau fichier, ${d.nom ?? 'le fichier actuel'} est gardé : seules les informations changent.`}
            </span>
          </div>
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <div className="field grow">
              <label>Date de la pièce</label>
              <input className="input" type="date" value={dateDocument} onChange={(e) => setDateDocument(e.target.value)} />
            </div>
            <div className="field grow">
              <label>Fin de validité</label>
              <input className="input" type="date" value={finValidite} min={dateDocument || undefined} onChange={(e) => setFinValidite(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Référence</label>
            <input className="input" maxLength={128} value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div className="field">
            <label>Observation</label>
            <textarea className="input" rows={2} maxLength={2000} value={observations} onChange={(e) => setObservations(e.target.value)} />
          </div>
          <div className="field">
            <label>Ce qui est corrigé</label>
            <textarea className="input" rows={2} maxLength={400} value={motif} onChange={(e) => setMotif(e.target.value)}
              placeholder="Par exemple : mauvais scan, date d’expiration mal saisie (10 caractères au moins)" />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={fermer}>Fermer</button>
          <button className="btn primary" disabled={envoi || !motive || tropGros}><Pencil /> Enregistrer la correction</button>
        </div>
      </form>
    </div>
  );
}
