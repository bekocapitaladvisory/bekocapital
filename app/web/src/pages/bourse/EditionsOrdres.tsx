import { AlertTriangle, Download, Repeat2 } from 'lucide-react';
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import {
  apercuDocumentTransaction,
  apercuFicheDemandeOrdre,
  carnetOrdres,
  exporterCarnetOrdres,
  exporterOrdresExecutes,
  messageErreur,
  ordresExecutes,
  tirerDocumentTransaction,
  tirerFicheDemandeOrdre,
  type CarnetOrdres,
  type DocumentTransaction,
  type EtatCarnet,
  type FicheDemandeOrdre,
  type LigneCarnet,
  type ModeleDocumentTransaction,
  type OrdresExecutes,
} from '../../api';
import { DocChamps, DocSection, DocSignatures, DocumentOfficiel, faitLe } from '../../components/DocumentOfficiel';
import { Apercu, EnTeteEdition, useEdition, useEnteteEdition, type Critere } from '../../components/Impression';
import { dateHeure, jour, montant, nombre } from '../../format';

/**
 * Éditions du marché secondaire : carnet d'ordres (anonyme ou nominatif) et ordres exécutés (EXF-160), fiche de demande
 * d'ordre, avis d'opéré et bordereau de règlement-livraison (EXF-164). Les documents remis au client se tirent comme
 * un reçu : l'aperçu ne laisse pas de trace, chaque impression est inscrite au journal, la deuxième est un duplicata.
 */

const STATUTS: Record<string, string> = {
  SAISI: 'Saisi', REJETE: 'Rejeté', VALIDE: 'Validé', TRANSMIS: 'Transmis', PARTIEL: 'Exécuté en partie', EXECUTE: 'Exécuté',
  ANNULE: 'Annulé', EXPIRE: 'Expiré', CLOTURE: 'Clôturé',
};
const STATUTS_TRANSACTION: Record<string, string> = { EN_ATTENTE: 'À valider', REJETEE: 'Rejetée', VALIDEE: 'Dénouée' };
const EN_COURS = ['SAISI', 'REJETE', 'VALIDE', 'TRANSMIS', 'PARTIEL'];
const VALIDITES: Record<string, string> = { JOUR: 'Jour', DETERMINEE: 'Date', REVOCATION: 'Révocation' };
const sensLisible = (s: string) => (s === 'ACHAT' ? 'Achat' : 'Vente');
const periode = (du: string, au: string) => (du === au ? `le ${jour(du)}` : `du ${jour(du)} au ${jour(au)}`);
const heure = (h: string | null) => (h && h !== '00:00' ? ` à ${h}` : '');

function usePeriode(jourDefaut: string) {
  const [du, setDu] = useState(jourDefaut);
  const [au, setAu] = useState(jourDefaut);
  return { du, au, setDu, setAu, valide: Boolean(du && au && du <= au) };
}

function ChampsPeriode({ p }: { p: ReturnType<typeof usePeriode> }) {
  return (
    <>
      <div className="field">
        <label>Ordres reçus du</label>
        <input type="date" value={p.du} max={p.au || undefined} onChange={(e) => p.setDu(e.target.value)} required />
      </div>
      <div className="field">
        <label>Au</label>
        <input type="date" value={p.au} min={p.du || undefined} onChange={(e) => p.setAu(e.target.value)} required />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Carnet d'ordres

/** Lignes rangées par titre puis par sens, comme le serveur les renvoie. */
const parTitreEtSens = (lignes: LigneCarnet[]) => {
  const groupes: { cle: string; titre: string; libelle: string; sens: string; lignes: LigneCarnet[] }[] = [];
  for (const l of lignes) {
    const cle = `${l.titre}|${l.sens}`;
    const dernier = groupes[groupes.length - 1];
    if (dernier?.cle === cle) dernier.lignes.push(l);
    else groupes.push({ cle, titre: l.titre, libelle: l.titreLibelle, sens: l.sens, lignes: [l] });
  }
  return groupes;
};

export function EditionCarnet({ jourDefaut, nominatif, fermer }: { jourDefaut: string; nominatif: boolean; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const p = usePeriode(jourDefaut);
  const [etat, setEtat] = useState<EtatCarnet>('EN_COURS');
  const [donnees, setDonnees] = useState<{ c: CarnetOrdres; le: Date } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const criteres = { du: p.du, au: p.au, etat, nominatif };
  const afficher = (e?: FormEvent) => {
    e?.preventDefault();
    if (!p.valide) return;
    setCharge(true);
    carnetOrdres(criteres).then(
      (c) => { setDonnees({ c, le: new Date() }); setErreur(null); },
      (x) => { setDonnees(null); setErreur(messageErreur(x)); },
    ).finally(() => setCharge(false));
  };
  useEffect(() => afficher(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const c = donnees?.c;
  const titre = nominatif ? 'Carnet d’ordres nominatif' : 'Carnet d’ordres';
  const colonnes = nominatif ? 14 : 12;
  const feuille = c && (
    <>
      <EnTeteEdition
        entete={entete}
        titre={titre}
        criteres={[
          ['Ordres reçus', periode(c.criteres.du, c.criteres.au)],
          ['État', c.criteres.etat === 'EN_COURS' ? 'ordres en cours (à valider, à transmettre, au marché)' : 'tous les ordres'],
        ]}
        edition={edition(donnees.le)}
      />
      <div className="edition-synthese">
        <div><span>Ordres</span><strong>{nombre(c.totaux.nombre)}</strong></div>
        <div><span>Titres</span><strong>{nombre(c.totaux.titres)}</strong></div>
        <div><span>Quantité à l’achat</span><strong>{nombre(c.totaux.quantiteAchat)}</strong></div>
        <div><span>Quantité à la vente</span><strong>{nombre(c.totaux.quantiteVente)}</strong></div>
      </div>
      <table className="edition-table">
        <thead>
          <tr>
            <th>N° ordre</th><th>Reçu le</th>
            {nominatif && <><th>Compte</th><th>Client</th></>}
            <th>Type</th><th className="num">Limite</th><th className="num">Qté</th><th className="num">Exécutée</th><th className="num">Restante</th>
            <th className="num">Montant estimé</th><th>Validité</th><th>Origine</th><th>État</th><th>Transmission</th>
          </tr>
        </thead>
        <tbody>
          {parTitreEtSens(c.lignes).map((g) => (
            <Fragment key={g.cle}>
              <tr className="groupe">
                <td colSpan={colonnes}>
                  {g.titre} · {g.libelle} — {sensLisible(g.sens)} · {nombre(g.lignes.length)} ordre{g.lignes.length > 1 ? 's' : ''},{' '}
                  {nombre(g.lignes.reduce((t, x) => t + (EN_COURS.includes(x.statut) ? x.quantiteRestante : 0), 0))} titres restant à exécuter
                </td>
              </tr>
              {g.lignes.map((x) => (
                <tr key={x.id}>
                  <td className="mono nowrap">{x.numero}</td>
                  <td className="nowrap">{jour(x.dateReception)}{x.heureReception && x.heureReception !== '00:00' && <div className="faint">{x.heureReception}</div>}</td>
                  {nominatif && <><td className="mono nowrap">{x.compte}</td><td>{x.client ?? '—'}</td></>}
                  <td>{x.typeOrdre}</td>
                  <td className="num nowrap">{x.coursLimite != null ? nombre(x.coursLimite, 2) : '—'}</td>
                  <td className="num">{nombre(x.quantite)}</td>
                  <td className="num">{nombre(x.quantiteExecutee)}</td>
                  <td className="num">{nombre(x.quantiteRestante)}</td>
                  <td className="num nowrap">{x.montantEstime != null ? nombre(x.montantEstime) : '—'}</td>
                  <td className="nowrap">{x.validite ? VALIDITES[x.validite] ?? x.validite : '—'}{x.dateValidite && <div className="faint">{jour(x.dateValidite)}</div>}</td>
                  <td>{x.canal ?? '—'}</td>
                  <td>{STATUTS[x.statut] ?? x.statut}{x.statutMarche && <div className="faint">{x.statutMarche}</div>}</td>
                  <td>{x.modeTransmission ?? '—'}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          {c.lignes.length === 0 && <tr><td colSpan={colonnes} className="vide">Aucun ordre sur la période.</td></tr>}
        </tbody>
      </table>
      <p className="edition-note">
        Ordres reçus sur la période, par titre puis par sens ; à l’achat, la limite la plus haute en premier, à la vente la plus basse.
        {!nominatif && ' Carnet anonyme : ni compte ni client, il peut être communiqué hors du back office.'}
      </p>
    </>
  );

  return (
    <Apercu
      titre={titre}
      sousTitre={nominatif ? 'Ordres de la période avec le compte et le client. Document interne.' : 'Ordres de la période, sans le nom des clients.'}
      paysage
      fermer={fermer}
      feuille={charge ? null : feuille}
      messageVide={charge ? 'Chargement…' : erreur ?? 'Choisissez une période.'}
      barre={
        <form className="form-grid criteres-edition" onSubmit={afficher}>
          <ChampsPeriode p={p} />
          <div className="field">
            <label>État</label>
            <select value={etat} onChange={(e) => setEtat(e.target.value as EtatCarnet)}>
              <option value="EN_COURS">Ordres en cours</option>
              <option value="TOUS">Tous les ordres</option>
            </select>
          </div>
          <button className="btn" disabled={!p.valide || charge}>Afficher</button>
          {erreur && <div className="banner danger span-all"><AlertTriangle /> {erreur}</div>}
        </form>
      }
      actions={
        <button type="button" className="btn info" disabled={!p.valide}
          onClick={() => exporterCarnetOrdres(criteres).catch((x) => setErreur(messageErreur(x)))}>
          <Download /> CSV
        </button>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Ordres exécutés

export function EditionExecutes({ jourDefaut, fermer }: { jourDefaut: string; fermer: () => void }) {
  const entete = useEnteteEdition();
  const edition = useEdition();
  const p = usePeriode(jourDefaut);
  const [donnees, setDonnees] = useState<{ e: OrdresExecutes; le: Date } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const afficher = (ev?: FormEvent) => {
    ev?.preventDefault();
    if (!p.valide) return;
    setCharge(true);
    ordresExecutes(p.du, p.au).then(
      (e) => { setDonnees({ e, le: new Date() }); setErreur(null); },
      (x) => { setDonnees(null); setErreur(messageErreur(x)); },
    ).finally(() => setCharge(false));
  };
  useEffect(() => afficher(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const e = donnees?.e;
  const criteres: Critere[] = e ? [['Exécutions', periode(e.criteres.du, e.criteres.au)], ['Exclues', 'exécutions annulées']] : [];
  const feuille = e && (
    <>
      <EnTeteEdition entete={entete} titre="Ordres exécutés" criteres={criteres} edition={edition(donnees.le)} />
      <div className="edition-synthese">
        <div><span>Exécutions</span><strong>{nombre(e.totaux.nombre)}</strong></div>
        <div><span>Achats · {nombre(e.totaux.achats.nombre)}</span><strong>{montant(e.totaux.achats.brut)}</strong></div>
        <div><span>Ventes · {nombre(e.totaux.ventes.nombre)}</span><strong>{montant(e.totaux.ventes.brut)}</strong></div>
        <div><span>Frais</span><strong>{montant(e.totaux.frais)}</strong></div>
      </div>
      <table className="edition-table">
        <thead>
          <tr>
            <th>Exécution</th><th>Ordre</th><th>Compte · client</th><th>Sens · titre</th><th className="num">Qté</th><th className="num">Cours</th>
            <th className="num">Brut</th><th className="num">Frais</th><th className="num">Net</th><th>Transaction</th><th>Règlement</th>
          </tr>
        </thead>
        <tbody>
          {e.lignes.map((x) => (
            <tr key={x.id}>
              <td className="nowrap">{jour(x.dateExecution)}{x.heure && <div className="faint">{x.heure}{x.referenceExecution ? ` · ${x.referenceExecution}` : ''}</div>}</td>
              <td className="mono nowrap">{x.ordre}</td>
              <td><span className="mono">{x.compte}</span><div>{x.client ?? '—'}</div></td>
              <td className="nowrap">{sensLisible(x.sens)} · <span className="mono">{x.titre}</span></td>
              <td className="num">{nombre(x.quantite)}</td>
              <td className="num nowrap">{nombre(x.cours, 2)}</td>
              <td className="num nowrap">{x.brut != null ? nombre(x.brut) : '—'}</td>
              <td className="num nowrap">{nombre(x.frais)}</td>
              <td className="num nowrap">{x.net != null ? nombre(x.net) : '—'}</td>
              <td className="nowrap mono">{x.transaction ?? '—'}{x.statutTransaction && <div className="faint">{STATUTS_TRANSACTION[x.statutTransaction] ?? x.statutTransaction}</div>}</td>
              <td className="nowrap">{jour(x.dateReglement)}</td>
            </tr>
          ))}
          {e.lignes.length === 0 && <tr><td colSpan={11} className="vide">Aucune exécution sur la période.</td></tr>}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6}>Achats : net {nombre(e.totaux.achats.net)} · ventes : net {nombre(e.totaux.ventes.net)}</td>
            <td className="num nowrap">{nombre(e.totaux.achats.brut + e.totaux.ventes.brut)}</td>
            <td className="num nowrap">{nombre(e.totaux.frais)}</td>
            <td colSpan={3} />
          </tr>
        </tfoot>
      </table>
      <p className="edition-note">
        Exécutions reçues du marché sur la période, saisies ou importées. Une transaction « à valider » n’a encore touché ni les titres ni les espèces.
      </p>
    </>
  );

  return (
    <Apercu
      titre="Ordres exécutés"
      sousTitre="Exécutions de la période, avec leur transaction et son dénouement."
      paysage
      fermer={fermer}
      feuille={charge ? null : feuille}
      messageVide={charge ? 'Chargement…' : erreur ?? 'Choisissez une période.'}
      barre={
        <form className="form-grid criteres-edition" onSubmit={afficher}>
          <ChampsPeriode p={p} />
          <button className="btn" disabled={!p.valide || charge}>Afficher</button>
          {erreur && <div className="banner danger span-all"><AlertTriangle /> {erreur}</div>}
        </form>
      }
      actions={
        <button type="button" className="btn info" disabled={!p.valide}
          onClick={() => exporterOrdresExecutes(p.du, p.au).catch((x) => setErreur(messageErreur(x)))}>
          <Download /> CSV
        </button>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Documents remis au client : tirage tracé

/** Aperçu puis tirage d'un document ; le tirage renvoie le document à jour (numéro d'exemplaire). */
function useTirage<T>(apercu: () => Promise<T>, tirage: () => Promise<T>, cle: unknown) {
  const [doc, setDoc] = useState<T | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => { apercu().then(setDoc, (e) => setErreur(messageErreur(e))); }, [cle]); // eslint-disable-line react-hooks/exhaustive-deps
  const tirer = async () => {
    try {
      setDoc(await tirage());
      setErreur(null);
    } catch (e) {
      setErreur(messageErreur(e));
      throw e;
    }
  };
  return { doc, erreur, tirer };
}

const sousTitreTirage = (d: { duplicata: boolean; exemplaire: number } | null, quoi: string) =>
  d?.duplicata
    ? <><Repeat2 size={14} /> Déjà tiré {d.exemplaire - 1} fois : ce tirage sera un duplicata.</>
    : `Premier tirage : l’original. Chaque impression est inscrite à l’historique ${quoi}.`;

const LIBELLES_DOCUMENT: Record<ModeleDocumentTransaction, string> = {
  AVIS_OPERE: 'Avis d’opéré',
  BORDEREAU_RL: 'Bordereau de règlement-livraison',
};

export function DocumentTransactionApercu({ id, modele, fermer }: { id: number; modele: ModeleDocumentTransaction; fermer: () => void }) {
  const entete = useEnteteEdition();
  const { doc, erreur, tirer } = useTirage(() => apercuDocumentTransaction(id, modele), () => tirerDocumentTransaction(id, modele), `${id}-${modele}`);
  const t = doc?.transaction;
  return (
    <Apercu
      titre={t ? `${LIBELLES_DOCUMENT[modele]} ${t.numero}` : LIBELLES_DOCUMENT[modele]}
      sousTitre={sousTitreTirage(doc, 'de la transaction')}
      fermer={fermer}
      feuille={doc && (modele === 'AVIS_OPERE' ? <AvisOpere d={doc} entete={entete} /> : <BordereauRL d={doc} entete={entete} />)}
      messageVide={erreur ?? 'Chargement…'}
      avantImpression={tirer}
    />
  );
}

type Entete = ReturnType<typeof useEnteteEdition>;
const reference = (numero: string, exemplaire: number, prefixe: string) => `${prefixe}-${numero}-${String(exemplaire).padStart(2, '0')}`;

function AvisOpere({ d, entete }: { d: DocumentTransaction; entete: Entete }) {
  const t = d.transaction;
  const achat = t.sens === 'ACHAT';
  return (
    <DocumentOfficiel entete={entete} nature="Avis d’opéré" titre={`${achat ? 'Achat' : 'Vente'} de ${nombre(t.quantite)} ${d.titre.libelle}`}
      reference={reference(t.numero, d.exemplaire, 'AOP')} date={t.dateExecution} duplicata={d.duplicata}
      sousTitre={`${d.titre.code}${d.titre.isin ? ` · ISIN ${d.titre.isin}` : ''}${d.titre.marche ? ` · ${d.titre.marche}` : ''}`}>
      <DocSection titre="Titulaire">
        <DocChamps champs={[
          ['Client', d.titulaire.client ?? d.titulaire.intitule], ['N° client', d.titulaire.numeroClient],
          ['Compte titres', <span className="mono">{d.titulaire.compte}</span>], ['Compte espèces', d.titulaire.compteEspeces],
          ['Adresse', d.titulaire.adresse], ['Téléphone', d.titulaire.telephone], ['Agence', d.titulaire.agence],
        ]} />
      </DocSection>
      <DocSection titre="Votre ordre">
        <DocChamps champs={d.ordre ? [
          ['N° d’ordre', <span className="mono">{d.ordre.numero}</span>], ['Reçu le', d.ordre.dateReception ? `${jour(d.ordre.dateReception)}${heure(d.ordre.heureReception)}` : null],
          ['Type', d.ordre.typeOrdre], ['Cours limite', d.ordre.coursLimite != null ? nombre(d.ordre.coursLimite, 2) : null],
          ['Quantité demandée', d.ordre.quantite != null ? nombre(d.ordre.quantite) : null], ['Votre référence', d.ordre.reference],
        ] : [['Ordre', 'transaction reprise d’Atlantis, sans ordre rattaché']]} />
      </DocSection>
      <DocSection titre="Exécution">
        <DocChamps champs={[
          ['Date de négociation', `${jour(t.dateExecution)}${heure(t.heureExecution)}`], ['Référence marché', t.referenceExecution],
          ['Quantité exécutée', nombre(t.quantite)], ['Cours', t.coursPourcentage != null ? `${nombre(t.coursPourcentage, 4)} %` : nombre(t.cours, 2)],
        ]} />
      </DocSection>
      <DocSection titre="Décompte">
        <table className="doc-table">
          <tbody>
            <tr><td>Montant brut ({nombre(t.quantite)} × {nombre(t.cours, 2)})</td><td className="num">{montant(t.brut)}</td></tr>
            {t.interets > 0 && <tr><td>Coupon couru</td><td className="num">{montant(t.interets)}</td></tr>}
            {d.frais.map((f, i) => (
              <tr key={i}>
                <td>{f.libelle}{f.taux != null && <span className="secondaire">{nombre(f.taux, 3)} %</span>}</td>
                <td className="num">{achat ? '+' : '−'} {montant(f.montant)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td>{achat ? 'Net à votre débit' : 'Net à votre crédit'}</td><td className="num">{montant(t.net)}</td></tr>
          </tfoot>
        </table>
        <div className="doc-encart">
          Nous {achat ? 'débitons' : 'créditons'} votre compte espèces{d.titulaire.compteEspeces ? <> <span className="mono">{d.titulaire.compteEspeces}</span></> : ''} de
          {' '}<strong>{t.netEnLettres}</strong> valeur {jour(t.dateReglementEspeces)}, et {achat ? 'inscrivons' : 'retirons'}{' '}
          {nombre(t.quantite)} titres {d.titre.code} {achat ? 'à' : 'de'} votre compte titres valeur {jour(t.dateReglementTitres)}.
        </div>
      </DocSection>
      <DocChamps colonnes={3} champs={[
        ['Validé', t.validePar ? `${t.validePar}${t.valideLe ? `, ${dateHeure(t.valideLe)}` : ''}` : null],
        ['Écriture comptable', d.piece ? `${d.piece.numero}${d.piece.journal ? ` · ${d.piece.journal}` : ''}` : null],
        ['Transaction', t.numero],
      ]} />
      {t.repris && <p className="doc-note">Transaction reprise d’Atlantis : son écriture comptable n’a pas été passée dans BEKO.</p>}
      <DocSignatures lieuDate={faitLe(entete, t.dateExecution)} signataires={[{ qualite: `Pour ${entete?.raisonSociale ?? 'la société de bourse'}` }]} />
    </DocumentOfficiel>
  );
}

function BordereauRL({ d, entete }: { d: DocumentTransaction; entete: Entete }) {
  const t = d.transaction;
  const achat = t.sens === 'ACHAT';
  const societe = entete?.raisonSociale ?? 'La société de bourse';
  return (
    <DocumentOfficiel entete={entete} nature="Bordereau de règlement-livraison" titre={`Livraison contre paiement · ${achat ? 'réception' : 'livraison'} de titres`}
      reference={reference(t.numero, d.exemplaire, 'BRL')} date={t.dateReglementTitres} duplicata={d.duplicata}
      sousTitre={`Négocié le ${jour(t.dateExecution)} · règlement le ${jour(t.dateReglementTitres)}`}>
      <div className="doc-parties">
        <div className="doc-partie">
          <h4>{achat ? 'Reçoit les titres, paie les espèces' : 'Livre les titres, reçoit les espèces'}</h4>
          <div className="nom">{societe}</div>
          {entete?.codeDepositaire && <p>Code adhérent dépositaire : <span className="mono">{entete.codeDepositaire}</span></p>}
          <p>Pour le compte de {d.titulaire.client ?? d.titulaire.intitule ?? '—'}, compte <span className="mono">{d.titulaire.compte}</span></p>
          {d.titulaire.compteDepositaire && (
            <p>Compte chez le dépositaire : {d.titulaire.compteDepositaire}{d.titulaire.referenceDepositaire ? ` (${d.titulaire.referenceDepositaire})` : ''}</p>
          )}
        </div>
        <div className="doc-et">⇄</div>
        <div className="doc-partie">
          <h4>{achat ? 'Livre les titres, reçoit les espèces' : 'Reçoit les titres, paie les espèces'}</h4>
          <div className="nom">{t.contrepartie ?? 'Contrepartie de marché'}</div>
          <p>Dépositaire central : {d.titre.depositaireCentral ?? '—'}</p>
          {d.titre.marche && <p>Marché : {d.titre.marche}</p>}
        </div>
      </div>
      <DocSection titre="Titres">
        <DocChamps champs={[
          ['Valeur', `${d.titre.code} · ${d.titre.libelle}`], ['Code ISIN', d.titre.isin ? <span className="mono">{d.titre.isin}</span> : null],
          ['Quantité', nombre(t.quantite)], ['Cours', t.coursPourcentage != null ? `${nombre(t.coursPourcentage, 4)} %` : nombre(t.cours, 2)],
          ['Nominal', d.titre.nominal != null ? montant(d.titre.nominal) : null],
        ]} />
      </DocSection>
      <DocSection titre="Règlement">
        <table className="doc-table">
          <tbody>
            <tr><td>Montant brut</td><td className="num">{montant(t.brut)}</td></tr>
            {t.interets > 0 && <tr><td>Coupon couru</td><td className="num">{montant(t.interets)}</td></tr>}
          </tbody>
          <tfoot>
            <tr><td>Montant à {achat ? 'payer' : 'recevoir'} contre les titres</td><td className="num">{montant(t.montantReglement)}</td></tr>
          </tfoot>
        </table>
        <DocChamps colonnes={3} champs={[
          ['Date de négociation', jour(t.dateExecution)], ['Date de règlement-livraison', jour(t.dateReglementTitres)],
          ['Référence marché', t.referenceExecution], ['Ordre', d.ordre?.numero ?? null], ['Transaction', t.numero],
          ['Net client', `${montant(t.net)} (${achat ? 'débité' : 'crédité'} le ${jour(t.dateReglementEspeces)})`],
        ]} />
      </DocSection>
      <DocSignatures lieuDate={faitLe(entete, t.dateExecution)} signataires={[
        { qualite: `Pour ${societe}` }, { qualite: 'Visa du dépositaire central', nom: d.titre.depositaireCentral },
      ]} />
    </DocumentOfficiel>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Fiche de demande d'ordre

export function FicheDemandeApercu({ id, fermer }: { id: number; fermer: () => void }) {
  const entete = useEnteteEdition();
  const { doc, erreur, tirer } = useTirage(() => apercuFicheDemandeOrdre(id), () => tirerFicheDemandeOrdre(id), id);
  return (
    <Apercu
      titre={doc ? `Fiche de demande d’ordre ${doc.ordre.numero}` : 'Fiche de demande d’ordre'}
      sousTitre={sousTitreTirage(doc, 'de l’ordre')}
      fermer={fermer}
      feuille={doc && <FicheDemande f={doc} entete={entete} />}
      messageVide={erreur ?? 'Chargement…'}
      avantImpression={tirer}
    />
  );
}

function FicheDemande({ f, entete }: { f: FicheDemandeOrdre; entete: Entete }) {
  const o = f.ordre;
  const validite = o.codeValidite === 'DETERMINEE' && o.dateValidite ? `jusqu’au ${jour(o.dateValidite)}` : o.validite;
  return (
    <DocumentOfficiel entete={entete} nature="Ordre de bourse" titre={`Ordre ${o.sens === 'ACHAT' ? 'd’achat' : 'de vente'}`}
      reference={reference(o.numero, f.exemplaire, 'FDO')} date={o.dateReception} duplicata={f.duplicata}
      sousTitre={`${f.titre.code} · ${f.titre.libelle}`}>
      <DocSection titre="Donneur d’ordre">
        <DocChamps champs={[
          ['Client', f.titulaire.client ?? f.titulaire.intitule], ['N° client', f.titulaire.numeroClient],
          ['Compte titres', <span className="mono">{f.titulaire.compte}</span>], ['Compte espèces', f.titulaire.compteEspeces],
          ['Adresse', f.titulaire.adresse], ['Téléphone', f.titulaire.telephone],
        ]} />
      </DocSection>
      <DocSection titre="Ordre">
        <DocChamps champs={[
          ['N° d’ordre', <span className="mono">{o.numero}</span>], ['Sens', o.sens === 'ACHAT' ? 'Achat' : 'Vente'],
          ['Valeur', `${f.titre.code} · ${f.titre.libelle}`], ['Code ISIN', f.titre.isin],
          ['Quantité', nombre(o.quantite)], ['Quantité minimale', o.quantiteMin != null ? nombre(o.quantiteMin) : null],
          ['Type d’ordre', o.typeOrdre], ['Cours limite', o.coursLimite != null ? nombre(o.coursLimite, 2) : null],
          ['Tout ou rien', o.toutOuRien ? 'Oui' : null], ['Validité', validite],
          ['Montant estimé', o.montantEstime != null ? `${montant(o.montantEstime)}, frais compris` : null],
          ['Dernier cours connu', o.coursReference != null ? nombre(o.coursReference, 2) : null],
          ['Votre référence', o.reference], ['Observation', o.observation],
        ]} />
      </DocSection>
      <DocSection titre="Réception">
        <DocChamps colonnes={3} champs={[
          ['Reçu le', `${jour(o.dateReception)}${heure(o.heureReception)}`], ['Canal', o.canal], ['Reçu par', o.saisiPar],
        ]} />
      </DocSection>
      <p className="doc-note">
        Le montant estimé est indicatif : le montant définitif dépend du cours d’exécution et figure sur l’avis d’opéré.
        {o.sens === 'ACHAT' ? ' Il est réservé sur le compte espèces jusqu’à l’exécution ou l’annulation de l’ordre.' : ' Les titres vendus sont réservés jusqu’à l’exécution ou l’annulation de l’ordre.'}
      </p>
      <DocSignatures lieuDate={faitLe(entete, o.dateReception)} signataires={[
        { qualite: 'Le donneur d’ordre', nom: f.titulaire.client, mention: 'Bon pour ordre' },
        { qualite: `Pour ${entete?.raisonSociale ?? 'la société de bourse'}`, nom: o.saisiPar },
      ]} />
    </DocumentOfficiel>
  );
}
