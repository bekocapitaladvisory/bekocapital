import { appel, avecParametres, type Page } from './client';

export type ObjetNotifie =
  | 'MOUVEMENT_ESPECES' | 'VIREMENT_INTERNE' | 'ETAT_COMPTE' | 'BLOCAGE' | 'DEMANDE_OUVERTURE' | 'SEANCE' | 'ECHEANCE' | 'INTERETS'
  | 'ORDRE' | 'TRANSACTION' | 'SOUSCRIPTION' | 'TRANSFERT' | 'NEGOCIATION' | 'DOSSIER' | 'PLACEMENT' | 'NANTISSEMENT' | 'SUCCESSION'
  | 'SUSPENS' | 'FACTURATION' | 'EXONERATION' | 'AVOIR' | 'EVENEMENT_VALEUR' | 'ALERTE_LABFT' | 'DECLARATION_SOUPCON' | 'COURBE';
export type NatureNotification = 'A_TRAITER' | 'INFORMATION' | 'ALERTE';

export interface NotificationInterne {
  id: number;
  titre: string;
  message: string | null;
  objet: ObjetNotifie | null;
  idObjet: number | null;
  nature: NatureNotification;
  criticite: string | null;
  codeAlerte: string | null;
  lue: boolean;
  /** L'objet a été traité (par soi ou un autre) : la notification ne réclame plus d'attention. */
  traitee: boolean;
  le: string;
}

export interface EtatNotifications {
  nonLues: number;
  aTraiter: number;
  dernier: number;
  /** Non lues arrivées après `apres` (cinq au plus, les plus récentes d'abord). */
  nouvelles: NotificationInterne[];
}

export const etatNotifications = (apres?: number) => appel<EtatNotifications>(avecParametres('/notifications/etat', { apres }));

export const listerNotifications = (nonLues: boolean, avant?: number) =>
  appel<Page<NotificationInterne>>(avecParametres('/notifications', { nonLues: nonLues ? 1 : 0, avant }));

export const marquerNotificationLue = (id: number) => appel<void>(`/notifications/${id}/lue`, { methode: 'POST', corps: {} });

export const toutMarquerLu = () => appel<void>('/notifications/lues', { methode: 'POST', corps: {} });

/** Écran de traitement par objet métier (fiche ?id=). */
const ECRANS: Record<ObjetNotifie, string | null> = {
  MOUVEMENT_ESPECES: '/operations/especes',
  VIREMENT_INTERNE: '/operations/virements-internes',
  ETAT_COMPTE: '/suspensions-clotures',
  BLOCAGE: '/blocages',
  DEMANDE_OUVERTURE: '/ouvertures',
  SEANCE: '/seances',
  ECHEANCE: '/operations/echeances',
  INTERETS: '/operations/interets',
  ORDRE: '/bourse/ordres',
  TRANSACTION: '/bourse/ordres?vue=transactions',
  SOUSCRIPTION: '/bourse/souscriptions?vue=lignes',
  NEGOCIATION: '/bourse/negociations?vue=hors-bourse',
  DOSSIER: '/bourse/negociations',
  TRANSFERT: '/operations/transferts',
  NANTISSEMENT: '/operations/nantissements',
  SUCCESSION: '/operations/successions',
  SUSPENS: '/suspens',
  PLACEMENT: '/operations/placements',
  FACTURATION: '/operations/facturation?vue=campagnes',
  EXONERATION: '/operations/facturation?vue=exonerations',
  AVOIR: '/operations/facturation?vue=avoirs',
  EVENEMENT_VALEUR: '/operations/evenements',
  ALERTE_LABFT: '/conformite/alertes',
  DECLARATION_SOUPCON: '/conformite/declarations',
  COURBE: '/pricing',
};

/** Écran où traiter l'objet notifié, fiche ouverte. */
export const lienNotification = (n: Pick<NotificationInterne, 'objet' | 'idObjet'>): string | null => {
  if (!n.objet) return null;
  const ecran = ECRANS[n.objet];
  if (!ecran) return null;
  if (n.objet === 'SEANCE' || n.idObjet == null) return ecran;
  return `${ecran}${ecran.includes('?') ? '&' : '?'}fiche=${n.idObjet}`;
};
