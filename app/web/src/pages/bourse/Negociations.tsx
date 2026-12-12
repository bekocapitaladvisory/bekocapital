import { AlertTriangle, CheckCircle, CheckCheck, FileSignature, Plus, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import {
  MARCHES_HORS_BOURSE, ONGLETS_CIRCUIT, TAUX_BVMAC_DOSSIER, TAUX_DCU_DOSSIER, annulerDossier, annulerNegociation, comptesNegociation,
  compteursDossiers, compteursNegociations, contrepartiesNegociation, estimerHorsBourse, ficheDossier, ficheNegociation, listerDossiers,
  listerNegociations, messageErreur, positionsNegociation, rejeterDossier, rejeterNegociation, saisirDossier, saisirHorsBourse, titresHorsBourse,
  validerDossier, validerNegociation, validerNegociations,
  type Dossier, type EstimationHorsBourse, type MarcheHorsBourse, type NegociationHorsBourse, type OngletCircuit, type Page,
  type PositionCompte, type SaisieHorsBourse, type SituationCompte, type SocieteExterne, type TitreHorsBourse,
} from '../../api';
import { ChoixRecherche } from '../../components/Choix';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Pagination from '../../components/Pagination';
import {
  ActionMotivee, ActionsValidation, Erreur, Etapes, FicheVide, LIBELLES_CIRCUIT, LigneVide, LignesFrais, Onglets, Pieces, Recherche, Statut,
  enNombre, nombreOuNul, useFiche, useOnglet,
} from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const STATUTS: Record<string, string> = { EN_ATTENTE: 'À valider', REJETEE: 'Rejetée', VALIDEE: 'Dénouée', ANNULEE: 'Annulée' };
const LIBELLES_MARCHE: Record<MarcheHorsBourse, string> = { GRE_A_GRE: 'Gré à gré', TITRE_PRIVE: 'Titres privés', MONETAIRE: 'Marché monétaire' };
const Sens = ({ sens }: { sens: 'ACHAT' | 'VENTE' }) => (
  <span className={`badge ${sens === 'ACHAT' ? 'b-blue' : 'b-gold'}`}>{sens === 'ACHAT' ? 'Achat' : 'Vente'}</span>
);

type Vue = 'dossiers' | 'hors-bourse';

export default function Negociations() {
  const { peut, seance } = useSession();
  const { lire, modifier } = useFiltresUrl();
  const vue = (lire('vue') || 'dossiers') as Vue;
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState<Vue | null>(null);
  const [version, setVersion] = useState(0);
  const seanceOuverte = Boolean(seance?.ouverte);
  const saisir = peut('NEGOCIATION.SAISIR');
  const enregistre = (m: string) => { setFormulaire(null); setInfo(m); setVersion((v) => v + 1); };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Négociations hors bourse</h1>
          <div className="muted">
            Transactions sur dossier entre deux clients, autorisées par la BVMAC (EXF-171, EXF-172, RGM-117) ; achats et ventes de gré à gré,
            de titres privés et au marché monétaire (EXF-173 à EXF-175). Titres et provision réservés à la saisie, dénouement à la validation.
          </div>
        </div>
        {saisir && (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={!seanceOuverte} onClick={() => setFormulaire('dossiers')}><FileSignature /> Transaction sur dossier</button>
            <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire('hors-bourse')}><Plus /> Achat ou vente hors bourse</button>
          </div>
        )}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="segmente">
        <button type="button" className={vue === 'dossiers' ? 'on' : ''} onClick={() => modifier({ vue: '', onglet: '', q: '', marche: '' })}>Transactions sur dossier</button>
        <button type="button" className={vue === 'hors-bourse' ? 'on' : ''} onClick={() => modifier({ vue: 'hors-bourse', onglet: '', q: '' })}>
          Gré à gré, titres privés, monétaire
        </button>
      </div>

      {vue === 'dossiers' ? <Dossiers key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />
        : <HorsBourse key={version} seanceOuverte={seanceOuverte} annoncer={setInfo} />}

      {formulaire === 'dossiers' && <FormulaireDossier fermer={() => setFormulaire(null)} enregistre={enregistre} />}
      {formulaire === 'hors-bourse' && <FormulaireHorsBourse fermer={() => setFormulaire(null)} enregistre={enregistre} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Transactions sur dossier

function Dossiers(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletCircuit>(ONGLETS_CIRCUIT);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Dossier> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletCircuit, number> | null>(null);
  const charger = () => {
    listerDossiers(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursDossiers().then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheDossier, charger, props.annoncer);
  useEffect(charger, [onglet, recherche, page]);
  const d = f.fiche?.dossier;

  return (
    <>
      <Erreur message={f.erreur} />
      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_CIRCUIT} libelles={LIBELLES_CIRCUIT} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° de dossier, compte, client, titre…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Dossier</th><th>Cédant</th><th>Acquéreur</th><th className="num">Négocié</th><th className="num">Acquéreur paie</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateOperation)}</div></td>
                    <td className="small"><div className="ellipse">{x.cedant ?? '—'}</div><div className="xs muted mono">{x.compteCedant}</div></td>
                    <td className="small"><div className="ellipse">{x.acquereur ?? '—'}</div><div className="xs muted mono">{x.compteAcquereur}</div></td>
                    <td className="num nowrap">{nombre(x.negocie)}</td>
                    <td className="num nowrap bold">{nombre(x.totalAcquereur)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucune transaction sur dossier dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && d ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete apport">
              <div className="row-between">
                <span className="type"><FileSignature /> Transaction sur dossier</span>
                <Statut statut={d.statut} libelles={STATUTS} />
              </div>
              <div className="montant-principal">{montant(d.negocie)}</div>
              <div className="small"><span className="mono">{d.numero}</span> · {d.lignes} ligne(s)</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Cédant</dt><dd>{d.cedant ?? '—'} · <span className="mono">{d.compteCedant}</span></dd>
                <dt>Acquéreur</dt><dd>{d.acquereur ?? '—'} · <span className="mono">{d.compteAcquereur}</span></dd>
                {d.dateAutorisation && (<><dt>Autorisation BVMAC</dt><dd>{jour(d.dateAutorisation)}</dd></>)}
                <dt>Le cédant reçoit</dt><dd><strong>{montant(d.totalCedant)}</strong></dd>
                <dt>L’acquéreur paie</dt><dd><strong>{montant(d.totalAcquereur)}</strong></dd>
                <dt>Saisi</dt><dd>{jour(d.dateOperation)} par {d.saisiPar}</dd>
                <Pieces pieces={f.fiche.pieces} />
              </dl>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead><tr><th>Titre</th><th className="num">Qté</th><th className="num">Prix négocié</th><th className="num">Cours du jour</th><th className="num">Négocié</th></tr></thead>
                  <tbody>
                    {f.fiche.lignes.map((l) => (
                      <tr key={l.id}>
                        <td className="mono small">{l.titre}</td>
                        <td className="num">{nombre(l.quantite)}</td>
                        <td className="num">{nombre(l.prixUnitaire)}</td>
                        <td className="num">{nombre(l.cours)}</td>
                        <td className="num">{nombre(l.negocie)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(['CEDANT', 'ACQUEREUR'] as const).map((p) => {
                const frais = f.fiche!.frais.filter((x) => x.partie === p);
                if (!frais.length) return null;
                return (
                  <div key={p}>
                    <div className="section-titre">Frais {p === 'CEDANT' ? 'du cédant' : 'de l’acquéreur'}</div>
                    <dl className="kv compact"><LignesFrais frais={frais} prefixe={f.fiche!.lignes.length > 1 ? (x) => (x as (typeof frais)[number]).titre : undefined} /></dl>
                  </div>
                );
              })}
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={props.seanceOuverte && d.statut === 'EN_ATTENTE' && peut('NEGOCIATION.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe} libelleValider="Valider et dénouer"
                valider={() => f.agir(() => validerDossier(d.id), (r) => `${d.numero} ${(r as { statut: string }).statut === 'VALIDEE' ? 'dénoué : titres, espèces et pièces passés' : 'validé à ce niveau'}.`)}
                rejeter={(m) => f.agir(() => rejeterDossier(d.id, m), `${d.numero} rejeté.`)}
              />
              <ActionMotivee visible={props.seanceOuverte && peut('NEGOCIATION.SAISIR') && f.fiche.actions.annuler} occupe={f.occupe}
                libelle="Annuler la transaction" agir={(m) => f.agir(() => annulerDossier(d.id, m), `${d.numero} annulé : réservations levées.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une transaction pour en voir les lignes, les frais de chaque partie et la validation." />
        )}
      </div>
    </>
  );
}

interface LigneDossierSaisie { cle: number; idTitre: number | null; quantite: string; prix: string; cours: string }
const ligneDossier = (): LigneDossierSaisie => ({ cle: Math.random(), idTitre: null, quantite: '', prix: '', cours: '' });

function FormulaireDossier(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [cedant, setCedant] = useState<SituationCompte | null>(null);
  const [acquereur, setAcquereur] = useState<SituationCompte | null>(null);
  const [positions, setPositions] = useState<PositionCompte[]>([]);
  const [dateAutorisation, setDateAutorisation] = useState('');
  const [tauxSdb, setTauxSdb] = useState('');
  const [tauxBvmac, setTauxBvmac] = useState(String(TAUX_BVMAC_DOSSIER));
  const [tauxDcu, setTauxDcu] = useState(String(TAUX_DCU_DOSSIER));
  const [lignes, setLignes] = useState<LigneDossierSaisie[]>([ligneDossier()]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    setPositions([]);
    if (cedant) positionsNegociation(cedant.idCompteTitre).then(setPositions, (e) => setErreur(messageErreur(e)));
  }, [cedant?.idCompteTitre]);

  const maj = (cle: number, p: Partial<LigneDossierSaisie>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...p } : l)));
  const negocie = lignes.reduce((s, l) => s + (enNombre(l.quantite) || 0) * (enNombre(l.prix) || 0), 0);
  const pret = cedant && acquereur && lignes.every((l) => {
    const p = positions.find((x) => x.idTitre === l.idTitre);
    const q = enNombre(l.quantite);
    return p && Number.isInteger(q) && q > 0 && q <= p.disponible && enNombre(l.prix) > 0 && enNombre(l.cours) > 0;
  });

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await saisirDossier({
        idCompteCedant: cedant!.idCompteTitre, idCompteAcquereur: acquereur!.idCompteTitre, dateAutorisation: dateAutorisation || null,
        tauxSdb: nombreOuNul(tauxSdb), tauxBvmac: enNombre(tauxBvmac) || 0, tauxDcu: enNombre(tauxDcu) || 0,
        lignes: lignes.map((l) => ({ idTitre: l.idTitre!, quantite: enNombre(l.quantite), prixUnitaire: enNombre(l.prix), cours: enNombre(l.cours) })),
      });
      props.enregistre(`${r.numero} enregistré : le cédant recevra ${montant(r.totalCedant)}, l’acquéreur paiera ${montant(r.totalAcquereur)} (réservés).`);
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
          <h3>Transaction sur dossier</h3>
          <div className="muted">
            Cession entre deux clients au prix négocié. Chaque partie paie, sur le montant au cours du jour, le courtage de la société et sa TVA,
            la commission BVMAC et celle du dépositaire central (RGM-117).
          </div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          <div className="form-grid">
            <div className="field span-2">
              <label>Cédant *</label>
              {cedant ? <CompteChoisi compte={cedant} changer={() => { setCedant(null); setLignes([ligneDossier()]); }} />
                : <ChoixCompte choisir={setCedant} chercher={comptesNegociation} exclus={acquereur ? [acquereur.idCompteTitre] : []} autoFocus />}
            </div>
            <div className="field span-2">
              <label>Acquéreur *</label>
              {acquereur ? <CompteChoisi compte={acquereur} changer={() => setAcquereur(null)} />
                : <ChoixCompte choisir={setAcquereur} chercher={comptesNegociation} exclus={cedant ? [cedant.idCompteTitre] : []} />}
            </div>
            <div className="field">
              <label>Date d’autorisation BVMAC</label>
              <input className="input" type="date" value={dateAutorisation} onChange={(e) => setDateAutorisation(e.target.value)} />
            </div>
            <div className="field">
              <label>Courtage SDB (%)</label>
              <input className="input num" inputMode="decimal" value={tauxSdb} onChange={(e) => setTauxSdb(e.target.value)} placeholder="Barème" />
            </div>
            <div className="field">
              <label>Commission BVMAC (%)</label>
              <input className="input num" inputMode="decimal" value={tauxBvmac} onChange={(e) => setTauxBvmac(e.target.value)} />
            </div>
            <div className="field">
              <label>Commission dépositaire (%)</label>
              <input className="input num" inputMode="decimal" value={tauxDcu} onChange={(e) => setTauxDcu(e.target.value)} />
            </div>
          </div>

          <div className="section-titre">Titres cédés</div>
          {lignes.map((l) => {
            const p = positions.find((x) => x.idTitre === l.idTitre);
            return (
              <div key={l.cle} className="form-grid">
                <div className="field span-2">
                  <label>Titre *</label>
                  <select className="input" value={l.idTitre ?? ''} disabled={!cedant}
                    onChange={(e) => {
                      const x = positions.find((y) => y.idTitre === Number(e.target.value));
                      maj(l.cle, { idTitre: x?.idTitre ?? null, cours: x?.cours != null ? String(x.cours) : l.cours });
                    }}>
                    <option value="">{cedant ? '— Titre détenu par le cédant —' : 'Choisissez d’abord le cédant'}</option>
                    {positions.map((x) => <option key={x.idTitre} value={x.idTitre}>{x.code} · {nombre(x.disponible)} disponibles</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Quantité *</label>
                  <input className="input num" inputMode="numeric" value={l.quantite} onChange={(e) => maj(l.cle, { quantite: e.target.value })} />
                  {p && <span className="xs muted">{nombre(p.disponible)} disponibles</span>}
                </div>
                <div className="field">
                  <label>Prix négocié *</label>
                  <input className="input num" inputMode="decimal" value={l.prix} onChange={(e) => maj(l.cle, { prix: e.target.value })} />
                </div>
                <div className="field">
                  <label>Cours du jour *</label>
                  <input className="input num" inputMode="decimal" value={l.cours} onChange={(e) => maj(l.cle, { cours: e.target.value })} />
                </div>
                <div className="field" style={{ alignSelf: 'end' }}>
                  {lignes.length > 1 && <button type="button" className="btn danger" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}><Trash2 /> Retirer</button>}
                </div>
              </div>
            );
          })}
          <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} disabled={lignes.length >= 50} onClick={() => setLignes((ls) => [...ls, ligneDossier()])}>
            <Plus /> Ajouter un titre
          </button>
        </div>
        <div className="modal-foot">
          <span className="grow small muted">Montant négocié : {montant(negocie)} · frais calculés à l’enregistrement</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer la transaction</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Gré à gré, titres privés, marché monétaire

function HorsBourse(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletCircuit>(ONGLETS_CIRCUIT);
  const marche = (MARCHES_HORS_BOURSE as readonly string[]).includes(lire('marche')) ? (lire('marche') as MarcheHorsBourse) : undefined;
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<NegociationHorsBourse> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletCircuit, number> | null>(null);
  const [coches, setCoches] = useState<number[]>([]);
  const [lot, setLot] = useState<{ occupe: boolean; echecs: { id: number; erreur: string }[] }>({ occupe: false, echecs: [] });
  const charger = () => {
    setCoches([]);
    listerNegociations(onglet, marche, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursNegociations(marche).then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheNegociation, charger, props.annoncer);
  useEffect(charger, [onglet, marche, recherche, page]);
  const n = f.fiche?.negociation;
  const validerEnLot = props.seanceOuverte && onglet === 'EN_ATTENTE' && peut('NEGOCIATION.VALIDER');

  const toutValider = async () => {
    setLot({ occupe: true, echecs: [] });
    try {
      const { resultats } = await validerNegociations(coches);
      const echecs = resultats.filter((r): r is { id: number; erreur: string; code: string } => 'erreur' in r);
      props.annoncer(`${resultats.length - echecs.length} transaction(s) validée(s)${echecs.length ? `, ${echecs.length} refusée(s)` : ''}.`);
      setLot({ occupe: false, echecs });
      charger();
    } catch (e) {
      f.setErreur(messageErreur(e));
      setLot({ occupe: false, echecs: [] });
    }
  };

  return (
    <>
      <Erreur message={f.erreur} />
      {lot.echecs.length > 0 && (
        <div className="banner warn small">
          <AlertTriangle />
          <div>{lot.echecs.map((x) => <div key={x.id}>{liste?.lignes.find((l) => l.id === x.id)?.numero ?? `#${x.id}`} : {x.erreur}</div>)}</div>
        </div>
      )}
      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_CIRCUIT} libelles={LIBELLES_CIRCUIT} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° de transaction, compte, client, titre, contrepartie…">
            <select className="input" style={{ width: 180 }} value={marche ?? ''} onChange={(e) => modifier({ marche: e.target.value, page: 1 })}>
              <option value="">Tous les marchés</option>
              {MARCHES_HORS_BOURSE.map((x) => <option key={x} value={x}>{LIBELLES_MARCHE[x]}</option>)}
            </select>
            {validerEnLot && (
              <button type="button" className="btn primary" disabled={!coches.length || lot.occupe} onClick={toutValider}>
                <CheckCheck /> Valider la sélection ({coches.length})
              </button>
            )}
          </Recherche>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr>
                  {validerEnLot && (
                    <th style={{ width: 28 }}>
                      <input type="checkbox" checked={Boolean(liste?.lignes.length) && coches.length === liste?.lignes.length}
                        onChange={(e) => setCoches(e.target.checked ? liste?.lignes.map((x) => x.id) ?? [] : [])} />
                    </th>
                  )}
                  <th>Transaction</th><th>Client</th><th>Sens · titre</th><th className="num">Qté × prix</th><th className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    {validerEnLot && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={coches.includes(x.id)}
                          onChange={(e) => setCoches((c) => (e.target.checked ? [...c, x.id] : c.filter((y) => y !== x.id)))} />
                      </td>
                    )}
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{LIBELLES_MARCHE[x.marche]} · {jour(x.dateOperation)}</div></td>
                    <td><div className="ellipse">{x.client ?? '—'}</div><div className="xs muted mono">{x.compte}</div></td>
                    <td className="nowrap"><Sens sens={x.sens} /> <span className="mono small">{x.titre}</span></td>
                    <td className="num nowrap">{nombre(x.quantite)} × {nombre(x.cours)}</td>
                    <td className="num nowrap bold">{nombre(x.net)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={validerEnLot ? 6 : 5} texte="Aucune transaction hors bourse dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && n ? (
          <div className="card detail-mouvement">
            <div className={`mouvement-entete ${n.sens === 'ACHAT' ? 'retrait' : 'apport'}`}>
              <div className="row-between">
                <span className="type">{n.sens === 'ACHAT' ? <TrendingUp /> : <TrendingDown />} {n.sens === 'ACHAT' ? 'Achat' : 'Vente'} · {LIBELLES_MARCHE[n.marche]}</span>
                <Statut statut={n.statut} libelles={STATUTS} />
              </div>
              <div className="montant-principal">{montant(n.net)}</div>
              <div className="small"><span className="mono">{n.numero}</span> · {n.client ?? ''} · <span className="mono">{n.compte}</span></div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Titre</dt><dd><span className="mono">{n.titre}</span> · {n.titreLibelle}</dd>
                <dt>Montant brut</dt><dd>{nombre(n.quantite)} × {nombre(n.cours)} = {montant(n.brut)}</dd>
                {n.interets > 0 && (<><dt>Intérêts courus</dt><dd>{montant(n.interets)}</dd></>)}
                <LignesFrais frais={f.fiche.frais} />
                <dt><strong>{n.sens === 'ACHAT' ? 'Net débité' : 'Net crédité'}</strong></dt><dd><strong>{montant(n.net)}</strong></dd>
                {n.contrepartie && (<><dt>Contrepartie</dt><dd>{n.contrepartie}</dd></>)}
                {n.marche === 'MONETAIRE' && (
                  <>
                    <dt>Prix SDB</dt><dd>{n.prixSdb != null ? nombre(n.prixSdb) : '—'}{n.tauxSdb != null ? ` · taux ${nombre(n.tauxSdb, 4)} %` : ''}</dd>
                    {n.tauxClient != null && (<><dt>Taux client</dt><dd>{nombre(n.tauxClient, 4)} %</dd></>)}
                    <dt>Marge</dt><dd>{n.marge != null ? montant(n.marge) : '—'}</dd>
                  </>
                )}
                {n.referenceDepositaire && (<><dt>Réf. dépositaire</dt><dd className="mono">{n.referenceDepositaire}</dd></>)}
                <dt>Valeur</dt><dd>{jour(n.dateValeur)} · saisi le {jour(n.dateOperation)} par {n.saisiPar}</dd>
                <Pieces pieces={[f.fiche.piece]} />
                {n.motifAnnulation && (<><dt>Motif d’annulation</dt><dd>{n.motifAnnulation}</dd></>)}
              </dl>
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={props.seanceOuverte && n.statut === 'EN_ATTENTE' && peut('NEGOCIATION.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe} libelleValider="Valider et dénouer"
                valider={() => f.agir(() => validerNegociation(n.id), (r) => `${n.numero} ${(r as { statut: string }).statut === 'VALIDEE' ? 'dénouée' : 'validée à ce niveau'}.`)}
                rejeter={(m) => f.agir(() => rejeterNegociation(n.id, m), `${n.numero} rejetée.`)}
              />
              <ActionMotivee visible={props.seanceOuverte && peut('NEGOCIATION.SAISIR') && f.fiche.actions.annuler} occupe={f.occupe}
                libelle="Annuler la transaction" agir={(m) => f.agir(() => annulerNegociation(n.id, m), `${n.numero} annulée : réservation levée.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une transaction pour en voir les frais, la marge et la validation." />
        )}
      </div>
    </>
  );
}

function FormulaireHorsBourse(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [marche, setMarche] = useState<MarcheHorsBourse>('GRE_A_GRE');
  const [sens, setSens] = useState<'ACHAT' | 'VENTE'>('ACHAT');
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [titre, setTitre] = useState<TitreHorsBourse | null>(null);
  const [contrepartie, setContrepartie] = useState<SocieteExterne | null>(null);
  const [v, setV] = useState({ quantite: '', cours: '', interets: '', dateValeur: '', reference: '', tauxClient: '', tauxSdb: '', prixSdb: '' });
  const [estimation, setEstimation] = useState<EstimationHorsBourse | null>(null);
  const [erreurEstimation, setErreurEstimation] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const monetaire = marche === 'MONETAIRE';
  const q = enNombre(v.quantite);
  const c = enNombre(v.cours);

  const corps = (): SaisieHorsBourse | null => {
    if (!compte || !titre || !Number.isInteger(q) || q <= 0 || !(c > 0)) return null;
    if (marche === 'GRE_A_GRE' && !contrepartie) return null;
    return {
      marche, sens, idCompteTitre: compte.idCompteTitre, idTitre: titre.id, quantite: q, cours: c, interets: nombreOuNul(v.interets) ?? 0,
      dateValeur: v.dateValeur || null, idSocieteContrepartie: contrepartie?.id ?? null, referenceDepositaire: v.reference.trim() || null,
      tauxClient: monetaire ? nombreOuNul(v.tauxClient) : null, tauxSdb: monetaire ? nombreOuNul(v.tauxSdb) : null,
      prixSdb: monetaire ? nombreOuNul(v.prixSdb) : null,
    };
  };
  const saisie = corps();
  const cle = JSON.stringify(saisie);

  useEffect(() => {
    setEstimation(null);
    setErreurEstimation(null);
    if (!saisie) return;
    const t = setTimeout(() => estimerHorsBourse(saisie).then(setEstimation, (e) => setErreurEstimation(messageErreur(e))), 300);
    return () => clearTimeout(t);
  }, [cle]);

  const soumettre = async () => {
    if (!saisie) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await saisirHorsBourse(saisie);
      props.enregistre(`${r.numero} enregistrée (net ${montant(r.net)}${r.marge != null ? `, marge ${montant(r.marge)}` : ''}) : en attente de validation.`);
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
          <h3>Achat ou vente hors bourse</h3>
          <div className="muted">
            Courtage de la société au barème, sans commission BVMAC. Au marché monétaire, la société traite au prix SDB et applique au client son
            propre prix : la marge est l’écart, qui ne peut pas être négatif.
          </div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          <div className="form-grid">
            <div className="field">
              <label>Marché</label>
              <div className="seg">
                {MARCHES_HORS_BOURSE.map((x) => (
                  <button key={x} type="button" className={marche === x ? 'on' : ''} onClick={() => { setMarche(x); setTitre(null); }}>{LIBELLES_MARCHE[x]}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Sens</label>
              <div className="seg">
                {(['ACHAT', 'VENTE'] as const).map((s) => (
                  <button key={s} type="button" className={sens === s ? 'on' : ''} onClick={() => setSens(s)}>{s === 'ACHAT' ? 'Achat' : 'Vente'}</button>
                ))}
              </div>
            </div>
          </div>
          {compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} chercher={comptesNegociation} autoFocus />}
          <div className="form-grid">
            <div className="field span-2">
              <label>Titre *</label>
              <ChoixRecherche cle={marche} chercher={(r) => titresHorsBourse(marche, r)} valeur={titre}
                changer={(x) => { setTitre(x); if (x?.cours != null && !v.cours) setV({ ...v, cours: String(x.cours) }); }}
                placeholder={marche === 'TITRE_PRIVE' ? 'Titre non coté' : marche === 'MONETAIRE' ? 'Bon ou obligation du Trésor' : 'Code, libellé ou ISIN'}
                libelle={(x) => `${x.code} · ${x.libelle}${x.cours != null ? ` · ${nombre(x.cours)}` : ''}`} />
            </div>
            {marche === 'GRE_A_GRE' && (
              <div className="field span-2">
                <label>Contrepartie *</label>
                <ChoixRecherche chercher={contrepartiesNegociation} valeur={contrepartie} changer={setContrepartie}
                  placeholder="Banque, société de bourse…" libelle={(s) => `${s.raisonSociale}${s.sigle ? ` (${s.sigle})` : ''}`} />
              </div>
            )}
            <div className="field">
              <label>Quantité *</label>
              <input className="input num" inputMode="numeric" value={v.quantite} onChange={(e) => setV({ ...v, quantite: e.target.value })} />
            </div>
            <div className="field">
              <label>{monetaire ? 'Prix client *' : 'Prix unitaire *'}</label>
              <input className="input num" inputMode="decimal" value={v.cours} onChange={(e) => setV({ ...v, cours: e.target.value })} />
            </div>
            <div className="field">
              <label>Intérêts courus</label>
              <input className="input num" inputMode="decimal" value={v.interets} onChange={(e) => setV({ ...v, interets: e.target.value })} placeholder="0" />
            </div>
            <div className="field">
              <label>Date de valeur</label>
              <input className="input" type="date" value={v.dateValeur} onChange={(e) => setV({ ...v, dateValeur: e.target.value })} />
            </div>
            {monetaire && (
              <>
                <div className="field">
                  <label>Prix SDB</label>
                  <input className="input num" inputMode="decimal" value={v.prixSdb} onChange={(e) => setV({ ...v, prixSdb: e.target.value })} />
                </div>
                <div className="field">
                  <label>Taux SDB (%)</label>
                  <input className="input num" inputMode="decimal" value={v.tauxSdb} onChange={(e) => setV({ ...v, tauxSdb: e.target.value })} />
                </div>
                <div className="field">
                  <label>Taux client (%)</label>
                  <input className="input num" inputMode="decimal" value={v.tauxClient} onChange={(e) => setV({ ...v, tauxClient: e.target.value })} />
                </div>
              </>
            )}
            <div className="field">
              <label>Réf. dépositaire</label>
              <input className="input" value={v.reference} maxLength={64} onChange={(e) => setV({ ...v, reference: e.target.value })} />
            </div>
          </div>
          {erreurEstimation && <div className="banner warn small"><AlertTriangle /> {erreurEstimation}</div>}
          {estimation && (
            <div className="card">
              <div className="card-body">
                <div className="section-titre">Estimation</div>
                <dl className="kv compact">
                  <dt>Montant brut</dt><dd>{montant(estimation.brut)}</dd>
                  {estimation.interets > 0 && (<><dt>Intérêts courus</dt><dd>{montant(estimation.interets)}</dd></>)}
                  {estimation.frais.map((x, i) => (
                    <Fragment key={i}><dt>{x.libelle}</dt><dd>{x.taux != null ? `${nombre(x.taux, 2)} % · ` : ''}{montant(x.montant)}</dd></Fragment>
                  ))}
                  <dt><strong>{sens === 'ACHAT' ? 'Net à payer' : 'Net à recevoir'}</strong></dt><dd><strong>{montant(estimation.net)}</strong></dd>
                  {estimation.marge != null && (<><dt>Marge de la société</dt><dd>{montant(estimation.marge)}</dd></>)}
                  {sens === 'ACHAT' && compte && (<><dt>Provision du compte</dt><dd>{montant(compte.disponible)}</dd></>)}
                </dl>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">{titre ? `${titre.code} · ${LIBELLES_MARCHE[marche]}` : 'Choisissez le compte et le titre'}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!saisie || !estimation || envoi} onClick={soumettre}>Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
