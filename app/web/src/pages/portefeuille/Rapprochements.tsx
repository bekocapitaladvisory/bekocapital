import { AlertTriangle, CheckCircle, FileUp, GitCompare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  depositairesReleve, ficheReleve, formatReleve, importerReleve, listerReleves, messageErreur, rapprocherReleve,
  type Page, type Releve, type SocieteExterne,
} from '../../api';
import { DialogueImport } from '../../components/ImportFichier';
import Pagination from '../../components/Pagination';
import { Erreur, FicheVide, LigneVide, Statut, useFiche } from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

const STATUTS: Record<string, string> = { RECU: 'À rapprocher', RAPPROCHE: 'Rapproché', ANNULE: 'Annulé' };
const STATUTS_LIGNE: Record<string, string> = { CONCORDANT: 'Concordant', ECART: 'Écart', NON_IDENTIFIE: 'Non identifié' };

export default function Rapprochements() {
  const { peut, seance } = useSession();
  const { page, modifier } = useFiltresUrl();
  const [liste, setListe] = useState<Page<Releve> | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [importer, setImporter] = useState(false);
  const seanceOuverte = Boolean(seance?.ouverte);
  const traiter = peut('COMPTE.RAPPROCHEMENT.TRAITER');

  const charger = () => { listerReleves(page).then(setListe, (e) => f.setErreur(messageErreur(e))); };
  const f = useFiche(ficheReleve, charger, setInfo);
  useEffect(charger, [page]);
  const r = f.fiche?.releve;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Rapprochement dépositaire</h1>
          <div className="muted">
            Relevé de positions du dépositaire central (EXF-222) comparé aux positions tenues : chaque ligne est concordante, en écart ou non
            identifiée. Le rapprochement ouvre un suspens par écart d’un compte client et signale les lignes sans contrepartie interne (ALR-075).
          </div>
        </div>
        {traiter && <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setImporter(true)}><FileUp /> Importer un relevé</button>}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <Erreur message={f.erreur} />

      <div className="especes-grille">
        <div className="card">
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Relevé</th><th>Dépositaire</th><th className="num">Lignes</th><th className="num">Écarts</th><th className="num">Non identifiées</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.reference}<div className="xs muted">au {jour(x.dateReleve)} · <Statut statut={x.statut} libelles={STATUTS} /></div></td>
                    <td className="small"><div className="ellipse">{x.depositaire}</div><div className="xs muted">{x.nomFichier ?? ''}</div></td>
                    <td className="num">{nombre(x.lignes)}</td>
                    <td className="num">{nombre(x.ecarts)}</td>
                    <td className="num">{nombre(x.nonIdentifies)}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucun relevé du dépositaire importé." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && r ? (
          <div className="card detail-mouvement">
            <div className={`mouvement-entete ${f.fiche.ecarts || f.fiche.nonIdentifies ? 'retrait' : 'apport'}`}>
              <div className="row-between">
                <span className="type"><GitCompare /> Relevé du {jour(r.dateReleve)}</span>
                <Statut statut={r.statut} libelles={STATUTS} />
              </div>
              <div className="montant-principal">{f.fiche.concordants} concordant(s) · {f.fiche.ecarts} écart(s)</div>
              <div className="small"><span className="mono">{r.reference}</span> · {r.depositaire}{r.lot ? ` · lot ${r.lot}` : ''}</div>
            </div>
            <div className="card-body stack">
              {r.rapprocheLe && <div className="small muted">Rapproché le {dateHeure(r.rapprocheLe)}.</div>}
              {f.fiche.nonIdentifies > 0 && (
                <div className="banner warn small"><AlertTriangle /> {f.fiche.nonIdentifies} ligne(s) sans compte ou titre connu : à analyser avec le dépositaire.</div>
              )}
              <div className="table-wrap" style={{ maxHeight: 420 }}>
                <table className="tbl dense">
                  <thead><tr><th>Ligne</th><th>Compte</th><th>Titre</th><th className="num">Dépositaire</th><th className="num">Interne</th><th className="num">Écart</th></tr></thead>
                  <tbody>
                    {f.fiche.lignes.map((l) => (
                      <tr key={l.id}>
                        <td className="small nowrap">{l.ligne}<div><Statut statut={l.statut} libelles={STATUTS_LIGNE} /></div></td>
                        <td className="small">
                          <span className="mono">{l.compte ?? l.compteDepositaire ?? l.referenceCompte}</span>
                          {l.titulaire ? <div className="xs muted ellipse">{l.titulaire}</div> : null}
                        </td>
                        <td className="small mono">{l.titre ?? l.symbole ?? l.codeIsin ?? '—'}</td>
                        <td className="num">{l.quantite != null ? nombre(l.quantite) : '—'}</td>
                        <td className="num">{l.quantiteInterne != null ? nombre(l.quantiteInterne) : '—'}</td>
                        <td className="num">
                          {l.ecart != null && l.ecart !== 0 ? nombre(l.ecart) : '—'}
                          {l.idSuspens ? <div className="xs"><Link to={`/suspens?fiche=${l.idSuspens}`}>suspens</Link></div> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {seanceOuverte && traiter && r.statut === 'RECU' && (
                <button type="button" className="btn primary" disabled={f.occupe}
                  onClick={() => f.agir(() => rapprocherReleve(r.id), (x) => {
                    const b = x as { suspens: number; nonIdentifies: number };
                    return `${r.reference} rapproché : ${b.suspens} suspens ouvert(s)${b.nonIdentifies ? `, ${b.nonIdentifies} ligne(s) non identifiée(s) signalée(s)` : ''}.`;
                  })}>
                  <GitCompare /> Rapprocher
                </button>
              )}
              {r.statut === 'RECU' && f.fiche.ecarts > 0 && (
                <div className="xs muted">Les écarts d’un compte du dépositaire (positions cumulées) restent sur le relevé, sans suspens (Q-69).</div>
              )}
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez un relevé pour en voir les lignes et les écarts." />
        )}
      </div>

      {importer && <ImportReleve fermer={() => setImporter(false)} importe={(m, id) => { setInfo(m); charger(); void f.ouvrir(id); }} />}
    </div>
  );
}

function ImportReleve(props: { fermer: () => void; importe: (m: string, id: number) => void }) {
  const [depositaires, setDepositaires] = useState<SocieteExterne[]>([]);
  const [idSociete, setIdSociete] = useState<number | null>(null);
  const { seance } = useSession();
  const jourSeance = seance?.ouverte?.dateSeance ?? aujourdhui();
  const [dateReleve, setDateReleve] = useState(jourSeance);
  const [libelle, setLibelle] = useState('');
  useEffect(() => {
    depositairesReleve().then((d) => {
      setDepositaires(d);
      setIdSociete((x) => x ?? d.find((s) => /CRDMC|DEPOSITAIRE|D[ÉE]POSITAIRE/i.test(`${s.code} ${s.sigle ?? ''} ${s.raisonSociale}`))?.id ?? null);
    }, () => undefined);
  }, []);

  return (
    <DialogueImport
      titre="Importer un relevé du dépositaire"
      description="Positions par compte et par titre à la date du relevé. Le compte est un numéro de compte titres ou la référence d’un compte du dépositaire (positions cumulées) ; le titre est reconnu par son ISIN ou son code."
      format={formatReleve}
      descriptions={{
        compte: 'Numéro de compte titres, ou référence du compte au dépositaire', titulaire: 'Titulaire du compte (facultatif)',
        codeIsin: 'Code ISIN du titre', symbole: 'Code du titre, à défaut d’ISIN', libelleTitre: 'Libellé du titre (facultatif)',
        quantite: 'Quantité détenue', quantiteDisponible: 'Quantité disponible (facultative)',
      }}
      exemple={{ compte: '0101000123', titulaire: 'MBARGA Jean', codeIsin: 'CM0000010009', symbole: 'SEMC', libelleTitre: 'SEMC', quantite: '120', quantiteDisponible: '120' }}
      champs={(
        <div className="form-grid">
          <div className="field">
            <label>Dépositaire *</label>
            <select className="input" value={idSociete ?? ''} onChange={(e) => setIdSociete(Number(e.target.value) || null)}>
              <option value="">— Choisir —</option>
              {depositaires.map((d) => <option key={d.id} value={d.id}>{d.raisonSociale}{d.sigle ? ` (${d.sigle})` : ''}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Date du relevé *</label>
            <input className="input" type="date" max={jourSeance} value={dateReleve} onChange={(e) => setDateReleve(e.target.value)} />
          </div>
          <div className="field span-2">
            <label>Libellé</label>
            <input className="input" value={libelle} maxLength={255} onChange={(e) => setLibelle(e.target.value)} />
          </div>
        </div>
      )}
      pret={Boolean(idSociete && dateReleve)}
      importer={(fichier) => importerReleve({ fichier, idSociete: idSociete!, dateReleve, libelle: libelle.trim() || null })}
      complement={(b) => (
        <div className="small">{b.concordants} concordante(s), {b.ecarts} en écart, {b.nonIdentifies} non identifiée(s) · relevé {b.referenceReleve}</div>
      )}
      importe={(b) => props.importe(`Relevé ${b.referenceReleve} importé : ${b.ecarts} écart(s), ${b.nonIdentifies} ligne(s) non identifiée(s).`, b.idReleve)}
      fermer={props.fermer}
    />
  );
}
