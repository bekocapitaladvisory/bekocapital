import type { StatutTitre, TypeTitre } from '../../api';

export const LIBELLES_TYPE: Record<TypeTitre, string> = {
  OBL: 'Obligations',
  ACT: 'Actions',
  BON: 'Bons',
  OPC: 'OPCVM',
  DRO: 'Droits',
  DAT: 'DAT',
};

export const STATUTS: Record<StatutTitre, { libelle: string; badge: string }> = {
  ACTIF: { libelle: 'Actif', badge: 'badge b-green' },
  SUSPENDU: { libelle: 'Suspendu', badge: 'badge b-amber' },
  ECHU: { libelle: 'Échu', badge: 'badge b-blue' },
  INACTIF: { libelle: 'Désactivé', badge: 'badge b-grey' },
};

export const TYPES_MARCHE: Record<string, string> = { MARCHE_FINANCIER: 'Marché financier', MARCHE_MONETAIRE: 'Marché monétaire' };
export const BASES_CALCUL: Record<string, string> = { EXACT_365: 'Exact/365', EXACT_366: 'Exact/366', EXACT_360: 'Exact/360', '30_360': '30/360' };
export const TYPES_DIFFERE: Record<string, string> = { PARTIEL: 'Partiel (intérêts payés)', TOTAL: 'Total (intérêts capitalisés)' };
export const REPARTITIONS: Record<string, string> = { NOMINAL: 'Sur la valeur nominale', QUANTITE: 'Sur la quantité de titres' };
