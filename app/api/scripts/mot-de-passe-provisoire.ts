/**
 * Premier administrateur ou dépannage : attribue un mot de passe provisoire depuis le serveur.
 *   npm run mot-de-passe-provisoire -w app/api -- <login> [--creer "<nom>"] [--profil ADMIN_SYSTEME]
 * Le mot de passe est affiché une seule fois et doit être changé à la première connexion.
 */
import { parseArgs } from 'node:util';
import * as admin from '../src/administration/utilisateurs.js';
import { chargerConfig } from '../src/config.js';
import { ouvrirPool, sql } from '../src/db.js';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { creer: { type: 'string' }, profil: { type: 'string' } },
});
const login = positionals[0];
if (!login) {
  console.error('Usage : mot-de-passe-provisoire <login> [--creer "<nom>"] [--profil CODE]');
  process.exit(2);
}

const pool = await ouvrirPool(chargerConfig());
const systeme: admin.Auteur = { id: null, login: 'console_serveur' };
try {
  const r = await pool.request().input('login', sql.NVarChar(128), login).query(`SELECT id FROM securite.utilisateur WHERE login = @login`);
  let id: number;
  let motDePasse: string;
  if (r.recordset.length) {
    id = Number(r.recordset[0].id);
    ({ motDePasseProvisoire: motDePasse } = await admin.attribuerMotDePasseProvisoire(pool, systeme, id));
  } else if (values.creer) {
    ({ id, motDePasseProvisoire: motDePasse } = await admin.creerUtilisateur(pool, systeme, { login, nom: values.creer }));
  } else {
    console.error(`Login inconnu. Ajoutez --creer "<nom>" pour le créer.`);
    process.exit(1);
  }
  if (values.profil) {
    await admin.affecterProfil(pool, systeme, id, values.profil, new Date().toISOString().slice(0, 10)).catch((e) => {
      if (e?.code !== 'DEJA_AFFECTE') throw e;
    });
  }
  console.log(`Mot de passe provisoire de ${login} : ${motDePasse}`);
} finally {
  await pool.close();
}
