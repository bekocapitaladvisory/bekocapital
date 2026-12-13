import { AlertTriangle, CheckCircle, Search, Trash2, XCircle } from 'lucide-react';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { messageErreur, type EtapeValidation, type FraisLu, type PieceLue, type ValidationLue } from '../api';
import { montant, nombre } from '../format';
import { useFicheDemandee, useFiltresUrl } from './useFiltresUrl';

/**
 * Briques des écrans de traitement des opérations sur titres (souscriptions, transferts, négociations, garanties) :
 * liste par onglets à gauche, fiche à droite avec son circuit de validation.
 */

export function Onglets<T extends string>(props: {
  onglets: readonly T[];
  libelles: Record<T, string>;
  actif: T;
  compteurs: Record<T, number> | null;
}) {
  const { modifier } = useFiltresUrl();
  return (
    <div className="tabs">
      {props.onglets.map((o) => (
        <button key={o} type="button" className={`tab ${props.actif === o ? 'on' : ''}`} onClick={() => modifier({ onglet: o, page: 1 })}>
          {props.libelles[o]} <span className="count">{props.compteurs ? nombre(props.compteurs[o]) : '…'}</span>
        </button>
      ))}
    </div>
  );
}

/** Onglet lu dans l'adresse, à défaut le premier. */
export function useOnglet<T extends string>(onglets: readonly T[], defaut?: T): T {
  const { lire } = useFiltresUrl();
  const v = lire('onglet');
  return (onglets as readonly string[]).includes(v) ? (v as T) : (defaut ?? onglets[0]!);
}

export function Recherche({ placeholder, children }: { placeholder: string; children?: ReactNode }) {
  const { lire, modifier } = useFiltresUrl();
  const [saisie, setSaisie] = useState(lire('q'));
  return (
    <div className="card-head filtres-liste">
      <form className="search grow" onSubmit={(e) => { e.preventDefault(); modifier({ q: saisie.trim(), page: 1 }); }}>
        <Search />
        <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }} placeholder={placeholder} />
      </form>
      {children}
    </div>
  );
}

export function LigneVide({ colonnes, texte }: { colonnes: number; texte: string }) {
  return <tr><td colSpan={colonnes} className="muted" style={{ textAlign: 'center', padding: 24 }}>{texte}</td></tr>;
}

export function FicheVide({ chargement, texte }: { chargement: boolean; texte: string }) {
  return (
    <div className="card detail-mouvement">
      <div className="card-body small muted">{chargement ? 'Chargement…' : texte}</div>
    </div>
  );
}

/**
 * Fiche ouverte à droite d'une liste : chargement (le dernier clic l'emporte), ouverture demandée par l'adresse
 * (notification), action suivie du rechargement de la liste et de la fiche.
 */
export function useFiche<F>(charger: (id: number) => Promise<F>, rechargerListe: () => void, annoncer: (m: string) => void) {
  const [fiche, setFiche] = useState<F | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    setFiche(null);
    try {
      const f = await charger(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string | ((r: unknown) => string)) => {
    if (idActif == null) return;
    setOccupe(true);
    setErreur(null);
    try {
      const r = await action();
      annoncer(typeof message === 'function' ? message(r) : message);
      rechargerListe();
      await ouvrir(idActif);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return { fiche, idActif, ouvrir, agir, erreur, setErreur, occupe };
}

export function Erreur({ message }: { message: string | null }) {
  return message ? <div className="banner danger"><AlertTriangle /> {message}</div> : null;
}

/** Lignes de frais d'une fiche, à placer dans une liste `dl.kv`. */
export function LignesFrais({ frais, prefixe }: { frais: FraisLu[]; prefixe?: (f: FraisLu) => string }) {
  return (
    <>
      {frais.map((f, i) => (
        <Fragment key={i}>
          <dt>{prefixe ? `${prefixe(f)} · ` : ''}{f.libelle}</dt>
          <dd>{f.taux != null ? `${nombre(f.taux, 2)} % · ` : ''}{montant(f.montant)}</dd>
        </Fragment>
      ))}
    </>
  );
}

export function Pieces({ pieces }: { pieces: (PieceLue | null)[] }) {
  const p = pieces.filter((x): x is PieceLue => x != null);
  if (!p.length) return null;
  return (
    <>
      <dt>Pièce{p.length > 1 ? 's' : ''} comptable{p.length > 1 ? 's' : ''}</dt>
      <dd className="mono">{p.map((x) => `${x.numero}${x.journal ? ` · ${x.journal}` : ''}`).join(', ')}</dd>
    </>
  );
}

export function Etapes({ etapes }: { etapes: EtapeValidation[] }) {
  if (!etapes.length) return null;
  return (
    <div>
      <div className="section-titre">Validation</div>
      <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
        {etapes.map((x) => (
          <li key={x.niveau}>
            Niveau {x.niveau}{x.roleLibelle || x.role ? ` · ${x.roleLibelle || x.role}` : ''} ·{' '}
            <strong>{x.statut === 'VALIDEE' ? `validé par ${x.nom ?? x.login}` : x.statut === 'REJETEE' ? `rejeté par ${x.nom ?? x.login}` : 'en attente'}</strong>
            {x.statut === 'REJETEE' && x.motif ? <div className="xs muted">Motif : {x.motif}</div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Valider ou rejeter (motif de dix caractères au moins) le niveau attendu ; le refus de l'API (auteur, rôle) est
 * affiché quand l'utilisateur ne peut pas valider.
 */
export function ActionsValidation(props: {
  visible: boolean;
  validation: ValidationLue;
  occupe: boolean;
  libelleValider: string;
  valider: () => void;
  rejeter: (motif: string) => void;
}) {
  const [motif, setMotif] = useState('');
  if (!props.visible) return null;
  if (!props.validation.possible) {
    return props.validation.refus ? <div className="xs muted">{props.validation.refus}</div> : null;
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <button type="button" className="btn primary" disabled={props.occupe} onClick={props.valider}>
        <CheckCircle /> {props.libelleValider}
      </button>
      <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif du rejet (10 caractères au moins)" />
      <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.rejeter(motif.trim())}>
        <XCircle /> Rejeter
      </button>
    </div>
  );
}

/** Action motivée (annulation, révocation) : champ de motif et bouton. */
export function ActionMotivee(props: {
  visible: boolean;
  occupe: boolean;
  libelle: string;
  placeholder?: string;
  agir: (motif: string) => void;
  icone?: ReactNode;
}) {
  const [motif, setMotif] = useState('');
  if (!props.visible) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <input className="input" value={motif} onChange={(e) => setMotif(e.target.value)}
        placeholder={props.placeholder ?? 'Motif de l’annulation (10 caractères au moins)'} />
      <button type="button" className="btn danger" disabled={props.occupe || motif.trim().length < 10} onClick={() => props.agir(motif.trim())}>
        {props.icone ?? <Trash2 />} {props.libelle}
      </button>
    </div>
  );
}

/** Statuts communs aux circuits : libellé et pastille. */
export const BADGES: Record<string, string> = {
  EN_ATTENTE: 'b-amber', REJETEE: 'b-red', REJETE: 'b-red', VALIDEE: 'b-green', ANNULEE: 'b-grey', ANNULE: 'b-grey',
  OUVERTE: 'b-blue', CLOTUREE: 'b-green', SOUMISE: 'b-navy', RESULTATS: 'b-violet', SERVIE: 'b-green',
  ACTIF: 'b-blue', MAINLEVEE_EN_ATTENTE: 'b-amber', LEVE: 'b-green', PARTAGE_EN_ATTENTE: 'b-amber', PARTAGE: 'b-green',
  RECU: 'b-amber', RAPPROCHE: 'b-green', CONCORDANT: 'b-green', ECART: 'b-red', NON_IDENTIFIE: 'b-violet',
};

export function Statut({ statut, libelles }: { statut: string; libelles: Record<string, string> }) {
  return <span className={`badge ${BADGES[statut] ?? 'b-grey'}`}>{libelles[statut] ?? statut}</span>;
}

export const LIBELLES_CIRCUIT: Record<string, string> = {
  EN_ATTENTE: 'À valider', REJETEE: 'Rejetées', VALIDEE: 'Validées', ANNULEE: 'Annulées',
};

export const enNombre = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
/** Champ numérique facultatif : vide → null. */
export const nombreOuNul = (s: string) => (s.trim() ? enNombre(s) : null);
