import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { comptesMouvementsEspeces, type SituationCompte } from '../api';
import { montant } from '../format';

/** Recherche d'un compte client ouvert, avec son disponible en espèces ; `exclus` retire des comptes déjà choisis. */
export function ChoixCompte(props: {
  exclus?: number[];
  choisir: (c: SituationCompte) => void;
  autoFocus?: boolean;
  /** Recherche propre à l'écran, sous son droit ; à défaut, celle des mouvements espèces. */
  chercher?: (recherche: string) => Promise<SituationCompte[]>;
}) {
  const [recherche, setRecherche] = useState('');
  const [comptes, setComptes] = useState<SituationCompte[]>([]);
  const chercher = props.chercher ?? comptesMouvementsEspeces;
  useEffect(() => {
    const t = setTimeout(() => chercher(recherche.trim()).then(setComptes, () => undefined), 200);
    return () => clearTimeout(t);
  }, [recherche]);
  const visibles = comptes.filter((c) => !props.exclus?.includes(c.idCompteTitre));
  return (
    <div className="choix-compte">
      <div className="search">
        <Search />
        <input autoFocus={props.autoFocus} value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Numéro de compte ou nom du client" />
      </div>
      <ul>
        {visibles.map((c) => (
          <li key={c.idCompteTitre}>
            <button type="button" onClick={() => props.choisir(c)}>
              <span className="mono">{c.numero}</span>
              <span className="ellipse">{c.client ?? c.intitule}</span>
              <span className="num small muted">{montant(c.disponible)}</span>
            </button>
          </li>
        ))}
        {!visibles.length && <li className="small muted vide">Aucun compte ouvert ne correspond.</li>}
      </ul>
    </div>
  );
}

export function CompteChoisi(props: { compte: SituationCompte; changer: () => void }) {
  return (
    <div className="compte-choisi">
      <div>
        <span className="mono bold">{props.compte.numero}</span>
        <div className="small muted">{props.compte.client ?? props.compte.intitule} · disponible {montant(props.compte.disponible)}</div>
      </div>
      <button type="button" className="btn sm warning" onClick={props.changer}>Changer</button>
    </div>
  );
}
