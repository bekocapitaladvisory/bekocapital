/** Motif « contient » pour `LIKE @motif ESCAPE N'\'` : les jokers saisis sont cherchés tels quels. */
export const contient = (saisie: string | undefined): string | null =>
  saisie ? `%${saisie.replace(/[\\%_[]/g, (c) => `\\${c}`)}%` : null;
