/** Couleur du badge d'un statut de client ou de compte. */
export const badgeStatut = (statut: string) =>
  `badge ${['ACTIF', 'OPERATIONNEL'].includes(statut) ? 'b-green' : ['INACTIF', 'CLOTURE'].includes(statut) ? 'b-grey' : 'b-amber'}`;
