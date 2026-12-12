import type { Executant } from '../db.js';
import { jourDe } from '../noyau/calendrier.js';
import type { Auteur } from '../noyau/auteur.js';
import { versCsv, type Colonne } from '../noyau/csv.js';
import { auditer } from '../securite/depot.js';
import { ficheCompte, mouvementsEspeces, mouvementsTitres, type FiltreMouvementsTitres } from './comptes.js';
import type { Ligne } from './lecture.js';
import type { Lecteur } from './visibilite.js';

export type NatureExport = 'positions' | 'mouvements-titres' | 'mouvements-especes';

const col = (titre: string, champ: string): Colonne<Ligne> => ({ titre, valeur: (l) => l[champ] as never });

const COLONNES: Record<NatureExport, Colonne<Ligne>[]> = {
  positions: [
    col('Code', 'code'), col('ISIN', 'isin'), col('Titre', 'libelle'), col('Type', 'typeTitre'),
    col('Quantité', 'quantite'), col('Disponible', 'disponible'), col('Nantie', 'nantie'), col('CMP', 'cmp'),
    col('Coût d’acquisition', 'coutAcquisition'), col('Dernier cours validé', 'dernierCours'),
    col('Cours en % du nominal', 'dernierCoursPourcentage'), col('Date du cours', 'dateCours'),
  ],
  'mouvements-titres': [
    col('Date valeur', 'dateValeur'), col('Séance', 'dateSeance'), col('Opération', 'operation'),
    col('Type', 'typeOperation'), col('Titre', 'titre'), col('Libellé titre', 'libelleTitre'), col('Sens', 'sens'),
    col('Quantité', 'quantite'), col('Prix unitaire', 'prixUnitaire'), col('Quantité après', 'quantiteApres'),
  ],
  'mouvements-especes': [
    col('Date valeur', 'dateValeur'), col('Séance', 'dateSeance'), col('Opération', 'operation'),
    col('Type', 'typeOperation'), col('Libellé', 'libelle'), col('Titre', 'titre'), col('Composante', 'composante'),
    col('Devise', 'devise'), col('Débit', 'debit'), col('Crédit', 'credit'), col('Solde après', 'soldeApres'),
  ],
};

/** Fichier CSV d'un compte ; l'export est tracé au journal d'audit avec ses filtres et son nombre de lignes. */
export async function exporterCompte(
  ex: Executant,
  auteur: Auteur,
  l: Lecteur,
  idCompte: number,
  nature: NatureExport,
  filtre: Omit<FiltreMouvementsTitres, 'page'>,
) {
  const fiche = await ficheCompte(ex, l, idCompte);
  let lignes: Ligne[];
  if (nature === 'positions') {
    lignes = fiche.positions.filter((p) => Number(p.quantite) !== 0);
  } else if (nature === 'mouvements-titres') {
    lignes = (await mouvementsTitres(ex, l, idCompte, { ...filtre, page: null })).lignes;
  } else {
    lignes = (await mouvementsEspeces(ex, l, idCompte, { ...filtre, page: null })).lignes.map((m) => ({
      ...m,
      debit: m.sens === 'DEBIT' ? m.montant : null,
      credit: m.sens === 'CREDIT' ? m.montant : null,
    }));
  }
  await auditer(ex, {
    idUtilisateur: auteur.id,
    idConnexion: auteur.idConnexion,
    action: 'EXPORTER',
    entite: 'tenue.compte_titre',
    idEntite: idCompte,
    detail: { export: nature, lignes: lignes.length, ...filtre },
  });
  return {
    nomFichier: `${fiche.numero}_${nature}_${jourDe(new Date())}.csv`,
    contenu: versCsv(COLONNES[nature], lignes),
  };
}
