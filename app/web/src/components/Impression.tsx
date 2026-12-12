import { Printer } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { enteteEdition, URL_LOGO, type EnteteEdition } from '../api';
import { jour, nombre } from '../format';
import { useSession } from '../session';

/**
 * Éditions imprimables (EXF-265) : en-tête de la société, titre, critères, date, heure et auteur de l'édition ; le
 * numéro de page est posé par la feuille de style d'impression. Une édition s'affiche en aperçu dans une fenêtre et
 * s'imprime depuis une copie placée directement sous <body>, seule visible à l'impression.
 */

let entete: Promise<EnteteEdition> | null = null;

/** En-tête de la société, lu une fois par session de l'application. */
export function useEnteteEdition() {
  const [e, setE] = useState<EnteteEdition | null>(null);
  useEffect(() => {
    entete ??= enteteEdition();
    entete.then(setE, () => {
      entete = null;
    });
  }, []);
  return e;
}

/** « Édité le … par … » : l'instant où les données ont été lues, et l'utilisateur connecté. */
export function useEdition() {
  const { moi } = useSession();
  const auteur = moi ? [moi.prenom, moi.nom].filter(Boolean).join(' ') || moi.login : '';
  return (le: Date) => ({
    le: le.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Douala' }),
    par: moi ? `${auteur} (${moi.login})` : '',
  });
}

export type Critere = [libelle: string, valeur: string];

export function EnTeteEdition(props: {
  entete: EnteteEdition | null;
  titre: string;
  criteres?: Critere[];
  edition?: { le: string; par: string };
  compact?: boolean;
  children?: ReactNode;
}) {
  const e = props.entete;
  const capital = e?.capitalSocial ? `au capital de ${nombre(e.capitalSocial)} ${e.devise === 'XAF' ? 'FCFA' : e.devise}` : null;
  return (
    <header className={`edition-entete ${props.compact ? 'compact' : ''}`}>
      <div className="societe">
        {e?.logo && <span className="doc-logo compact"><img src={URL_LOGO} alt="" /></span>}
        <div>
          <div className="raison">{e?.raisonSociale ?? ''}</div>
          <div>{[e?.formeJuridique, capital].filter(Boolean).join(' ')}</div>
          {e?.numeroAgrement && (
            <div>Agrément {e.numeroAgrement}{e.dateAgrement ? ` du ${jour(e.dateAgrement)}` : ''}{e.rccm ? ` · RCCM ${e.rccm}` : ''}</div>
          )}
          {!props.compact && <div>{e?.adresse}</div>}
          <div>{[e?.telephones, !props.compact && e?.email].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <div className="titre">
        <h2>{props.titre}</h2>
        {props.children}
        {props.criteres?.map(([l, v]) => (
          <div key={l}><span>{l}</span> {v}</div>
        ))}
        {props.edition && <div className="edite">Édité le {props.edition.le} par {props.edition.par}</div>}
      </div>
    </header>
  );
}

/**
 * Fenêtre d'aperçu : critères en tête (`barre`), feuille au centre, actions en pied. `feuille` vaut null tant
 * qu'il n'y a rien à imprimer. `avantImpression` sert aux éditions dont le tirage se trace avant d'imprimer.
 */
export function Apercu(props: {
  titre: string;
  sousTitre?: ReactNode;
  barre?: ReactNode;
  feuille: ReactNode | null;
  paysage?: boolean;
  actions?: ReactNode;
  messageVide?: string;
  avantImpression?: () => Promise<void>;
  fermer: () => void;
}) {
  const [impression, setImpression] = useState(false);

  useEffect(() => {
    if (!impression) return;
    const t = setTimeout(() => {
      window.print();
      setImpression(false);
    }, 50);
    return () => clearTimeout(t);
  }, [impression]);

  const imprimer = async () => {
    if (props.avantImpression) await props.avantImpression();
    setImpression(true);
  };

  // Rendu sous body : un aperçu ouvert depuis une fiche collante (sticky) resterait sous la barre des raccourcis.
  return createPortal(
    <>
      <div className="overlay center">
        <div className={`modal apercu-edition ${props.paysage ? 'paysage' : ''}`}>
          <div className="modal-head">
            <h3>{props.titre}</h3>
            {props.sousTitre && <div className="muted">{props.sousTitre}</div>}
          </div>
          {props.barre && <div className="apercu-barre">{props.barre}</div>}
          <div className="apercu-corps">
            {props.feuille ? (
              <div className="feuille">{props.feuille}</div>
            ) : (
              <div className="muted apercu-vide">{props.messageVide ?? 'Chargement…'}</div>
            )}
          </div>
          <div className="modal-foot">
            {props.actions}
            <span className="grow" />
            <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
            <button type="button" className="btn primary" disabled={!props.feuille || impression} onClick={() => void imprimer().catch(() => undefined)}>
              <Printer /> Imprimer / PDF
            </button>
          </div>
        </div>
      </div>
      {props.feuille &&
        createPortal(
          <div className={`zone-impression ${props.paysage ? 'paysage' : ''}`}>
            <div className="feuille">{props.feuille}</div>
          </div>,
          document.body,
        )}
    </>,
    document.body,
  );
}
