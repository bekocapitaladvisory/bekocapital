/**
 * Essai du serveur de messagerie (Q-77) : envoie un courriel, avec un PDF joint, par le transport réglé dans .env.
 * Hors production, il part à MAIL_REDIRECTION. Usage : npx tsx --env-file=.env scripts/essai-courriel.mts
 */
import { chargerConfig } from '../src/config.js';
import { creerTransport } from '../src/reporting/transport.js';

const config = chargerConfig();
const transport = creerTransport(config);
const de = config.MAIL_EXPEDITEUR;
if (!de) throw new Error('Renseignez MAIL_EXPEDITEUR (adresse du domaine vérifié chez Resend).');
const a = config.MAIL_REDIRECTION ?? de;

const pdf = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj '
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

console.log(`Transport ${transport.mode} · de ${de} · à ${a}${transport.redirection ? ' (redirection)' : ''}`);
const id = await transport.envoyer({
  de,
  a: [a],
  cc: [],
  objet: 'BEKO — essai du mailing',
  texte: 'Madame, Monsieur,\n\nCeci est un essai du serveur de messagerie de BEKO. Un PDF est joint.\n\nCordialement.',
  html: '<p>Madame, Monsieur,</p><p>Ceci est un essai du serveur de messagerie de BEKO. Un PDF est joint.</p><p>Cordialement.</p>',
  pieces: [{ nom: 'essai.pdf', contenu: pdf }],
});
console.log(`Accepté par le serveur : ${id}`);
