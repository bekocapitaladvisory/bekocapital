import { AlertTriangle, ArrowLeftRight, CheckCircle, Plus, Search, Trash2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ONGLETS_VIREMENT,
  annulerVirementInterne,
  compteursVirementsInternes,
  ficheVirementInterne,
  listerVirementsInternes,
  messageErreur,
  optionsVirementsInternes,
  rejeterVirementInterne,
  saisirVirementInterne,
  validerVirementInterne,
  type FicheVirementInterne,
  type OngletVirement,
  type SituationCompte,
} from '../../api';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Documents from '../../components/Documents';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES_ONGLET: Record<OngletVirement, string> = {
  EN_ATTENTE: 'En attente',
  REJETEE: 'Rejetés',
  VALIDEE: 'Validés',
  ANNULEE: 'Annulés',
};

const BADGES: Record<OngletVirement, string> = {
  EN_ATTENTE: 'badge b-amber',
  REJETEE: 'badge b-red',
  VALIDEE: 'badge b-green',
  ANNULEE: 'badge b-grey',
};

export default function VirementsInternes() {
  const { peut, seance, moi } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') || 'EN_ATTENTE') as OngletVirement;
  const recherche = lire('q');
  const [saisieRecherche, setSaisieRecherche] = useState(recherche);
  const [liste, setListe] = useState<{ lignes: Record<string, unknown>[]; suivante: boolean } | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletVirement, number> | null>(null);
  const [fiche, setFiche] = useState<FicheVirementInterne | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState(false);
  const [motifRejet, setMotifRejet] = useState('');
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const creer = peut('ESPECES.MOUVEMENTS.CREER');
  const valider = peut('ESPECES.MOUVEMENTS.VALIDER');
  const seanceOuverte = Boolean(seance?.ouverte);

  const charger = () => {
    listerVirementsInternes(onglet, recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteursVirementsInternes().then(setCompteurs, () => undefined);
  };
  useEffect(charger, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await ficheVirementInterne(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string, rouvrir: boolean) => {
    if (!fiche) return;
    const id = fiche.virement.id;
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      setMotifRejet('');
      charger();
      if (rouvrir) await ouvrir(id);
      else {
        setFiche(null);
        setIdActif(null);
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisieRecherche.trim(), page: 1 });
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Virements espèce internes</h1>
          <div className="muted">
            Transfert entre comptes clients de l’établissement (EXF-145) · le montant est réservé sur l’émetteur à la saisie,
            les comptes ne sont mouvementés qu’à la dernière validation.
          </div>
        </div>
        {creer && (
          <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire(true)}>
            <Plus /> Nouveau virement
          </button>
        )}
      </div>

      {!seanceOuverte && (
        <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule, aucune saisie ni validation (RGM-015).</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="especes-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS_VIREMENT.map((o) => (
              <button key={o} type="button" className={`tab ${onglet === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
                {LIBELLES_ONGLET[o]} <span className="count">{compteurs ? nombre(compteurs[o]) : '…'}</span>
              </button>
            ))}
          </div>
          <div className="card-head filtres-liste">
            <form className="search grow" onSubmit={rechercher}>
              <Search />
              <input value={saisieRecherche} onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder="N° virement, compte, client, libellé…" />
            </form>
          </div>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Numéro</th><th>Date</th><th>Émetteur</th><th>Libellé</th><th className="num">Montant</th><th className="num">Bénéf.</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((r) => (
                  <tr key={r.id as number} className={idActif === r.id ? 'selected' : ''} onClick={() => ouvrir(r.id as number)}>
                    <td className="mono nowrap">{r.numero as string}</td>
                    <td className="nowrap">{jour(r.dateOperation as string)}</td>
                    <td>
                      <div className="mono small">{r.compteEmetteur as string}</div>
                      <div className="xs muted ellipse">{(r.clientEmetteur as string | null) ?? '—'}</div>
                    </td>
                    <td><div className="ellipse">{(r.libelle as string | null) ?? '—'}</div></td>
                    <td className="num bold nowrap">{montant(r.montant as number)}</td>
                    <td className="num">{r.lignes as number}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>Aucun virement dans cet onglet.</td></tr>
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
            auteur={creer && fiche.virement.saisiPar === moi?.login}
            occupe={occupe}
            motifRejet={motifRejet}
            setMotifRejet={setMotifRejet}
            onValider={() => agir(() => validerVirementInterne(fiche.virement.id), `${fiche.virement.numero} validé.`, true)}
            onRejeter={() => agir(() => rejeterVirementInterne(fiche.virement.id, motifRejet.trim()), `${fiche.virement.numero} rejeté.`, true)}
            onAnnuler={() => agir(() => annulerVirementInterne(fiche.virement.id), `${fiche.virement.numero} annulé.`, false)}
          />
        ) : (
          <div className="card detail-mouvement">
            <div className="card-body small muted">
              {idActif ? 'Chargement…' : 'Sélectionnez un virement pour en voir le détail, les bénéficiaires et la pièce comptable.'}
            </div>
          </div>
        )}
      </div>

      {formulaire && (
        <Saisie
          fermer={() => setFormulaire(false)}
          enregistre={(r) => {
            setFormulaire(false);
            setInfo(`${r.numero} saisi : en attente de validation.`);
            setErreur(null);
            if (onglet !== 'EN_ATTENTE') modifier({ onglet: 'EN_ATTENTE', page: 1 });
            else charger();
            ouvrir(r.id);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Detail(props: {
  fiche: FicheVirementInterne;
  valider: boolean;
  auteur: boolean;
  occupe: boolean;
  motifRejet: string;
  setMotifRejet: (s: string) => void;
  onValider: () => void;
  onRejeter: () => void;
  onAnnuler: () => void;
}) {
  const { fiche } = props;
  const v = fiche.virement;
  const rejet = fiche.etapes.find((e) => e.statut === 'REJETEE');
  const annulable = props.auteur && (v.statut === 'REJETEE' || (v.statut === 'EN_ATTENTE' && !fiche.etapes.some((e) => e.statut === 'VALIDEE')));

  return (
    <div className="card detail-mouvement">
      <div className="mouvement-entete retrait">
        <div className="row-between">
          <span className="type"><ArrowLeftRight /> Virement interne</span>
          <span className={BADGES[v.statut]}>{v.legacy ? 'Repris d’Atlantis' : LIBELLES_ONGLET[v.statut]}</span>
        </div>
        <div className="montant-principal">{montant(v.montant)}</div>
        <div className="small">
          <span className="mono">{v.numero}</span> · {v.numeroOperation} · opération du {jour(v.dateOperation)}, valeur {jour(v.dateValeur)}
        </div>
      </div>

      <div className="card-body stack">
        <dl className="kv compact">
          <dt>Émetteur</dt>
          <dd><span className="mono">{v.compteEmetteur}</span> · {v.clientEmetteur ?? '—'}</dd>
          {v.banqueEmetteur && (<><dt>Banque</dt><dd>{v.banqueEmetteur}</dd></>)}
          <dt>Disponible</dt><dd>{montant(fiche.emetteur.disponible)}{fiche.emetteur.bloque > 0 ? ` · réservé ${montant(fiche.emetteur.bloque)}` : ''}</dd>
          <dt>Libellé</dt><dd>{v.libelle ?? '—'}</dd>
          <dt>Saisi par</dt><dd>{v.saisiPar}</dd>
        </dl>

        <div>
          <div className="section-titre">Bénéficiaires</div>
          <table className="tbl dense">
            <thead><tr><th>Compte</th><th className="num">Montant</th><th className="num">Frais</th></tr></thead>
            <tbody>
              {fiche.lignes.map((l) => (
                <tr key={l.id}>
                  <td>
                    <div className="mono small">{l.compte}</div>
                    <div className="xs muted ellipse">{l.client ?? '—'}{l.banque ? ` · ${l.banque}` : ''}</div>
                  </td>
                  <td className="num nowrap">{nombre(l.montant)}</td>
                  <td className="num nowrap">{l.frais ? nombre(l.frais) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {fiche.etapes.length > 0 && (
          <div>
            <div className="section-titre">Validation</div>
            <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
              {fiche.etapes.filter((e) => e.statut !== 'SANS_OBJET').map((e) => (
                <li key={e.niveau}>
                  Niveau {e.niveau}{e.roleLibelle || e.role ? ` · ${e.roleLibelle || e.role}` : ''} ·{' '}
                  <strong>{e.statut === 'VALIDEE' ? `validé par ${e.nom ?? e.login}` : e.statut === 'REJETEE' ? `rejeté par ${e.nom ?? e.login}` : 'en attente'}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {v.statut === 'REJETEE' && rejet && (
          <div className="banner warn small">Rejeté au niveau {rejet.niveau} : {rejet.motif}</div>
        )}

        <Documents typeEntite="VIREMENT_INTERNE" idEntite={v.id} titre="Pièces justificatives" carte={false} />

        {fiche.piece && (
          <div>
            <div className="section-titre">Pièce comptable {fiche.piece.numero} · {fiche.piece.journal}</div>
            <table className="tbl dense">
              <thead><tr><th>Compte</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
              <tbody>
                {fiche.piece.lignes.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <div className="mono small">{l.compte}</div>
                      {l.tiers && <div className="xs muted ellipse">{l.tiers}</div>}
                    </td>
                    <td className="num nowrap">{l.debit ? nombre(l.debit) : ''}</td>
                    <td className="num nowrap">{l.credit ? nombre(l.credit) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {v.statut === 'EN_ATTENTE' && props.valider && fiche.validation.possible && (
          <div className="stack" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={props.occupe} onClick={props.onValider}>
              <CheckCircle /> Valider le niveau {fiche.validation.possible.niveau}
            </button>
            <input className="input" value={props.motifRejet} onChange={(e) => props.setMotifRejet(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
            <button type="button" className="btn danger" disabled={props.occupe || props.motifRejet.trim().length < 10} onClick={props.onRejeter}>
              <XCircle /> Rejeter
            </button>
          </div>
        )}
        {v.statut === 'EN_ATTENTE' && fiche.validation.refus && <div className="xs muted">{fiche.validation.refus}</div>}
        {annulable && (
          <button type="button" className="btn danger" disabled={props.occupe} onClick={props.onAnnuler}><Trash2 /> Annuler le virement</button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

interface LigneSaisie { cle: number; compte: SituationCompte; montant: number; frais: number; idSociete: number | null }

const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;

function Saisie(props: { fermer: () => void; enregistre: (r: { id: number; numero: string }) => void }) {
  const [options, setOptions] = useState<Awaited<ReturnType<typeof optionsVirementsInternes>> | null>(null);
  const [emetteur, setEmetteur] = useState<SituationCompte | null>(null);
  const [banqueEmetteur, setBanqueEmetteur] = useState<number | null>(null);
  const [dateValeur, setDateValeur] = useState('');
  const [libelle, setLibelle] = useState('');
  const [piece, setPiece] = useState('');
  const [lignes, setLignes] = useState<LigneSaisie[]>([]);
  const [beneficiaire, setBeneficiaire] = useState<SituationCompte | null>(null);
  const [montantSaisi, setMontantSaisi] = useState('');
  const [fraisSaisis, setFraisSaisis] = useState('');
  const [banqueBenef, setBanqueBenef] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const cle = useRef(0);

  useEffect(() => {
    optionsVirementsInternes().then((o) => {
      setOptions(o);
      if (o.seance) setDateValeur(o.seance.dateSeance);
    }, (e) => setErreur(messageErreur(e)));
  }, []);

  const total = useMemo(() => lignes.reduce((s, l) => s + l.montant + l.frais, 0), [lignes]);
  const depasse = emetteur != null && total > emetteur.provision;
  const valeur = enNombre(montantSaisi);
  const frais = enNombre(fraisSaisis);

  const ajouter = (e: FormEvent) => {
    e.preventDefault();
    if (!beneficiaire || valeur <= 0) return;
    setLignes((ls) => [...ls, { cle: ++cle.current, compte: beneficiaire, montant: valeur, frais, idSociete: banqueBenef }]);
    setBeneficiaire(null);
    setMontantSaisi('');
    setFraisSaisis('');
    setBanqueBenef(null);
  };

  const soumettre = async () => {
    if (!emetteur) return;
    setErreur(null);
    setEnvoi(true);
    try {
      const r = await saisirVirementInterne({
        idCompteTitreEmetteur: emetteur.idCompteTitre,
        idSocieteEmetteur: banqueEmetteur,
        libelle: libelle.trim(),
        dateValeur,
        numeroPiece: piece.trim() || null,
        lignes: lignes.map((l) => ({ idCompteTitre: l.compte.idCompteTitre, idSociete: l.idSociete, montant: l.montant, frais: l.frais || null })),
      });
      props.enregistre(r);
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const banques = options?.banques ?? [];
  const nomBanque = (id: number | null) => banques.find((b) => b.id === id)?.libelle;
  const pret = options?.schema && emetteur && lignes.length > 0 && !depasse && libelle.trim().length >= 3 && dateValeur;
  const exclus = [...(emetteur ? [emetteur.idCompteTitre] : [])];

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Nouveau virement interne</h3>
          <div className="muted">
            {options?.seance ? `Séance du ${jour(options.seance.dateSeance)} · ` : ''}
            D’un compte client vers un ou plusieurs autres. Le total, frais compris, est réservé sur l’émetteur jusqu’à la validation.
          </div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {options && !options.schema && (
            <div className="banner danger"><AlertTriangle /> Compte 47310000 ou journal OD absent : la pièce comptable ne pourrait pas être produite (Q-47).</div>
          )}

          <div className="field">
            <label>Compte émetteur *</label>
            {emetteur ? (
              <CompteChoisi compte={emetteur} changer={() => { setEmetteur(null); setLignes([]); }} />
            ) : (
              <ChoixCompte exclus={[]} choisir={setEmetteur} autoFocus />
            )}
            {emetteur && lignes.length > 0 && <span className="hint">Changer d’émetteur retire les bénéficiaires saisis.</span>}
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Date de valeur *</label>
              <input className="input" type="date" value={dateValeur} onChange={(e) => setDateValeur(e.target.value)} />
            </div>
            <div className="field">
              <label>Banque de l’émetteur</label>
              <select className="input" value={banqueEmetteur ?? ''} onChange={(e) => setBanqueEmetteur(e.target.value ? Number(e.target.value) : null)}>
                <option value="">— Non précisée —</option>
                {banques.map((b) => <option key={b.id} value={b.id}>{b.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>N° de pièce</label>
              <input className="input" value={piece} onChange={(e) => setPiece(e.target.value)} placeholder="Ordre du client, courrier…" />
            </div>
            <div className="field">
              <label>Libellé *</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder="Virement de … au profit de …" />
            </div>
          </div>

          {emetteur && (
            <div>
              <div className="section-titre">Bénéficiaires</div>
              <form className="ligne-virement" onSubmit={ajouter}>
                {beneficiaire ? (
                  <CompteChoisi compte={beneficiaire} changer={() => setBeneficiaire(null)} />
                ) : (
                  <ChoixCompte exclus={exclus} choisir={setBeneficiaire} />
                )}
                <input className="input num" inputMode="decimal" placeholder="Montant (FCFA)" value={montantSaisi} onChange={(e) => setMontantSaisi(e.target.value)} />
                <input className="input num" inputMode="decimal" placeholder="Frais" value={fraisSaisis} onChange={(e) => setFraisSaisis(e.target.value)} />
                <select className="input" value={banqueBenef ?? ''} onChange={(e) => setBanqueBenef(e.target.value ? Number(e.target.value) : null)} title="Banque du bénéficiaire">
                  <option value="">Banque du bénéficiaire</option>
                  {banques.map((b) => <option key={b.id} value={b.id}>{b.libelle}</option>)}
                </select>
                <button className="btn success" disabled={!beneficiaire || valeur <= 0}><Plus /> Ajouter</button>
              </form>
            </div>
          )}

          {lignes.length > 0 && (
            <table className="tbl dense">
              <thead>
                <tr><th>#</th><th>Bénéficiaire</th><th className="num">Montant</th><th className="num">Frais</th><th /></tr>
              </thead>
              <tbody>
                {lignes.map((l, i) => (
                  <tr key={l.cle}>
                    <td className="xs faint">{i + 1}</td>
                    <td>
                      <div className="mono small">{l.compte.numero}</div>
                      <div className="xs muted ellipse">{l.compte.client ?? l.compte.intitule}{l.idSociete ? ` · ${nomBanque(l.idSociete)}` : ''}</div>
                    </td>
                    <td className="num bold nowrap">{nombre(l.montant)}</td>
                    <td className="num nowrap">{l.frais ? nombre(l.frais) : '—'}</td>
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

          {depasse && emetteur && (
            <div className="banner warn small">
              <AlertTriangle /> Le total ({montant(total)}) dépasse le disponible de l’émetteur ({montant(emetteur.provision)}, ACC-002).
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
