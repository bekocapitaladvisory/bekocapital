import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import nodemailer from 'nodemailer';
import type { Config } from '../config.js';
import { jourDe } from '../noyau/calendrier.js';

/**
 * Sortie des courriels du mailing (EXF-271). SMTP en production ; ailleurs, chaque courriel est écrit en .eml et rien
 * ne part, et une adresse de redirection peut recevoir les envois à la place des clients (les adresses de la base sont
 * celles de vrais clients).
 */
export interface Courriel {
  de: string;
  a: string[];
  cc: string[];
  objet: string;
  texte: string;
  html: string;
  pieces: { nom: string; contenu: Buffer }[];
}

export interface Transport {
  mode: 'smtp' | 'fichier' | 'essai';
  redirection: string | null;
  /** Adresse d'expédition réglée ; à défaut, celle de la société. */
  expediteur: string | null;
  /** Rend l'identifiant du message ; lève une erreur si le serveur le refuse. */
  envoyer(c: Courriel): Promise<string>;
}

/**
 * Message lisible d'un échec d'envoi. `reseau` : le serveur de messagerie n'a pas été joint (connexion, DNS,
 * identifiants) ; le destinataire n'y est pour rien, l'envoi attend le passage suivant sans perdre de tentative.
 */
export function expliquerEchec(e: unknown): { message: string; reseau: boolean } {
  const x = (e ?? {}) as { code?: string; responseCode?: number; response?: string; message?: string };
  const brut = x.message ?? String(e);
  if (x.code === 'ENOTFOUND' || x.code === 'EAI_AGAIN' || /getaddrinfo/.test(brut)) {
    return { message: 'Serveur de messagerie introuvable : vérifiez la connexion internet du serveur. Nouvel essai au prochain passage.', reseau: true };
  }
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ETLS'].includes(x.code ?? '')) {
    return { message: 'Serveur de messagerie injoignable pour le moment. Nouvel essai au prochain passage.', reseau: true };
  }
  if (x.code === 'EAUTH') {
    return { message: 'Le serveur de messagerie refuse les identifiants (clé d’API) : prévenez l’administrateur.', reseau: true };
  }
  if (x.responseCode && x.responseCode >= 500) {
    return { message: `Adresse ou message refusé par le serveur de messagerie : ${(x.response ?? brut).slice(0, 300)}`, reseau: false };
  }
  if (x.responseCode && x.responseCode >= 400) {
    return { message: `Refus temporaire du serveur de messagerie : ${(x.response ?? brut).slice(0, 300)}`, reseau: false };
  }
  return { message: brut, reseau: false };
}

const versNodemailer = (c: Courriel) => ({
  from: c.de,
  to: c.a,
  cc: c.cc.length ? c.cc : undefined,
  subject: c.objet,
  text: c.texte,
  html: c.html,
  attachments: c.pieces.map((p) => ({ filename: p.nom, content: p.contenu, contentType: 'application/pdf' })),
  disableFileAccess: true,
  disableUrlAccess: true,
});

/** Hors production, tout part à l'adresse de redirection ; les destinataires réels sont cités dans l'objet. */
export function rediriger(c: Courriel, redirection: string | null): Courriel {
  if (!redirection) return c;
  return { ...c, a: [redirection], cc: [], objet: `[essai, pour ${[...c.a, ...c.cc].join(', ')}] ${c.objet}` };
}

export function creerTransport(config: Config): Transport {
  const redirection = config.MAIL_REDIRECTION ?? null;
  const expediteur = config.MAIL_EXPEDITEUR ?? null;
  if (config.MAIL_TRANSPORT === 'smtp') {
    const smtp = nodemailer.createTransport({
      host: config.SMTP_HOTE,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURISE,
      requireTLS: !config.SMTP_SECURISE,
      auth: config.SMTP_UTILISATEUR ? { user: config.SMTP_UTILISATEUR, pass: config.SMTP_MOT_DE_PASSE } : undefined,
    });
    return {
      mode: 'smtp',
      redirection,
      expediteur,
      async envoyer(c) {
        const info = await smtp.sendMail(versNodemailer(rediriger(c, redirection)));
        return info.messageId;
      },
    };
  }
  const dossier = resolve(process.cwd(), config.MAIL_DOSSIER);
  const flux = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return {
    mode: 'fichier',
    redirection,
    expediteur,
    async envoyer(c) {
      const info = await flux.sendMail(versNodemailer(rediriger(c, redirection)));
      const jour = join(dossier, jourDe(new Date()));
      await mkdir(jour, { recursive: true });
      const nom = `${info.messageId.replace(/[^\w.-]/g, '_')}.eml`;
      await writeFile(join(jour, nom), info.message as Buffer);
      return info.messageId;
    },
  };
}
