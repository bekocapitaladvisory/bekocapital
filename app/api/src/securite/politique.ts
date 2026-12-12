export interface PolitiqueMotDePasse {
  longueurMin: number;
  complexite: string | null;
  dureeVieJours: number | null;
  tentativesAvantVerrouillage: number | null;
  historique: number | null;
}

const exigences: Record<string, { majuscule?: boolean; special?: boolean; alphanumerique?: boolean }> = {
  Libre: {},
  AlphaNum: { alphanumerique: true },
  AlphaNumLetMaj: { alphanumerique: true, majuscule: true },
  AlphaNumCarSpec: { alphanumerique: true, special: true },
  AlphaNumLetMajCarSpec: { alphanumerique: true, majuscule: true, special: true },
};

/** Écarts entre un mot de passe et la politique ; tableau vide si conforme. */
export function ecartsPolitique(motDePasse: string, politique: PolitiqueMotDePasse): string[] {
  const ecarts: string[] = [];
  if (motDePasse.length < politique.longueurMin) {
    ecarts.push(`Au moins ${politique.longueurMin} caractères.`);
  }
  const regle = exigences[politique.complexite ?? 'Libre'];
  if (!regle) {
    throw new Error(`Complexité de mot de passe inconnue : ${politique.complexite}`);
  }
  if (regle.alphanumerique && !(/\p{L}/u.test(motDePasse) && /\d/.test(motDePasse))) {
    ecarts.push('Au moins une lettre et un chiffre.');
  }
  if (regle.majuscule && !/\p{Lu}/u.test(motDePasse)) {
    ecarts.push('Au moins une lettre majuscule.');
  }
  if (regle.special && !/[^\p{L}\d]/u.test(motDePasse)) {
    ecarts.push('Au moins un caractère spécial.');
  }
  return ecarts;
}

export function motDePasseExpire(dernierChangement: Date | null, politique: PolitiqueMotDePasse, maintenant: Date): boolean {
  if (!politique.dureeVieJours) return false;
  if (!dernierChangement) return true;
  const limite = dernierChangement.getTime() + politique.dureeVieJours * 86_400_000;
  return maintenant.getTime() >= limite;
}

export interface EtatEchecs {
  /** Échecs de mot de passe consécutifs depuis le dernier succès ou la dernière réinitialisation. */
  echecs: Date[];
  dureeVerrouillageMinutes: number | null;
}

/**
 * Un compte est verrouillé après N échecs consécutifs. Sans durée de verrouillage,
 * il le reste jusqu'à ce qu'un administrateur attribue un mot de passe provisoire.
 */
export function estVerrouille(etat: EtatEchecs, politique: PolitiqueMotDePasse, maintenant: Date): boolean {
  const seuil = politique.tentativesAvantVerrouillage;
  if (!seuil || etat.echecs.length < seuil) return false;
  if (etat.dureeVerrouillageMinutes == null) return true;
  const recents = [...etat.echecs].sort((a, b) => b.getTime() - a.getTime());
  const declencheur = recents[seuil - 1]!;
  const dernier = recents[0]!;
  const fenetre = etat.dureeVerrouillageMinutes * 60_000;
  return dernier.getTime() - declencheur.getTime() <= fenetre && maintenant.getTime() - dernier.getTime() < fenetre;
}
