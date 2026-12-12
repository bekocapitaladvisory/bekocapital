import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filtres d'une liste gardés dans l'adresse : un lien ou un retour arrière rend la même liste.
 * Tout changement de filtre ramène à la page 1.
 */
export function useFiltresUrl() {
  const [params, setParams] = useSearchParams();
  const lire = (nom: string) => params.get(nom) ?? '';
  const page = Number(params.get('page') ?? 1);
  const modifier = (changements: Record<string, string | number>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries<string | number>({ page: 1, ...changements })) {
      if (v === '' || (k === 'page' && Number(v) === 1)) p.delete(k);
      else p.set(k, String(v));
    }
    setParams(p, { replace: true });
  };
  return { lire, page, modifier };
}

/** Fiche désignée par un lien (`?fiche=ID`, depuis une notification) : ouverte une fois, puis retirée de l'adresse. */
export function useFicheDemandee(ouvrir: (id: number) => unknown) {
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('fiche')) || null;
  useEffect(() => {
    if (!id) return;
    void ouvrir(id);
    const p = new URLSearchParams(params);
    p.delete('fiche');
    setParams(p, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}
