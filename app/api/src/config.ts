import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Adresse d'écoute ; 0.0.0.0 derrière le proxy d'un hébergeur. */
  HOTE: z.string().min(1).default('127.0.0.1'),
  /** Derrière un proxy (Fly.io, Vercel) : l'adresse du client est lue dans X-Forwarded-For. */
  PROXY_DE_CONFIANCE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  /** Cookie de session en HTTPS seul ; toujours vrai en production. */
  COOKIE_SECURISE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  DB_SERVER: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(1433),
  DB_NAME: z.string().min(1).default('Beko'),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_TRUST_SERVER_CERTIFICATE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET doit faire au moins 32 caractères'),
  SESSION_MINUTES: z.coerce.number().int().positive().default(30),
  CONTROLE_PLAGES_ADRESSES: z.enum(['actif', 'inactif']).default('actif'),
  SIMULATION_URL: z.url().default('http://127.0.0.1:8000'),
  /** Ordres de virement bancaire (EXF-146) : établis par la comptabilité, pas par le back office (Q-48) ; repris en vague E. */
  ORDRES_VIREMENT: z.enum(['actif', 'inactif']).default('inactif'),
  /** Paiement des échéances obligataires aux porteurs (EXF-180 à EXF-183) : vague E, avancé en C à la demande de BEKO. */
  EVENEMENTS_ECHEANCES: z.enum(['actif', 'inactif']).default('actif'),
  /** Tâche quotidienne des alertes d'échéance (ALR-035, ALR-036, ALR-037, ALR-072), lancée par le serveur. */
  ALERTES_ECHEANCE: z.enum(['actif', 'inactif']).default('actif'),
  /** Racine du dépôt des pièces jointes (EXF-231) ; les chemins de referentiel.document lui sont relatifs. */
  DOCUMENTS_RACINE: z.string().min(1).default('../../migration/output/documents'),
  DOCUMENTS_TAILLE_MAX_MO: z.coerce.number().positive().max(50).default(10),
  /** Envoi des courriels programmés (EXF-270, EXF-271), lancé par le serveur chaque minute. */
  MAILING: z.enum(['actif', 'inactif']).default('actif'),
  /** smtp : envoi réel ; fichier : chaque courriel est écrit en .eml dans MAIL_DOSSIER, rien ne part. */
  MAIL_TRANSPORT: z.enum(['smtp', 'fichier']).default('fichier'),
  MAIL_DOSSIER: z.string().min(1).default('../../migration/output/courriels'),
  /** Adresse d'expédition ; à défaut, celle de la société dans Paramètres SDB. */
  MAIL_EXPEDITEUR: z.email().optional(),
  /** Hors production : tous les courriels partent à cette adresse, les destinataires réels cités dans l'objet. */
  MAIL_REDIRECTION: z.email().optional(),
  SMTP_HOTE: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURISE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_UTILISATEUR: z.string().min(1).optional(),
  SMTP_MOT_DE_PASSE: z.string().min(1).optional(),
});

export type Config = z.infer<typeof schema>;

export function chargerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Une variable laissée vide dans .env (« MAIL_EXPEDITEUR= ») vaut une variable absente.
  const resultat = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (!resultat.success) {
    const champs = resultat.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join('\n');
    throw new Error(`Configuration invalide :\n${champs}`);
  }
  const config = resultat.data;
  if (config.NODE_ENV === 'production' && config.CONTROLE_PLAGES_ADRESSES === 'inactif') {
    throw new Error('Le contrôle des plages d’adresses ne peut pas être désactivé en production.');
  }
  if (config.NODE_ENV === 'production' && env.DOCUMENTS_RACINE === undefined) {
    throw new Error('DOCUMENTS_RACINE doit désigner le dépôt des pièces jointes en production.');
  }
  if (config.MAIL_TRANSPORT === 'smtp' && !config.SMTP_HOTE) {
    throw new Error('SMTP_HOTE doit désigner le serveur de messagerie quand MAIL_TRANSPORT vaut smtp.');
  }
  if (config.NODE_ENV !== 'production' && config.MAIL_TRANSPORT === 'smtp' && !config.MAIL_REDIRECTION) {
    throw new Error('Hors production, l’envoi SMTP exige MAIL_REDIRECTION : les adresses de la base sont celles de vrais clients.');
  }
  if (config.NODE_ENV === 'production' && config.MAILING === 'actif') {
    if (config.MAIL_TRANSPORT !== 'smtp') throw new Error('En production, le mailing envoie par SMTP : réglez MAIL_TRANSPORT=smtp ou MAILING=inactif.');
    if (config.MAIL_REDIRECTION) throw new Error('MAIL_REDIRECTION est réservé aux essais : il ne peut pas servir en production.');
  }
  return config;
}
