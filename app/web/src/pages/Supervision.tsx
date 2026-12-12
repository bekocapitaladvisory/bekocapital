import { AlertTriangle, ChevronLeft, ChevronRight, FileInput, GitBranch, Layers, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  appel,
  avecParametres,
  messageErreur as message,
  type DetailImport,
  type ExecutionTraitement,
  type FluxPlanifie,
  type LotImport,
  type Page,
} from '../api';
import { dateHeure, jour } from '../format';

type Onglet = 'imports' | 'traitements' | 'flux';

export default function Supervision() {
  const [onglet, setOnglet] = useState<Onglet>('imports');
  const [page, setPage] = useState(1);
  const [imports, setImports] = useState<Page<LotImport> | null>(null);
  const [traitements, setTraitements] = useState<Page<ExecutionTraitement> | null>(null);
  const [flux, setFlux] = useState<FluxPlanifie[]>([]);
  const [statuts, setStatuts] = useState<string[]>([]);
  const [filtreStatut, setFiltreStatut] = useState('');
  const [detail, setDetail] = useState<DetailImport | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<string[]>('/supervision/imports/statuts').then(setStatuts, () => undefined);
  }, []);

  const charger = useCallback(async () => {
    setErreur(null);
    try {
      if (onglet === 'imports') {
        setImports(
          await appel(avecParametres('/supervision/imports', { page, statut: filtreStatut || undefined })),
        );
      } else if (onglet === 'traitements') {
        setTraitements(await appel(avecParametres('/supervision/traitements', { page })));
      } else {
        setFlux(await appel<FluxPlanifie[]>('/supervision/flux'));
      }
    } catch (e) {
      setErreur(message(e));
    }
  }, [onglet, page, filtreStatut]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const ouvrirDetail = async (id: number) => {
    try {
      setDetail(await appel<DetailImport>(`/supervision/imports/${id}`));
    } catch (e) {
      setErreur(message(e));
    }
  };

  const kpis = [
    { label: 'Lots importés', valeur: imports ? `${imports.lignes.length}${imports.suivante ? '+' : ''}` : '—', icone: FileInput },
    { label: 'Traitements journalisés', valeur: traitements ? String(traitements.lignes.length) : '—', icone: Layers },
    { label: 'Flux référencés', valeur: flux.length ? String(flux.length) : '—', icone: GitBranch },
  ];

  const suivante = onglet === 'imports' ? imports?.suivante : traitements?.suivante;

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <h1>Supervision</h1>
          <div className="muted">Imports de fichiers, exécutions des traitements et calendrier des flux (EXF-300, RGM-016).</div>
        </div>
      </div>

      <div className="kpi-strip">
        {kpis.map(({ label, valeur, icone: Icone }) => (
          <div key={label} className="kpi-tile">
            <Icone />
            <div>
              <div className="kpi-val">{valeur}</div>
              <div className="kpi-lbl">{label}</div>
            </div>
          </div>
        ))}
      </div>

      {erreur && (
        <div className="banner danger">
          <AlertTriangle /> {erreur}
        </div>
      )}

      <div className="card liquid">
        <div className="card-head gradient row-between">
          <div className="tabs inline">
            <button className={`tab ${onglet === 'imports' ? 'on' : ''}`} onClick={() => { setOnglet('imports'); setPage(1); }}>
              <FileInput /> Imports
            </button>
            <button className={`tab ${onglet === 'traitements' ? 'on' : ''}`} onClick={() => { setOnglet('traitements'); setPage(1); }}>
              <Layers /> Traitements
            </button>
            <button className={`tab ${onglet === 'flux' ? 'on' : ''}`} onClick={() => setOnglet('flux')}>
              <GitBranch /> Flux planifiés
            </button>
          </div>
          {onglet === 'imports' && (
            <select className="input sm" value={filtreStatut} onChange={(e) => { setFiltreStatut(e.target.value); setPage(1); }}>
              <option value="">Tous les statuts</option>
              {statuts.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
        </div>

        {onglet === 'imports' && (
          <div className="card-body flush">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Référence</th>
                  <th>Format</th>
                  <th>Séance</th>
                  <th className="num">Acceptées</th>
                  <th className="num">Rejetées</th>
                  <th>Statut</th>
                  <th>Import</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {imports?.lignes.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div className="bold mono xs">{l.reference}</div>
                      {l.nomFichier && <div className="xs faint">{l.nomFichier}</div>}
                    </td>
                    <td>
                      <span className="bold">{l.formatCode}</span>
                      <div className="xs faint">{l.typeFlux}</div>
                    </td>
                    <td>{jour(l.dateSeance)}</td>
                    <td className="num pos">{l.lignesAcceptees}</td>
                    <td className="num neg">{l.lignesRejetees}</td>
                    <td><span className="badge">{l.statut}</span></td>
                    <td className="small muted">{l.importePar ?? '—'}</td>
                    <td className="col-actions">
                      <button className="btn sm info" onClick={() => ouvrirDetail(l.id)}>Détail</button>
                    </td>
                  </tr>
                ))}
                {!imports?.lignes.length && (
                  <tr>
                    <td colSpan={8} className="vide-cell muted">Aucun lot d’import enregistré pour l’instant.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {onglet === 'traitements' && (
          <div className="card-body flush">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Traitement</th>
                  <th>Séance</th>
                  <th>Début</th>
                  <th>Fin</th>
                  <th>Statut</th>
                  <th className="num">Lignes</th>
                </tr>
              </thead>
              <tbody>
                {traitements?.lignes.map((t) => (
                  <tr key={t.id}>
                    <td className="mono xs bold">{t.codeTraitement}</td>
                    <td>{t.dateSeance ? jour(t.dateSeance) : '—'}</td>
                    <td className="small">{dateHeure(t.debut)}</td>
                    <td className="small">{t.fin ? dateHeure(t.fin) : '—'}</td>
                    <td><span className={`badge ${t.statut === 'TERMINE' ? 'b-green' : t.statut === 'ERREUR' ? 'b-red' : 'b-grey'}`}>{t.statut}</span></td>
                    <td className="num">{t.lignesTraitees ?? '—'}</td>
                  </tr>
                ))}
                {!traitements?.lignes.length && (
                  <tr>
                    <td colSpan={6} className="vide-cell muted">Aucune exécution : les jobs de fin de journée s’y inscriront (vague E).</td>
                  </tr>
                )}
              </tbody>
            </table>
            {traitements?.lignes.find((t) => t.compteRendu)?.compteRendu && (
              <pre className="card-body small mono faint">{traitements.lignes.find((t) => t.compteRendu)!.compteRendu}</pre>
            )}
          </div>
        )}

        {onglet === 'flux' && (
          <div className="card-body flush">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Libellé</th>
                  <th>Interlocuteur</th>
                  <th>Sens</th>
                  <th>Fréquence</th>
                  <th>Prio</th>
                  <th>Format</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {flux.map((f) => (
                  <tr key={f.id}>
                    <td className="mono xs">{f.code}</td>
                    <td className="bold">{f.libelle}</td>
                    <td className="small">{f.interlocuteur ?? '—'}</td>
                    <td>{f.sens}</td>
                    <td>{f.frequence ?? '—'}</td>
                    <td>{f.priorite ?? '—'}</td>
                    <td className="mono xs">{f.formatCode ?? '—'}</td>
                    <td>
                      {f.actif ? <span className="badge b-green">Actif</span> : <span className="badge b-grey">Inactif</span>}
                      {f.obligatoire && <span className="badge b-amber" style={{ marginLeft: 4 }}>Oblig.</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(onglet === 'imports' || onglet === 'traitements') && (
          <div className="card-foot row-between">
            <button className="btn sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft /> Précédent
            </button>
            <span className="small muted">Page {page}</span>
            <button className="btn sm" disabled={!suivante} onClick={() => setPage((p) => p + 1)}>
              Suivant <ChevronRight />
            </button>
          </div>
        )}
      </div>

      {detail && (
        <div className="overlay center" onClick={() => setDetail(null)} role="presentation">
          <div className="modal card liquid wide" onClick={(e) => e.stopPropagation()}>
            <div className="card-head gradient row-between">
              <div>
                <h3>Lot {detail.lot.reference}</h3>
                <div className="xs faint">{detail.lot.nomFichier ?? detail.lot.formatCode}</div>
              </div>
              <button className="btn sm icone" onClick={() => setDetail(null)}><X /></button>
            </div>
            <div className="card-body stack">
              <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                {detail.lignesParStatut.map((s) => (
                  <span key={s.statut} className="badge">{s.statut} : {s.nombre}</span>
                ))}
              </div>
              {detail.echantillonRejets.length > 0 && (
                <div>
                  <h4 className="small bold">Échantillon de rejets</h4>
                  <ul className="small stack" style={{ gap: 4 }}>
                    {detail.echantillonRejets.map((l) => (
                      <li key={l.numeroLigne}>Ligne {l.numeroLigne} : {l.motif ?? '—'}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
