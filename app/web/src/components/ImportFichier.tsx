import { AlertTriangle, CheckCircle, FileUp } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { messageErreur, type BilanFichier, type FichierEnvoye, type FormatFichier, type LotFichier, type Page } from '../api';
import { dateHeure, nombre } from '../format';
import Pagination from './Pagination';
/**
 * Import d'un fichier d'échange (formats provisoires FLX-…, Q-58) : description du format attendu, dépôt du fichier,
 * bilan ligne à ligne. Un fichier déjà importé est refusé (ALR-131) ; chaque ligne est acceptée, rejetée ou ignorée
 * comme doublon sans arrêter les suivantes.
 */
export function DialogueImport<B extends BilanFichier>(props: {
  titre: string;
  description: ReactNode;
  format: () => Promise<FormatFichier>;
  /** Contenu de chaque colonne, par clé du format. */
  descriptions: Record<string, string>;
  /** Ligne d'exemple, par clé du format. */
  exemple: Record<string, string>;
  /** Champs propres à l'import (dépositaire, date…), au-dessus du fichier. */
  champs?: ReactNode;
  pret?: boolean;
  importer: (f: FichierEnvoye) => Promise<B>;
  /** Complément du bilan propre à l'import. */
  complement?: (b: B) => ReactNode;
  importe: (b: B) => void;
  fermer: () => void;
}) {
  const [format, setFormat] = useState<FormatFichier | null>(null);
  const [fichier, setFichier] = useState<{ nom: string; contenu: string } | null>(null);
  const [bilan, setBilan] = useState<B | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [survol, setSurvol] = useState(false);
  useEffect(() => { props.format().then(setFormat, (e) => setErreur(messageErreur(e))); }, []);

  const choisir = async (f: File | undefined) => {
    setBilan(null);
    setErreur(null);
    if (!f) return setFichier(null);
    setFichier({ nom: f.name, contenu: await f.text() });
  };

  const envoyer = async () => {
    if (!fichier) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const b = await props.importer({ nomFichier: fichier.nom, contenu: fichier.contenu });
      setBilan(b);
      props.importe(b);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>{props.titre}</h3>
          <div className="muted">{props.description}</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {props.champs}
          <label
            className={`depot-fichier ${survol ? 'survol' : ''} ${fichier ? 'choisi' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => { e.preventDefault(); setSurvol(false); void choisir(e.dataTransfer.files[0]); }}
          >
            <input type="file" accept=".csv,.txt,text/csv" onChange={(e) => void choisir(e.target.files?.[0])} />
            <FileUp />
            {fichier ? (
              <span><strong>{fichier.nom}</strong><span className="small muted"> · {nombre(fichier.contenu.split(/\r?\n/).filter((l) => l.trim()).length)} ligne(s) · cliquer pour changer</span></span>
            ) : (
              <span><strong>Choisir le fichier CSV</strong><span className="small muted"> ou le déposer ici</span></span>
            )}
          </label>

          {bilan && (
            <div className={`banner ${bilan.rejetees ? 'warn' : 'ok'}`}>
              {bilan.rejetees ? <AlertTriangle /> : <CheckCircle />}
              <span>
                Lot {bilan.reference} · {bilan.lignes} ligne(s) : {bilan.acceptees} acceptée(s), {bilan.rejetees} rejetée(s), {bilan.doublons} doublon(s).
              </span>
            </div>
          )}
          {bilan && props.complement?.(bilan)}

          {format && !bilan && (
            <div className="format-fichier">
              <div className="row-between">
                <span className="section-titre" style={{ margin: 0 }}>Format attendu</span>
                <span className="badge b-amber">{format.code} · provisoire</span>
              </div>
              <div className="small muted">
                En attendant la fiche officielle : CSV séparé par « {format.separateur} », {format.entete ? 'avec une ligne d’en-tête' : 'sans en-tête'},
                dates AAAA-MM-JJ, point décimal.
              </div>
              <table className="tbl dense">
                <thead><tr><th>Colonne</th><th>Contenu</th></tr></thead>
                <tbody>
                  {format.colonnes.map((c) => (
                    <tr key={c.cle}>
                      <td className="mono nowrap">{c.nom}{c.obligatoire ? ' *' : ''}</td>
                      <td className="small">{props.descriptions[c.cle] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="small muted">Exemple</div>
              <pre className="exemple-fichier">
                {format.entete ? `${format.colonnes.map((c) => c.nom).join(format.separateur)}\n` : ''}
                {format.colonnes.map((c) => props.exemple[c.cle] ?? '').join(format.separateur)}
              </pre>
            </div>
          )}
          {bilan && bilan.rejets.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 220 }}>
              <table className="tbl dense">
                <thead><tr><th className="num">Ligne</th><th>Sort</th><th>Motif</th></tr></thead>
                <tbody>
                  {bilan.rejets.map((r) => (
                    <tr key={r.ligne}><td className="num">{r.ligne}</td><td>{r.statut === 'DOUBLON' ? 'Doublon' : 'Rejetée'}</td><td className="small">{r.motif}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{fichier ? fichier.nom : 'Choisissez un fichier CSV'}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!fichier || envoi || Boolean(bilan) || props.pret === false} onClick={envoyer}>
            <FileUp /> Importer
          </button>
        </div>
      </div>
    </div>
  );
}

/** Lots importés présentés dans une fenêtre, depuis un écran de saisie. */
export function FenetreLots(props: { titre: string; charger: (page: number) => Promise<Page<LotFichier>>; vide: string; fermer: () => void }) {
  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head"><h3>{props.titre}</h3></div>
        <div className="modal-body"><LotsImportes charger={props.charger} vide={props.vide} /></div>
        <div className="modal-foot"><span className="grow" /><button type="button" className="btn close" onClick={props.fermer}>Fermer</button></div>
      </div>
    </div>
  );
}

/** Lots importés d'un format, avec les lignes écartées et leur motif. */
export function LotsImportes({ charger, vide }: { charger: (page: number) => Promise<Page<LotFichier>>; vide: string }) {
  const [page, setPage] = useState(1);
  const [liste, setListe] = useState<Page<LotFichier> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { charger(page).then(setListe, (e) => setErreur(messageErreur(e))); }, [page]);
  return (
    <div className="card">
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      <div className="table-wrap">
        <table className="tbl dense">
          <thead><tr><th>Lot</th><th>Fichier</th><th>Importé</th><th className="num">Acceptées</th><th className="num">Rejetées</th><th>Lignes écartées</th></tr></thead>
          <tbody>
            {liste?.lignes.map((l) => (
              <tr key={l.id}>
                <td className="mono nowrap">{l.reference}<div><span className={`badge ${l.statut === 'TRAITE' ? 'b-green' : l.statut === 'PARTIEL' ? 'b-amber' : 'b-red'}`}>{l.statut}</span></div></td>
                <td className="small">{l.nomFichier ?? '—'}</td>
                <td className="small nowrap">{dateHeure(l.le)}<div className="xs muted">{l.par}</div></td>
                <td className="num">{nombre(l.acceptees)}</td>
                <td className="num">{nombre(l.rejetees)}</td>
                <td className="xs">
                  {l.details.length === 0 ? '—' : l.details.map((d) => (
                    <div key={d.ligne}>Ligne {d.ligne} · {d.statut === 'DOUBLON' ? 'doublon' : d.statut === 'ANNULEE' ? 'annulée' : 'rejetée'}{d.motif ? ` : ${d.motif}` : ''}</div>
                  ))}
                </td>
              </tr>
            ))}
            {liste && liste.lignes.length === 0 && (
              <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>{vide}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {liste && <Pagination page={page} suivante={liste.suivante} changer={setPage} />}
    </div>
  );
}
