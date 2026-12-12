import type { ReactNode } from 'react';
import { URL_LOGO, type EnteteEdition } from '../api';
import { nombre } from '../format';

/**
 * Charte des documents remis aux clients (EXF-135) : avis, conventions, attestations. Le document est une table
 * dont l'en-tête (logo, nature, référence) se répète sur chaque page imprimée. À l'impression, le pied (mentions
 * légales, paraphe) est fixé en bas de chaque page ; la copie dans le pied de table, invisible, lui réserve sa
 * place. Le numéro de page est posé par la feuille de style d'impression.
 */

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** AAAA-MM-JJ → « 1er décembre 2026 ». */
export const dateLongue = (d: string | null | undefined) => {
  if (!d) return '—';
  const [a, m, j] = d.split('-').map(Number);
  return `${j === 1 ? '1er' : j} ${MOIS[m! - 1]} ${a}`;
};

export const devise = (code: string | undefined) => (!code || code === 'XAF' ? 'FCFA' : code);

/** Ville de la société, pour « Fait à … » : celle des Paramètres SDB, sinon rien. */
export const villeSociete = (e: EnteteEdition | null) => e?.ville?.trim() || null;

export const faitLe = (e: EnteteEdition | null, date: string) => {
  const ville = villeSociete(e);
  return ville ? `Fait à ${ville}, le ${dateLongue(date)}` : `Fait le ${dateLongue(date)}`;
};

/** Identité légale de la société, en une ligne : pied des documents et comparution dans les conventions. */
export function identiteSociete(e: EnteteEdition | null) {
  if (!e) return '';
  const capital = e.capitalSocial ? `au capital de ${nombre(e.capitalSocial)} ${devise(e.devise)}` : null;
  return [
    [e.formeJuridique, capital].filter(Boolean).join(' '),
    e.rccm && `RCCM ${e.rccm}`,
    e.numeroAgrement && `société de bourse agréée sous le n° ${e.numeroAgrement}`,
  ]
    .filter(Boolean)
    .join(', ');
}

function Logo({ entete }: { entete: EnteteEdition | null }) {
  if (entete?.logo) {
    return (
      <span className="doc-logo">
        <img src={URL_LOGO} alt={entete.raisonSociale} />
      </span>
    );
  }
  return <span className="doc-logo-texte">{entete?.raisonSociale ?? ''}</span>;
}

export function DocumentOfficiel(props: {
  entete: EnteteEdition | null;
  /** Nature du document, au-dessus du titre (« Convention », « Attestation »…). */
  nature: string;
  titre: string;
  sousTitre?: ReactNode;
  reference: string;
  date: string;
  duplicata?: boolean;
  /** Conventions : case de paraphe du titulaire en pied de chaque page. */
  paraphe?: boolean;
  children: ReactNode;
}) {
  const e = props.entete;
  const contacts = [e?.telephones, e?.email, e?.siteWeb].filter(Boolean).join(' · ');
  const pied = (
    <>
      <div className="doc-pied-texte">
        <strong>{e?.raisonSociale}</strong>
        {identiteSociete(e) && <> · {identiteSociete(e)}</>}
        {e?.adresse && <div>{e.adresse}</div>}
        {contacts && <div>{contacts}</div>}
      </div>
      {props.paraphe && <div className="doc-paraphe">Paraphe</div>}
    </>
  );
  return (
    <>
      <table className={`doc ${props.duplicata ? 'doc-duplicata' : ''}`}>
        <thead>
          <tr>
            <td>
              <div className="doc-bandeau">
                <Logo entete={e} />
                <div className="doc-bandeau-ref">
                  <span>{props.nature}</span>
                  <strong>{props.reference}</strong>
                </div>
              </div>
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <div className="doc-titre">
                <div className="doc-nature">{props.nature}</div>
                <h1>{props.titre}</h1>
                {props.sousTitre && <div className="doc-sous-titre">{props.sousTitre}</div>}
                <dl className="doc-meta">
                  <div>
                    <dt>Référence</dt>
                    <dd className="mono">{props.reference}</dd>
                  </div>
                  <div>
                    <dt>Date</dt>
                    <dd>{dateLongue(props.date)}</dd>
                  </div>
                  <div>
                    <dt>Exemplaire</dt>
                    <dd>{props.duplicata ? <span className="doc-tampon">Duplicata</span> : 'Original'}</dd>
                  </div>
                </dl>
              </div>
              <div className="doc-corps">{props.children}</div>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td>
              <div className="doc-pied doc-pied-reserve">{pied}</div>
            </td>
          </tr>
        </tfoot>
      </table>
      <div className="doc-pied doc-pied-fixe">{pied}</div>
    </>
  );
}

/** Section titrée du corps ; `saut` la fait commencer sur une nouvelle page (annexes). */
export function DocSection({ titre, children, saut }: { titre: string; children: ReactNode; saut?: boolean }) {
  return (
    <section className={`doc-section ${saut ? 'doc-saut' : ''}`}>
      <h2>{titre}</h2>
      {children}
    </section>
  );
}

export type Champ = [libelle: string, valeur: ReactNode];

/** Fiche de valeurs clés, sur fond teinté ; les valeurs absentes sont omises. */
export function DocChamps({ champs, colonnes = 2 }: { champs: Champ[]; colonnes?: 1 | 2 | 3 }) {
  const lignes = champs.filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <dl className={`doc-champs col-${colonnes}`}>
      {lignes.map(([l, v]) => (
        <div key={l}>
          <dt>{l}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Chiffres mis en avant (numéro de compte…) en tête d'un document. */
export function DocChiffres({ items }: { items: Champ[] }) {
  return (
    <div className="doc-chiffres">
      {items
        .filter(([, v]) => v)
        .map(([l, v]) => (
          <div key={l}>
            <span>{l}</span>
            <strong>{v}</strong>
          </div>
        ))}
    </div>
  );
}

export interface Article {
  titre: string;
  corps: ReactNode;
}

/** Articles d'une convention, numérotés dans l'ordre. */
export function DocArticles({ articles }: { articles: Article[] }) {
  return (
    <div className="doc-articles">
      {articles.map((a, i) => (
        <article key={a.titre} className="doc-article">
          <h3>
            <span>Article {i + 1}</span>
            {a.titre}
          </h3>
          {a.corps}
        </article>
      ))}
    </div>
  );
}

export interface Signataire {
  qualite: string;
  nom?: string | null;
  /** Mention manuscrite attendue (« Lu et approuvé »). */
  mention?: string;
}

export function DocSignatures({ lieuDate, signataires, note }: { lieuDate: string; signataires: Signataire[]; note?: string }) {
  return (
    <div className={`doc-signatures ${signataires.length === 1 ? 'seul' : ''}`}>
      <p className="doc-lieu-date">
        {lieuDate}
        {note ? `, ${note}` : ''}.
      </p>
      <div className="doc-signataires">
        {signataires.map((s) => (
          <div key={s.qualite} className="doc-signataire">
            <div className="doc-qualite">{s.qualite}</div>
            {s.nom && <div className="doc-nom">{s.nom}</div>}
            {s.mention && <div className="doc-mention">Mention manuscrite : « {s.mention} »</div>}
            <div className="doc-cadre-signature" />
          </div>
        ))}
      </div>
    </div>
  );
}
