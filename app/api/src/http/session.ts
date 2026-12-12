import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { Pool } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import * as depot from '../securite/depot.js';

export const COOKIE = 'beko_session';

export interface JetonSession {
  cnx: number;
  uid: number;
  login: string;
  restreinte: boolean;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JetonSession;
    user: JetonSession;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    session?: JetonSession & { droits: depot.Droits };
  }
}

export type Garde = ((requete: FastifyRequest, reponse: FastifyReply) => Promise<void>) & {
  /** Droits dont l'un suffit ; vide : toute session ouverte. Lu par le test de la table des routes. */
  droits: string[];
  autoriserRestreinte: boolean;
};

export interface Session {
  /** prolonger: false pour un appel périodique de l'écran (cloche) : il ne doit pas tenir la session ouverte sans l'utilisateur. */
  exiger: (fonctionnalite?: string | string[], options?: { autoriserRestreinte?: boolean; prolonger?: boolean }) => Garde;
  poserCookie: (reponse: FastifyReply, jeton: JetonSession) => Promise<void>;
  effacerCookie: (reponse: FastifyReply) => void;
  auteur: (requete: FastifyRequest) => Auteur;
}

export function creerSession(config: Config, pool: Pool): Session {
  const poserCookie = async (reponse: FastifyReply, jeton: JetonSession) => {
    const valeur = await reponse.jwtSign(jeton);
    reponse.setCookie(COOKIE, valeur, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.NODE_ENV === 'production' || config.COOKIE_SECURISE,
      path: '/api',
      maxAge: config.SESSION_MINUTES * 60,
    });
  };

  const effacerCookie = (reponse: FastifyReply) => {
    reponse.clearCookie(COOKIE, { path: '/api' });
  };

  /** Session valide et non restreinte, avec le droit demandé s'il y en a un (l'un d'eux suffit pour une liste). */
  const exiger: Session['exiger'] = (fonctionnalite, { autoriserRestreinte = false, prolonger = true } = {}) => {
    const droitsExiges = fonctionnalite === undefined ? [] : [fonctionnalite].flat();
    const garde = async (requete: FastifyRequest, reponse: FastifyReply) => {
      let jeton: JetonSession;
      try {
        jeton = await requete.jwtVerify<JetonSession>();
      } catch {
        throw new ErreurMetier(401, 'NON_CONNECTE', 'Session absente ou expirée.');
      }
      const utilisateur = await depot.utilisateurParId(pool, jeton.uid);
      if (!utilisateur || !depot.estDansValidite(utilisateur, new Date()) || !(await depot.sessionOuverte(pool, jeton.cnx, jeton.uid))) {
        effacerCookie(reponse);
        throw new ErreurMetier(401, 'NON_CONNECTE', 'Session absente ou expirée.');
      }
      jeton = { ...jeton, restreinte: jeton.restreinte || utilisateur.doitChanger };
      if (jeton.restreinte && !autoriserRestreinte) {
        throw new ErreurMetier(403, 'CHANGEMENT_MOT_DE_PASSE_REQUIS', 'Changez votre mot de passe pour continuer.');
      }
      const droits = await depot.droitsUtilisateur(pool, jeton.uid);
      if (droitsExiges.length && !droitsExiges.some((f) => droits.fonctionnalites.includes(f))) {
        await depot.auditer(pool, { idUtilisateur: jeton.uid, action: 'ACCES_REFUSE', idConnexion: jeton.cnx, detail: { fonctionnalite, url: requete.url } });
        throw new ErreurMetier(403, 'ACCES_REFUSE', 'Vous n’avez pas le droit d’effectuer cette action.');
      }
      requete.session = { ...jeton, droits };
      if (prolonger) await poserCookie(reponse, { cnx: jeton.cnx, uid: jeton.uid, login: jeton.login, restreinte: jeton.restreinte });
    };
    return Object.assign(garde, { droits: droitsExiges, autoriserRestreinte });
  };

  const auteur = (requete: FastifyRequest): Auteur => ({
    id: requete.session!.uid,
    login: requete.session!.login,
    idConnexion: requete.session!.cnx,
  });

  return { exiger, poserCookie, effacerCookie, auteur };
}
