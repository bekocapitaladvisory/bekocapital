import { AlertTriangle, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  creerTitre,
  messageErreur,
  modifierTitre,
  type FicheTitre,
  type OptionsTitres,
  type SaisieTitre,
  type TypeTitre,
} from '../../api';
import { nombre } from '../../format';
import { BASES_CALCUL, LIBELLES_TYPE, REPARTITIONS, TYPES_DIFFERE, TYPES_MARCHE } from './libelles';

type Genre = 'texte' | 'nombre' | 'entier' | 'date' | 'id' | 'choix' | 'oui-non';
interface Champ {
  cle: string;
  libelle: string;
  genre: Genre;
  options?: { valeur: string; libelle: string }[];
  requis?: boolean;
  aide?: string;
}
type Bloc = 'titre' | 'obligation' | 'bon';
type Valeurs = Record<string, string | boolean>;

const choix = (o: { code: string; libelle: string; actif?: boolean }[], valeurActuelle?: string) =>
  o.filter((x) => x.actif !== false || x.code === valeurActuelle).map((x) => ({ valeur: x.code, libelle: x.libelle }));
const ids = (o: { id: number; libelle: string; code?: string }[]) => o.map((x) => ({ valeur: String(x.id), libelle: x.code ? `${x.libelle} (${x.code})` : x.libelle }));
const fixes = (o: Record<string, string>) => Object.entries(o).map(([valeur, libelle]) => ({ valeur, libelle }));

const TYPES_COUPON = { FIXE: 'Fixe', VARIABLE: 'Variable', ZERO_COUPON: 'Zéro-coupon' };
const BASES_GENERATION = { BASE_360_360: '360/360', BASE_365_360: '365/360', BASE_365_365: '365/365' };
const CONVENTIONS = { PRECOMPTE: 'Précompté', IN_FINE: 'In fine' };

function champs(type: TypeTitre, o: OptionsTitres, v: Record<Bloc, Valeurs>): Record<Bloc, { titre: string; champs: Champ[] }[]> {
  const obl = type === 'OBL';
  return {
    titre: [
      {
        titre: 'Identification',
        champs: [
          { cle: 'code', libelle: 'Symbole', genre: 'texte', requis: true },
          { cle: 'codeIsin', libelle: 'Code ISIN', genre: 'texte', requis: obl, aide: 'Identifiant de l’instrument (EXD-032)' },
          { cle: 'libelle', libelle: 'Libellé', genre: 'texte', requis: true },
          { cle: 'codeInterne', libelle: 'Code interne', genre: 'texte', aide: 'À défaut d’ISIN' },
          {
            cle: 'idEmetteur', libelle: 'Émetteur', genre: 'id', requis: obl,
            options: ids(o.emetteurs.filter((e) => e.actif !== false || String(e.id) === v.titre.idEmetteur)),
          },
          { cle: 'categorieTitre', libelle: 'Catégorie', genre: 'choix', options: choix(o.categories, String(v.titre.categorieTitre)) },
        ],
      },
      {
        titre: 'Marché et conservation',
        champs: [
          {
            cle: 'idMarche', libelle: 'Marché boursier', genre: 'id', requis: obl,
            options: ids(o.marches.filter((m) => m.actif !== false || String(m.id) === v.titre.idMarche)),
          },
          { cle: 'idSocieteDepositaire', libelle: 'Dépositaire', genre: 'id', options: ids(o.depositaires) },
          { cle: 'codeDevise', libelle: 'Devise', genre: 'choix', options: o.devises.map((d) => ({ valeur: d.code, libelle: `${d.code} — ${d.libelle}` })), requis: true },
          { cle: 'estCote', libelle: 'Coté', genre: 'oui-non', aide: 'Un titre coté actif doit avoir son cours validé pour clôturer la séance' },
          { cle: 'conserveDepositaire', libelle: 'Conservé au DCBR', genre: 'oui-non' },
          { cle: 'estFacture', libelle: 'Facturer les droits de garde', genre: 'oui-non' },
          { cle: 'titrePrive', libelle: 'Titre privé', genre: 'oui-non' },
        ],
      },
      {
        titre: 'Montants et dates',
        champs: [
          { cle: 'valeurNominale', libelle: 'Valeur nominale', genre: 'nombre', requis: obl },
          { cle: 'coursSouscription', libelle: 'Cours de souscription', genre: 'nombre' },
          { cle: 'dateEmission', libelle: 'Date d’émission', genre: 'date' },
          { cle: 'dateInsertion', libelle: 'Insertion au DCBR', genre: 'date' },
          { cle: 'dateCotation', libelle: 'Date de cotation', genre: 'date' },
          { cle: 'dateFin', libelle: 'Date de fin', genre: 'date' },
        ],
      },
    ],
    obligation: obl
      ? [
          {
            titre: 'Obligation — montants et taux',
            champs: [
              { cle: 'typeMarche', libelle: 'Type de marché', genre: 'choix', options: fixes(TYPES_MARCHE), requis: true },
              { cle: 'montantEmis', libelle: 'Montant émis', genre: 'nombre', requis: true },
              { cle: 'tauxBrut', libelle: 'Taux brut (%)', genre: 'nombre', requis: true },
              { cle: 'tauxIrcm', libelle: 'Taux IRCM (%)', genre: 'nombre', requis: true },
              { cle: 'typeCoupon', libelle: 'Type de coupon', genre: 'choix', options: fixes(TYPES_COUPON) },
              { cle: 'baseCalculInterets', libelle: 'Base de calcul des intérêts', genre: 'choix', options: fixes(BASES_CALCUL), requis: true },
              { cle: 'decote', libelle: 'Décote', genre: 'nombre' },
              { cle: 'volumeMin', libelle: 'Volume minimum', genre: 'nombre' },
              { cle: 'volumeMax', libelle: 'Volume maximum', genre: 'nombre' },
            ],
          },
          {
            titre: 'Obligation — dates et amortissement',
            champs: [
              { cle: 'dateJouissance', libelle: 'Date de jouissance', genre: 'date', requis: true },
              { cle: 'dateEcheance', libelle: 'Date d’échéance', genre: 'date' },
              { cle: 'dateLimiteSouscription', libelle: 'Limite de souscription', genre: 'date' },
              { cle: 'nombrePeriodes', libelle: 'Nombre d’échéances', genre: 'entier', requis: true },
              { cle: 'nombreDifferes', libelle: 'Nombre de différés', genre: 'entier', requis: true },
              {
                cle: 'typeDiffere', libelle: 'Type de différé', genre: 'choix', options: fixes(TYPES_DIFFERE), requis: true,
                aide: v.obligation.modeAmortissement === 'IFN' ? 'In fine : pas de différé, le total est refusé' : undefined,
              },
              { cle: 'modeAmortissement', libelle: 'Mode d’amortissement', genre: 'choix', options: choix(o.modesAmortissement, String(v.obligation.modeAmortissement)), requis: true },
              ...(v.obligation.modeAmortissement === 'ACS'
                ? [{ cle: 'repartitionAmortissement', libelle: 'Répartition de l’amortissement', genre: 'choix' as const, options: fixes(REPARTITIONS), requis: true }]
                : []),
              { cle: 'periodicite', libelle: 'Périodicité', genre: 'choix', options: choix(o.periodicites, String(v.obligation.periodicite)), requis: true },
              { cle: 'baseGenerationTableau', libelle: 'Base de génération du tableau', genre: 'choix', options: fixes(BASES_GENERATION), requis: true },
            ],
          },
        ]
      : [],
    bon:
      type === 'BON'
        ? [
            {
              titre: 'Bon',
              champs: [
                { cle: 'montantEmis', libelle: 'Montant émis', genre: 'nombre' },
                { cle: 'tauxInteret', libelle: 'Taux d’intérêt (%)', genre: 'nombre' },
                { cle: 'conventionTaux', libelle: 'Convention de taux', genre: 'choix', options: fixes(CONVENTIONS) },
                { cle: 'dureeJours', libelle: 'Durée (jours)', genre: 'entier' },
                { cle: 'dateDebut', libelle: 'Date de début', genre: 'date' },
                { cle: 'dateFin', libelle: 'Date de fin', genre: 'date' },
                { cle: 'baseCalculInterets', libelle: 'Base de calcul des intérêts', genre: 'choix', options: fixes(BASES_CALCUL) },
              ],
            },
          ]
        : [],
  };
}

const enTexte = (o: Record<string, unknown> | null | undefined): Valeurs =>
  Object.fromEntries(Object.entries(o ?? {}).map(([k, x]) => [k, typeof x === 'boolean' ? x : x === null || x === undefined ? '' : String(x)]));

const DEFAUTS_TITRE: Valeurs = { codeDevise: 'XAF', estCote: false, estFacture: true, conserveDepositaire: true, titrePrive: false };

function convertir(c: Champ, v: string | boolean | undefined) {
  if (c.genre === 'oui-non') return Boolean(v);
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === '') return null;
  if (c.genre === 'nombre' || c.genre === 'entier' || c.genre === 'id') return Number(s.replace(/\s/g, '').replace(',', '.'));
  return s;
}

export default function FormulaireTitre({
  type,
  fiche,
  options,
  fermer,
  fait,
}: {
  type: TypeTitre;
  fiche: FicheTitre | null;
  options: OptionsTitres;
  fermer: () => void;
  fait: (f: FicheTitre) => void;
}) {
  const [valeurs, setValeurs] = useState<Record<Bloc, Valeurs>>({
    titre: { ...DEFAUTS_TITRE, ...enTexte(fiche as unknown as Record<string, unknown>) },
    obligation: enTexte(fiche?.obligation),
    bon: enTexte(fiche?.bon),
  });
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const sections = champs(type, options, valeurs);

  const maj = (bloc: Bloc, cle: string, v: string | boolean) => setValeurs((x) => ({ ...x, [bloc]: { ...x[bloc], [cle]: v } }));

  const brut = Number(String(valeurs.obligation.tauxBrut ?? '').replace(',', '.'));
  const ircm = Number(String(valeurs.obligation.tauxIrcm ?? '').replace(',', '.'));
  const net = valeurs.obligation.tauxBrut && valeurs.obligation.tauxIrcm && Number.isFinite(brut) && Number.isFinite(ircm) ? brut * (1 - ircm / 100) : null;

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const bloc = (b: Bloc) =>
      Object.fromEntries(sections[b].flatMap((s) => s.champs).map((c) => [c.cle, convertir(c, valeurs[b][c.cle])]));
    const invalide = (['titre', 'obligation', 'bon'] as Bloc[]).flatMap((b) =>
      sections[b].flatMap((s) => s.champs).filter((c) => ['nombre', 'entier'].includes(c.genre) && Number.isNaN(convertir(c, valeurs[b][c.cle]))),
    );
    if (invalide.length) {
      setErreur(`Valeur non numérique : ${invalide.map((c) => c.libelle).join(', ')}.`);
      return;
    }
    const saisie = {
      titre: bloc('titre'),
      ...(type === 'OBL' ? { obligation: bloc('obligation') } : {}),
      ...(type === 'BON' ? { bon: bloc('bon') } : {}),
    } as unknown as SaisieTitre;
    setEnvoi(true);
    try {
      fait(fiche ? await modifierTitre(fiche.id, saisie) : await creerTitre(type, saisie));
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      setEnvoi(false);
    }
  };

  const rendre = (bloc: Bloc, c: Champ) => {
    const v = valeurs[bloc][c.cle];
    const id = `${bloc}-${c.cle}`;
    if (c.genre === 'oui-non') {
      return (
        <label key={id} className="row small titre-case">
          <input type="checkbox" checked={Boolean(v)} onChange={(e) => maj(bloc, c.cle, e.target.checked)} />
          <span>
            {c.libelle}
            {c.aide && <span className="xs muted" style={{ display: 'block' }}>{c.aide}</span>}
          </span>
        </label>
      );
    }
    return (
      <div key={id} className="field">
        <label htmlFor={id}>{c.libelle}{c.requis && <span className="neg"> *</span>}</label>
        {c.genre === 'choix' || c.genre === 'id' ? (
          <select id={id} className="input" value={String(v ?? '')} onChange={(e) => maj(bloc, c.cle, e.target.value)} required={c.requis}>
            <option value="">—</option>
            {c.options?.map((o) => <option key={o.valeur} value={o.valeur}>{o.libelle}</option>)}
          </select>
        ) : (
          <input
            id={id}
            className={`input ${c.genre === 'nombre' || c.genre === 'entier' ? 'num' : ''} ${c.cle === 'code' || c.cle === 'codeIsin' ? 'mono' : ''}`}
            type={c.genre === 'date' ? 'date' : 'text'}
            inputMode={c.genre === 'nombre' || c.genre === 'entier' ? 'decimal' : undefined}
            value={String(v ?? '')}
            onChange={(e) => maj(bloc, c.cle, e.target.value)}
            required={c.requis}
          />
        )}
        {c.aide && <span className="hint">{c.aide}</span>}
      </div>
    );
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{fiche ? `Modifier ${fiche.code}` : `Nouveau titre — ${LIBELLES_TYPE[type]}`}</h3>
          {fiche?.reprisAtlantis && <div className="small muted">Fiche reprise d’Atlantis : les champs obligatoires manquants doivent être complétés pour enregistrer.</div>}
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {(['titre', 'obligation', 'bon'] as Bloc[]).flatMap((bloc) =>
            sections[bloc].map((s) => (
              <fieldset key={`${bloc}-${s.titre}`} className="bloc-formulaire">
                <legend>{s.titre}</legend>
                <div className="form-grid trois">{s.champs.map((c) => rendre(bloc, c))}</div>
              </fieldset>
            )),
          )}
          {type === 'OBL' && (
            <div className="small muted">
              Taux net calculé (brut × (1 − IRCM)) : <strong>{net === null ? '—' : `${nombre(net, 6)} %`}</strong>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary" disabled={envoi}>{fiche ? 'Enregistrer' : <><Plus /> Créer le titre</>}</button>
        </div>
      </form>
    </div>
  );
}
