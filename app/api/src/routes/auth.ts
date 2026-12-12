import { z } from 'zod';
import type { Contexte } from '../http/contexte.js';
import type { JetonSession } from '../http/session.js';
import * as depot from '../securite/depot.js';
import { changerMotDePasse, seConnecter } from '../securite/service.js';
import * as seances from '../tenue/seance.js';

export function routesAuth({ app, pool, config, exiger, poserCookie, effacerCookie }: Contexte) {
  app.get('/api/auth/accueil', async () => {
    const { ouverte, derniere } = await seances.seanceCourante(pool);
    return { ouverte, derniere };
  });

  app.get('/api/sante', async () => {
    await pool.request().query('SELECT 1 AS ok');
    const simulation = await fetch(new URL('/sante', config.SIMULATION_URL), { signal: AbortSignal.timeout(2000) })
      .then((r) => (r.ok ? 'ok' : 'indisponible'))
      .catch(() => 'indisponible');
    return { statut: 'ok', base: config.DB_NAME, simulation };
  });

  app.post('/api/auth/connexion', async (requete, reponse) => {
    const corps = z.object({ login: z.string().trim().min(1).max(128), motDePasse: z.string().min(1).max(256) }).parse(requete.body);
    const session = await seConnecter(pool, config, corps.login, corps.motDePasse, requete.ip);
    await poserCookie(reponse, { cnx: session.idConnexion, uid: session.idUtilisateur, login: session.login, restreinte: session.restreinte });
    return { login: session.login, doitChangerMotDePasse: session.restreinte };
  });

  app.post('/api/auth/changement-mot-de-passe', { preHandler: exiger(undefined, { autoriserRestreinte: true }) }, async (requete, reponse) => {
    const corps = z.object({ ancien: z.string().min(1).max(256), nouveau: z.string().min(1).max(256) }).parse(requete.body);
    const s = requete.session!;
    await changerMotDePasse(pool, s.uid, s.cnx, corps.ancien, corps.nouveau);
    await poserCookie(reponse, { cnx: s.cnx, uid: s.uid, login: s.login, restreinte: false });
    return { ok: true };
  });

  app.post('/api/auth/deconnexion', async (requete, reponse) => {
    try {
      const jeton = await requete.jwtVerify<JetonSession>();
      await depot.fermerSession(pool, jeton.cnx);
      await depot.auditer(pool, { idUtilisateur: jeton.uid, action: 'DECONNEXION', idConnexion: jeton.cnx });
    } catch {
      // Session déjà expirée : il suffit d'effacer le cookie.
    }
    effacerCookie(reponse);
    return { ok: true };
  });

  app.get('/api/moi', { preHandler: exiger(undefined, { autoriserRestreinte: true }) }, async (requete) => {
    const s = requete.session!;
    const r = await pool.request().input('id', s.uid).query(`SELECT login, nom, prenom FROM securite.utilisateur WHERE id = @id`);
    return { ...r.recordset[0], doitChangerMotDePasse: s.restreinte, profils: s.droits.profils, fonctionnalites: s.droits.fonctionnalites };
  });
}
