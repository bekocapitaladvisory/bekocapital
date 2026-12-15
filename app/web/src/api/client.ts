/** Règle du catalogue ALR qui a motivé un refus (contrôle bloquant). */
export interface AlerteBloquante {
  code: string;
  libelle: string;
  criticite: string;
}

export class ErreurApi extends Error {
  constructor(
    readonly statut: number,
    readonly code: string,
    message: string,
    readonly details: string[] = [],
    /** Corps complet de la réponse d'erreur, pour les erreurs qui portent des données (conditions de clôture…). */
    readonly contenu: Record<string, unknown> = {},
  ) {
    super(message);
  }

  get alerte(): AlerteBloquante | null {
    return (this.contenu.alerte as AlerteBloquante | undefined) ?? null;
  }
}

/** Refus portant une alerte bloquante : affiché en fenêtre surgissante par le cadre de l'application (Q-18). */
export const EVENEMENT_ALERTE = 'beko:alerte';
/** Écriture réussie : la cloche se met à jour sans attendre son prochain passage. */
export const EVENEMENT_ECRITURE = 'beko:ecriture';

export const messageErreur = (e: unknown) => (e instanceof ErreurApi ? [e.message, ...e.details].join(' ') : 'Serveur injoignable.');

export async function appel<T>(chemin: string, options: { methode?: 'GET' | 'POST' | 'PUT' | 'DELETE'; corps?: unknown } = {}): Promise<T> {
  const methode = options.methode ?? (options.corps === undefined ? 'GET' : 'POST');
  const reponse = await fetch(`/api${chemin}`, {
    method: methode,
    credentials: 'same-origin',
    headers: options.corps === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: options.corps === undefined ? undefined : JSON.stringify(options.corps),
  });
  const contenu = await reponse.json().catch(() => ({}));
  if (!reponse.ok) {
    const erreur = new ErreurApi(reponse.status, contenu.code ?? 'ERREUR', contenu.message ?? 'Erreur inattendue.', contenu.details, contenu);
    if (erreur.alerte) window.dispatchEvent(new CustomEvent(EVENEMENT_ALERTE, { detail: erreur }));
    throw erreur;
  }
  if (methode !== 'GET') window.dispatchEvent(new Event(EVENEMENT_ECRITURE));
  return contenu as T;
}

/** Télécharge un fichier produit par l'API ; une erreur remonte comme celle d'un appel. */
export async function telecharger(chemin: string): Promise<void> {
  const reponse = await fetch(`/api${chemin}`, { credentials: 'same-origin' });
  if (!reponse.ok) {
    const contenu = await reponse.json().catch(() => ({}));
    throw new ErreurApi(reponse.status, contenu.code ?? 'ERREUR', contenu.message ?? 'Erreur inattendue.', contenu.details, contenu);
  }
  const disposition = reponse.headers.get('Content-Disposition') ?? '';
  const encode = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
  const nom = encode ? decodeURIComponent(encode) : /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'export.csv';
  const url = URL.createObjectURL(await reponse.blob());
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nom;
  lien.click();
  URL.revokeObjectURL(url);
}

export const avecParametres = (chemin: string, parametres: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(parametres)) if (v !== undefined && v !== '') p.set(k, String(v));
  const q = p.toString();
  return q ? `${chemin}?${q}` : chemin;
};

export interface Page<T> {
  lignes: T[];
  suivante: boolean;
}
