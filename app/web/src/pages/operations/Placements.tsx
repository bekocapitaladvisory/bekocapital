import { AlertTriangle, CheckCircle, Landmark, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  ONGLETS_PLACEMENT,
  fichePlacement,
  listerPlacements,
  messageErreur,
  optionsPlacements,
  rejeterPlacement,
  saisirPlacement,
  saisirRemboursementPlacement,
  validerPlacement,
  validerRemboursementPlacement,
  type FichePlacement,
  type OngletPlacement,
  type Page,
  type Placement,
  comptesOrdres,
  type SaisiePlacement,
  type SituationCompte,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import {
  ActionsValidation, Erreur, Etapes, FicheVide, LigneVide, Onglets, Recherche, Statut, enNombre, useFiche, useOnglet,
} from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_ONGLET: Record<OngletPlacement, string> = {
  EN_ATTENTE: 'À valider', VALIDE: 'En cours', REMBOURSE: 'Remboursés', ANNULE: 'Annulés',
};

export default function Placements() {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletPlacement>(ONGLETS_PLACEMENT);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Placement> | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const seanceOuverte = Boolean(seance?.ouverte);
  const saisir = peut('PLACEMENT.SAISIR');

  const chargerListe = () => listerPlacements(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
  const f = useFiche(fichePlacement, chargerListe, setInfo);
  useEffect(() => { chargerListe(); }, [onglet, recherche, page]);

  const p = f.fiche?.placement;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Dépôts à terme</h1>
          <div className="muted">
            Placement des liquidités du client auprès d'une banque (EXF-175) : souscription, réservation des espèces, validation à quatre yeux,
            remboursements du capital et versement des intérêts (EXF-292).
          </div>
        </div>
        {saisir && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Nouveau dépôt
          </button>
        )}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <Erreur message={f.erreur} />

      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_PLACEMENT} libelles={LIBELLES_ONGLET} actif={onglet} compteurs={null} />
          <Recherche placeholder="N°, compte, client, titre, banque…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Placement</th><th>Compte</th><th>Titre / banque</th><th className="num">Montant</th><th className="num">Taux</th><th>Échéance</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateOperation)}</div></td>
                    <td className="small"><InputListe compte={x.compte} client={x.client} /></td>
                    <td className="small">{x.titre}<div className="xs muted">{x.banque}</div></td>
                    <td className="num nowrap">{montant(x.montant)}</td>
                    <td className="num">{nombre(x.tauxClient)} %</td>
                    <td className="nowrap small">{jour(x.dateFin)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={6} texte="Aucun placement dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && p ? (
          <DetailPlacement fiche={f.fiche} seanceOuverte={seanceOuverte} occupe={f.occupe}
            valider={() => f.agir(() => validerPlacement(p.id), `${p.numero} validé : espèces réservées et passées à l'échéance.`)}
            rejeter={(m) => f.agir(() => rejeterPlacement(p.id, m), `${p.numero} rejeté.`)}
            rembourser={(corps) => f.agir(() => saisirRemboursementPlacement(p.id, corps), 'Remboursement saisi : à valider.')}
            validerRemb={(id, num) => f.agir(() => validerRemboursementPlacement(id), `${num} validé.`)}
          />
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez un dépôt pour voir le détail, les remboursements et la validation." />
        )}
      </div>

      {formulaire && <FormulairePlacement fermer={() => setFormulaire(false)} enregistre={(m) => { setFormulaire(false); setInfo(m); chargerListe(); }} />}
    </div>
  );
}

function InputListe({ compte, client }: { compte: string; client: string | null }) {
  return <><span className="mono">{compte}</span>{client ? <div className="xs muted ellipse">{client}</div> : null}</>;
}

function DetailPlacement(props: {
  fiche: FichePlacement; seanceOuverte: boolean; occupe: boolean;
  valider: () => void; rejeter: (motif: string) => void;
  rembourser: (corps: { capitalRembourse: number; interetsPayes: number; montantIrcm?: number }) => void;
  validerRemb: (id: number, numero: string) => void;
}) {
  const { peut } = useSession();
  const p = props.fiche.placement;
  const [capital, setCapital] = useState('');
  const [interets, setInterets] = useState('');
  const restant = p.capitalRestant ?? (p.montant - p.capitalRembourse);

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete apport">
        <div className="row-between">
          <span className="type"><Landmark /> Dépôt à terme</span>
          <Statut statut={p.statut} libelles={LIBELLES_ONGLET} />
        </div>
        <div className="montant-principal">{montant(p.montant)}</div>
        <div className="small"><span className="mono">{p.numero}</span> · {p.libelle ?? '—'}</div>
      </div>
      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Compte</dt><dd><InputListe compte={p.compte} client={p.client} /></dd>
          <dt>Titre DAT</dt><dd className="mono">{p.titre}</dd>
          <dt>Banque</dt><dd>{p.banque}</dd>
          <dt>Période</dt><dd>{jour(p.dateDebut)} → {jour(p.dateFin)}</dd>
          <dt>Taux client</dt><dd>{nombre(p.tauxClient)} %</dd>
          <dt>Capital remboursé</dt><dd>{montant(p.capitalRembourse)}{restant > 0 ? ` · reste ${montant(restant)}` : ''}</dd>
          <dt>Saisi</dt><dd>{jour(p.dateOperation)} par {p.saisiPar}</dd>
        </dl>
        {props.fiche.remboursements.length > 0 && (
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Remboursement</th><th className="num">Capital</th><th className="num">Intérêts</th><th>Statut</th><th></th></tr></thead>
              <tbody>
                {props.fiche.remboursements.map((r) => (
                  <tr key={r.id}>
                    <td className="mono small">{r.numero}<div className="xs muted">{jour(r.dateOperation)}</div></td>
                    <td className="num">{montant(r.capitalRembourse)}</td>
                    <td className="num">{montant(r.interetsPayes)}</td>
                    <td><Statut statut={r.statut} libelles={{ EN_ATTENTE: 'À valider', VALIDEE: 'Validé', REJETEE: 'Rejeté', ANNULEE: 'Annulé' }} /></td>
                    <td>
                      {props.seanceOuverte && r.statut === 'EN_ATTENTE' && peut('PLACEMENT.VALIDER') && (
                        <button type="button" className="btn sm primary" disabled={props.occupe} onClick={() => props.validerRemb(r.id, r.numero)}>Valider</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Etapes etapes={props.fiche.etapes} />
        <ActionsValidation
          visible={props.seanceOuverte && p.statut === 'EN_ATTENTE' && peut('PLACEMENT.VALIDER')}
          validation={props.fiche.validation} occupe={props.occupe} libelleValider="Valider le placement"
          valider={props.valider} rejeter={props.rejeter}
        />
        {props.seanceOuverte && p.statut === 'VALIDE' && restant > 0 && peut('PLACEMENT.SAISIR') && (
          <form className="stack bordered pad" onSubmit={(e) => {
            e.preventDefault();
            props.rembourser({ capitalRembourse: enNombre(capital), interetsPayes: enNombre(interets), montantIrcm: 0 });
            setCapital(''); setInterets('');
          }}>
            <div className="small bold">Remboursement</div>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <div className="field"><label>Capital</label>
                <input className="input num" value={capital} onChange={(e) => setCapital(e.target.value)} placeholder={String(restant)} required /></div>
              <div className="field"><label>Intérêts versés</label>
                <input className="input num" value={interets} onChange={(e) => setInterets(e.target.value)} required /></div>
              <button type="submit" className="btn primary" disabled={props.occupe}>Saisir le remboursement</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function FormulairePlacement(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [opts, setOpts] = useState<Awaited<ReturnType<typeof optionsPlacements>> | null>(null);
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [idTitre, setIdTitre] = useState('');
  const [idBanque, setIdBanque] = useState('');
  const [montant, setMontant] = useState('');
  const [taux, setTaux] = useState('');
  const [debut, setDebut] = useState('');
  const [fin, setFin] = useState('');
  const [libelle, setLibelle] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => { optionsPlacements().then((o) => { setOpts(o); setDebut(o.seance?.dateSeance ?? ''); }); }, []);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    if (!compte || !opts) return;
    setEnvoi(true);
    setErreur(null);
    const corps: SaisiePlacement = {
      idCompteTitre: compte.idCompteTitre, idTitre: Number(idTitre), idSociete: Number(idBanque),
      montant: enNombre(montant), tauxClient: enNombre(taux), dateDebut: debut, dateFin: fin,
      libelle: libelle.trim() || null, reconductionTacite: false,
    };
    try {
      const r = await saisirPlacement(corps);
      props.enregistre(`Placement ${r.numero} saisi : en attente de validation.`);
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center" onClick={props.fermer} role="presentation">
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="modal-head"><h3>Nouveau dépôt à terme</h3></div>
        <form className="modal-body stack" onSubmit={soumettre}>
          {compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} chercher={comptesOrdres} autoFocus />}
          {opts && (
            <>
              <div className="field"><label>Titre DAT *</label>
                <select className="input" value={idTitre} onChange={(e) => setIdTitre(e.target.value)} required>
                  <option value="">— Choisir —</option>
                  {opts.titres.map((t) => <option key={t.id} value={t.id}>{t.code} — {t.libelle}</option>)}
                </select>
                {!opts.titres.length && (
                  <span className="hint">Aucun titre DAT actif : créez-le dans Référentiels › Instruments financiers, onglet DAT.</span>
                )}
              </div>
              <div className="field"><label>Banque dépositaire *</label>
                <select className="input" value={idBanque} onChange={(e) => setIdBanque(e.target.value)} required>
                  <option value="">— Choisir —</option>
                  {opts.banques.map((b) => <option key={b.id} value={b.id}>{b.libelle}</option>)}
                </select>
              </div>
            </>
          )}
          <div className="row" style={{ gap: 12 }}>
            <div className="field flex1"><label>Montant (FCFA) *</label><input className="input num" value={montant} onChange={(e) => setMontant(e.target.value)} required /></div>
            <div className="field" style={{ width: 120 }}><label>Taux % *</label><input className="input num" value={taux} onChange={(e) => setTaux(e.target.value)} required /></div>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <div className="field flex1"><label>Début *</label><input type="date" className="input" value={debut} onChange={(e) => setDebut(e.target.value)} required /></div>
            <div className="field flex1"><label>Fin *</label><input type="date" className="input" value={fin} onChange={(e) => setFin(e.target.value)} required /></div>
          </div>
          <div className="field"><label>Libellé</label><input className="input" value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={255} /></div>
          {erreur && <div className="banner err">{erreur}</div>}
          <div className="modal-foot row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
            <button type="submit" className="btn primary" disabled={envoi || !compte}>Enregistrer</button>
          </div>
        </form>
      </div>
    </div>
  );
}