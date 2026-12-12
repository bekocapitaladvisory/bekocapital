import { AlertTriangle, CheckCircle, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ONGLETS_NANTISSEMENT, annulerNantissement, beneficiairesNantissement, comptesNantissement, compteursNantissements, demanderMainlevee,
  ficheNantissement, listerNantissements, messageErreur, positionsNantissement, rejeterNantissement, saisirNantissement, validerNantissement,
  type Nantissement, type OngletNantissement, type Page, type PositionCompte, type SituationCompte, type SocieteExterne,
} from '../../api';
import { ChoixRecherche } from '../../components/Choix';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import {
  ActionMotivee, ActionsValidation, Erreur, Etapes, FicheVide, LigneVide, LignesFrais, Onglets, Pieces, Recherche, Statut, enNombre,
  nombreOuNul, useFiche, useOnglet,
} from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES: Record<OngletNantissement, string> = {
  EN_ATTENTE: 'À valider', ACTIF: 'En vigueur', MAINLEVEE_EN_ATTENTE: 'Mainlevée à valider', LEVE: 'Levés', REJETE: 'Rejetés', ANNULE: 'Annulés',
};
const ALERTES = {
  'ALR-035': { libelle: 'Échéance proche', badge: 'b-amber' },
  'ALR-036': { libelle: 'Échéance dépassée', badge: 'b-red' },
};

export default function Nantissements() {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletNantissement>(ONGLETS_NANTISSEMENT, 'ACTIF');
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Nantissement> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletNantissement, number> | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [mainlevee, setMainlevee] = useState({ fraisSdb: '', fraisDepositaire: '' });
  const seanceOuverte = Boolean(seance?.ouverte);
  const saisir = peut('NANTISSEMENT.SAISIR');

  const charger = () => {
    listerNantissements(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursNantissements().then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheNantissement, charger, setInfo);
  useEffect(charger, [onglet, recherche, page]);
  const n = f.fiche?.nantissement;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Nantissements</h1>
          <div className="muted">
            Titres donnés en garantie à un bénéficiaire (EXF-176, RGM-024, RGM-057) : réservés à la saisie, nantis à la validation — plus aucune
            sortie ne peut les entamer (ALR-033) — jusqu’à la mainlevée, validée à son tour. Commission de la société au barème, TVA et frais du
            dépositaire central.
          </div>
        </div>
        {saisir && <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}><Plus /> Nouveau nantissement</button>}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <Erreur message={f.erreur} />

      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_NANTISSEMENT} libelles={LIBELLES} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° d’instruction, compte, client, bénéficiaire, référence…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Nantissement</th><th>Client</th><th>Bénéficiaire</th><th className="num">Valorisation</th><th>Échéance</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateOperation)}</div></td>
                    <td><div className="ellipse">{x.client ?? '—'}</div><div className="xs muted mono">{x.compte}</div></td>
                    <td className="small"><div className="ellipse">{x.beneficiaire ?? '—'}</div></td>
                    <td className="num nowrap">{nombre(x.valorisation)}<div className="xs muted">{x.lignes} titre(s)</div></td>
                    <td className="nowrap small">
                      {jour(x.dateFin)}
                      {x.alerte && <div><span className={`badge ${ALERTES[x.alerte].badge}`}>{ALERTES[x.alerte].libelle}</span></div>}
                    </td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucun nantissement dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && n ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete retrait">
              <div className="row-between">
                <span className="type">{n.statut === 'LEVE' ? <Unlock /> : <Lock />} Nantissement</span>
                <Statut statut={n.statut} libelles={LIBELLES} />
              </div>
              <div className="montant-principal">{montant(n.valorisation)}</div>
              <div className="small"><span className="mono">{n.numero}</span> · {n.client ?? ''} · <span className="mono">{n.compte}</span></div>
            </div>
            <div className="card-body stack">
              {n.alerte && (
                <div className={`banner ${n.alerte === 'ALR-036' ? 'danger' : 'warn'} small`}>
                  <AlertTriangle /> {n.alerte} · {n.alerte === 'ALR-036' ? `échéance du ${jour(n.dateFin)} dépassée : mainlevée ou prorogation à traiter.` : `échéance le ${jour(n.dateFin)}.`}
                </div>
              )}
              <dl className="kv compact">
                <dt>Bénéficiaire</dt><dd>{n.beneficiaire ?? '—'}</dd>
                {n.compteNantissement && (<><dt>Compte de nantissement</dt><dd className="mono">{n.compteNantissement}</dd></>)}
                <dt>Échéance</dt><dd>{n.dateFin ? jour(n.dateFin) : 'Sans échéance'}</dd>
                <dt>Motif</dt><dd>{n.motif ?? '—'}</dd>
                {n.referenceDepositaire && (<><dt>Réf. dépositaire</dt><dd className="mono">{n.referenceDepositaire}</dd></>)}
                <LignesFrais frais={f.fiche.frais} />
                {f.fiche.fraisMainlevee.length > 0 && <LignesFrais frais={f.fiche.fraisMainlevee} prefixe={() => 'Mainlevée'} />}
                <dt>Saisi</dt><dd>{jour(n.dateOperation)} par {n.saisiPar}{n.dateMainlevee ? ` · levé le ${jour(n.dateMainlevee)}` : ''}</dd>
                <Pieces pieces={f.fiche.pieces} />
              </dl>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead><tr><th>Titre</th><th className="num">Qté nantie</th><th className="num">Cours</th><th className="num">Valorisation</th></tr></thead>
                  <tbody>
                    {f.fiche.lignes.map((l) => (
                      <tr key={l.id}>
                        <td className="small"><span className="mono">{l.titre}</span> <span className="muted">{l.titreLibelle}</span></td>
                        <td className="num">{nombre(l.quantite)}</td>
                        <td className="num">{l.cours != null ? nombre(l.cours) : '—'}</td>
                        <td className="num">{nombre(l.valorisation)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={seanceOuverte && ['EN_ATTENTE', 'MAINLEVEE_EN_ATTENTE'].includes(n.statut) && peut('NANTISSEMENT.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe}
                libelleValider={n.statut === 'MAINLEVEE_EN_ATTENTE' ? 'Valider la mainlevée' : 'Valider le nantissement'}
                valider={() => f.agir(() => validerNantissement(n.id), (r) => {
                  const s = (r as { statut: string }).statut;
                  return s === 'ACTIF' ? `${n.numero} en vigueur : titres nantis, frais passés.` : s === 'LEVE' ? `${n.numero} levé : titres libérés.` : `${n.numero} validé à ce niveau.`;
                })}
                rejeter={(m) => f.agir(() => rejeterNantissement(n.id, m), n.statut === 'MAINLEVEE_EN_ATTENTE' ? `Mainlevée de ${n.numero} rejetée : le nantissement reste en vigueur.` : `${n.numero} rejeté.`)}
              />
              {seanceOuverte && saisir && f.fiche.actions.mainlevee && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="section-titre">Mainlevée</div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Frais SDB (HT)</label>
                      <input className="input num" inputMode="decimal" value={mainlevee.fraisSdb} placeholder="0"
                        onChange={(e) => setMainlevee({ ...mainlevee, fraisSdb: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Frais du dépositaire</label>
                      <input className="input num" inputMode="decimal" value={mainlevee.fraisDepositaire} placeholder="0"
                        onChange={(e) => setMainlevee({ ...mainlevee, fraisDepositaire: e.target.value })} />
                    </div>
                  </div>
                  <button type="button" className="btn" disabled={f.occupe}
                    onClick={() => f.agir(() => demanderMainlevee(n.id, {
                      fraisSdb: nombreOuNul(mainlevee.fraisSdb) ?? 0, fraisDepositaire: nombreOuNul(mainlevee.fraisDepositaire) ?? 0,
                    }), (r) => `Mainlevée de ${n.numero} demandée (${(r as { operation: string }).operation}) : en attente de validation.`)}>
                    <Unlock /> Demander la mainlevée
                  </button>
                </div>
              )}
              <ActionMotivee visible={seanceOuverte && saisir && f.fiche.actions.annuler} occupe={f.occupe} libelle="Annuler le nantissement" icone={<Trash2 />}
                agir={(m) => f.agir(() => annulerNantissement(n.id, m), `${n.numero} annulé : titres et frais libérés.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez un nantissement pour en voir les titres, les frais et l’échéance." />
        )}
      </div>

      {formulaire && <FormulaireNantissement fermer={() => setFormulaire(false)} enregistre={(m) => { setFormulaire(false); setInfo(m); charger(); }} />}
    </div>
  );
}

interface LigneSaisie { cle: number; idTitre: number | null; quantite: string; cours: string }
const nouvelleLigne = (): LigneSaisie => ({ cle: Math.random(), idTitre: null, quantite: '', cours: '' });

function FormulaireNantissement(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [compteNantissement, setCompteNantissement] = useState<SituationCompte | null>(null);
  const [beneficiaire, setBeneficiaire] = useState<SocieteExterne | null>(null);
  const [positions, setPositions] = useState<PositionCompte[]>([]);
  const [v, setV] = useState({ dateFin: '', motif: '', reference: '', fraisDepositaire: '' });
  const [lignes, setLignes] = useState<LigneSaisie[]>([nouvelleLigne()]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [autreCompte, setAutreCompte] = useState(false);

  useEffect(() => {
    setPositions([]);
    if (compte) positionsNantissement(compte.idCompteTitre).then(setPositions, (e) => setErreur(messageErreur(e)));
  }, [compte?.idCompteTitre]);

  const maj = (cle: number, p: Partial<LigneSaisie>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...p } : l)));
  const valorisation = lignes.reduce((s, l) => {
    const p = positions.find((x) => x.idTitre === l.idTitre);
    return s + (enNombre(l.quantite) || 0) * (nombreOuNul(l.cours) ?? p?.cours ?? p?.cmp ?? 0);
  }, 0);
  const pret = compte && beneficiaire && v.motif.trim().length >= 3 && lignes.every((l) => {
    const p = positions.find((x) => x.idTitre === l.idTitre);
    const q = enNombre(l.quantite);
    return p && Number.isInteger(q) && q > 0 && q <= p.disponible;
  });

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await saisirNantissement({
        idCompteTitre: compte!.idCompteTitre, idCompteNantissement: compteNantissement?.idCompteTitre ?? null, idSocieteBeneficiaire: beneficiaire!.id,
        dateFin: v.dateFin || null, motif: v.motif.trim(), referenceDepositaire: v.reference.trim() || null,
        fraisDepositaire: nombreOuNul(v.fraisDepositaire) ?? 0,
        lignes: lignes.map((l) => ({ idTitre: l.idTitre!, quantite: enNombre(l.quantite), cours: nombreOuNul(l.cours) })),
      });
      props.enregistre(`${r.numero} enregistré : ${montant(r.valorisation)} nantis à la validation, ${montant(r.frais)} de frais réservés.`);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Nouveau nantissement</h3>
          <div className="muted">Les titres sont réservés aussitôt et deviennent nantis à la validation ; les frais sont réservés sur le compte espèces.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          {compte ? <CompteChoisi compte={compte} changer={() => { setCompte(null); setLignes([nouvelleLigne()]); }} />
            : <ChoixCompte choisir={setCompte} chercher={comptesNantissement} autoFocus />}
          <div className="form-grid">
            <div className="field span-2">
              <label>Bénéficiaire *</label>
              <ChoixRecherche chercher={beneficiairesNantissement} valeur={beneficiaire} changer={setBeneficiaire} placeholder="Banque bénéficiaire…"
                libelle={(s) => `${s.raisonSociale}${s.sigle ? ` (${s.sigle})` : ''}`} />
            </div>
            <div className="field">
              <label>Échéance</label>
              <input className="input" type="date" value={v.dateFin} onChange={(e) => setV({ ...v, dateFin: e.target.value })} />
            </div>
            <div className="field">
              <label>Référence au dépositaire</label>
              <input className="input" value={v.reference} maxLength={128} onChange={(e) => setV({ ...v, reference: e.target.value })} />
            </div>
            <div className="field span-2">
              <label>Motif *</label>
              <input className="input" value={v.motif} maxLength={1000} onChange={(e) => setV({ ...v, motif: e.target.value })} placeholder="Garantie d’un crédit…" />
            </div>
            <div className="field">
              <label>Frais du dépositaire</label>
              <input className="input num" inputMode="decimal" value={v.fraisDepositaire} onChange={(e) => setV({ ...v, fraisDepositaire: e.target.value })} placeholder="0" />
            </div>
            <div className="field">
              <label>Compte de nantissement</label>
              {compteNantissement ? <CompteChoisi compte={compteNantissement} changer={() => setCompteNantissement(null)} />
                : autreCompte ? <ChoixCompte choisir={setCompteNantissement} chercher={comptesNantissement} exclus={compte ? [compte.idCompteTitre] : []} />
                  : <button type="button" className="btn success" onClick={() => setAutreCompte(true)}>Indiquer un compte (facultatif)</button>}
            </div>
          </div>

          <div className="section-titre">Titres nantis</div>
          {lignes.map((l) => {
            const p = positions.find((x) => x.idTitre === l.idTitre);
            return (
              <div key={l.cle} className="form-grid">
                <div className="field span-2">
                  <label>Titre *</label>
                  <select className="input" value={l.idTitre ?? ''} disabled={!compte} onChange={(e) => maj(l.cle, { idTitre: Number(e.target.value) || null })}>
                    <option value="">{compte ? '— Titre détenu —' : 'Choisissez d’abord le compte'}</option>
                    {positions.map((x) => <option key={x.idTitre} value={x.idTitre}>{x.code} · {nombre(x.disponible)} disponibles{x.nantie ? ` · ${nombre(x.nantie)} déjà nantis` : ''}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Quantité *</label>
                  <input className="input num" inputMode="numeric" value={l.quantite} onChange={(e) => maj(l.cle, { quantite: e.target.value })} />
                </div>
                <div className="field">
                  <label>Cours de valorisation</label>
                  <input className="input num" inputMode="decimal" value={l.cours} onChange={(e) => maj(l.cle, { cours: e.target.value })}
                    placeholder={p?.cours != null ? `Dernier cours ${nombre(p.cours)}` : p?.cmp != null ? `CMP ${nombre(p.cmp)}` : ''} />
                </div>
                <div className="field" style={{ alignSelf: 'end' }}>
                  {lignes.length > 1 && <button type="button" className="btn danger" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}><Trash2 /> Retirer</button>}
                </div>
              </div>
            );
          })}
          <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} disabled={lignes.length >= 50} onClick={() => setLignes((ls) => [...ls, nouvelleLigne()])}>
            <Plus /> Ajouter un titre
          </button>
        </div>
        <div className="modal-foot">
          <span className="grow small muted">Valorisation estimée : {montant(valorisation)} · commission calculée à l’enregistrement</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer le nantissement</button>
        </div>
      </div>
    </div>
  );
}
