import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { appel, ErreurApi, type Moi, type SeanceCourante } from './api';

interface Session {
  moi: Moi | null;
  chargement: boolean;
  /** Séance ouverte ou, à défaut, dernière séance : affichée en permanence dans l'en-tête (EXF-100). */
  seance: SeanceCourante | null;
  recharger: () => Promise<void>;
  rechargerSeance: () => Promise<void>;
  deconnecter: () => Promise<void>;
  peut: (fonctionnalite: string) => boolean;
}

const Contexte = createContext<Session | null>(null);

export function FournisseurSession({ children }: { children: ReactNode }) {
  const [moi, setMoi] = useState<Moi | null>(null);
  const [seance, setSeance] = useState<SeanceCourante | null>(null);
  const [chargement, setChargement] = useState(true);

  const recharger = useCallback(async () => {
    try {
      setMoi(await appel<Moi>('/moi'));
    } catch (e) {
      if (!(e instanceof ErreurApi) || e.statut !== 401) console.error(e);
      setMoi(null);
    } finally {
      setChargement(false);
    }
  }, []);

  const rechargerSeance = useCallback(async () => {
    try {
      setSeance(await appel<SeanceCourante>('/seances/courante'));
    } catch {
      setSeance(null);
    }
  }, []);

  const deconnecter = useCallback(async () => {
    await appel('/auth/deconnexion', { methode: 'POST', corps: {} }).catch(() => undefined);
    setMoi(null);
    setSeance(null);
  }, []);

  useEffect(() => {
    void recharger();
  }, [recharger]);

  useEffect(() => {
    if (moi && !moi.doitChangerMotDePasse) void rechargerSeance();
  }, [moi, rechargerSeance]);

  const peut = useCallback((f: string) => Boolean(moi?.fonctionnalites.includes(f)), [moi]);

  return (
    <Contexte.Provider value={{ moi, chargement, seance, recharger, rechargerSeance, deconnecter, peut }}>{children}</Contexte.Provider>
  );
}

export function useSession(): Session {
  const s = useContext(Contexte);
  if (!s) throw new Error('useSession hors de FournisseurSession');
  return s;
}
