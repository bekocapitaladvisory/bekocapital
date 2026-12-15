/**
 * Condition SQL : le client `cl` est lié au pays `p` (alias de `referentiel.pays`) par sa nationalité, son pays de
 * résidence, une de ses adresses, ou la provenance ou la destination déclarée de ses fonds (ALR-111).
 */
export const clientLieAuPays = (cl: string, p: string) => `(${p}.id = ${cl}.id_pays_residence
  OR ${p}.code_alpha2 IN (SELECT pp.nationalite FROM referentiel.client_personne_physique pp WHERE pp.id_tiers = ${cl}.id_tiers
                          UNION ALL SELECT pm.nationalite FROM referentiel.client_personne_morale pm WHERE pm.id_tiers = ${cl}.id_tiers)
  OR ${p}.id IN (SELECT a.id_pays FROM referentiel.tiers_adresse a WHERE a.id_tiers = ${cl}.id_tiers)
  OR ${p}.id IN (SELECT v.id_pays FROM referentiel.client_kyc k
                 CROSS APPLY (VALUES (k.id_pays_provenance_fonds), (k.id_pays_destination_fonds)) v(id_pays)
                 WHERE k.id_client = ${cl}.id))`;

/**
 * Condition SQL : le client `cl` est concerné par l'élément à risque `er` (`conformite.element_risque`), dont le pays
 * est joint sous l'alias `p` : pays lié, ou profession et secteur d'activité déclarés.
 */
export const clientLieAElement = (cl: string, er: string, p: string) => `(
  (${er}.type_element = N'PAYS' AND ${clientLieAuPays(cl, p)})
  OR (${er}.type_element = N'FONCTION' AND EXISTS (SELECT 1 FROM referentiel.client_profession cp WHERE cp.id_client = ${cl}.id AND cp.profession = ${er}.valeur))
  OR (${er}.type_element = N'SECTEUR_ACTIVITE'
      AND EXISTS (SELECT 1 FROM referentiel.client_profession cp WHERE cp.id_client = ${cl}.id AND cp.secteur_activite = ${er}.valeur)))`;
