import { useEffect, useState } from 'react';

/**
 * Liste déroulante alimentée par une recherche côté serveur (titres, sociétés, tiers) : la saisie filtre, la liste
 * propose les trente premiers résultats ; l'élément choisi reste affiché même s'il sort des résultats.
 */
export function ChoixRecherche<T extends { id: number }>(props: {
  chercher: (recherche: string) => Promise<T[]>;
  libelle: (x: T) => string;
  valeur: T | null;
  changer: (x: T | null) => void;
  placeholder: string;
  vide?: string;
  /** Change la recherche (marché, titres non cotés…). */
  cle?: string;
}) {
  const [recherche, setRecherche] = useState('');
  const [resultats, setResultats] = useState<T[]>([]);
  useEffect(() => {
    const t = setTimeout(() => props.chercher(recherche.trim()).then(setResultats, () => setResultats([])), 200);
    return () => clearTimeout(t);
  }, [recherche, props.cle]);
  const options = props.valeur && !resultats.some((x) => x.id === props.valeur!.id) ? [props.valeur, ...resultats] : resultats;
  return (
    <div className="stack" style={{ gap: 4 }}>
      <input className="input" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder={props.placeholder} />
      <select className="input" value={props.valeur?.id ?? ''} onChange={(e) => props.changer(options.find((x) => x.id === Number(e.target.value)) ?? null)}>
        <option value="">{options.length ? '— Choisir —' : props.vide ?? 'Aucun résultat'}</option>
        {options.map((x) => <option key={x.id} value={x.id}>{props.libelle(x)}</option>)}
      </select>
    </div>
  );
}
