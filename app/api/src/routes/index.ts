import type { Contexte } from '../http/contexte.js';
import { routesAgences } from './agences.js';
import { routesAlertes } from './alertes.js';
import { routesAudit } from './audit.js';
import { routesAuth } from './auth.js';
import { routesBlocages } from './blocages.js';
import { routesClients } from './clients.js';
import { routesComptes } from './comptes.js';
import { routesCours } from './cours.js';
import { routesDocuments } from './documents.js';
import { routesEcheances } from './echeances.js';
import { routesEditions } from './editions.js';
import { routesEtatsCompte } from './etatsCompte.js';
import { routesEvenements } from './evenements.js';
import { routesFacturation } from './facturation.js';
import { routesInstruments } from './instruments.js';
import { routesInterets } from './interets.js';
import { routesMarches } from './marches.js';
import { routesMouvementsEspeces } from './mouvementsEspeces.js';
import { routesNotifications } from './notifications.js';
import { routesOrdres } from './ordres.js';
import { routesPlacements } from './placements.js';
import { routesPricing } from './pricing.js';
import { routesOuvertures } from './ouvertures.js';
import { routesVirementsInternes } from './virementsInternes.js';
import { routesOrdresVirement } from './ordresVirement.js';
import { routesParametres } from './parametres.js';
import { routesMailing } from './mailing.js';
import { routesTombees } from './tombees.js';
import { routesReporting } from './reporting.js';
import { routesSdb } from './sdb.js';
import { routesSecuriteAcces } from './securiteAcces.js';
import { routesSocietes } from './societes.js';
import { routesSouscriptions } from './souscriptions.js';
import { routesTransferts } from './transferts.js';
import { routesNegociations } from './negociations.js';
import { routesGaranties } from './garanties.js';
import { routesComptabilite } from './comptabilite.js';
import { routesConformite } from './conformite.js';
import { routesConnecteurs } from './connecteurs.js';
import { routesSuspens } from './suspens.js';
import { routesTableauDeBord } from './tableauDeBord.js';
import { routesDroits } from './droits.js';
import { routesSeances } from './seances.js';
import { routesSupervision } from './supervision.js';
import { routesUtilisateurs } from './utilisateurs.js';
import { routesValidation } from './validation.js';

/** Un module par domaine ; ajouter ici le module de chaque nouveau domaine. */
const modules = [
  routesAuth,
  routesSeances,
  routesNotifications,
  routesUtilisateurs,
  routesDroits,
  routesAgences,
  routesValidation,
  routesAlertes,
  routesSupervision,
  routesAudit,
  routesClients,
  routesComptes,
  routesTableauDeBord,
  routesSuspens,
  routesEtatsCompte,
  routesBlocages,
  routesOuvertures,
  routesDocuments,
  routesMouvementsEspeces,
  routesVirementsInternes,
  routesOrdresVirement,
  routesInterets,
  routesEcheances,
  routesEvenements,
  routesOrdres,
  routesPlacements,
  routesFacturation,
  routesComptabilite,
  routesConformite,
  routesSouscriptions,
  routesTransferts,
  routesNegociations,
  routesGaranties,
  routesConnecteurs,
  routesEditions,
  routesReporting,
  routesMailing,
  routesTombees,
  routesCours,
  routesPricing,
  routesInstruments,
  routesMarches,
  routesSocietes,
  routesParametres,
  routesSdb,
  routesSecuriteAcces,
];

export function enregistrerRoutes(ctx: Contexte) {
  for (const enregistrer of modules) enregistrer(ctx);
}
