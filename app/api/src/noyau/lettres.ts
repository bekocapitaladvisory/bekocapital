/**
 * Montant en toutes lettres, en français (orthographe traditionnelle : trait d'union sous cent seulement).
 * « vingt » et « cent » prennent un s quand ils sont multipliés et terminent le nombre ; « mille » est invariable ;
 * million et milliard s'accordent.
 */
const UNITES = [
  'zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf',
];
const DIZAINES = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

/** De 0 à 99. */
function deuxChiffres(n: number): string {
  if (n < 20) return UNITES[n]!;
  const d = Math.floor(n / 10);
  const u = n % 10;
  // 70 à 79 et 90 à 99 : soixante-dix, quatre-vingt-dix…
  const reste = d === 7 || d === 9 ? 10 + u : u;
  if (reste === 0) return d === 8 ? 'quatre-vingts' : DIZAINES[d]!;
  const et = (reste === 1 || reste === 11) && d !== 8 && d !== 9 ? ' et ' : '-';
  return `${DIZAINES[d]}${et}${UNITES[reste]}`;
}

/** De 0 à 999 ; `final` : le groupe termine le nombre (cents et quatre-vingts gardent leur s). */
function troisChiffres(n: number, final: boolean): string {
  const c = Math.floor(n / 100);
  const r = n % 100;
  let texte = deuxChiffres(r);
  if (!final && r === 80) texte = 'quatre-vingt';
  if (c === 0) return texte;
  const cent = c === 1 ? 'cent' : `${UNITES[c]} cent${r === 0 && final ? 's' : ''}`;
  return r === 0 ? cent : `${cent} ${texte}`;
}

/** Entier positif ou nul, jusqu'à 999 999 999 999 999. */
export function entierEnLettres(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e15) throw new RangeError(`Nombre hors limites : ${n}`);
  if (n === 0) return UNITES[0]!;
  const echelles: [number, string][] = [[1e12, 'billion'], [1e9, 'milliard'], [1e6, 'million']];
  const mots: string[] = [];
  let reste = n;
  for (const [valeur, nom] of echelles) {
    const q = Math.floor(reste / valeur);
    reste %= valeur;
    if (q) mots.push(`${troisChiffres(q, true)} ${nom}${q > 1 ? 's' : ''}`);
  }
  const milliers = Math.floor(reste / 1000);
  reste %= 1000;
  if (milliers) mots.push(milliers === 1 ? 'mille' : `${troisChiffres(milliers, false)} mille`);
  if (reste) mots.push(troisChiffres(reste, true));
  return mots.join(' ');
}

/** « deux cent cinquante mille francs CFA » ; les centimes, s'il y en a, suivent. */
export function montantEnLettres(montant: number, devise = 'francs CFA'): string {
  const centimes = Math.round(Math.abs(montant) * 100);
  const entier = Math.floor(centimes / 100);
  const fraction = centimes % 100;
  const texte = `${entierEnLettres(entier)} ${devise}`;
  return fraction ? `${texte} et ${entierEnLettres(fraction)} centime${fraction > 1 ? 's' : ''}` : texte;
}
