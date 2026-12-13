import { AlertTriangle, CheckCircle, GitCompare, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  cloturerSuspens,
  compteurSuspens,
  contrePasserSuspens,
  ficheSuspens,
  listerSuspens,
  messageErreur,
  validerRegularisation,
  type FicheSuspens,
  type Page,
  type SuspensResume,
} from '../../api';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, nombre } from '../../format';
import { useSession } from '../../session';

function badgeStatut(statut: string) {
  return statut === 'OUVERT' ? 'badge b-amber' : 'badge b-grey';
}

function libelleEcart(s: SuspensResume) {
  if (s.ecartMontant != null) return `${nombre(s.ecartMontant, 2)} XAF`;
  if (s.ecartQuantite != null) return `${nombre(s.ecartQuantite, 6)} titres`;
  return '—';
}

export default function Suspens() {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const statut = lire('statut');
  const origine = lire('origine');
  const recherche = lire('q');
  const [saisie, setSaisie] = useState(recherche);
  const [ouverts, setOuverts] = useState<number | null>(null);
  const [donnees, setDonnees] = useState<Page<SuspensResume> | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [selection, setSelection] = useState<FicheSuspens | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [texte, setTexte] = useState('');
  const [chargementAction, setChargementAction] = useState(false);
  const detailRequete = useRef(0);

  const traiter = peut('COMPTE.SUSPENS.TRAITER');
  const valider = peut('COMPTE.REGUL.VALIDER');

  useEffect(() => {
    compteurSuspens().then((r) => setOuverts(r.ouverts), () => undefined);
  }, [donnees, selection]);

  useEffect(() => {
    setErreur(null);
    listerSuspens({ page, statut: statut || undefined, origine: origine || undefined, recherche: recherche || undefined }).then(
      setDonnees,
      (e) => setErreur(messageErreur(e)),
    );
  }, [page, statut, origine, recherche]);

  useEffect(() => {
    if (!selection || !donnees || selection.id === demande.current) return;
    const visible = donnees.lignes.some((s) => s.id === selection.id);
    if (!visible) {
      setSelection(null);
      setIdActif(null);
    }
  }, [donnees, selection]);

  const ouvrir = (id: number) => {
    setIdActif(id);
    setTexte('');
    const jeton = ++detailRequete.current;
    ficheSuspens(id).then(
      (f) => {
        if (detailRequete.current === jeton) setSelection(f);
      },
      (e) => {
        if (detailRequete.current === jeton) setErreur(messageErreur(e));
      },
    );
  };
  const demande = useRef<number | null>(null);
  useFicheDemandee((id) => {
    demande.current = id;
    ouvrir(id);
  });

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };

  const rafraichirListe = () => {
    listerSuspens({ page, statut: statut || undefined, origine: origine || undefined, recherche: recherche || undefined }).then(setDonnees);
    if (selection) ficheSuspens(selection.id).then(setSelection);
  };

  const confirmerAtlantis = async () => {
    if (!selection) return;
    setChargementAction(true);
    try {
      const f = await cloturerSuspens(selection.id, texte);
      setSelection(f);
      rafraichirListe();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargementAction(false);
    }
  };

  const contrePasser = async () => {
    if (!selection) return;
    setChargementAction(true);
    try {
      const r = await contrePasserSuspens(selection.id, texte);
      setSelection(r.suspens);
      rafraichirListe();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargementAction(false);
    }
  };

  const validerContrePassation = async () => {
    if (!selection?.contrePassation) return;
    setChargementAction(true);
    try {
      await validerRegularisation(selection.contrePassation.id);
      rafraichirListe();
      await ficheSuspens(selection.id).then(setSelection);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargementAction(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Suspens de rapprochement</h1>
          <div className="muted">
            Écarts de reprise Atlantis et de relevés externes ·{' '}
            <strong>{ouverts ?? '…'}</strong> suspens ouverts
            {statut !== 'OUVERT' && statut !== 'CLOS' ? ' (la liste peut aussi afficher des suspens clos)' : ''}.
          </div>
        </div>
      </div>

      {!seance?.ouverte && traiter && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : vous pouvez consulter, mais pas traiter les suspens (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="fiche-grille">
        <div className="card">
          <div className="card-head gradient row-between filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <GitCompare />
              <input
                value={saisie}
                onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }}
                placeholder="Compte, titre, opération de reprise…"
              />
            </form>
            <div className="row">
              <select className="input sm" value={statut} onChange={(e) => modifier({ statut: e.target.value })}>
                <option value="">Tous les statuts</option>
                <option value="OUVERT">Ouverts</option>
                <option value="CLOS">Clos</option>
              </select>
              <select className="input sm" value={origine} onChange={(e) => modifier({ origine: e.target.value })}>
                <option value="">Toutes les origines</option>
                <option value="REPRISE_ATLANTIS">Reprise Atlantis</option>
                <option value="RELEVE_EXTERNE">Relevé externe</option>
              </select>
            </div>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Compte</th><th>Origine</th><th>Objet</th><th className="num">Écart</th><th>Statut</th><th>Reprise</th>
                </tr>
              </thead>
              <tbody>
                {donnees?.lignes.map((s) => (
                  <tr key={s.id} className={`click ${idActif === s.id ? 'selected' : ''}`} onClick={() => ouvrir(s.id)}>
                    <td><div className="cell-title mono">{s.numeroCompte}</div></td>
                    <td className="small">{s.origine === 'REPRISE_ATLANTIS' ? 'Reprise Atlantis' : 'Relevé externe'}</td>
                    <td className="small">{s.codeTitre ? `${s.codeTitre} — ${s.libelleTitre ?? ''}` : 'Espèces'}</td>
                    <td className="num bold">{libelleEcart(s)}</td>
                    <td><span className={badgeStatut(s.statut)}>{s.statut}</span></td>
                    <td className="mono small">{s.operationReprise ?? '—'}</td>
                  </tr>
                ))}
                {donnees?.lignes.length === 0 && (
                  <tr><td colSpan={6} className="vide-cell muted">Aucun suspens ne correspond aux filtres.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {donnees && <Pagination page={page} suivante={donnees.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div className="card">
          <div className="card-head row-between">
            <h3>Détail</h3>
            {selection && <span className="xs faint mono">#{selection.id}</span>}
          </div>
          {!idActif && <div className="card-body muted">Sélectionnez un suspens dans la liste.</div>}
          {idActif && selection?.id !== idActif && <div className="card-body muted">Chargement du détail…</div>}
          {selection && selection.id === idActif && (
            <div className="card-body stack">
              {selection.statut === 'CLOS' && statut !== 'CLOS' && (
                <div className="banner warn small">
                  Ce suspens est <strong>clos</strong> : filtrez sur « Ouverts » pour ne voir que le travail restant, ou « Clos » pour l’historique.
                </div>
              )}
              <div>
                <div className="row-between">
                  <span className={badgeStatut(selection.statut)}>{selection.statut}</span>
                  <span className="small muted">{jour(selection.creeLe)}</span>
                </div>
                <div className="bold" style={{ marginTop: 8 }}>
                  <Link to={`/comptes/${selection.idCompteTitre}`} className="mono">{selection.numeroCompte}</Link>
                  {selection.client && <span className="titre-secondaire"> · {selection.client}</span>}
                </div>
                <div className="small muted">{selection.codeTitre ? `${selection.codeTitre} — ${selection.libelleTitre}` : 'Écart espèces'}</div>
                <div className="kpi-val" style={{ fontSize: 22, marginTop: 10 }}>{libelleEcart(selection)}</div>
              </div>

              {selection.operationReprise && (
                <div className="small">
                  Régularisation de reprise : <span className="mono">{selection.operationReprise}</span> ({selection.statutReprise})
                </div>
              )}

              {selection.commentaire && (
                <div className="banner info small" style={{ whiteSpace: 'pre-wrap' }}>{selection.commentaire}</div>
              )}

              {selection.contrePassation && (
                <div className="banner warn small">
                  Contre-passation <span className="mono">{selection.contrePassation.numero}</span> en attente
                  (saisie par {selection.contrePassation.creePar}).
                  {valider && (
                    <button className="btn sm primary" style={{ marginTop: 8 }} disabled={chargementAction || !seance?.ouverte} onClick={validerContrePassation}>
                      <CheckCircle /> Valider la contre-passation
                    </button>
                  )}
                </div>
              )}

              {selection.statut === 'OUVERT' && traiter && (
                <div className="stack">
                  <label className="field">
                    <span className="small">Commentaire ou motif (10 caractères min.)</span>
                    <textarea className="input" rows={4} value={texte} onChange={(e) => setTexte(e.target.value)} disabled={!seance?.ouverte} />
                  </label>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <button className="btn success" disabled={chargementAction || !seance?.ouverte || texte.trim().length < 10} onClick={confirmerAtlantis}>
                      <CheckCircle /> Confirmer le chiffre d’Atlantis
                    </button>
                    {selection.origine === 'REPRISE_ATLANTIS' && !selection.contrePassation && (
                      <button className="btn danger" disabled={chargementAction || !seance?.ouverte || texte.trim().length < 10} onClick={contrePasser}>
                        <RotateCcw /> Contre-passer la reprise
                      </button>
                    )}
                  </div>
                </div>
              )}

              {selection.statut === 'CLOS' && selection.resoluLe && (
                <div className="small muted">Clos le {jour(selection.resoluLe)}{selection.resoluPar ? ` par ${selection.resoluPar}` : ''}.</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}