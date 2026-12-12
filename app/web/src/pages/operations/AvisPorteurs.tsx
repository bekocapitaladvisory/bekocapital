import { AlertTriangle, CheckCircle, Eye, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apercuDestinataires,
  apercuEtat,
  messageErreur,
  modelesMail,
  programmerEnvoi,
  type ApercuDestinataires,
} from '../../api';
import { nombre } from '../../format';
import { useSession } from '../../session';
import { Visionneuse } from '../reporting/Bibliotheque';

/** Avis de chaque type d'événement (EXF-181). */
export const ETAT_AVIS: Record<string, { code: string; libelle: string }> = {
  DIVIDENDE: { code: 'DIVIDENDE_CLIENT', libelle: 'Avis de paiement de dividende' },
  REMBOURSEMENT_ECHEANCE: { code: 'REMBOURSEMENT_ECHEANCE_AVIS', libelle: 'Avis de paiement d’échéance' },
  REMBOURSEMENT_BON: { code: 'AVIS_OPERATION_TITRE', libelle: 'Avis d’opération sur titre' },
  ATTRIBUTION_GRATUITE: { code: 'AVIS_OPERATION_TITRE', libelle: 'Avis d’opération sur titre' },
  FRACTIONNEMENT: { code: 'AVIS_OPERATION_TITRE', libelle: 'Avis d’opération sur titre' },
};

const enTexte = (m: string | null) => (m ?? '').replace(/<br\s*\/?>/gi, '\n');

function EnvoiAvis({ numero, etat, fermer }: { numero: string; etat: { code: string; libelle: string }; fermer: () => void }) {
  const [apercu, setApercu] = useState<ApercuDestinataires | null>(null);
  const [objet, setObjet] = useState('');
  const [message, setMessage] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [encours, setEncours] = useState(false);
  const [programme, setProgramme] = useState<string | null>(null);

  useEffect(() => {
    apercuDestinataires({ evenement: numero }, true).then(setApercu, (e) => setErreur(messageErreur(e)));
    modelesMail().then((ms) => {
      const m = ms.find((x) => x.codeEtat === etat.code && x.actif);
      setObjet(m?.objet ?? `${etat.libelle} {Evenement}`);
      setMessage(enTexte(m?.message ?? null));
    }, () => setObjet(`${etat.libelle} {Evenement}`));
  }, [numero, etat]);

  const envoyer = async () => {
    setErreur(null);
    setEncours(true);
    try {
      const r = await programmerEnvoi({
        type: 'DIFFUSION', codeEtat: etat.code, parametres: { Evenement: numero }, objet, message: message.trim() || null, cible: { evenement: numero },
      });
      setProgramme(`Envoi ${r.numero} programmé : ${nombre(r.destinataires)} avis partent au prochain passage du serveur.`);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEncours(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3><Send /> {etat.libelle} — {numero}</h3>
          <div className="muted">Chaque porteur reçoit son propre avis, édité et archivé pour lui ; les comptes sans adresse électronique sont écartés.</div>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {programme ? (
            <div className="banner ok"><CheckCircle /> {programme} <Link to="/mailing">Suivre dans Mailing</Link></div>
          ) : (
            <>
              <div className="small">
                {apercu ? (
                  <>
                    <b>{nombre(apercu.retenus)}</b> porteur{apercu.retenus > 1 ? 's' : ''} recevront l’avis
                    {apercu.sansAdresse.length > 0 && <span className="neg"> · {apercu.sansAdresse.length} sans adresse : {apercu.sansAdresse.map((x) => x.numero).join(', ')}</span>}
                    {apercu.autreMode.length > 0 && <span className="neg"> · {apercu.autreMode.length} hors courriel : {apercu.autreMode.map((x) => `${x.numero} (${x.mode})`).join(', ')}</span>}
                  </>
                ) : 'Recherche des porteurs…'}
              </div>
              <div className="field">
                <label>Objet *</label>
                <input className="input" value={objet} onChange={(e) => setObjet(e.target.value)} maxLength={255} />
              </div>
              <div className="field">
                <label>Message</label>
                <textarea className="textarea" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
                <span className="hint">Champs remplacés pour chaque porteur : {'{Titulaire}'} {'{NumeroCompte}'} {'{Evenement}'} {'{Societe}'}.</span>
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          {programme ? (
            <button type="button" className="btn close" onClick={fermer}><X /> Fermer</button>
          ) : (
            <>
              <button type="button" className="btn danger" onClick={fermer}><X /> Annuler</button>
              <button type="button" className="btn primary" disabled={encours || !objet.trim() || !apercu?.retenus} onClick={() => void envoyer()}>
                <Send /> Envoyer les avis
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Avis aux porteurs d'un événement validé : aperçu d'un avis, envoi à tous les porteurs par le mailing. */
export default function AvisPorteurs({ type, numero, comptes }: { type: string; numero: string; comptes: (string | null)[] }) {
  const { peut } = useSession();
  const etat = ETAT_AVIS[type];
  const visibles = comptes.filter((c): c is string => !!c);
  const [compte, setCompte] = useState(visibles[0] ?? '');
  const [vue, setVue] = useState<{ titre: string; url: string; nom: string } | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  if (!etat || (!peut('REPORTING.EDITER') && !peut('MAILING.ENVOYER'))) return null;

  const ouvrir = async () => {
    setErreur(null);
    try {
      const url = await apercuEtat(etat.code, { Evenement: numero, NumeroCompte: compte });
      setVue({ titre: `${etat.libelle} — ${compte}`, url, nom: `avis-${numero}-${compte}.pdf` });
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };
  const fermerVue = () => {
    if (vue) URL.revokeObjectURL(vue.url);
    setVue(null);
  };

  return (
    <div>
      <div className="section-titre">Avis aux porteurs</div>
      <div className="stack" style={{ gap: 8 }}>
        {erreur && <div className="banner danger small"><AlertTriangle /> {erreur}</div>}
        {peut('REPORTING.EDITER') && visibles.length > 0 && (
          <div className="row" style={{ gap: 8 }}>
            <select className="input grow" value={compte} onChange={(e) => setCompte(e.target.value)} aria-label="Porteur">
              {visibles.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button type="button" className="btn sm info" disabled={!compte} onClick={() => void ouvrir()}><Eye /> Aperçu</button>
          </div>
        )}
        {peut('MAILING.ENVOYER') && (
          <button type="button" className="btn primary" onClick={() => setEnvoi(true)}><Send /> Envoyer les avis par courriel</button>
        )}
      </div>
      {vue && <Visionneuse {...vue} fermer={fermerVue} />}
      {envoi && <EnvoiAvis numero={numero} etat={etat} fermer={() => setEnvoi(false)} />}
    </div>
  );
}
