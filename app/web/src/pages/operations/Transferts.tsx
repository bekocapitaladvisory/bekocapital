import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, CheckCircle, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ONGLETS_CIRCUIT, TYPES_TRANSFERT, annulerTransfert, comptesTransfert, compteursTransferts, ficheTransfert, integrerTitresPrives,
  listerTransferts, messageErreur, positionsTransfert, rejeterTransfert, saisirTransfert, societesExternes, titresTransfert, validerTransfert,
  type OngletCircuit, type Page, type PositionCompte, type SituationCompte, type SocieteExterne, type TitreReferentiel, type Transfert,
  type TypeTransfert,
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

const LIBELLES_TYPE: Record<TypeTransfert, string> = { ENTRANT: 'Entrant', SORTANT: 'Sortant', INTERNE: 'Interne' };
const ICONES_TYPE = { ENTRANT: ArrowDownToLine, SORTANT: ArrowUpFromLine, INTERNE: ArrowLeftRight };
const STATUTS: Record<string, string> = { EN_ATTENTE: 'À valider', REJETEE: 'Rejeté', VALIDEE: 'Dénoué', ANNULEE: 'Annulé' };

const partie = (compte: string | null, client: string | null, societe: string | null) =>
  compte ? `${compte}${client ? ` · ${client}` : ''}` : societe ?? '—';

export default function Transferts() {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletCircuit>(ONGLETS_CIRCUIT);
  const type = (TYPES_TRANSFERT as readonly string[]).includes(lire('type')) ? (lire('type') as TypeTransfert) : undefined;
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Transfert> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletCircuit, number> | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState<'transfert' | 'integration' | null>(null);
  const seanceOuverte = Boolean(seance?.ouverte);
  const saisir = peut('TRANSFERT.SAISIR');

  const charger = () => {
    listerTransferts(onglet, type, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursTransferts().then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheTransfert, charger, setInfo);
  useEffect(charger, [onglet, type, recherche, page]);

  const t = f.fiche?.transfert;
  const Icone = t ? ICONES_TYPE[t.type] : ArrowLeftRight;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Transferts de titres</h1>
          <div className="muted">
            Entrées et sorties de titres sans contrepartie acheteur (EXF-170, RGM-055, RGM-056) : transfert interne entre deux comptes, entrant
            ou sortant avec un autre teneur de compte ; intégration de titres privés non cotés (EXF-174). Les titres sortants sont réservés à la
            saisie ; frais de la société et du dépositaire central débités au dénouement.
          </div>
        </div>
        {saisir && (
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={!seanceOuverte} onClick={() => setFormulaire('integration')}><PackagePlus /> Intégrer des titres privés</button>
            <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setFormulaire('transfert')}><Plus /> Nouveau transfert</button>
          </div>
        )}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <Erreur message={f.erreur} />

      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_CIRCUIT} libelles={LIBELLES_CIRCUIT} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° de transfert, référence, compte, client, titre…">
            <select className="input" style={{ width: 160 }} value={type ?? ''} onChange={(e) => modifier({ type: e.target.value, page: 1 })}>
              <option value="">Tous les types</option>
              {TYPES_TRANSFERT.map((x) => <option key={x} value={x}>{LIBELLES_TYPE[x]}</option>)}
            </select>
          </Recherche>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Transfert</th><th>Type</th><th>De</th><th>Vers</th><th className="num">Titres</th><th className="num">Frais</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">{jour(x.dateOperation)}{x.reference ? ` · ${x.reference}` : ''}</div></td>
                    <td><span className="badge b-navy">{LIBELLES_TYPE[x.type]}</span></td>
                    <td className="small"><div className="ellipse">{partie(x.compteSource, x.clientSource, x.societeSource)}</div></td>
                    <td className="small"><div className="ellipse">{partie(x.compteDestination, x.clientDestination, x.societeDestination)}</div></td>
                    <td className="num nowrap">{nombre(x.quantite)}<div className="xs muted">{x.lignes} ligne(s)</div></td>
                    <td className="num nowrap">{nombre(x.frais)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={6} texte="Aucun transfert dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && t ? (
          <div className="card detail-mouvement">
            <div className={`mouvement-entete ${t.type === 'SORTANT' ? 'retrait' : 'apport'}`}>
              <div className="row-between">
                <span className="type"><Icone /> Transfert {LIBELLES_TYPE[t.type].toLowerCase()}</span>
                <Statut statut={t.statut} libelles={STATUTS} />
              </div>
              <div className="montant-principal">{nombre(t.quantite)} titres</div>
              <div className="small"><span className="mono">{t.numero}</span> · {t.libelle ?? ''}</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>De</dt><dd>{partie(t.compteSource, t.clientSource, t.societeSource)}</dd>
                <dt>Vers</dt><dd>{partie(t.compteDestination, t.clientDestination, t.societeDestination)}</dd>
                {t.reference && (<><dt>Réf. dépositaire</dt><dd className="mono">{t.reference}</dd></>)}
                <dt>Valorisation</dt><dd>{montant(t.valorisation)}</dd>
                <LignesFrais frais={f.fiche.frais} />
                <dt>Saisi</dt><dd>{jour(t.dateOperation)} par {t.saisiPar}{t.dateValidation ? ` · dénoué le ${jour(t.dateValidation)}` : ''}</dd>
                <Pieces pieces={f.fiche.pieces} />
              </dl>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead><tr><th>Titre</th><th className="num">Qté</th><th className="num">Cours</th><th className="num">Frais SDB</th><th className="num">Dépositaire</th></tr></thead>
                  <tbody>
                    {f.fiche.lignes.map((l) => (
                      <tr key={l.id}>
                        <td className="small"><span className="mono">{l.titre}</span>{l.referenceDepositaire ? <div className="xs muted">réf. {l.referenceDepositaire}</div> : null}</td>
                        <td className="num">{nombre(l.quantite)}</td>
                        <td className="num">{l.cours != null ? nombre(l.cours) : '—'}</td>
                        <td className="num">{nombre(l.fraisSdb)}</td>
                        <td className="num">{nombre(l.fraisDepositaire)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={seanceOuverte && t.statut === 'EN_ATTENTE' && peut('TRANSFERT.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe} libelleValider="Valider et dénouer"
                valider={() => f.agir(() => validerTransfert(t.id), (r) => `${t.numero} ${(r as { statut: string }).statut === 'VALIDEE' ? 'dénoué : titres et frais passés' : 'validé à ce niveau'}.`)}
                rejeter={(m) => f.agir(() => rejeterTransfert(t.id, m), `${t.numero} rejeté : renvoyé à son auteur.`)}
              />
              <ActionMotivee
                visible={seanceOuverte && saisir && f.fiche.actions.annuler} occupe={f.occupe} libelle="Annuler le transfert" icone={<Trash2 />}
                agir={(m) => f.agir(() => annulerTransfert(t.id, m), `${t.numero} annulé : les réservations sont levées.`)}
              />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez un transfert pour en voir les lignes, les frais et la validation." />
        )}
      </div>

      {formulaire === 'transfert' && (
        <FormulaireTransfert fermer={() => setFormulaire(null)} enregistre={(m) => { setFormulaire(null); setInfo(m); charger(); }} />
      )}
      {formulaire === 'integration' && (
        <FormulaireIntegration fermer={() => setFormulaire(null)} enregistre={(m) => { setFormulaire(null); setInfo(m); charger(); }} />
      )}
    </div>
  );
}

interface LigneSaisie { cle: number; titre: TitreReferentiel | null; quantite: string; cours: string; fraisSdb: string; fraisDepositaire: string; reference: string }
const nouvelleLigne = (): LigneSaisie => ({ cle: Math.random(), titre: null, quantite: '', cours: '', fraisSdb: '', fraisDepositaire: '', reference: '' });

function FormulaireTransfert(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [type, setType] = useState<TypeTransfert>('INTERNE');
  const [source, setSource] = useState<SituationCompte | null>(null);
  const [destination, setDestination] = useState<SituationCompte | null>(null);
  const [societe, setSociete] = useState<SocieteExterne | null>(null);
  const [positions, setPositions] = useState<PositionCompte[]>([]);
  const [libelle, setLibelle] = useState('');
  const [reference, setReference] = useState('');
  const [lignes, setLignes] = useState<LigneSaisie[]>([nouvelleLigne()]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const avecSource = type !== 'ENTRANT';
  const avecDestination = type !== 'SORTANT';

  useEffect(() => {
    setPositions([]);
    if (source && avecSource) positionsTransfert(source.idCompteTitre).then(setPositions, (e) => setErreur(messageErreur(e)));
  }, [source?.idCompteTitre, avecSource]);

  const maj = (cle: number, p: Partial<LigneSaisie>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...p } : l)));
  const position = (idTitre: number | undefined) => positions.find((p) => p.idTitre === idTitre);
  const lignesValides = lignes.every((l) => l.titre && Number.isInteger(enNombre(l.quantite)) && enNombre(l.quantite) > 0
    && (!avecSource || enNombre(l.quantite) <= (position(l.titre.id)?.disponible ?? 0)) && (avecSource || enNombre(l.cours) > 0));
  const pret = libelle.trim().length >= 3 && lignesValides && (!avecSource || source) && (!avecDestination || destination)
    && (type === 'INTERNE' || societe) && !(type === 'INTERNE' && source && destination && source.idCompteTitre === destination.idCompteTitre);

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await saisirTransfert({
        type, libelle: libelle.trim(), reference: reference.trim() || null,
        idCompteSource: avecSource ? source!.idCompteTitre : null, idCompteDestination: avecDestination ? destination!.idCompteTitre : null,
        idSocieteExterne: type === 'INTERNE' ? null : societe!.id,
        lignes: lignes.map((l) => ({
          idTitre: l.titre!.id, quantite: enNombre(l.quantite), cours: nombreOuNul(l.cours), fraisSdb: nombreOuNul(l.fraisSdb) ?? 0,
          fraisDepositaire: nombreOuNul(l.fraisDepositaire) ?? 0, referenceDepositaire: l.reference.trim() || null,
        })),
      });
      props.enregistre(`${r.numero} enregistré${r.frais ? ` (${montant(r.frais)} de frais réservés)` : ''} : en attente de validation.`);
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
          <h3>Nouveau transfert de titres</h3>
          <div className="muted">
            Les titres sortants sont réservés aussitôt. Les frais de la société (TVA ajoutée) et du dépositaire central sont payés par le compte qui
            livre, ou par celui qui reçoit pour un transfert entrant.
          </div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          <div className="field">
            <label>Type</label>
            <div className="seg">
              {TYPES_TRANSFERT.map((x) => (
                <button key={x} type="button" className={type === x ? 'on' : ''} onClick={() => { setType(x); setLignes([nouvelleLigne()]); }}>{LIBELLES_TYPE[x]}</button>
              ))}
            </div>
          </div>
          <div className="form-grid">
            {avecSource && (
              <div className="field span-2">
                <label>Compte qui livre *</label>
                {source ? <CompteChoisi compte={source} changer={() => { setSource(null); setLignes([nouvelleLigne()]); }} />
                  : <ChoixCompte choisir={setSource} chercher={comptesTransfert} exclus={destination ? [destination.idCompteTitre] : []} />}
              </div>
            )}
            {avecDestination && (
              <div className="field span-2">
                <label>Compte qui reçoit *</label>
                {destination ? <CompteChoisi compte={destination} changer={() => setDestination(null)} />
                  : <ChoixCompte choisir={setDestination} chercher={comptesTransfert} exclus={source ? [source.idCompteTitre] : []} />}
              </div>
            )}
            {type !== 'INTERNE' && (
              <div className="field span-2">
                <label>{type === 'ENTRANT' ? 'Teneur de compte d’origine *' : 'Teneur de compte destinataire *'}</label>
                <ChoixRecherche chercher={societesExternes} valeur={societe} changer={setSociete} placeholder="Rechercher une banque, une société de bourse…"
                  libelle={(s) => `${s.raisonSociale}${s.sigle ? ` (${s.sigle})` : ''}`} />
              </div>
            )}
            <div className="field">
              <label>Libellé *</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder="Objet du transfert" />
            </div>
            <div className="field">
              <label>Référence au dépositaire central</label>
              <input className="input" value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} />
            </div>
          </div>

          <div className="section-titre">Titres transférés</div>
          {lignes.map((l) => {
            const p = position(l.titre?.id);
            return (
              <div key={l.cle} className="form-grid">
                <div className="field span-2">
                  <label>Titre *</label>
                  {avecSource ? (
                    <select className="input" value={l.titre?.id ?? ''} disabled={!source}
                      onChange={(e) => {
                        const x = positions.find((y) => y.idTitre === Number(e.target.value));
                        maj(l.cle, { titre: x ? { id: x.idTitre, code: x.code, libelle: x.libelle, typeTitre: x.typeTitre, cote: x.cote, nominal: null } : null });
                      }}>
                      <option value="">{source ? '— Titre détenu —' : 'Choisissez d’abord le compte'}</option>
                      {positions.map((x) => <option key={x.idTitre} value={x.idTitre}>{x.code} · {nombre(x.disponible)} disponibles{x.nantie ? ` · ${nombre(x.nantie)} nantis` : ''}</option>)}
                    </select>
                  ) : (
                    <ChoixRecherche chercher={(r) => titresTransfert(r)} valeur={l.titre} changer={(x) => maj(l.cle, { titre: x })}
                      placeholder="Code, libellé ou ISIN" libelle={(x) => `${x.code} · ${x.libelle}`} />
                  )}
                </div>
                <div className="field">
                  <label>Quantité *</label>
                  <input className="input num" inputMode="numeric" value={l.quantite} onChange={(e) => maj(l.cle, { quantite: e.target.value })} />
                  {p && <span className="xs muted">{nombre(p.disponible)} disponibles · CMP {p.cmp != null ? nombre(p.cmp) : '—'}</span>}
                </div>
                <div className="field">
                  <label>Cours de valorisation{avecSource ? '' : ' *'}</label>
                  <input className="input num" inputMode="decimal" value={l.cours} onChange={(e) => maj(l.cle, { cours: e.target.value })}
                    placeholder={avecSource ? 'CMP du compte' : ''} />
                </div>
                <div className="field">
                  <label>Frais SDB (HT)</label>
                  <input className="input num" inputMode="decimal" value={l.fraisSdb} onChange={(e) => maj(l.cle, { fraisSdb: e.target.value })} placeholder="0" />
                </div>
                <div className="field">
                  <label>Frais du dépositaire</label>
                  <input className="input num" inputMode="decimal" value={l.fraisDepositaire} onChange={(e) => maj(l.cle, { fraisDepositaire: e.target.value })} placeholder="0" />
                </div>
                <div className="field">
                  <label>Réf. de la ligne</label>
                  <input className="input" value={l.reference} maxLength={64} onChange={(e) => maj(l.cle, { reference: e.target.value })} />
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
          <span className="grow small muted">{lignes.length} ligne(s)</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer le transfert</button>
        </div>
      </div>
    </div>
  );
}

function FormulaireIntegration(props: { fermer: () => void; enregistre: (m: string) => void }) {
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [titre, setTitre] = useState<TitreReferentiel | null>(null);
  const [quantite, setQuantite] = useState('');
  const [cours, setCours] = useState('');
  const [libelle, setLibelle] = useState('');
  const [reference, setReference] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const q = enNombre(quantite);
  const c = enNombre(cours);
  const pret = compte && titre && Number.isInteger(q) && q > 0 && c > 0;

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await integrerTitresPrives({
        idCompteTitre: compte!.idCompteTitre, idTitre: titre!.id, quantite: q, cours: c, libelle: libelle.trim() || null, reference: reference.trim() || null,
      });
      props.enregistre(`${r.numero} enregistrée : intégration de ${nombre(q)} ${titre!.code} en attente de validation.`);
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
          <h3>Intégrer des titres privés</h3>
          <div className="muted">Entrée en conservation d’un titre non coté (EXF-174), sans flux financier ni frais. La valorisation sert de CMP.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          {compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} chercher={comptesTransfert} autoFocus />}
          <div className="form-grid">
            <div className="field span-2">
              <label>Titre non coté *</label>
              <ChoixRecherche chercher={(r) => titresTransfert(r, true)} valeur={titre} changer={setTitre} placeholder="Code ou libellé"
                libelle={(x) => `${x.code} · ${x.libelle}`} vide="Aucun titre non coté ne correspond" />
            </div>
            <div className="field">
              <label>Quantité *</label>
              <input className="input num" inputMode="numeric" value={quantite} onChange={(e) => setQuantite(e.target.value)} />
            </div>
            <div className="field">
              <label>Valeur unitaire *</label>
              <input className="input num" inputMode="decimal" value={cours} onChange={(e) => setCours(e.target.value)} placeholder={titre?.nominal ? `Nominal ${nombre(titre.nominal)}` : ''} />
            </div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} placeholder="Intégration de titres privés" />
            </div>
            <div className="field">
              <label>Référence</label>
              <input className="input" value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} />
            </div>
          </div>
          {pret && <div className="small muted">Valorisation : {montant(q * c)}</div>}
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer l’intégration</button>
        </div>
      </div>
    </div>
  );
}
