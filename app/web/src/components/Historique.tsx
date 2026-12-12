import { useEffect, useState } from 'react';
import { appel, avecParametres, messageErreur, type Modification, type Page } from '../api';
import { dateHeure } from '../format';
import Pagination from './Pagination';

const TABLES: Record<string, string> = {
  'referentiel.client': 'Client',
  'referentiel.tiers': 'Tiers',
  'referentiel.client_personne_physique': 'État civil',
  'referentiel.client_personne_morale': 'Personne morale',
  'referentiel.tiers_adresse': 'Adresse',
  'referentiel.tiers_contact': 'Contact',
  'referentiel.piece_identite': 'Pièce d’identité',
  'referentiel.client_kyc': 'KYC',
  'referentiel.client_profession': 'Profession',
  'referentiel.client_situation_financiere': 'Situation financière',
  'referentiel.titre': 'Titre',
  'referentiel.titre_obligataire': 'Obligation',
  'referentiel.titre_bon': 'Bon',
  'referentiel.societe': 'Société',
  'referentiel.emetteur': 'Émetteur',
  'tenue.demande_ouverture_compte': 'Demande d’ouverture',
  'tenue.compte_titre': 'Compte titres',
  'tenue.compte_especes': 'Compte espèces',
  'tenue.compte_bancaire_client': 'Compte bancaire',
};

/** Modifications tracées d'une fiche (securite.historique_modification), page par page. */
export default function Historique({ chemin }: { chemin: string }) {
  const [page, setPage] = useState(1);
  const [donnees, setDonnees] = useState<Page<Modification> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    appel<Page<Modification>>(avecParametres(chemin, { page })).then(setDonnees, (e) => setErreur(messageErreur(e)));
  }, [chemin, page]);

  if (erreur) return <div className="card-body neg small">{erreur}</div>;
  return (
    <>
      <div className="table-wrap">
        <table className="tbl dense">
          <thead>
            <tr><th>Date</th><th>Par</th><th>Objet</th><th>Champ</th><th>Avant</th><th>Après</th></tr>
          </thead>
          <tbody>
            {donnees?.lignes.map((m) => (
              <tr key={m.id}>
                <td className="small">{dateHeure(m.survenuLe)}</td>
                <td className="mono small">
                  {m.login ?? '—'} {m.atlantis && <span className="badge xs b-grey">Atlantis</span>}
                </td>
                <td className="small">{TABLES[m.tableCible] ?? m.tableCible}</td>
                <td className="mono small">{m.colonne}</td>
                <td className="small muted cell-coupe" title={m.avant ?? ''}>{m.avant ?? '—'}</td>
                <td className="small cell-coupe" title={m.apres ?? ''}>{m.apres ?? '—'}</td>
              </tr>
            ))}
            {donnees?.lignes.length === 0 && (
              <tr><td colSpan={6} className="vide-cell muted">Aucune modification tracée.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {donnees && <Pagination page={page} suivante={donnees.suivante} changer={setPage} />}
    </>
  );
}
