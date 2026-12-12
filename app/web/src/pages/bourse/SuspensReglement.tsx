import { CheckCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  confirmerSuspensReglement,
  compteurSuspensReglement,
  listerSuspensReglement,
  messageErreur,
  type Page,
  type SuspensReglement as Ligne,
} from '../../api';
import Pagination from '../../components/Pagination';
import { Erreur, LigneVide, Recherche } from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

export function VueSuspensReglement(props: { seanceOuverte: boolean; annoncer: (m: string) => void }) {
  const { peut } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Ligne> | null>(null);
  const [compteur, setCompteur] = useState<{ total: number; plusAncien: string | null } | null>(null);
  const [selection, setSelection] = useState<Ligne | null>(null);
  const [dateExec, setDateExec] = useState('');
  const [reference, setReference] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const confirmer = peut('ORDRE.EXECUTION.VALIDER');

  const charger = () => {
    listerSuspensReglement(recherche || undefined, page).then(setListe, (e) => setErreur(messageErreur(e)));
    compteurSuspensReglement().then(setCompteur, () => undefined);
  };
  useEffect(charger, [recherche, page]);

  const valider = async () => {
    if (!selection || !dateExec) return;
    setOccupe(true);
    setErreur(null);
    try {
      await confirmerSuspensReglement(selection.idOperation, { dateExecution: dateExec, referenceDepositaire: reference.trim() || null });
      props.annoncer(`Confirmation dépositaire enregistrée pour ${selection.numero}.`);
      setSelection(null);
      charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="stack">
      {compteur && compteur.total > 0 && (
        <div className="banner warn">
          {nombre(compteur.total)} transaction(s) dénouée(s) chez BEKO sans date dépositaire
          {compteur.plusAncien ? ` · la plus ancienne en retard depuis le ${jour(compteur.plusAncien)}` : ''} (EXF-164).
        </div>
      )}
      <Erreur message={erreur} />
      <div className="especes-grille">
        <div className="card">
          <Recherche placeholder="N° opération, compte, ordre, titre…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Transaction</th><th>Compte</th><th>Titre</th><th className="num">Qté / net</th><th>Règlement</th><th className="num">Retard</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.idOperation} className={selection?.idOperation === x.idOperation ? 'selected' : ''} onClick={() => { setSelection(x); setDateExec(''); setReference(x.referenceDepositaire ?? ''); }}>
                    <td className="mono nowrap">{x.numero}{x.ordre ? <div className="xs muted">ordre {x.ordre}</div> : null}</td>
                    <td className="small"><span className="mono">{x.compte}</span>{x.client ? <div className="xs muted ellipse">{x.client}</div> : null}</td>
                    <td className="small mono">{x.titre}</td>
                    <td className="num nowrap">{nombre(x.quantite)}<div className="xs muted">{montant(x.net)}</div></td>
                    <td className="nowrap small">{jour(x.dateReglement)}</td>
                    <td className="num">{x.joursRetard} j</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={6} texte="Aucun suspens de règlement-livraison." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div className="card detail-mouvement">
          {!selection ? (
            <div className="card-body small muted">Sélectionnez une transaction pour saisir la confirmation du dépositaire central.</div>
          ) : (
            <div className="card-body stack">
              <div className="small bold">Confirmation dépositaire — {selection.numero}</div>
              <dl className="kv compact">
                <dt>Sens</dt><dd>{selection.sens}</dd>
                <dt>Date de règlement théorique</dt><dd>{jour(selection.dateReglement)}</dd>
                <dt>Retard</dt><dd>{selection.joursRetard} jour(s)</dd>
              </dl>
              <div className="field"><label>Date d'exécution dépositaire *</label>
                <input type="date" className="input" value={dateExec} onChange={(e) => setDateExec(e.target.value)} required /></div>
              <div className="field"><label>Référence dépositaire</label>
                <input className="input mono" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} /></div>
              {confirmer && props.seanceOuverte && (
                <button type="button" className="btn primary" disabled={occupe || !dateExec} onClick={valider}><CheckCircle /> Enregistrer la confirmation</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}