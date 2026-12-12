import {
  AlertTriangle, CheckCircle, Download, FileText, FileUp, Gavel, Lock, Pencil, Percent, Plus, Send, Trash2, UserPlus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ONGLETS_ADJUDICATION, ONGLETS_CIRCUIT, ONGLETS_SOUSCRIPTION, allouerSouscription, annulerAdjudication, annulerLigneSouscription,
  annulerSouscription, avisSouscription, cloturerSouscription, comptesSouscription, compteursAdjudications, compteursSouscriptions,
  corrigerLigneSouscription, creerAdjudication, estimerSouscription, ficheAdjudication, ficheLigneSouscription, ficheSouscription,
  fichierSoumissions, formatImportSouscriptions, formatResultatsAdjudication, importerResultatsAdjudication, importerSouscriptions,
  listerAdjudications, listerLignesSouscription, listerSouscriptions, lotsSouscriptions, messageErreur, ouvrirSouscription,
  rejeterLigneSouscription, retirerSoumission, saisirLigneSouscription, saisirResultatSoumission, servirAdjudication, soumettreAdjudication,
  titresSouscriptibles, transmettreAdjudication, validerLigneSouscription,
  type Adjudication, type AvisSouscription, type CalculSouscription, type LigneSouscription, type OngletAdjudication, type OngletCircuit,
  type OngletSouscription, type Page, type SaisieLigneSouscription, type SituationCompte, type Soumission, type Souscription,
  type TitreSouscriptible,
} from '../../api';
import { ChoixRecherche } from '../../components/Choix';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import { DocChamps, DocSection, DocumentOfficiel } from '../../components/DocumentOfficiel';
import { DialogueImport, LotsImportes } from '../../components/ImportFichier';
import { Apercu, useEnteteEdition } from '../../components/Impression';
import Pagination from '../../components/Pagination';
import {
  ActionMotivee, ActionsValidation, Erreur, Etapes, FicheVide, LIBELLES_CIRCUIT, LigneVide, LignesFrais, Onglets, Pieces, Recherche, Statut,
  enNombre, nombreOuNul, useFiche, useOnglet,
} from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_SOUSCRIPTION: Record<OngletSouscription, string> = { OUVERTE: 'Ouvertes', CLOTUREE: 'Clôturées', ANNULEE: 'Annulées' };
const STATUTS_ENTETE: Record<string, string> = { EN_ATTENTE: 'Ouverte', VALIDEE: 'Clôturée', ANNULEE: 'Annulée' };
const BADGE_ENTETE: Record<string, string> = { EN_ATTENTE: 'OUVERTE', VALIDEE: 'CLOTUREE', ANNULEE: 'ANNULEE' };
const STATUTS_LIGNE: Record<string, string> = { EN_ATTENTE: 'À valider', REJETEE: 'Rejetée', VALIDEE: 'Validée', ANNULEE: 'Annulée' };
const LIBELLES_ADJUDICATION: Record<OngletAdjudication, string> = {
  OUVERTE: 'Ouvertes', SOUMISE: 'Soumises', RESULTATS: 'Résultats reçus', SERVIE: 'Servies', ANNULEE: 'Annulées',
};
const TYPES: Record<string, string> = { ACT: 'Action', OBL: 'Obligation', BON: 'Bon' };

type Vue = 'souscriptions' | 'lignes' | 'adjudications' | 'imports';

export default function Souscriptions() {
  const { peut, seance } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const vue = (lire('vue') || 'souscriptions') as Vue;
  const [info, setInfo] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [dialogue, setDialogue] = useState<'ouvrir' | 'importer' | 'adjudication' | null>(null);
  const seanceOuverte = Boolean(seance?.ouverte);
  const gerer = peut('SOUSCRIPTION.GERER');
  const saisir = peut('SOUSCRIPTION.SAISIR');
  const enregistre = (m: string) => { setDialogue(null); setInfo(m); setVersion((v) => v + 1); };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Marché primaire</h1>
          <div className="muted">
            Souscriptions aux émissions d’actions, d’obligations et de bons (EXF-150 à EXF-152, RGM-040) : ouverture par titre, souscriptions
            de compte avec décote, surcote et intérêts précomptés, provision réservée, allocation au prorata ; adjudications de titres publics
            (EXF-153) servies en souscriptions.
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {saisir && vue === 'imports' && (
            <button type="button" className="btn" disabled={!seanceOuverte} onClick={() => setDialogue('importer')}><FileUp /> Importer des souscriptions</button>
          )}
          {gerer && vue === 'adjudications' && (
            <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setDialogue('adjudication')}><Gavel /> Nouvelle adjudication</button>
          )}
          {gerer && vue !== 'adjudications' && (
            <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setDialogue('ouvrir')}><Plus /> Ouvrir une souscription</button>
          )}
        </div>
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="segmente">
        <button type="button" className={vue === 'souscriptions' ? 'on' : ''} onClick={() => modifier({ vue: '', onglet: '', q: '' })}>Souscriptions</button>
        <button type="button" className={vue === 'lignes' ? 'on' : ''} onClick={() => modifier({ vue: 'lignes', onglet: '', q: '' })}>Souscriptions de compte</button>
        <button type="button" className={vue === 'adjudications' ? 'on' : ''} onClick={() => modifier({ vue: 'adjudications', onglet: '', q: '' })}>Adjudications</button>
        {saisir && <button type="button" className={vue === 'imports' ? 'on' : ''} onClick={() => modifier({ vue: 'imports', onglet: '', q: '' })}>Fichiers importés</button>}
      </div>

      {vue === 'souscriptions' && <Entetes key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}
      {vue === 'lignes' && <Lignes key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}
      {vue === 'adjudications' && <Adjudications key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}
      {vue === 'imports' && <LotsImportes key={version} charger={lotsSouscriptions} vide="Aucun fichier de souscriptions importé." />}

      {dialogue === 'ouvrir' && <FormulaireOuverture fermer={() => setDialogue(null)} enregistre={enregistre} />}
      {dialogue === 'adjudication' && <FormulaireAdjudication fermer={() => setDialogue(null)} enregistre={enregistre} />}
      {dialogue === 'importer' && (
        <DialogueImport
          titre="Importer un fichier de souscriptions"
          description="Une ligne par souscription de compte, rattachée à une souscription ouverte par son numéro. Chaque ligne suit le circuit d’une saisie : provision réservée, validation par un second intervenant."
          format={formatImportSouscriptions}
          descriptions={{
            souscription: 'Numéro de la souscription ouverte (SOU-…)', compte: 'Numéro du compte titres', quantite: 'Nombre de titres souscrits',
            prix: 'Prix unitaire ; à défaut, celui de la souscription', tauxDecote: 'Décote accordée au client (%)', tauxSurcote: 'Surcote (%)',
            tauxDecoteMarche: 'Décote obtenue du marché (%)', sansFlux: 'OUI pour une souscription sans flux financier',
          }}
          exemple={{ souscription: 'SOU-2026-000001', compte: '0101000123', quantite: '100', prix: '10000', tauxDecote: '', tauxSurcote: '', tauxDecoteMarche: '', sansFlux: '' }}
          importer={importerSouscriptions}
          importe={() => setVersion((v) => v + 1)}
          fermer={() => setDialogue(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Souscriptions (en-têtes)

function Entetes(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletSouscription>(ONGLETS_SOUSCRIPTION);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Souscription> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletSouscription, number> | null>(null);
  const [saisie, setSaisie] = useState<Souscription | null>(null);
  const [offerte, setOfferte] = useState('');
  const charger = () => {
    listerSouscriptions(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursSouscriptions().then((c) => setCompteurs(c.souscriptions), () => undefined);
  };
  const f = useFiche(ficheSouscription, charger, props.annoncer);
  useEffect(charger, [onglet, recherche, page]);
  const s = f.fiche?.souscription;
  const gerer = peut('SOUSCRIPTION.GERER');

  return (
    <>
      <Erreur message={f.erreur} />
      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_SOUSCRIPTION} libelles={LIBELLES_SOUSCRIPTION} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° de souscription, titre, libellé…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Souscription</th><th>Titre</th><th className="num">Prix</th><th className="num">Demandes</th><th className="num">Net</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateOperation)}</div></td>
                    <td className="small"><span className="mono">{x.titre}</span> <span className="muted">{TYPES[x.typeTitre] ?? x.typeTitre}</span></td>
                    <td className="num nowrap">{x.prixUnitaire != null ? nombre(x.prixUnitaire) : '—'}</td>
                    <td className="num nowrap">{nombre(x.quantite)}<div className="xs muted">{x.lignes} compte(s){x.enCours ? ` · ${x.enCours} en cours` : ''}</div></td>
                    <td className="num nowrap bold">{nombre(x.net)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucune souscription dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && s ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete apport">
              <div className="row-between">
                <span className="type"><Percent /> Souscription · {s.titre}</span>
                <Statut statut={BADGE_ENTETE[s.statut] ?? s.statut} libelles={{ [BADGE_ENTETE[s.statut] ?? s.statut]: STATUTS_ENTETE[s.statut] ?? s.statut }} />
              </div>
              <div className="montant-principal">{nombre(s.quantite)} titres demandés</div>
              <div className="small"><span className="mono">{s.numero}</span> · {s.libelle ?? ''}</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Titre</dt><dd>{s.titreLibelle} · {TYPES[s.typeTitre] ?? s.typeTitre}</dd>
                <dt>Prix unitaire</dt><dd>{s.prixUnitaire != null ? montant(s.prixUnitaire) : '—'}{s.valeurNominale ? ` · nominal ${nombre(s.valeurNominale)}` : ''}</dd>
                <dt>Date de valeur</dt><dd>{jour(s.dateValeur)}</dd>
                <dt>Souscriptions</dt><dd>{s.lignes} compte(s) · {s.enCours} en cours · net {montant(s.net)}</dd>
                <dt>Ouverte</dt><dd>{jour(s.dateOperation)} par {s.creePar}</dd>
              </dl>
              {f.fiche.lignes.length > 0 && (
                <div className="table-wrap" style={{ maxHeight: 260 }}>
                  <table className="tbl dense">
                    <thead><tr><th>Compte</th><th className="num">Qté</th><th className="num">Net</th><th>Statut</th></tr></thead>
                    <tbody>
                      {f.fiche.lignes.map((l) => (
                        <tr key={l.id}>
                          <td className="small"><span className="mono">{l.compte}</span><div className="xs muted ellipse">{l.client ?? ''}</div></td>
                          <td className="num">{nombre(l.quantite)}</td>
                          <td className="num">{l.net != null ? nombre(l.net) : '—'}</td>
                          <td><Statut statut={l.statut} libelles={STATUTS_LIGNE} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {props.seanceOuverte && f.fiche.actions.saisir && peut('SOUSCRIPTION.SAISIR') && (
                <button type="button" className="btn primary" onClick={() => setSaisie(s)}><UserPlus /> Souscrire pour un compte</button>
              )}
              {props.seanceOuverte && gerer && f.fiche.actions.allouer && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="section-titre">Allocation</div>
                  <div className="small muted">Si la demande dépasse l’offre, chaque souscription non validée est servie au prorata, arrondie au titre inférieur.</div>
                  <div className="row" style={{ gap: 8 }}>
                    <input className="input num" inputMode="numeric" value={offerte} onChange={(e) => setOfferte(e.target.value)} placeholder="Quantité offerte" />
                    <button type="button" className="btn" disabled={f.occupe || !(enNombre(offerte) > 0)}
                      onClick={() => f.agir(() => allouerSouscription(s.id, enNombre(offerte)), (r) => {
                        const a = r as { demande: number; taux: number; annulees: number };
                        return a.taux >= 100 ? `Demande (${nombre(a.demande)}) couverte : aucune réduction.` : `Allocation à ${nombre(a.taux, 2)} % : ${a.annulees} souscription(s) non servie(s) annulée(s).`;
                      })}>
                      Allouer
                    </button>
                  </div>
                </div>
              )}
              {props.seanceOuverte && gerer && f.fiche.actions.cloturer && (
                <button type="button" className="btn" disabled={f.occupe}
                  onClick={() => f.agir(() => cloturerSouscription(s.id), `${s.numero} clôturée : elle ne reçoit plus de souscription.`)}>
                  <Lock /> Clôturer la souscription
                </button>
              )}
              {s.statut === 'EN_ATTENTE' && !f.fiche.actions.cloturer && s.enCours > 0 && (
                <div className="xs muted">{s.enCours} souscription(s) de compte à valider ou annuler avant la clôture.</div>
              )}
              <ActionMotivee visible={props.seanceOuverte && gerer && f.fiche.actions.annuler} occupe={f.occupe} libelle="Annuler la souscription"
                agir={(m) => f.agir(() => annulerSouscription(s.id, m), `${s.numero} annulée.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une souscription pour en voir les demandes, l’allocation et la clôture." />
        )}
      </div>
      {saisie && (
        <FormulaireLigne souscription={saisie} ligne={null} fermer={() => setSaisie(null)}
          enregistre={(m) => { setSaisie(null); props.annoncer(m); charger(); void f.ouvrir(saisie.id); }} />
      )}
    </>
  );
}

function FormulaireOuverture(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const { seance } = useSession();
  const [titre, setTitre] = useState<TitreSouscriptible | null>(null);
  const [prix, setPrix] = useState('');
  const [dateValeur, setDateValeur] = useState('');
  const [libelle, setLibelle] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const pret = titre && !titre.ouverte && enNombre(prix) > 0 && dateValeur;

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await ouvrirSouscription({ idTitre: titre!.id, prixUnitaire: enNombre(prix), dateValeur, libelle: libelle.trim() || null });
      props.enregistre(`${r.numero} ouverte : elle reçoit les souscriptions de compte.`);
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
          <h3>Ouvrir une souscription</h3>
          <div className="muted">Une seule souscription ouverte à la fois par titre (RGM-040). Le titre doit être actif et non échu.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          <div className="form-grid">
            <div className="field span-2">
              <label>Titre émis *</label>
              <ChoixRecherche chercher={titresSouscriptibles} valeur={titre} placeholder="Code, libellé ou ISIN"
                changer={(t) => { setTitre(t); if (t?.coursSouscription && !prix) setPrix(String(t.coursSouscription)); }}
                libelle={(t) => `${t.code} · ${t.libelle} · ${TYPES[t.typeTitre]}${t.ouverte ? ` · déjà ouverte (${t.ouverte})` : ''}`} />
              {titre?.ouverte && <span className="xs">Une souscription est déjà ouverte sur ce titre ({titre.ouverte}).</span>}
            </div>
            <div className="field">
              <label>Prix unitaire *</label>
              <input className="input num" inputMode="decimal" value={prix} onChange={(e) => setPrix(e.target.value)}
                placeholder={titre?.valeurNominale ? `Nominal ${nombre(titre.valeurNominale)}` : ''} />
            </div>
            <div className="field">
              <label>Date de valeur *</label>
              <input className="input" type="date" min={seance?.ouverte?.dateSeance} value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
            </div>
            <div className="field span-2">
              <label>Libellé</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder={titre ? `Souscription ${titre.code}` : ''} />
            </div>
          </div>
          {titre && (
            <div className="small muted">
              {TYPES[titre.typeTitre]}{titre.echeance ? ` · échéance ${jour(titre.echeance)}` : ''}{titre.tauxBon != null ? ` · taux ${nombre(titre.tauxBon, 4)} %` : ''}
              {titre.tauxNet != null ? ` · taux net ${nombre(titre.tauxNet, 4)} %` : ''}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Ouvrir</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Souscriptions de compte

function Lignes(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletCircuit>(ONGLETS_CIRCUIT);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<LigneSouscription> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletCircuit, number> | null>(null);
  const [correction, setCorrection] = useState<LigneSouscription | null>(null);
  const [avis, setAvis] = useState<number | null>(null);
  const charger = () => {
    listerLignesSouscription(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursSouscriptions().then((c) => setCompteurs(c.lignes), () => undefined);
  };
  const f = useFiche(ficheLigneSouscription, charger, props.annoncer);
  useEffect(charger, [onglet, recherche, page]);
  const l = f.fiche?.ligne;

  return (
    <>
      <Erreur message={f.erreur} />
      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_CIRCUIT} libelles={LIBELLES_CIRCUIT} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° d’opération ou de souscription, compte, client, titre…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Opération</th><th>Client</th><th>Titre</th><th className="num">Qté × prix</th><th className="num">Net</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero ?? '—'}<div className="xs muted">{x.souscription}</div></td>
                    <td><div className="ellipse">{x.client ?? '—'}</div><div className="xs muted mono">{x.compte}</div></td>
                    <td className="mono small">{x.titre}</td>
                    <td className="num nowrap">{nombre(x.quantite)} × {x.prix != null ? nombre(x.prix) : '—'}</td>
                    <td className="num nowrap bold">{x.net != null ? nombre(x.net) : '—'}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucune souscription de compte dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && l ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete retrait">
              <div className="row-between">
                <span className="type"><Percent /> Souscription · {l.titre}</span>
                <Statut statut={l.statut} libelles={STATUTS_LIGNE} />
              </div>
              <div className="montant-principal">{l.net != null ? montant(l.net) : '—'}</div>
              <div className="small"><span className="mono">{l.numero ?? '—'}</span> · {l.client ?? ''} · <span className="mono">{l.compte}</span></div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Souscription</dt><dd className="mono">{l.souscription}</dd>
                <dt>Montant brut</dt><dd>{nombre(l.quantite)} × {l.prix != null ? nombre(l.prix) : '—'} = {l.brut != null ? montant(l.brut) : '—'}</dd>
                {l.decote ? (<><dt>Décote</dt><dd>{nombre(l.tauxDecote, 4)} % · − {montant(l.decote)}</dd></>) : null}
                {l.surcote ? (<><dt>Surcote</dt><dd>{nombre(l.tauxSurcote, 4)} % · + {montant(l.surcote)}</dd></>) : null}
                {l.precompte ? (<><dt>Intérêts précomptés</dt><dd>{nombre(l.tauxPrecompte, 4)} % · − {montant(l.precompte)}</dd></>) : null}
                {l.interets > 0 && (<><dt>Intérêts courus</dt><dd>{montant(l.interets)}</dd></>)}
                <LignesFrais frais={f.fiche.frais} />
                <dt><strong>Net débité</strong></dt><dd><strong>{l.net != null ? montant(l.net) : '—'}</strong>{l.sansFluxFinancier ? ' · sans flux financier' : ''}</dd>
                {l.marge != null && (<><dt>Marge de la société</dt><dd>{montant(l.marge)}{l.tauxMarge != null ? ` · ${nombre(l.tauxMarge, 4)} %` : ''}</dd></>)}
                <dt>Valeur</dt><dd>{jour(l.dateValeur)} · saisi par {l.saisiPar}</dd>
                <Pieces pieces={[f.fiche.piece]} />
                {l.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{l.motifAnnulation}</dd></>)}
              </dl>
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={props.seanceOuverte && l.statut === 'EN_ATTENTE' && peut('SOUSCRIPTION.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe} libelleValider="Valider la souscription"
                valider={() => f.agir(() => validerLigneSouscription(l.id), (r) => `${l.numero} ${(r as { statut: string }).statut === 'VALIDEE' ? 'validée : titres, espèces et pièce passés' : 'validée à ce niveau'}.`)}
                rejeter={(m) => f.agir(() => rejeterLigneSouscription(l.id, m), `${l.numero} rejetée : renvoyée à son auteur.`)}
              />
              {props.seanceOuverte && f.fiche.actions.corriger && peut('SOUSCRIPTION.SAISIR') && (
                <button type="button" className="btn" onClick={() => setCorrection(l)}><Pencil /> Corriger et soumettre</button>
              )}
              {f.fiche.actions.avis && <button type="button" className="btn" onClick={() => setAvis(l.id)}><FileText /> Avis de souscription</button>}
              <ActionMotivee visible={props.seanceOuverte && peut('SOUSCRIPTION.SAISIR') && f.fiche.actions.annuler} occupe={f.occupe}
                libelle="Annuler la souscription" agir={(m) => f.agir(() => annulerLigneSouscription(l.id, m), `${l.numero} annulée : la provision est libérée.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une souscription de compte pour en voir le calcul, les frais et la validation." />
        )}
      </div>
      {correction && (
        <FormulaireLigne souscription={null} ligne={correction} fermer={() => setCorrection(null)}
          enregistre={(m) => { setCorrection(null); props.annoncer(m); charger(); void f.ouvrir(correction.id); }} />
      )}
      {avis != null && <AvisImprimable id={avis} fermer={() => setAvis(null)} />}
    </>
  );
}

function FormulaireLigne(props: { souscription: Souscription | null; ligne: LigneSouscription | null; fermer: () => void; enregistre: (m: string) => void }) {
  const l = props.ligne;
  const idSouscription = props.souscription?.id ?? l!.idSouscription;
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [v, setV] = useState({
    quantite: l ? String(l.quantite) : '', prix: l?.prix != null ? String(l.prix) : '', tauxDecote: l?.tauxDecote ? String(l.tauxDecote) : '',
    tauxSurcote: l?.tauxSurcote ? String(l.tauxSurcote) : '', tauxPrecompte: l?.tauxPrecompte ? String(l.tauxPrecompte) : '',
    tauxDecoteMarche: l?.tauxDecoteMarche ? String(l.tauxDecoteMarche) : '', interets: '',
  });
  const [sansFlux, setSansFlux] = useState(l?.sansFluxFinancier ?? false);
  const [calcul, setCalcul] = useState<CalculSouscription | null>(null);
  const [erreurCalcul, setErreurCalcul] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const idCompte = l?.idCompteTitre ?? compte?.idCompteTitre ?? null;
  const q = enNombre(v.quantite);

  const saisie = (): SaisieLigneSouscription | null => (idCompte && Number.isInteger(q) && q > 0 ? {
    idCompteTitre: idCompte, quantite: q, prix: nombreOuNul(v.prix), tauxDecote: nombreOuNul(v.tauxDecote), tauxSurcote: nombreOuNul(v.tauxSurcote),
    tauxPrecompte: nombreOuNul(v.tauxPrecompte), tauxDecoteMarche: nombreOuNul(v.tauxDecoteMarche), interetsCourus: nombreOuNul(v.interets),
    sansFluxFinancier: sansFlux,
  } : null);
  const s = saisie();
  const cle = JSON.stringify(s);

  useEffect(() => {
    setCalcul(null);
    setErreurCalcul(null);
    if (!s) return;
    const t = setTimeout(() => estimerSouscription(idSouscription, s).then(setCalcul, (e) => setErreurCalcul(messageErreur(e))), 300);
    return () => clearTimeout(t);
  }, [cle]);

  const soumettre = async () => {
    if (!s) return;
    setEnvoi(true);
    setErreur(null);
    try {
      if (l) {
        await corrigerLigneSouscription(l.id, s);
        props.enregistre(`${l.numero} corrigée : elle repart à la validation.`);
      } else {
        const r = await saisirLigneSouscription(idSouscription, s);
        props.enregistre(`${r.numero} enregistrée (${montant(r.net)}${sansFlux ? '' : ' réservés'}) : en attente de validation.`);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const champ = (k: keyof typeof v, libelle: string, placeholder?: string) => (
    <div className="field">
      <label>{libelle}</label>
      <input className="input num" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={placeholder} />
    </div>
  );

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>{l ? `Corriger ${l.numero}` : `Souscrire à ${props.souscription!.numero} · ${props.souscription!.titre}`}</h3>
          <div className="muted">Le net (montant de souscription, intérêts courus et frais) est réservé sur le compte espèces ; ALR-021 si la provision manque.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          {l ? (
            <div className="compte-choisi"><div><span className="mono bold">{l.compte}</span><div className="small muted">{l.client ?? ''}</div></div></div>
          ) : compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} chercher={comptesSouscription} autoFocus />}
          <div className="form-grid">
            <div className="field">
              <label>Quantité *</label>
              <input className="input num" inputMode="numeric" value={v.quantite} onChange={(e) => setV({ ...v, quantite: e.target.value })} />
            </div>
            {champ('prix', 'Prix unitaire', props.souscription?.prixUnitaire != null ? `Souscription : ${nombre(props.souscription.prixUnitaire)}` : 'Prix de la souscription')}
            {champ('tauxDecote', 'Décote client (%)')}
            {champ('tauxSurcote', 'Surcote (%)')}
            {champ('tauxPrecompte', 'Intérêts précomptés (%)', 'Taux du bon')}
            {champ('tauxDecoteMarche', 'Décote marché (%)', 'Décote − surcote')}
            {champ('interets', 'Intérêts courus', 'Coupon couru')}
            <div className="field" style={{ alignSelf: 'end' }}>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={sansFlux} onChange={(e) => setSansFlux(e.target.checked)} /> Sans flux financier
              </label>
            </div>
          </div>
          {erreurCalcul && <div className="banner warn small"><AlertTriangle /> {erreurCalcul}</div>}
          {calcul && (
            <div className={`card ${calcul.provisionSuffisante ? '' : 'danger'}`}>
              <div className="card-body">
                <div className="section-titre">Calcul · valeur le {jour(calcul.dateValeur)}</div>
                <dl className="kv compact">
                  <dt>Montant brut</dt><dd>{nombre(q)} × {nombre(calcul.prix)} = {montant(calcul.brut)}</dd>
                  {calcul.decote > 0 && (<><dt>Décote</dt><dd>− {montant(calcul.decote)}</dd></>)}
                  {calcul.surcote > 0 && (<><dt>Surcote</dt><dd>+ {montant(calcul.surcote)}</dd></>)}
                  {calcul.precompte > 0 && (<><dt>Intérêts précomptés</dt><dd>{nombre(calcul.tauxPrecompte, 4)} % sur {calcul.jours} j · − {montant(calcul.precompte)}</dd></>)}
                  <dt>Montant de souscription</dt><dd>{montant(calcul.montantSouscription)}</dd>
                  {calcul.interets > 0 && (<><dt>Intérêts courus</dt><dd>{montant(calcul.interets)}</dd></>)}
                  <LignesFrais frais={calcul.frais.lignes} />
                  <dt><strong>Net à payer</strong></dt><dd><strong>{montant(calcul.net)}</strong></dd>
                  <dt>Marge de la société</dt><dd>{montant(calcul.marge)}</dd>
                  <dt>Provision du compte</dt><dd>{montant(calcul.provision)}</dd>
                </dl>
                {!calcul.provisionSuffisante && <div className="banner danger small" style={{ marginTop: 8 }}><AlertTriangle /> Provision insuffisante (ALR-021).</div>}
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!s || !calcul?.provisionSuffisante || envoi} onClick={soumettre}>
            {l ? 'Corriger et soumettre' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}

function AvisImprimable({ id, fermer }: { id: number; fermer: () => void }) {
  const entete = useEnteteEdition();
  const [avis, setAvis] = useState<AvisSouscription | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { avisSouscription(id).then(setAvis, (e) => setErreur(messageErreur(e))); }, [id]);
  const l = avis?.ligne;
  return (
    <Apercu
      titre="Avis de souscription"
      sousTitre={l ? `${l.numero} · ${l.client ?? l.compte}` : undefined}
      messageVide={erreur ?? undefined}
      fermer={fermer}
      feuille={l && avis ? (
        <DocumentOfficiel entete={entete} nature="Avis d’opéré" titre="Avis de souscription" reference={l.numero ?? ''} date={l.valideLe ?? l.dateOperation ?? aujourdhui()}
          sousTitre={`${l.titre} · ${l.titreLibelle}`}>
          <DocSection titre="Titulaire">
            <DocChamps champs={[
              ['Client', l.client], ['Compte titres', l.compte], ['Intitulé', avis.compte?.intitule ?? null], ['Agence', avis.compte?.agence ?? null],
            ]} />
          </DocSection>
          <DocSection titre="Souscription">
            <DocChamps champs={[
              ['Émission', l.souscription], ['Titre', `${l.titre} · ${l.titreLibelle}`], ['Quantité', nombre(l.quantite)],
              ['Prix unitaire', l.prix != null ? montant(l.prix) : null], ['Montant brut', l.brut != null ? montant(l.brut) : null],
              ['Décote', l.decote ? `− ${montant(l.decote)}` : null], ['Surcote', l.surcote ? `+ ${montant(l.surcote)}` : null],
              ['Intérêts précomptés', l.precompte ? `− ${montant(l.precompte)}` : null], ['Intérêts courus', l.interets ? montant(l.interets) : null],
              ...avis.frais.map((x) => [x.libelle, montant(x.montant)] as [string, string]),
              ['Net débité', l.net != null ? montant(l.net) : null], ['Date de valeur', jour(l.dateValeur)],
              ['Pièce comptable', avis.piece?.numero ?? null],
            ]} />
          </DocSection>
        </DocumentOfficiel>
      ) : null}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Adjudications (EXF-153)

function Adjudications(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletAdjudication>(ONGLETS_ADJUDICATION);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Adjudication> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletAdjudication, number> | null>(null);
  const [soumission, setSoumission] = useState<{ compte: SituationCompte | null; montant: string; prix: string } | null>(null);
  const [resultats, setResultats] = useState<Record<number, { quantite: string; prix: string }>>({});
  const [importer, setImporter] = useState(false);
  const [dateValeur, setDateValeur] = useState('');
  const charger = () => {
    listerAdjudications(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursAdjudications().then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheAdjudication, charger, props.annoncer);
  useEffect(charger, [onglet, recherche, page]);
  const a = f.fiche?.adjudication;
  const gerer = peut('SOUSCRIPTION.GERER');
  const saisir = peut('SOUSCRIPTION.SAISIR');

  const telechargerFichier = async () => {
    if (!a) return;
    try {
      const x = await fichierSoumissions(a.id);
      const url = URL.createObjectURL(new Blob([x.contenu], { type: 'text/csv;charset=utf-8' }));
      const lien = document.createElement('a');
      lien.href = url;
      lien.download = x.nomFichier;
      lien.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      f.setErreur(messageErreur(e));
    }
  };

  const resultat = (x: Soumission) => resultats[x.id] ?? { quantite: x.quantiteServie != null ? String(x.quantiteServie) : '', prix: x.prixServi != null ? String(x.prixServi) : '' };

  return (
    <>
      <Erreur message={f.erreur} />
      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_ADJUDICATION} libelles={LIBELLES_ADJUDICATION} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="Titre…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Adjudication</th><th>Titre</th><th className="num">Annoncé</th><th className="num">Soumis</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="nowrap">{jour(x.dateAdjudication)}<div className="xs muted">par {x.creePar}</div></td>
                    <td className="small"><span className="mono">{x.titre}</span> <span className="muted">{x.titreLibelle}</span></td>
                    <td className="num nowrap">{x.montantAnnonce != null ? nombre(x.montantAnnonce) : '—'}</td>
                    <td className="num nowrap">{nombre(x.montantSoumis)}<div className="xs muted">{x.soumissions} soumission(s)</div></td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={4} texte="Aucune adjudication dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && a ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete apport">
              <div className="row-between">
                <span className="type"><Gavel /> Adjudication · {a.titre}</span>
                <Statut statut={a.statut} libelles={LIBELLES_ADJUDICATION} />
              </div>
              <div className="montant-principal">{montant(a.montantSoumis)} soumis</div>
              <div className="small">{a.titreLibelle} · le {jour(a.dateAdjudication)}{a.montantAnnonce != null ? ` · ${montant(a.montantAnnonce)} annoncés` : ''}</div>
            </div>
            <div className="card-body stack">
              <div className="table-wrap" style={{ maxHeight: 300 }}>
                <table className="tbl dense">
                  <thead>
                    <tr><th>Compte</th><th className="num">Soumis</th><th className="num">Prix</th><th className="num">Servi</th><th>Souscription</th><th /></tr>
                  </thead>
                  <tbody>
                    {f.fiche.soumissions.map((x) => (
                      <tr key={x.id}>
                        <td className="small"><span className="mono">{x.compte}</span><div className="xs muted ellipse">{x.client ?? ''}</div></td>
                        <td className="num">{nombre(x.montantSoumis)}</td>
                        <td className="num">{x.prixSoumis != null ? nombre(x.prixSoumis) : '—'}</td>
                        <td className="num">
                          {props.seanceOuverte && gerer && f.fiche!.actions.resultats ? (
                            <div className="stack" style={{ gap: 2 }}>
                              <input className="input num" style={{ width: 90 }} inputMode="numeric" placeholder="Qté" value={resultat(x).quantite}
                                onChange={(e) => setResultats({ ...resultats, [x.id]: { ...resultat(x), quantite: e.target.value } })} />
                              <input className="input num" style={{ width: 90 }} inputMode="decimal" placeholder="Prix" value={resultat(x).prix}
                                onChange={(e) => setResultats({ ...resultats, [x.id]: { ...resultat(x), prix: e.target.value } })} />
                            </div>
                          ) : x.quantiteServie != null ? `${nombre(x.quantiteServie)}${x.prixServi != null ? ` × ${nombre(x.prixServi)}` : ''}` : '—'}
                        </td>
                        <td className="mono small">{x.ligne ?? '—'}</td>
                        <td>
                          {props.seanceOuverte && gerer && f.fiche!.actions.resultats && (
                            <button type="button" className="btn success" disabled={f.occupe || !Number.isInteger(enNombre(resultat(x).quantite)) || enNombre(resultat(x).quantite) < 0 || !resultat(x).quantite.trim()}
                              onClick={() => f.agir(() => saisirResultatSoumission(a.id, x.id, { quantiteServie: enNombre(resultat(x).quantite), prixServi: nombreOuNul(resultat(x).prix) }), `Résultat enregistré pour ${x.compte}.`)}>
                              OK
                            </button>
                          )}
                          {props.seanceOuverte && saisir && f.fiche!.actions.soumettre && (
                            <button type="button" className="btn danger" disabled={f.occupe}
                              onClick={() => f.agir(() => retirerSoumission(a.id, x.id), `Soumission de ${x.compte} retirée.`)}><Trash2 /></button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {f.fiche.soumissions.length === 0 && <LigneVide colonnes={6} texte="Aucune soumission." />}
                  </tbody>
                </table>
              </div>

              {props.seanceOuverte && saisir && f.fiche.actions.soumettre && (soumission ? (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="section-titre">Nouvelle soumission</div>
                  {soumission.compte ? <CompteChoisi compte={soumission.compte} changer={() => setSoumission({ ...soumission, compte: null })} />
                    : <ChoixCompte choisir={(c) => setSoumission({ ...soumission, compte: c })} chercher={comptesSouscription} />}
                  <div className="form-grid">
                    <div className="field">
                      <label>Montant soumis *</label>
                      <input className="input num" inputMode="decimal" value={soumission.montant} onChange={(e) => setSoumission({ ...soumission, montant: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Prix ou taux soumis</label>
                      <input className="input num" inputMode="decimal" value={soumission.prix} onChange={(e) => setSoumission({ ...soumission, prix: e.target.value })} />
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <button type="button" className="btn primary" disabled={f.occupe || !soumission.compte || !(enNombre(soumission.montant) > 0)}
                      onClick={() => {
                        const s = soumission;
                        setSoumission(null);
                        void f.agir(() => soumettreAdjudication(a.id, { idCompteTitre: s.compte!.idCompteTitre, montantSoumis: enNombre(s.montant), prixSoumis: nombreOuNul(s.prix) }),
                          `Soumission de ${s.compte!.numero} enregistrée.`);
                      }}>
                      Enregistrer la soumission
                    </button>
                    <button type="button" className="btn close" onClick={() => setSoumission(null)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="btn" onClick={() => setSoumission({ compte: null, montant: '', prix: '' })}><UserPlus /> Ajouter une soumission</button>
              ))}

              {gerer && a.soumissions > 0 && <button type="button" className="btn" onClick={telechargerFichier}><Download /> Fichier des soumissions</button>}
              {props.seanceOuverte && gerer && f.fiche.actions.transmettre && (
                <button type="button" className="btn primary" disabled={f.occupe}
                  onClick={() => f.agir(() => transmettreAdjudication(a.id), 'Soumissions transmises : en attente des résultats.')}><Send /> Transmettre les soumissions</button>
              )}
              {props.seanceOuverte && gerer && f.fiche.actions.resultats && (
                <button type="button" className="btn" onClick={() => setImporter(true)}><FileUp /> Importer les résultats</button>
              )}
              {props.seanceOuverte && gerer && f.fiche.actions.servir && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="section-titre">Servir l’adjudication</div>
                  <div className="small muted">Chaque soumission servie devient une souscription de compte, à valider, sur une souscription ouverte au prix servi.</div>
                  <div className="row" style={{ gap: 8 }}>
                    <input className="input" type="date" value={dateValeur} min={seance?.ouverte?.dateSeance} onChange={(e) => setDateValeur(e.target.value)} />
                    <button type="button" className="btn primary" disabled={f.occupe || !dateValeur}
                      onClick={() => f.agir(() => servirAdjudication(a.id, dateValeur), (r) => {
                        const x = r as { lignes: number; nonServies: number };
                        return `Adjudication servie : ${x.lignes} souscription(s) créée(s), ${x.nonServies} non servie(s).`;
                      })}>
                      Servir
                    </button>
                  </div>
                </div>
              )}
              <ActionMotivee visible={props.seanceOuverte && gerer && f.fiche.actions.annuler} occupe={f.occupe} libelle="Annuler l’adjudication"
                agir={(m) => f.agir(() => annulerAdjudication(a.id, m), 'Adjudication annulée.')} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une adjudication pour en voir les soumissions et les résultats." />
        )}
      </div>
      {importer && a && (
        <DialogueImport
          titre={`Résultats de l’adjudication ${a.titre} du ${jour(a.dateAdjudication)}`}
          description="Une ligne par soumission, rapprochée par le numéro de compte : quantité servie (zéro si rejetée) et prix servi."
          format={formatResultatsAdjudication}
          descriptions={{ compte: 'Numéro du compte titres soumissionnaire', quantiteServie: 'Quantité servie (0 si la soumission est rejetée)', prixServi: 'Prix servi (facultatif)' }}
          exemple={{ compte: '0101000123', quantiteServie: '50', prixServi: '9850' }}
          importer={(fichier) => importerResultatsAdjudication(a.id, fichier)}
          importe={() => { charger(); void f.ouvrir(a.id); }}
          fermer={() => setImporter(false)}
        />
      )}
    </>
  );
}

function FormulaireAdjudication(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [titre, setTitre] = useState<TitreSouscriptible | null>(null);
  const [date, setDate] = useState('');
  const [annonce, setAnnonce] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      await creerAdjudication({ idTitre: titre!.id, dateAdjudication: date, montantAnnonce: nombreOuNul(annonce) });
      props.enregistre(`Adjudication ${titre!.code} du ${jour(date)} ouverte aux soumissions.`);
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
          <h3>Nouvelle adjudication</h3>
          <div className="muted">Adjudication de titres publics (EXF-153) : soumissions des clients, transmission, résultats, puis souscriptions servies.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          <div className="form-grid">
            <div className="field span-2">
              <label>Titre *</label>
              <ChoixRecherche chercher={titresSouscriptibles} valeur={titre} changer={setTitre} placeholder="Code, libellé ou ISIN"
                libelle={(t) => `${t.code} · ${t.libelle} · ${TYPES[t.typeTitre]}`} />
            </div>
            <div className="field">
              <label>Date de l’adjudication *</label>
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label>Montant annoncé</label>
              <input className="input num" inputMode="decimal" value={annonce} onChange={(e) => setAnnonce(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!titre || !date || envoi} onClick={soumettre}>Créer</button>
        </div>
      </div>
    </div>
  );
}
