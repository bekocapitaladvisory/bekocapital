import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

export function calculerEmpreinte(motDePasse: string): Promise<string> {
  return hash(motDePasse);
}

export async function verifierEmpreinte(empreinte: string, motDePasse: string): Promise<boolean> {
  try {
    return await verify(empreinte, motDePasse);
  } catch {
    return false;
  }
}

let empreinteLeurre: Promise<string> | undefined;

/** Garde un temps de réponse comparable quand le login est inconnu. */
export async function verifierLeurre(motDePasse: string): Promise<void> {
  empreinteLeurre ??= hash('leurre-beko-' + randomInt(1_000_000));
  await verifierEmpreinte(await empreinteLeurre, motDePasse);
}

const minuscules = 'abcdefghijkmnopqrstuvwxyz';
const majuscules = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const chiffres = '23456789';
const speciaux = '!@#$%*-_+?';

/** Mot de passe provisoire conforme à toutes les complexités connues. */
export function motDePasseProvisoire(longueur = 14): string {
  const tous = minuscules + majuscules + chiffres + speciaux;
  const car = (jeu: string) => jeu[randomInt(jeu.length)]!;
  const lettres = [car(minuscules), car(majuscules), car(chiffres), car(speciaux)];
  while (lettres.length < longueur) lettres.push(car(tous));
  for (let i = lettres.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [lettres[i], lettres[j]] = [lettres[j]!, lettres[i]!];
  }
  return lettres.join('');
}
