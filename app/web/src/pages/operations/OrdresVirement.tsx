import { AlertTriangle, CheckCircle, Clock, Plus, Printer, Search, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ONGLETS_ORDRE,
  annulerOrdreVirement,
  compteursOrdresVirement,
  executerOrdreVirement,
  ficheOrdreVirement,
  listerOrdresVirement,
  messageErreur,
  optionsOrdresVirement,
  rejeterOrdreVirement,
  ribsCompteClient,
  saisirOrdreVirement,
  tracerEditionOrdreVirement,
  validerOrdreVirement,
  type CompteBancaireSociete,
  type FicheOrdreVirement,
  type OngletOrdre,
  type OrdreVirement,
  type RibClient,
  type SituationCompte,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import { Apercu, EnTeteEdition, useEdition, useEnteteEdition } from '../../components/Impression';
import Pagination from '../../components/Pagination';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, dateHeure, jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_ONGLET: Record<OngletOrdre, string> = {
  EN_ATTENTE: 'En attente',
  REJETEE: 'Rejetés',
  VALIDEE: 'À exécuter',
  EXECUTEE: 'Exécutés',
  ANNULEE: 'Annulés',
};

const BADGES: Record<OngletOrdre, [string, string]> = {
  EN_ATTENTE: ['badge b-amber', 'À valider'],
  REJETEE: ['badge b-red', 'Rejeté'],
  VALIDEE: ['badge b-blue', 'Validé · à exécuter'],
  EXECUTEE: ['badge b-green', 'Exécuté'],
  ANNULEE: ['badge b-grey', 'Annulé'],
};

const STATUT_RETRAIT: Record<string, [string, string]> = {
  EN_ATTENTE: ['badge xs b-amber', 'À valider'],
  REJETEE: ['badge xs b-red', 'Rejeté'],
  VALIDEE: ['badge xs b-green', 'Passé'],
  ANNULEE: ['badge xs b-grey', 'Annulé'],
};

const ACTIONS: Record<string, string> = {
  ORDRE_VIREMENT_SAISI: 'Saisi',
  ORDRE_VIREMENT_NIVEAU_VALIDE: 'Niveau validé',
  ORDRE_VIREMENT_VALIDE: 'Validé',
  ORDRE_VIREMENT_REJETE: 'Rejeté',
  ORDRE_VIREMENT_ANNULE: 'Annulé',
  ORDRE_VIREMENT_EDITE: 'Édité pour la banque',
  ORDRE_VIREMENT_EXECUTE: 'Déclaré exécuté',
};

const DELAI_EXECUTION = 2;

const compteBancaire = (o: Pick<OrdreVirement, 'banque' | 'compteBancaire'>) => `${o.banque} · ${o.compteBancaire}`;

export default function OrdresVirement() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletOrdre;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<{ lignes: OrdreVirement[]; suivante: boolean } | null>(null);
  const [compteurs, setCompteurs] = useState<(Record<OngletOrdre, number> & { enRetard: number }) | null>(null);
  const [comptesSociete, setComptesSociete] = useState<CompteBancaireSociete[] | null>(null);
  const [fiche, setFiche] = useState<FicheOrdreVirement | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [edition, setEdition] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const creer = peut('ESPECES.MOUVEMENTS.CREER');
  const valider = peut('ESPECES.MOUVEMENTS.VALIDER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    listerOrdresVirement(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursOrdresVirement().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);
  useEffect(() => {
    if (creer) optionsOrdresVirement().then((o) => setComptesSociete(o.comptesBancaires), () => undefined);
  }, [creer]);
  const ordreDemande = Number(lire('ordre')) || null;
  useEffect(() => {
    if (ordreDemande) void ouvrir(ordreDemande);
  }, [ordreDemande]); // eslint-disable-line react-hooks/exhaustive-deps

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheOrdreVirement(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };

  const agir = async (action: () => Promise<unknown>, message: string) => {
    if (!fiche) return false;
    const id = fiche.ordre.id;
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      charger();
      await ouvrir(id);
      return true;
    } catch (e) {
      setErreur(messageErreur(e));
      return false;
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  const sansCompteSociete = creer && comptesSociete != null && comptesSociete.length === 0;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Ordres de virement bancaire</h1>
          <div className="muted">
            Virer des fonds de clients vers leur compte bancaire, depuis un compte bancaire de la société (EXF-146).
            Chaque bénéficiaire est un retrait par virement, réservé à la saisie et passé au compte à la validation de l’ordre.
          </div>
        </div>
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte || sansCompteSociete} onClick={() => setFormulaire(true)}>
            <Plus /> Nouvel ordre
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune saisie ni validation (RGM-015).</div>
      )}
      {sansCompteSociete && (
        <div className="banner warn">
          <AlertTriangle />
          <span>
            Aucun compte bancaire de la société en francs CFA : un ordre de virement en débite un.{' '}
            {peut('REFERENTIEL.PARAMETRES.GERER') ? <Link to="/parametres/sdb?onglet=comptes">Saisir les comptes bancaires</Link> : 'L’administrateur les saisit'}{' '}
            dans Paramètres SDB, avec leur compte général.
          </span>
        </div>
      )}
      {compteurs && compteurs.enRetard > 0 && (
        <div className="banner warn">
          <Clock />
          {compteurs.enRetard} ordre{compteurs.enRetard > 1 ? 's validés attendent' : ' validé attend'} l’exécution par la banque
          depuis plus de {DELAI_EXECUTION} jours ouvrés (ALR-026).
          {onglet !== 'VALIDEE' && <button type="button" className="btn sm info" onClick={() => modifier({ onglet: 'VALIDEE', page: 1 })}>Voir</button>}
        </div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_ORDRE.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° d’ordre, banque, compte client, bénéficiaire…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Numéro</th><th>Date</th><th>Compte débité</th><th>Libellé</th><th className="num">Montant</th><th className="num">Bénéf.</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((o) => (
                  <tr key={o.id} className={idActif === o.id ? 'selected' : ''} onClick={() => ouvrir(o.id)}>
                    <td className="mono nowrap">
                      {o.numero}
                      {o.alerteExecution && <div className="xs debit">J+{o.joursAttente} ouvrés</div>}
                    </td>
                    <td className="nowrap">{jour(o.dateOperation)}</td>
                    <td>
                      <div className="small">{o.banque}</div>
                      <div className="xs muted mono ellipse">{o.compteBancaire}</div>
                    </td>
                    <td><div className="ellipse">{o.libelle ?? '—'}</div></td>
                    <td className="num bold nowrap">{montant(o.montant)}</td>
                    <td className="num">{o.lignes}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun ordre dans cet onglet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {fiche ? (
          <Detail
            fiche={fiche}
            valider={valider && seanceOuverte}
            creer={creer}
            auteur={fiche.ordre.saisiPar === moi?.login}
            occupe={occupe}
            onValider={() => agir(() => validerOrdreVirement(fiche.ordre.id), `${fiche.ordre.numero} : niveau validé.`)}
            onRejeter={(motif) => agir(() => rejeterOrdreVirement(fiche.ordre.id, motif), `${fiche.ordre.numero} rejeté.`)}
            onAnnuler={(motif) => agir(() => annulerOrdreVirement(fiche.ordre.id, motif), `${fiche.ordre.numero} annulé.`)}
            onExecuter={(date, reference) =>
              agir(() => executerOrdreVirement(fiche.ordre.id, date, reference), `${fiche.ordre.numero} déclaré exécuté.`)}
            onEditer={() => setEdition(true)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez un ordre pour en voir les bénéficiaires, le circuit de validation et l’édition pour la banque.'}
            </div>
          </div>
        )}
      </div>

      {formulaire && comptesSociete && (
        <Saisie
          comptesSociete={comptesSociete}
          fermer={() => setFormulaire(false)}
          enregistre={(r) => {
            setFormulaire(false);
            setInfo(`${r.numero} saisi : ses retraits sont réservés, en attente de validation.`);
            setErreur(null);
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
      {edition && fiche && (
        <EditionOrdre
          fiche={fiche}
          fermer={() => setEdition(false)}
          tracer={async () => {
            await tracerEditionOrdreVirement(fiche.ordre.id);
            void ouvrir(fiche.ordre.id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Detail(props: {
  fiche: FicheOrdreVirement;
  valider: boolean;
  creer: boolean;
  auteur: boolean;
  occupe: boolean;
  onValider: () => Promise<boolean>;
  onRejeter: (motif: string) => Promise<boolean>;
  onAnnuler: (motif: string) => Promise<boolean>;
  onExecuter: (date: string, reference: string | null) => Promise<boolean>;
  onEditer: () => void;
}) {
  const { fiche } = props;
  const o = fiche.ordre;
  const [motif, setMotif] = useState('');
  const [motifAnnulation, setMotifAnnulation] = useState('');
  const [dateExecution, setDateExecution] = useState(aujourdhui());
  const [reference, setReference] = useState('');
  const niveaux = Math.max(0, ...fiche.lignes.map((l) => l.niveaux));
  const niveauxValides = Math.min(...fiche.lignes.map((l) => (l.statut === 'VALIDEE' ? l.niveaux : l.niveauxValides)));
  const entame = fiche.lignes.some((l) => l.niveauxValides > 0 && l.statut !== 'REJETEE');
  const annulable = props.creer && props.auteur && (o.statut === 'REJETEE' || (o.statut === 'EN_ATTENTE' && !entame));
  const rejet = fiche.lignes.find((l) => l.motifRejet)?.motifRejet;
  const [badge, libelleBadge] = BADGES[o.statut];

  useEffect(() => {
    setMotif('');
    setMotifAnnulation('');
    setReference('');
  }, [o.id]);

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete retrait">
        <div className="row-between">
          <span className="type"><Send /> Ordre de virement</span>
          <span className={badge}>{libelleBadge}</span>
        </div>
        <div className="montant-principal">{montant(o.montant)}</div>
        <div className="small">
          <span className="mono">{o.numero}</span> · du {jour(o.dateOperation)} · {o.lignes} bénéficiaire{o.lignes > 1 ? 's' : ''}
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Compte débité</dt>
          <dd>{compteBancaire(o)}{o.ibanBancaire ? <div className="xs muted mono">{o.ibanBancaire}</div> : null}</dd>
          {(o.periodeDebut || o.periodeFin) && (<><dt>Période</dt><dd>{o.periodeDebut ? jour(o.periodeDebut) : '…'} au {o.periodeFin ? jour(o.periodeFin) : '…'}</dd></>)}
          <dt>Libellé</dt><dd>{o.libelle ?? '—'}</dd>
          <dt>Saisi par</dt><dd>{o.saisiPar}</dd>
          {o.statut === 'EN_ATTENTE' && niveaux > 0 && (<><dt>Circuit</dt><dd>{niveauxValides} niveau{niveauxValides > 1 ? 'x' : ''} validé{niveauxValides > 1 ? 's' : ''} sur {niveaux}</dd></>)}
          {o.valideLe && (<><dt>Validé</dt><dd>{dateHeure(o.valideLe)}{o.validePar ? ` par ${o.validePar}` : ''}</dd></>)}
        </dl>

        {o.alerteExecution && (
          <div className="banner warn small"><Clock /> Validé depuis {o.joursAttente} jours ouvrés sans exécution déclarée (ALR-026) : relancez la banque.</div>
        )}
        {o.statut === 'REJETEE' && rejet && (
          <div className="banner warn small">Rejeté : {rejet}{props.auteur ? ' — annulez l’ordre, puis saisissez-le à nouveau corrigé.' : ''}</div>
        )}

        <div>
          <div className="section-titre">Bénéficiaires</div>
          <table className="tbl dense">
            <thead><tr><th>Compte client</th><th>Banque · RIB</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {fiche.lignes.map((l) => {
                const [b, t] = STATUT_RETRAIT[l.statut] ?? ['badge xs', l.statut];
                return (
                  <tr key={l.id}>
                    <td>
                      <Link to={`/comptes/${l.idCompteTitre}`} className="mono small">{l.compte}</Link>
                      <div className="xs muted ellipse">{l.client ?? '—'}</div>
                    </td>
                    <td>
                      <div className="small">{l.banque ?? '—'}</div>
                      <div className="xs muted mono ellipse">{l.iban ?? l.rib ?? '—'}</div>
                    </td>
                    <td className="num">
                      <div className="bold">{nombre(l.montant)}</div>
                      <div className="xs muted">
                        <span className={b}>{t}</span> <span className="mono">{l.numeroOperation}</span>
                        {l.piece && <> · écriture {l.piece}</>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {o.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe} onClick={() => void props.onValider()}>
              <CheckCircle /> Valider le niveau {fiche.validation.possible.niveau} pour tout l’ordre
            </button>
            <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => void props.onRejeter(motif.trim())}>
              <XCircle /> Rejeter l’ordre
            </button>
          </div>
        )}
        {o.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}

        {annulable && (
          <div className="stack" style={{ gap: 8 }}>
            <input className="input" value={motifAnnulation} onChange={(e) => setMotifAnnulation(e.target.value)} placeholder="Motif de l’annulation (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || motifAnnulation.trim().length < 10}
              onClick={() => void props.onAnnuler(motifAnnulation.trim())}>
              <Trash2 /> Annuler l’ordre et ses retraits
            </button>
          </div>
        )}

        {(o.statut === 'VALIDEE' || o.statut === 'EXECUTEE') && (
          <button type="button" className="btn" onClick={props.onEditer}><Printer /> Éditer l’ordre pour la banque</button>
        )}
        {o.statut === 'VALIDEE' && props.creer && (
          <form
            className="stack"
            style={{ gap: 8 }}
            onSubmit={(e) => { e.preventDefault(); void props.onExecuter(dateExecution, reference.trim() || null); }}
          >
            <div className="section-titre">Exécution par la banque</div>
            <div className="form-grid">
              <div className="field">
                <label>Date d’exécution *</label>
                <input className="input" type="date" value={dateExecution} max={aujourdhui()} min={o.dateOperation} onChange={(e) => setDateExecution(e.target.value)} />
              </div>
              <div className="field">
                <label>Référence de la banque</label>
                <input className="input" value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} />
              </div>
            </div>
            <button className="btn primary" disabled={props.occupe || !dateExecution}><CheckCircle /> Déclarer exécuté</button>
          </form>
        )}

        {fiche.historique.length > 0 && (
          <div>
            <div className="section-titre">Historique</div>
            <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
              {fiche.historique.map((h, i) => (
                <li key={i}>
                  <span className="muted">{dateHeure(h.le)}</span> · <strong>{ACTIONS[h.action] ?? h.action}</strong> par {h.nom ?? h.login}
                  {typeof h.detail?.motif === 'string' && <span className="muted"> — {h.detail.motif}</span>}
                  {typeof h.detail?.reference === 'string' && <span className="muted"> — réf. {h.detail.reference}</span>}
                  {typeof h.detail?.dateExecution === 'string' && <span className="muted"> le {jour(h.detail.dateExecution)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

interface LigneSaisie { cle: number; compte: SituationCompte; rib: RibClient; montant: number }

const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;
const libelleRib = (r: RibClient) => [r.banque, r.iban ?? r.numeroCompte, r.usage ? `(${r.usage})` : null].filter(Boolean).join(' · ');

function Saisie(props: {
  comptesSociete: CompteBancaireSociete[];
  fermer: () => void;
  enregistre: (r: { id: number; numero: string }) => void;
}) {
  const { seance } = useSession();
  const [idCompteSociete, setIdCompteSociete] = useState<number | null>(props.comptesSociete.length === 1 ? props.comptesSociete[0]!.id : null);
  const [dateValeur, setDateValeur] = useState(seance?.ouverte?.dateSeance ?? aujourdhui());
  const [periodeDebut, setPeriodeDebut] = useState('');
  const [periodeFin, setPeriodeFin] = useState('');
  const [libelle, setLibelle] = useState('');
  const [lignes, setLignes] = useState<LigneSaisie[]>([]);
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [ribs, setRibs] = useState<RibClient[] | null>(null);
  const [idRib, setIdRib] = useState<number | null>(null);
  const [montantSaisi, setMontantSaisi] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const cle = useRef(0);

  useEffect(() => {
    setRibs(null);
    setIdRib(null);
    if (!compte) return;
    ribsCompteClient(compte.idCompteTitre).then((r) => {
      setRibs(r);
      if (r.length === 1) setIdRib(r[0]!.id);
    }, (e) => setErreur(messageErreur(e)));
  }, [compte]);

  /** Disponible après chaque ligne, les lignes d'un même compte s'additionnant. */
  const calcul = useMemo(() => {
    const cumul = new Map<number, number>();
    return lignes.map((l) => {
      const deja = (cumul.get(l.compte.idCompteTitre) ?? 0) + l.montant;
      cumul.set(l.compte.idCompteTitre, deja);
      const apres = l.compte.provision - deja;
      return { ...l, disponibleApres: apres, depasse: apres < 0 };
    });
  }, [lignes]);
  const total = lignes.reduce((s, l) => s + l.montant, 0);
  const depassements = calcul.filter((l) => l.depasse).length;
  const valeur = enNombre(montantSaisi);
  const rib = ribs?.find((r) => r.id === idRib) ?? null;
  const periodeValide = !periodeDebut || !periodeFin || periodeDebut <= periodeFin;
  const pret = idCompteSociete != null && lignes.length > 0 && depassements === 0 && libelle.trim().length >= 3 && dateValeur && periodeValide;

  const ajouter = (e: FormEvent) => {
    e.preventDefault();
    if (!compte || !rib || valeur <= 0) return;
    setLignes((ls) => [...ls, { cle: ++cle.current, compte, rib, montant: valeur }]);
    setCompte(null);
    setMontantSaisi('');
  };

  const soumettre = async () => {
    if (!pret || idCompteSociete == null) return;
    setErreur(null);
    setEnvoi(true);
    try {
      props.enregistre(await saisirOrdreVirement({
        idCompteBancaireEtablissement: idCompteSociete,
        libelle: libelle.trim(),
        dateValeur,
        periodeDebut: periodeDebut || null,
        periodeFin: periodeFin || null,
        lignes: lignes.map((l) => ({ idCompteTitre: l.compte.idCompteTitre, idCompteBancaireClient: l.rib.id, montant: l.montant })),
      }));
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const societe = props.comptesSociete.find((c) => c.id === idCompteSociete);

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Nouvel ordre de virement bancaire</h3>
          <div className="muted">
            {seance?.ouverte ? `Séance du ${jour(seance.ouverte.dateSeance)} · ` : ''}
            Chaque bénéficiaire devient un retrait par virement sur son compte, réservé dès l’enregistrement.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

          <div className="form-grid">
            <div className="field span-2">
              <label>Compte bancaire de la société débité *</label>
              <select className="input" value={idCompteSociete ?? ''} onChange={(e) => setIdCompteSociete(e.target.value ? Number(e.target.value) : null)}>
                <option value="">— Choisir —</option>
                {props.comptesSociete.map((c) => (
                  <option key={c.id} value={c.id} disabled={!c.compteGeneral}>
                    {c.banque} · {c.numeroCompte}{c.compteGeneral ? '' : ' (sans compte général)'}
                  </option>
                ))}
              </select>
              {societe && !societe.compteGeneral && <span className="hint erreur">Sans compte général, la pièce comptable ne peut pas être passée.</span>}
            </div>
            <div className="field">
              <label>Date de valeur *</label>
              <input className="input" type="date" value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
            </div>
            <div className="field">
              <label>Période couverte</label>
              <div className="row" style={{ gap: 6 }}>
                <input className="input" type="date" value={periodeDebut} onChange={(e) => setPeriodeDebut(e.target.value)} aria-label="Du" />
                <input className="input" type="date" value={periodeFin} onChange={(e) => setPeriodeFin(e.target.value)} aria-label="Au" />
              </div>
              {!periodeValide && <span className="hint erreur">La période commence après sa fin.</span>}
            </div>
            <div className="field span-2">
              <label>Libellé *</label>
              <input className="input" value={libelle} maxLength={200} onChange={(e) => setLibelle(e.target.value)}
                placeholder="Paiement des dividendes SEMC 2025, des intérêts ECMR…" />
            </div>
          </div>

          <div>
            <div className="section-titre">Bénéficiaires</div>
            <form className="ligne-ordre" onSubmit={ajouter}>
              {compte ? (
                <CompteChoisi compte={compte} changer={() => setCompte(null)} />
              ) : (
                <ChoixCompte choisir={setCompte} />
              )}
              <select className="input" value={idRib ?? ''} disabled={!ribs?.length} onChange={(e) => setIdRib(e.target.value ? Number(e.target.value) : null)}>
                <option value="">{!compte ? 'RIB du bénéficiaire' : ribs == null ? 'Chargement…' : ribs.length ? '— Choisir le RIB —' : 'Aucun RIB actif'}</option>
                {ribs?.map((r) => <option key={r.id} value={r.id}>{libelleRib(r)}</option>)}
              </select>
              <input className="input num" inputMode="decimal" placeholder="Montant (FCFA)" value={montantSaisi} onChange={(e) => setMontantSaisi(e.target.value)} />
              <button className="btn success" disabled={!compte || !rib || valeur <= 0}><Plus /> Ajouter</button>
            </form>
            {compte && ribs?.length === 0 && (
              <div className="hint erreur small" style={{ marginTop: 6 }}>
                Ce compte n’a aucun compte bancaire actif : il se renseigne sur la fiche du compte avant de virer.
              </div>
            )}
          </div>

          {lignes.length > 0 && (
            <table className="tbl dense">
              <thead>
                <tr><th>#</th><th>Bénéficiaire</th><th>RIB</th><th className="num">Montant</th><th className="num">Disponible après</th><th /></tr>
              </thead>
              <tbody>
                {calcul.map((l, i) => (
                  <tr key={l.cle}>
                    <td className="xs faint">{i + 1}</td>
                    <td>
                      <div className="mono small">{l.compte.numero}</div>
                      <div className="xs muted ellipse">{l.compte.client ?? l.compte.intitule}</div>
                    </td>
                    <td><div className="xs ellipse">{libelleRib(l.rib)}</div></td>
                    <td className="num bold nowrap debit">− {nombre(l.montant)}</td>
                    <td className={`num nowrap ${l.depasse ? 'debit' : ''}`}>
                      {nombre(l.disponibleApres)}
                      {l.depasse && <div className="xs">dépasse le disponible</div>}
                    </td>
                    <td>
                      <button type="button" className="btn sm danger" title="Retirer" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {depassements > 0 && (
            <div className="banner warn small">
              <AlertTriangle /> {depassements} ligne{depassements > 1 ? 's dépassent' : ' dépasse'} le disponible du compte (ACC-002) : retirez-la ou réduisez son montant.
            </div>
          )}
        </div>
        <div className="modal-foot">
          <span className="grow small muted">
            {lignes.length ? `${lignes.length} bénéficiaire${lignes.length > 1 ? 's' : ''} · total ${montant(total)}` : 'Aucun bénéficiaire'}
          </span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer et soumettre</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Lettre d'ordre de virement à la banque de la société : un tirage tracé à l'historique de l'ordre. */
function EditionOrdre(props: { fiche: FicheOrdreVirement; fermer: () => void; tracer: () => Promise<void> }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const [le] = useState(() => new Date());
  const o = props.fiche.ordre;
  const lignes = props.fiche.lignes.filter((l) => l.statut === 'VALIDEE');

  const feuille = (
    <>
      <EnTeteEdition entete={entete} titre="Ordre de virement" edition={edition(le)}>
        <div className="mono numero">N° {o.numero} du {jour(o.dateOperation)}</div>
      </EnTeteEdition>
      <dl className="recu-champs">
        <dt>Destinataire</dt><dd><strong>{o.banqueRaison}</strong></dd>
        <dt>Compte à débiter</dt><dd><span className="mono">{o.compteBancaire}</span>{o.ibanBancaire ? <> · IBAN <span className="mono">{o.ibanBancaire}</span></> : null}</dd>
        <dt>Objet</dt><dd>{o.libelle ?? 'Virements en faveur de nos clients'}</dd>
        {(o.periodeDebut || o.periodeFin) && (<><dt>Période</dt><dd>{o.periodeDebut ? jour(o.periodeDebut) : '…'} au {o.periodeFin ? jour(o.periodeFin) : '…'}</dd></>)}
      </dl>
      <p className="recu-lettres">
        Nous vous prions de bien vouloir débiter notre compte ci-dessus de la somme de <strong>{montant(o.montant)}</strong> ({o.montantEnLettres})
        et d’en virer le montant aux bénéficiaires ci-dessous, selon la répartition indiquée.
      </p>
      <table className="edition-table">
        <thead>
          <tr><th>#</th><th>Bénéficiaire</th><th>Banque</th><th>Compte bancaire (RIB / IBAN)</th><th>Référence</th><th className="num">Montant</th></tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={l.id}>
              <td>{i + 1}</td>
              <td>{l.client ?? '—'}<div className="faint mono">{l.compte}</div></td>
              <td>{l.banqueRaison ?? l.banque ?? '—'}{l.agence ? <div className="faint">{l.agence}</div> : null}</td>
              <td className="mono">{l.iban ?? l.rib ?? '—'}</td>
              <td className="mono nowrap">{l.numeroOperation}</td>
              <td className="num nowrap">{nombre(l.montant)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={5}>Total · {lignes.length} virement{lignes.length > 1 ? 's' : ''}</td><td className="num nowrap">{nombre(o.montant)}</td></tr>
        </tfoot>
      </table>
      <div className="recu-pied" style={{ marginTop: 18 }}>
        <div>Validé {o.validePar ? `par ${o.validePar}` : ''}{o.valideLe ? ` le ${dateHeure(o.valideLe)}` : ''}</div>
        <div className="signatures">
          <div>Signature autorisée</div>
          <div>Signature autorisée</div>
        </div>
      </div>
    </>
  );

  return (
    <Apercu
      titre={`Ordre de virement ${o.numero}`}
      sousTitre="Lettre à la banque de la société, à signer par deux signataires habilités. Chaque impression est inscrite à l’historique de l’ordre."
      fermer={props.fermer}
      feuille={feuille}
      avantImpression={props.tracer}
    />
  );
}
