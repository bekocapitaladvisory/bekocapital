/** Dates au format AAAA-MM-JJ. Le jour de référence est celui de Douala, pas celui du serveur. */

const FUSEAU = 'Africa/Douala';

export const jourDe = (instant: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** Une colonne DATE lue par mssql arrive en Date à minuit UTC. */
export const dateSql = (d: Date): string => d.toISOString().slice(0, 10);

const versDate = (jour: string) => new Date(`${jour}T00:00:00Z`);

export const estWeekEnd = (jour: string): boolean => {
  const j = versDate(jour).getUTCDay();
  return j === 0 || j === 6;
};

export const jourSuivant = (jour: string): string => {
  const d = versDate(jour);
  d.setUTCDate(d.getUTCDate() + 1);
  return dateSql(d);
};

export const jourPrecedent = (jour: string): string => {
  const d = versDate(jour);
  d.setUTCDate(d.getUTCDate() - 1);
  return dateSql(d);
};

export function prochainJourOuvre(apres: string, feries: ReadonlySet<string>): string {
  let jour = jourSuivant(apres);
  while (estWeekEnd(jour) || feries.has(jour)) jour = jourSuivant(jour);
  return jour;
}

/** Jours ouvrés écoulés après `depuis`, jusqu'à `jusqua` inclus (week-ends et fériés exclus). */
export function joursOuvresEntre(depuis: string, jusqua: string, feries: ReadonlySet<string>): number {
  let n = 0;
  for (let j = jourSuivant(depuis); j <= jusqua; j = jourSuivant(j)) if (!estWeekEnd(j) && !feries.has(j)) n++;
  return n;
}
