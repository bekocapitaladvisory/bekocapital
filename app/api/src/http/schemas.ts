import { z } from 'zod';

export const dateIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');
export const identifiant = z.coerce.number().int().positive();
export const page = z.coerce.number().int().min(1).max(10_000).default(1);
export const parId = z.object({ id: identifiant });

/** Filtre de recherche facultatif : absent quand il est vide. */
export const texte = (max: number) => z.string().trim().min(1).max(max).optional();

/** Champ de saisie facultatif : une chaîne vide devient null. */
export const optionnel = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
