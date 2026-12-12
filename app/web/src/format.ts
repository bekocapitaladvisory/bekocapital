export const dateHeure = (d: string | null) =>
  d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';

/** Ancienneté courte (« à l'instant », « il y a 5 min ») ; au-delà d'une semaine, la date et l'heure. */
export const depuis = (d: string) => {
  const minutes = Math.floor((Date.now() - new Date(d).getTime()) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 24 * 60) return `il y a ${Math.floor(minutes / 60)} h`;
  if (minutes < 7 * 24 * 60) return `il y a ${Math.floor(minutes / (24 * 60))} j`;
  return dateHeure(d);
};

/** AAAA-MM-JJ → JJ/MM/AAAA, sans passer par un fuseau horaire. */
export const jour = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');

/** Jour de référence de BEKO (Douala), au format AAAA-MM-JJ. */
export const aujourdhui = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const montant = (m: number) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(m)} FCFA`;

/** Nombre sans unité ; quantités et prix gardent leurs décimales utiles. */
export const nombre = (n: number | null | undefined, decimales = 0) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: decimales }).format(n);

export const jourLong = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
