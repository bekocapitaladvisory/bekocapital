import { AlertTriangle, Archive, CheckCircle2, FileCheck2, FileText, Lock, PlayCircle, Printer, RefreshCw, RotateCcw, Undo2, XCircle } from 'lucide-react';
import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  annulerValidationResume, appel, controlesSeance, editerEtat, ErreurApi, fichierEdition, genererResumeSeance, messageErreur, resumeSeance,
  tracerEditionResume,
  validerResumeSeance, type Condition, type ControleConserve, type EvaluationCloture, type ResumeSeance, type Seance,
} from '../api';
import { Apercu, EnTeteEdition, useEdition, useEnteteEdition } from '../components/Impression';
import { dateHeure, jour, jourLong, nombre } from '../format';
import { useSession } from '../session';

export default function Seances() {
  const { peut, rechargerSeance } = useSession();
  const [seances, setSeances] = useState<Seance[]>([]);
  const [selection, setSelection] = useState<number | null>(null);
  const [evaluation, setEvaluation] = useState<EvaluationCloture | null>(null);
  const [controles, setControles] = useState<ControleConserve[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [ouverture, setOuverture] = useState(false);
  const [reouverture, setReouverture] = useState<Seance | null>(null);
  const [enCours, setEnCours] = useState(false);

  const ouverte = seances.find((s) => s.statut === 'OUVERTE') ?? null;
  const choisie = seances.find((s) => s.id === selection) ?? ouverte ?? seances[0] ?? null;
  const derniere = seances[0] ?? null;

  const charger = useCallback(async () => {
    try {
      setSeances(await appel<Seance[]>('/seances'));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  useEffect(() => {
    if (!choisie) return;
    setEvaluation(null);
    setControles(null);
    if (choisie.statut !== 'OUVERTE') {
      controlesSeance(choisie.id).then(setControles, () => setControles([]));
      return;
    }
    appel<EvaluationCloture>(`/seances/${choisie.id}/conditions`).then(setEvaluation, (e) => setErreur(messageErreur(e)));
  }, [choisie?.id, choisie?.statut]);

  const apres = async (message: string) => {
    setSucces(message);
    setSelection(null);
    await Promise.all([charger(), rechargerSeance()]);
  };

  const cloturer = async () => {
    if (!ouverte || !confirm(`Clôturer la séance du ${jour(ouverte.dateSeance)} ?`)) return;
    setErreur(null);
    setSucces(null);
    setEnCours(true);
    try {
      await appel(`/seances/${ouverte.id}/cloture`, { corps: {} });
      await apres(`Séance du ${jour(ouverte.dateSeance)} clôturée.`);
    } catch (e) {
      if (e instanceof ErreurApi && e.code === 'CLOTURE_NON_AUTORISEE') {
        setEvaluation({ autorisee: false, conditions: e.contenu.conditions as Condition[] });
      }
      setErreur(messageErreur(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Séances de bourse</h1>
          <div className="muted">Chaque opération est rattachée à une séance. Une seule séance est ouverte à la fois ; elle se clôture quand toutes ses conditions sont remplies.</div>
        </div>
        <div className="row">
          {peut('SEANCE.OUVRIR') && !ouverte && (
            <button className="btn primary" onClick={() => setOuverture(true)}>
              <PlayCircle /> Ouvrir une séance
            </button>
          )}
          {peut('SEANCE.CLOTURER') && ouverte && (
            <button className="btn primary" disabled={enCours} onClick={cloturer}>
              <Lock /> Clôturer la séance
            </button>
          )}
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {succes && <div className="banner ok"><CheckCircle2 /> {succes}</div>}

      {choisie && (
        <div className="grid g-2">
          <div className="card">
            <div className="card-head">
              <h3>Séance du {jour(choisie.dateSeance)}</h3>
              <EtatSeance s={choisie} />
            </div>
            <div className="card-body">
              <dl className="kv">
                <dt>Jour</dt>
                <dd style={{ textTransform: 'capitalize' }}>{jourLong(choisie.dateSeance)}</dd>
                <dt>Ouverture</dt>
                <dd>{dateHeure(choisie.ouverteLe)}{choisie.ouvertePar ? ` · ${choisie.ouvertePar}` : ''}</dd>
                <dt>Clôture</dt>
                <dd>{dateHeure(choisie.clotureeLe)}{choisie.clotureePar ? ` · ${choisie.clotureePar}` : ''}</dd>
              </dl>
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h3>Conditions de clôture</h3>
              {evaluation && (
                <span className={`badge ${evaluation.autorisee ? 'b-green' : 'b-red'}`}>
                  Clôture de séance : {evaluation.autorisee ? 'Autorisée' : 'Non autorisée'}
                </span>
              )}
            </div>
            <div className="card-body">
              {choisie.statut !== 'OUVERTE' ? (
                !controles ? (
                  <div className="muted small">Lecture…</div>
                ) : controles.length === 0 ? (
                  <div className="muted small">Séance clôturée sans contrôles conservés (clôture antérieure à l’application).</div>
                ) : (
                  <>
                    <div className="muted small">Conditions vérifiées et conservées à la clôture du {dateHeure(controles.at(-1)!.le)}.</div>
                    {controles.map((c) => (
                      <div key={c.code} className="check">
                        {c.remplie ? <CheckCircle2 className="pos" /> : <XCircle className="neg" />}
                        <div>
                          <div className="bold">{c.libelle}</div>
                          {c.detail && <div className="small muted">{c.detail}</div>}
                        </div>
                      </div>
                    ))}
                  </>
                )
              ) : !evaluation ? (
                <div className="muted small">Évaluation…</div>
              ) : (
                evaluation.conditions.map((c) => (
                  <div key={c.code} className="check">
                    {c.remplie ? <CheckCircle2 className="pos" /> : <XCircle className="neg" />}
                    <div>
                      <div className="bold">
                        {c.libelle}
                        {!c.remplie && <span className="badge b-red alerte-code" title="Contrôle bloquant du catalogue des alertes">{c.alerte}</span>}
                      </div>
                      <div className="small muted">{c.detail}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {choisie && <PanneauResume seance={choisie} />}

      <div className="card">
        <div className="card-head">
          <h3>Dernières séances</h3>
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Date</th>
                <th>État</th>
                <th>Ouverture</th>
                <th>Clôture</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {seances.map((s) => (
                <tr key={s.id} className={`click ${choisie?.id === s.id ? 'selected' : ''}`} onClick={() => setSelection(s.id)}>
                  <td className="bold">{jour(s.dateSeance)}</td>
                  <td><EtatSeance s={s} /></td>
                  <td className="small">{dateHeure(s.ouverteLe)}{s.ouvertePar ? ` · ${s.ouvertePar}` : ''}</td>
                  <td className="small">{dateHeure(s.clotureeLe)}{s.clotureePar ? ` · ${s.clotureePar}` : ''}</td>
                  <td className="col-actions">
                    {peut('SEANCE.ROUVRIR') && !ouverte && s.id === derniere?.id && s.statut === 'CLOTUREE' && !s.estSeanceReprise && (
                      <button
                        className="btn sm danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReouverture(s);
                        }}
                      >
                        <RotateCcw /> Rouvrir
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {ouverture && (
        <OuvertureSeance
          fermer={() => setOuverture(false)}
          ouverte={async (s) => {
            setOuverture(false);
            await apres(`Séance du ${jour(s.dateSeance)} ouverte.`);
          }}
        />
      )}
      {reouverture && (
        <ReouvertureSeance
          seance={reouverture}
          fermer={() => setReouverture(null)}
          rouverte={async () => {
            setReouverture(null);
            await apres(`Séance du ${jour(reouverture.dateSeance)} rouverte.`);
          }}
        />
      )}
    </div>
  );
}

const ETAT_RESUME = {
  ABSENT: <span className="badge b-grey">Non généré</span>,
  GENERE: <span className="badge b-amber">Généré, à valider</span>,
  VALIDE: <span className="badge b-green">Validé</span>,
};

const valeur = (m: number | null) => (m == null ? '—' : nombre(m));

/** Résumé de séance (EXF-102, RGM-013) : générer, éditer, valider, annuler la validation. */
function PanneauResume({ seance }: { seance: Seance }) {
  const { peut } = useSession();
  const location = useLocation();
  const [resume, setResume] = useState<ResumeSeance | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [edition, setEdition] = useState(false);
  const [annulation, setAnnulation] = useState(false);

  useEffect(() => {
    setResume(null);
    setErreur(null);
    setSucces(null);
    resumeSeance(seance.id).then(setResume, (e) => setErreur(messageErreur(e)));
  }, [seance.id, seance.statut]);

  useEffect(() => {
    if (location.hash === '#resume' && resume) document.getElementById('resume')?.scrollIntoView({ behavior: 'smooth' });
  }, [location.hash, resume]);

  const agir = async (action: () => Promise<ResumeSeance>, message: string) => {
    setErreur(null);
    setSucces(null);
    setEnCours(true);
    try {
      setResume(await action());
      setSucces(message);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnCours(false);
    }
  };

  const ouvrirArchive = async (idEdition: number) => {
    setErreur(null);
    try {
      window.open(await fichierEdition(idEdition), '_blank', 'noopener');
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  /** Archive le PDF du résumé validé dans la bibliothèque d'états (CNF-004). */
  const archiver = async () => {
    setErreur(null);
    setSucces(null);
    setEnCours(true);
    try {
      const e = await editerEtat('RESUME_SEANCE', { Date: seance.dateSeance });
      setResume(await resumeSeance(seance.id));
      setSucces(`PDF archivé (édition n° ${e.id}) : il se réédite à l’identique depuis la bibliothèque d’états.`);
      await ouvrirArchive(e.id);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnCours(false);
    }
  };

  const r = resume;
  const ouverte = seance.statut === 'OUVERTE';
  const peutGenerer = peut('SEANCE.RESUME.GENERER') && r && r.statut !== 'VALIDE' && !r.repris;
  const peutValider = peut('SEANCE.RESUME.VALIDER') && r?.statut === 'GENERE';
  const peutAnnuler = peut('SEANCE.RESUME.VALIDER') && r?.statut === 'VALIDE';

  return (
    <div className="card" id="resume">
      <div className="card-head">
        <h3>Résumé de la séance du {jour(seance.dateSeance)}</h3>
        {r && ETAT_RESUME[r.statut]}
        {r?.repris && <span className="badge b-blue">Repris d’Atlantis</span>}
        <span className="grow" />
        <div className="row">
          {peutGenerer && (
            <button className="btn primary sm" disabled={enCours} onClick={() => void agir(() => genererResumeSeance(seance.id), 'Résumé généré.')}>
              {r.statut === 'ABSENT' ? <FileText /> : <RefreshCw />} {r.statut === 'ABSENT' ? 'Générer' : 'Régénérer'}
            </button>
          )}
          {r && r.statut !== 'ABSENT' && (
            <button className="btn info sm" onClick={() => setEdition(true)}>
              <Printer /> Éditer
            </button>
          )}
          {peutValider && (
            <button
              className="btn success sm"
              disabled={enCours || !r.aJour}
              title={r.aJour ? undefined : 'Le résumé se valide une fois la séance clôturée, sur des lignes calculées après la clôture.'}
              onClick={() => {
                if (confirm(`Valider le résumé de la séance du ${jour(seance.dateSeance)} ? Ses lignes seront figées.`)) {
                  void agir(() => validerResumeSeance(seance.id), 'Résumé validé : il est figé.');
                }
              }}
            >
              <FileCheck2 /> Valider le résumé
            </button>
          )}
          {r?.statut === 'VALIDE' && r.idEdition != null && peut('REPORTING.CONSULTER') && (
            <button className="btn gold sm" onClick={() => void ouvrirArchive(r.idEdition!)}>
              <Archive /> PDF archivé
            </button>
          )}
          {r?.statut === 'VALIDE' && r.idEdition == null && peut('REPORTING.EDITER') && (
            <button className="btn violet sm" disabled={enCours} onClick={() => void archiver()}>
              <Archive /> Archiver le PDF
            </button>
          )}
          {peutAnnuler && (
            <button className="btn danger sm" disabled={enCours} onClick={() => setAnnulation(true)}>
              <Undo2 /> Annuler la validation
            </button>
          )}
        </div>
      </div>
      <div className="card-body stack">
        {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
        {succes && <div className="banner ok"><CheckCircle2 /> {succes}</div>}
        {!r ? (
          !erreur && <div className="muted small">Lecture…</div>
        ) : r.statut === 'ABSENT' ? (
          <div className="muted small">
            Aucun résumé pour cette séance.{' '}
            {ouverte ? 'Il se génère à tout moment ; il se valide une fois la séance clôturée.' : 'Générez-le pour le soumettre à la validation.'}
          </div>
        ) : (
          <>
            <dl className="kv">
              <dt>Généré</dt>
              <dd>{dateHeure(r.genereLe)}{r.generePar ? ` · ${r.generePar}` : ''}</dd>
              <dt>Validé</dt>
              <dd>{r.statut === 'VALIDE' ? `${dateHeure(r.valideLe)}${r.validePar ? ` · ${r.validePar}` : ''}` : '—'}</dd>
            </dl>
            {r.statut === 'GENERE' && ouverte && (
              <div className="banner warn"><AlertTriangle /> Séance ouverte : résumé provisoire, à régénérer après la clôture pour être validé.</div>
            )}
            {r.statut === 'GENERE' && !ouverte && !r.aJour && (
              <div className="banner warn"><AlertTriangle /> Généré avant la clôture : régénérez-le avant de le valider.</div>
            )}
            <TableResume resume={r} />
          </>
        )}
      </div>
      {edition && r && <EditionResume resume={r} fermer={() => setEdition(false)} />}
      {annulation && (
        <AnnulationValidation
          seance={seance}
          fermer={() => setAnnulation(false)}
          annulee={(x) => {
            setAnnulation(false);
            setResume(x);
            setSucces('Validation annulée : le résumé peut être régénéré, la séance rouverte.');
          }}
        />
      )}
    </div>
  );
}

function TableResume({ resume, edition }: { resume: ResumeSeance; edition?: boolean }) {
  return (
    <table className={edition ? 'edition-table' : 'tbl resume-seance'}>
      <thead>
        <tr>
          <th>Rubrique / ligne</th>
          <th className="num">Nombre</th>
          <th className="num">Montant (FCFA)</th>
          <th className="num">Clients</th>
        </tr>
      </thead>
      <tbody>
        {resume.rubriques.map((g) => (
          <Fragment key={g.code}>
            <tr className="groupe">
              <td colSpan={4}>{g.libelle}</td>
            </tr>
            {g.lignes.map((l) => (
              <tr key={l.code} className={l.nombre === 0 ? 'nul' : ''}>
                <td>{l.libelle}</td>
                <td className="num">{nombre(l.nombre)}</td>
                <td className="num nowrap">{valeur(l.montant)}</td>
                <td className="num">{nombre(l.nombreClients)}</td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** Édition du résumé : un résumé validé se réédite à l'identique depuis ses lignes figées (RGM-013). */
function EditionResume({ resume, fermer }: { resume: ResumeSeance; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const [le] = useState(() => new Date());
  const valide = resume.statut === 'VALIDE';
  return (
    <Apercu
      titre="Résumé de séance"
      sousTitre={`Séance du ${jour(resume.dateSeance)}`}
      fermer={fermer}
      avantImpression={() => tracerEditionResume(resume.idSeance).then(() => undefined)}
      feuille={
        <>
          <EnTeteEdition
            entete={entete}
            titre={`Résumé de la séance du ${jour(resume.dateSeance)}`}
            criteres={[
              ['Séance', `${jourLong(resume.dateSeance)} · ${resume.statutSeance === 'OUVERTE' ? 'ouverte' : 'clôturée'}`],
              ['Généré', `${dateHeure(resume.genereLe)}${resume.generePar ? ` par ${resume.generePar}` : ''}`],
              ['Validé', valide ? `${dateHeure(resume.valideLe)}${resume.validePar ? ` par ${resume.validePar}` : ''}` : 'non validé : document provisoire'],
            ]}
            edition={edition(le)}
          />
          <TableResume resume={resume} edition />
          <p className="edition-note">
            Pièce justificative de la journée (RGM-013). Nombre d’objets rattachés à la séance par statut, leur montant et
            les clients concernés ; le carnet d’ordres est lu avant les exécutions du jour et après la clôture.
            {resume.repris ? ' Résumé repris d’Atlantis.' : ''}
          </p>
        </>
      }
    />
  );
}

function AnnulationValidation({ seance, fermer, annulee }: { seance: Seance; fermer: () => void; annulee: (r: ResumeSeance) => void }) {
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      annulee(await annulerValidationResume(seance.id, motif));
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>Annuler la validation du résumé du {jour(seance.dateSeance)}</h3></div>
        <div className="modal-body stack">
          <div className="banner warn">
            <AlertTriangle /> Le résumé validé est la pièce justificative de la journée. L’annulation est tracée au journal d’audit avec son motif ; elle permet de rouvrir la séance ou de régénérer le résumé.
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Motif</label>
            <textarea className="textarea" value={motif} onChange={(e) => setMotif(e.target.value)} minLength={10} maxLength={500} required />
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Fermer</button>
          <button className="btn danger" disabled={motif.trim().length < 10}><Undo2 /> Annuler la validation</button>
        </div>
      </form>
    </div>
  );
}

function EtatSeance({ s }: { s: Seance }) {
  if (s.statut === 'OUVERTE') return <span className="badge b-green"><span className="dot" /> Ouverte</span>;
  return <span className="badge b-grey">{s.estSeanceReprise ? 'Reprise Atlantis' : 'Clôturée'}</span>;
}

function OuvertureSeance({ fermer, ouverte }: { fermer: () => void; ouverte: (s: Seance) => void }) {
  const [dateSeance, setDateSeance] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<{ dateSeance: string }>('/seances/date-proposee').then((r) => setDateSeance(r.dateSeance), (e) => setErreur(messageErreur(e)));
  }, []);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      ouverte(await appel<Seance>('/seances', { corps: { dateSeance } }));
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>Ouvrir une séance</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Date de la séance</label>
            <input className="input" type="date" value={dateSeance} onChange={(e) => setDateSeance(e.target.value)} required />
            <div className="hint">Proposée : premier jour ouvré après la dernière séance. Ni week-end, ni jour férié, ni date future.</div>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" disabled={!dateSeance}><PlayCircle /> Ouvrir</button>
        </div>
      </form>
    </div>
  );
}

function ReouvertureSeance({ seance, fermer, rouverte }: { seance: Seance; fermer: () => void; rouverte: () => void }) {
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      await appel(`/seances/${seance.id}/reouverture`, { corps: { motif } });
      rouverte();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>Rouvrir la séance du {jour(seance.dateSeance)}</h3></div>
        <div className="modal-body stack">
          <div className="banner warn">
            <AlertTriangle /> Procédure exceptionnelle (RGM-015) : la réouverture est tracée au journal d’audit avec son motif et l’auteur de la clôture annulée.
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="field">
            <label>Motif</label>
            <textarea className="textarea" value={motif} onChange={(e) => setMotif(e.target.value)} minLength={10} maxLength={500} required />
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn danger" disabled={motif.trim().length < 10}><RotateCcw /> Rouvrir</button>
        </div>
      </form>
    </div>
  );
}
