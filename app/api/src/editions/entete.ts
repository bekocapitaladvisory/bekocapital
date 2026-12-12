import { requete, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';

/**
 * En-tête commun des éditions (EXF-265, CNF-020) : raison sociale, données d'agrément et coordonnées de la société,
 * lues dans Paramètres SDB au moment de l'édition. Le logo est servi à part : l'en-tête dit seulement s'il existe.
 */
export async function enteteEdition(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT TOP (1) e.raison_sociale AS raisonSociale, fj.libelle AS formeJuridique, e.capital_social AS capitalSocial,
           e.rccm, e.numero_agrement AS numeroAgrement, CONVERT(CHAR(10), e.date_agrement, 23) AS dateAgrement,
           e.code_depositaire AS codeDepositaire, m.libelle AS marche, e.adresse, e.adresse_postale AS adressePostale,
           e.ville, e.telephones, e.email, e.site_web AS siteWeb, e.code_devise_systeme AS devise,
           CAST(CASE WHEN e.logo IS NULL THEN 0 ELSE 1 END AS BIT) AS logo
    FROM referentiel.etablissement e
    LEFT JOIN referentiel.liste_valeur fj ON fj.code_domaine = N'FORME_JURIDIQUE' AND fj.code = e.forme_juridique
    LEFT JOIN referentiel.marche m ON m.id = e.id_marche
    ORDER BY e.id`);
  const e = r.recordset[0];
  if (!e) throw new ErreurMetier(404, 'ETABLISSEMENT_INCONNU', 'La société de bourse n’est pas déclarée.');
  return { ...e, capitalSocial: e.capitalSocial == null ? null : Number(e.capitalSocial) } as {
    raisonSociale: string; formeJuridique: string | null; capitalSocial: number | null; rccm: string | null;
    numeroAgrement: string | null; dateAgrement: string | null; codeDepositaire: string | null; marche: string | null;
    adresse: string | null; adressePostale: string | null; ville: string | null; telephones: string | null;
    email: string | null; siteWeb: string | null; devise: string; logo: boolean;
  };
}

const SIGNATURES: [number[], string][] = [
  [[0xff, 0xd8, 0xff], 'image/jpeg'],
  [[0x89, 0x50, 0x4e, 0x47], 'image/png'],
  [[0x47, 0x49, 0x46], 'image/gif'],
];

/** Logo de la société et son type, reconnu à ses premiers octets ; null s'il n'y en a pas. */
export async function logoEtablissement(ex: Executant) {
  const r = await requete(ex).query(`SELECT TOP (1) logo FROM referentiel.etablissement ORDER BY id`);
  const octets = r.recordset[0]?.logo as Buffer | null | undefined;
  if (!octets?.length) return null;
  const type = SIGNATURES.find(([s]) => s.every((b, i) => octets[i] === b))?.[1] ?? 'application/octet-stream';
  return { octets, type };
}
