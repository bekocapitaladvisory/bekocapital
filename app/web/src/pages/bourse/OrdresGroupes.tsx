import { Layers, Plus, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  annulerOrdreGroupe,
  estimerOrdre,
  ficheOrdreGroupe,
  listerOrdresGroupes,
  messageErreur,
  optionsOrdres,
  previewOrdresGroupes,
  saisirOrdreGroupe,
  transmettreOrdreGroupe,
  validerOrdreGroupe,
  type Estimation,
  type FicheOrdreGroupe,
  type OptionsOrdres,
  type OrdreGroupeResume,
  type Page,
  type SaisieOrdreBourse,
} from '../../api';
import { listerGroupes } from '../../api/sdb';
import Pagination from '../../components/Pagination';
import { ActionMotivee, Erreur, FicheVide, LigneVide, Recherche, enNombre, useFiche } from '../../components/Traitement';

const Sens = ({ sens }: { sens: 'ACHAT' | 'VENTE' }) => (
  <span className={`badge ${sens === 'ACHAT' ? 'b-blue' : 'b-gold'}`}>{sens === 'ACHAT' ? 'Achat' : 'Vente'}</span>
);
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const STATUTS: Record<string, string> = { SAISI: 'Saisi', VALIDE: 'Validé', TRANSMIS: 'Transmis', ANNULE: 'Annulé' };

export function VueOrdresGroupes(props: { seanceOuverte: boolean; options: OptionsOrdres | null; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<OrdreGroupeResume> | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const creer = peut('ORDRE.BOURSE.CREER');

  const chargerListe = () => listerOrdresGroupes(recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
  const f = useFiche(ficheOrdreGroupe, chargerListe, props.annoncer);
  useEffect(() => { chargerListe(); }, [recherche, page]);

  const g = f.fiche;

  return (
    <div className="stack">
      <div className="row-between">
        <div className="muted small">Répartir le même ordre sur plusieurs comptes d'un groupe, d'un mode de gestion ou d'un profil (EXF-160).</div>
        {creer && (
          <button type="button" className="btn primary" disabled={!props.seanceOuverte || !props.options} onClick={() => setFormulaire(true)}>
            <Plus /> Ordre groupé
          </button>
        )}
      </div>
      <Erreur message={f.erreur} />
      <div className="especes-grille">
        <div className="card">
          <Recherche placeholder="N° groupe, libellé, titre, groupe client…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Groupe</th><th>Titre</th><th>Critère</th><th className="num">Ordres</th><th>Statut</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateSeance)}</div></td>
                    <td className="small">{x.titre}<div className="xs muted">{x.titreLibelle}</div></td>
                    <td className="xs muted">{x.groupeClient ?? x.modeGestion ?? x.profilInvestissement ?? x.typeClient ?? '—'}</td>
                    <td className="num">{x.ordres}</td>
                    <td><span className="badge b-navy">{STATUTS[x.statut] ?? x.statut}</span></td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucun ordre groupé." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {g ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete apport">
              <span className="type"><Layers /> Ordre groupé · <Sens sens={g.groupe.sens as 'ACHAT' | 'VENTE'} /></span>
              <div className="small mono">{g.groupe.numero} · {g.groupe.libelle ?? '—'}</div>
            </div>
            <div className="card-body stack">
              <Graph ordres={g.ordres} />
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {g.actions.valider && props.seanceOuverte && peut('ORDRE.BOURSE.VALIDER') && (
                  <button type="button" className="btn primary" disabled={f.occupe} onClick={() => f.agir(() => validerOrdreGroupe(g.groupe.id), `${g.groupe.numero} validé pour tous les comptes.`)}>Valider le groupe</button>
                )}
                {g.actions.transmettre && props.seanceOuverte && peut('ORDRE.BOURSE.TRANSMETTRE') && (
                  <button type="button" className="btn" disabled={f.occupe} onClick={() => f.agir(() => transmettreOrdreGroupe(g.groupe.id, { modeTransmission: 'PLATEFORME', referenceMarche: g.groupe.numero }), `${g.groupe.numero} transmis.`)}>
                    <Send /> Transmettre
                  </button>
                )}
                {g.actions.annuler && props.seanceOuverte && creer && (
                  <ActionMotivee visible occupe={f.occupe} libelle="Annuler le groupe"
                    agir={(m) => f.agir(() => annulerOrdreGroupe(g.groupe.id, m), `${g.groupe.numero} annulé.`)} />
                )}
              </div>
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez un ordre groupé pour valider ou transmettre l'ensemble des lignes." />
        )}
      </div>
      {formulaire && props.options && (
        <FormulaireGroupe options={props.options} fermer={() => setFormulaire(false)}
          enregistre={(m) => { setFormulaire(false); props.annoncer(m); chargerListe(); }} />
      )}
    </div>
  );
}

function Graph({ ordres }: { ordres: FicheOrdreGroupe['ordres'] }) {
  return (
    <div className="table-wrap">
      <table className="tbl dense">
        <thead><tr><th>Ordre</th><th>Compte</th><th className="num">Qté</th><th className="num">Estimé</th><th>Statut</th></tr></thead>
        <tbody>
          {ordres.map((o) => (
            <tr key={o.id}>
              <td className="mono small">{o.numero}</td>
              <td className="small">{o.compte}{o.client ? <div className="xs muted">{o.client}</div> : null}</td>
              <td className="num">{nombre(o.quantite)}</td>
              <td className="num">{o.montantEstime != null ? montant(o.montantEstime) : '—'}</td>
              <td><span className="badge b-grey">{o.statut}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FormulaireGroupe(props: { options: OptionsOrdres; fermer: () => void; enregistre: (m: string) => void }) {
  const [groupes, setGroupes] = useState<{ id: number; code: string; libelle: string }[]>([]);
  const [idGroupe, setIdGroupe] = useState('');
  const [modeGestion, setModeGestion] = useState('');
  const [eligibles, setEligibles] = useState<{ idCompteTitre: number; compte: string; client: string }[]>([]);
  const [estimation, setEstimation] = useState<Estimation | null>(null);
  const [libelle, setLibelle] = useState('');
  const [sens, setSens] = useState<'ACHAT' | 'VENTE'>('ACHAT');
  const [idTitre, setIdTitre] = useState('');
  const [quantite, setQuantite] = useState('10');
  const [coursLimite, setCoursLimite] = useState('10000');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => { listerGroupes().then((g) => setGroupes(g.map((x) => ({ id: x.id, code: x.code, libelle: x.libelle })))); }, []);

  const criteres = {
    idGroupeClient: idGroupe ? Number(idGroupe) : null,
    modeGestion: modeGestion || null,
    profilInvestissement: null as string | null,
    idTypeClient: null as number | null,
  };

  const previsualiser = async () => {
    setErreur(null);
    try {
      const r = await previewOrdresGroupes(criteres);
      setEligibles(r);
      if (r.length && idTitre) {
        const e = await estimerOrdre({ idCompteTitre: r[0]!.idCompteTitre, idTitre: Number(idTitre), sens, typeOrdre: 'COURS_LIMITE', quantite: enNombre(quantite), coursLimite: enNombre(coursLimite) });
        setEstimation(e);
      }
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    if (eligibles.length < 2 || !idTitre) return;
    setEnvoi(true);
    const ordre: Omit<SaisieOrdreBourse, 'idCompteTitre'> = {
      idTitre: Number(idTitre), sens, typeOrdre: 'COURS_LIMITE', quantite: enNombre(quantite), coursLimite: enNombre(coursLimite),
      validite: 'REVOCATION', dateValidite: null, canalReception: 'TELEPHONE', heureReception: '09:30', reference: null, observation: null,
    };
    try {
      const r = await saisirOrdreGroupe({ libelle: libelle.trim() || null, ...criteres, ordre });
      props.enregistre(`Ordre groupé ${r.numero} : ${r.ordres.length} compte(s).`);
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center" onClick={props.fermer} role="presentation">
      <div className="modal wide" onClick={(ev) => ev.stopPropagation()} role="dialog">
        <div className="modal-head"><h3>Nouvel ordre groupé</h3></div>
        <form className="modal-body stack" onSubmit={soumettre}>
          <div className="field"><label>Libellé</label><input className="input" value={libelle} onChange={(ev) => setLibelle(ev.target.value)} /></div>
          <div className="row" style={{ gap: 12 }}>
            <div className="field flex1"><label>Groupe client</label>
              <select className="input" value={idGroupe} onChange={(ev) => setIdGroupe(ev.target.value)}>
                <option value="">—</option>
                {groupes.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.libelle}</option>)}
              </select>
            </div>
            <div className="field flex1"><label>Mode de gestion</label>
              <input className="input" value={modeGestion} onChange={(ev) => setModeGestion(ev.target.value)} placeholder="GESTION_LIBRE…" />
            </div>
          </div>
          <button type="button" className="btn sm" onClick={previsualiser}>Prévisualiser les comptes</button>
          {eligibles.length > 0 && <div className="small muted">{eligibles.length} compte(s) : {eligibles.slice(0, 5).map((x) => x.compte).join(', ')}{eligibles.length > 5 ? '…' : ''}</div>}
          <div className="row" style={{ gap: 12 }}>
            <div className="field"><label>Sens</label>
              <select className="input" value={sens} onChange={(ev) => setSens(ev.target.value as 'ACHAT' | 'VENTE')}>
                <option value="ACHAT">Achat</option><option value="VENTE">Vente</option>
              </select>
            </div>
            <div className="field grow"><label>Titre</label>
              <select className="input" value={idTitre} onChange={(ev) => setIdTitre(ev.target.value)} required>
                <option value="">—</option>
                {props.options.titres.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}
              </select>
            </div>
            <div className="field"><label>Qté / compte</label><input className="input num" value={quantite} onChange={(ev) => setQuantite(ev.target.value)} required /></div>
            <div className="field"><label>Cours limite</label><input className="input num" value={coursLimite} onChange={(ev) => setCoursLimite(ev.target.value)} required /></div>
          </div>
          {estimation && <div className="small muted">Estimation (1er compte) : {montant(estimation.net)} · provision {montant(estimation.provision)}</div>}
          {erreur && <div className="banner err">{erreur}</div>}
          <div className="modal-foot row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
            <button type="submit" className="btn primary" disabled={envoi || eligibles.length < 2}>Saisir pour {eligibles.length} comptes</button>
          </div>
        </form>
      </div>
    </div>
  );
}
