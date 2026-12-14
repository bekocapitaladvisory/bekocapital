import { AlertTriangle, CheckCircle, ChevronRight, Eye, FolderOpen, History, Lock, Wallet, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appel, dossierClient, messageErreur, type DossierClient, type FicheClient as Fiche, type ModeleDocumentCompte } from '../../api';
import { mesuresClient, type MesuresClient } from '../../api/conformite';
import Champs from '../../components/Champs';
import Documents, { LigneDocument } from '../../components/Documents';
import Historique from '../../components/Historique';
import { aujourdhui, jour, nombre } from '../../format';
import { DocumentCompteApercu, MenuDocumentsCompte } from './DocumentsCompte';
import { AttestationClotureApercu } from './EtatsComptes';
import { useSession } from '../../session';
import { badgeStatut } from './statuts';

type Onglet = 'comptes' | 'dossier' | 'historique';

const ouiNon = (v: boolean | null | undefined) => (v === null || v === undefined ? null : v ? 'Oui' : 'Non');

export default function FicheClient() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [onglet, setOnglet] = useState<Onglet>('comptes');
  const [erreur, setErreur] = useState<string | null>(null);
  const [dossier, setDossier] = useState<DossierClient | null>(null);
  const { peut } = useSession();
  const conformite = peut('CONFORMITE.ALERTES.CONSULTER');
  const [mesures, setMesures] = useState<MesuresClient | null>(null);

  useEffect(() => {
    setFiche(null);
    appel<Fiche>(`/clients/${id}`).then(setFiche, (e) => setErreur(messageErreur(e)));
  }, [id]);
  useEffect(() => {
    setMesures(null);
    if (conformite) mesuresClient(Number(id)).then(setMesures, () => undefined);
  }, [id, conformite]);

  const chargerDossier = useCallback(() => {
    dossierClient(Number(id)).then(setDossier, () => setDossier(null));
  }, [id]);
  useEffect(chargerDossier, [chargerDossier]);

  if (erreur) return <div className="banner danger"><AlertTriangle /> {erreur}</div>;
  if (!fiche) return null;

  const pp = fiche.personnePhysique;
  const pm = fiche.personneMorale;
  const piece = fiche.pieces[0];
  const pieceExpiree = piece?.dateExpiration ? piece.dateExpiration < aujourdhui() : false;

  return (
    <div className="stack">
      <div className="page-head">
        <div className="page-hero">
          <div className="breadcrumb"><Link to="/clients">Clients</Link><ChevronRight size={12} /><span className="mono">{fiche.numero}</span></div>
          <h1>
            {fiche.nom} {fiche.kyc?.ppe && <span className="badge b-violet">PPE</span>}
          </h1>
          <div className="row small muted" style={{ gap: 8 }}>
            <span className={badgeStatut(fiche.statut)}>{fiche.statut}</span>
            {fiche.typePersonne === 'PM' ? 'Personne morale' : 'Personne physique'}
            {fiche.typeClient && ` · ${fiche.typeClient}`}
            {fiche.kyc?.dateEntreeRelation && ` · client depuis le ${jour(fiche.kyc.dateEntreeRelation)}`}
          </div>
        </div>
      </div>

      {mesures && mesures.interdictions.length > 0 && (
        <div className="banner danger">
          <Lock />
          <div>
            <strong>Interdit d’opérer : {mesures.interdictions.some((i) => !i.typeLibelle) ? 'toutes les opérations' : mesures.interdictions.map((i) => i.typeLibelle).join(', ')}</strong>
            {mesures.interdictions.map((i) => (
              <div key={i.id} className="small">
                Depuis le {jour(i.dateDebut)}{i.dateFin ? ` jusqu’au ${jour(i.dateFin)}` : ''}{i.motif ? ` — ${i.motif}` : ''}
              </div>
            ))}
          </div>
          <Link to={`/conformite/surveillance?onglet=interdictions&q=${encodeURIComponent(fiche.numero)}`} className="btn sm" style={{ marginLeft: 'auto' }}>Voir</Link>
        </div>
      )}
      {mesures?.surveillance && (
        <div className="banner warn">
          <Eye />
          <div>
            <strong>Sous surveillance depuis le {jour(mesures.surveillance.dateDebut)}{mesures.surveillance.dateFin ? ` jusqu’au ${jour(mesures.surveillance.dateFin)}` : ''}</strong>
            {mesures.surveillance.motif && <div className="small">{mesures.surveillance.motif}</div>}
          </div>
          <Link to={`/conformite/surveillance?q=${encodeURIComponent(fiche.numero)}`} className="btn sm" style={{ marginLeft: 'auto' }}>Voir</Link>
        </div>
      )}
      {mesures && mesures.correspondancesAExaminer > 0 && (
        <div className="banner warn">
          <AlertTriangle />
          <strong>{nombre(mesures.correspondancesAExaminer)} correspondance(s) avec une liste LAB-FT à examiner</strong>
          <Link to={`/conformite/listes?q=${encodeURIComponent(fiche.numero)}`} className="btn sm" style={{ marginLeft: 'auto' }}>Examiner</Link>
        </div>
      )}
      {dossier && dossier.manquants.length > 0 ? (
        <div className="banner danger">
          <AlertTriangle />
          <div>
            <strong>Dossier incomplet : documents manquants ou non valides</strong>
            <div className="small">{dossier.manquants.join(' · ')}</div>
          </div>
          <button type="button" className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => setOnglet('dossier')}>Voir le dossier</button>
        </div>
      ) : pieceExpiree && (
        <div className="banner warn"><AlertTriangle /> La pièce d’identité a expiré le {jour(piece!.dateExpiration)}.</div>
      )}

      <div className="fiche-grille">
        <div className="stack">
          <div className="card liquid">
            <div className="card-head gradient"><h3>Identité</h3></div>
            <div className="card-body">
              {pp && (
                <Champs champs={[
                  ['Civilité', pp.civilite],
                  ['Nom', pp.nom],
                  ['Prénom', pp.prenom],
                  ['Nom de jeune fille', pp.nomJeuneFille],
                  ['Naissance', pp.dateNaissance && `${jour(pp.dateNaissance)}${pp.lieuNaissance ? ` à ${pp.lieuNaissance}` : ''}`],
                  ['Nationalité', pp.nationalite],
                  ['Situation', pp.situationMatrimoniale],
                  ['Régime', pp.regimeMatrimonial],
                  ['Enfants', pp.nombreEnfants],
                  ['NIU', pp.niu],
                  ['Langue', pp.langue],
                ]} />
              )}
              {pm && (
                <Champs champs={[
                  ['Raison sociale', pm.raisonSociale],
                  ['Forme juridique', pm.formeJuridique],
                  ['RCCM', pm.rccm],
                  ['N° contribuable', pm.numeroContribuable],
                  ['NIU', pm.niu],
                  ['Création', pm.dateCreation && jour(pm.dateCreation)],
                  ['Nationalité', pm.nationalite],
                ]} />
              )}
              {!pp && !pm && <div className="small muted">État civil non repris.</div>}
            </div>
          </div>

          <div className="card liquid">
            <div className="card-head gradient"><h3>Coordonnées</h3></div>
            <div className="card-body stack" style={{ gap: 10 }}>
              {fiche.adresses.map((a, i) => (
                <div key={i} className="small">
                  <div className="xs muted">{a.type}</div>
                  {[a.adresse, a.codePostal, a.localite, a.pays].filter(Boolean).join(', ') || '—'}
                </div>
              ))}
              {fiche.contacts.length > 0 && (
                <Champs champs={fiche.contacts.map((c) => [`${c.type}${c.principal ? ' (principal)' : ''}`, c.valeur])} />
              )}
              {!fiche.adresses.length && !fiche.contacts.length && <div className="small muted">Aucune coordonnée.</div>}
            </div>
          </div>

          <div className="card liquid">
            <div className="card-head gradient"><h3>KYC</h3></div>
            <div className="card-body stack" style={{ gap: 10 }}>
              <Champs champs={[
                ['Pièce', piece && [piece.type, piece.numero].filter(Boolean).join(' ')],
                ['Délivrée le', piece?.dateDelivrance && jour(piece.dateDelivrance)],
                ['Expire le', piece?.dateExpiration && <span className={pieceExpiree ? 'neg bold' : ''}>{jour(piece.dateExpiration)}</span>],
                ['PPE', ouiNon(fiche.kyc?.ppe)],
                ['Fonction PPE', fiche.kyc?.fonctionPpe],
                ['Proche d’une PPE', ouiNon(fiche.kyc?.prochePpe)],
                ['Déjà sanctionné', ouiNon(fiche.kyc?.dejaSanctionne)],
                ['FATCA', fiche.kyc?.categorieFatca],
                ['Entrée en relation', fiche.kyc?.modeEntreeRelation],
                ['Mise à jour KYC', fiche.kyc?.dateMajKyc && jour(fiche.kyc.dateMajKyc)],
                ['Origine des fonds', fiche.kyc?.origineFonds],
                ['Pays des fonds', fiche.kyc?.paysProvenanceFonds],
                ['Revenus', fiche.kyc?.trancheRevenu],
                ['Profession', fiche.profession && [fiche.profession.profession, fiche.profession.fonction].filter(Boolean).join(' · ')],
                ['Employeur', fiche.profession?.employeur],
                ['Résident', ouiNon(fiche.resident)],
                ['Pays de résidence', fiche.paysResidence],
                ['Groupe', fiche.groupe],
                ['Chargé de clientèle', fiche.commercial],
              ]} />
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card liquid">
            <div className="card-head gradient row-between">
              <div className="tabs inline">
                <button className={`tab ${onglet === 'comptes' ? 'on' : ''}`} onClick={() => setOnglet('comptes')}>
                  <Wallet /> Comptes <span className="count">{fiche.comptes.length}</span>
                </button>
                <button className={`tab ${onglet === 'dossier' ? 'on' : ''}`} onClick={() => setOnglet('dossier')}>
                  <FolderOpen /> Dossier {dossier && dossier.manquants.length > 0 && <span className="count">{dossier.manquants.length}</span>}
                </button>
                <button className={`tab ${onglet === 'historique' ? 'on' : ''}`} onClick={() => setOnglet('historique')}>
                  <History /> Historique
                </button>
              </div>
            </div>
            {onglet === 'comptes' ? (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr><th>Compte</th><th>Type</th><th>Statut</th><th className="tnum">Ouverture</th><th className="num">Lignes titres</th><th className="num">Espèces (FCFA)</th></tr>
                  </thead>
                  <tbody>
                    {fiche.comptes.map((c) => (
                      <tr key={c.id} className="click" onClick={() => navigate(`/comptes/${c.id}`)}>
                        <td>
                          <div className="cell-title mono">{c.numero} {c.sensible && <Lock className="icone-inline" aria-label="Compte sensible" />}</div>
                          <div className="cell-sub">{c.intitule ?? '—'}</div>
                        </td>
                        <td className="small">{c.typeCompte ?? '—'}<div className="cell-sub">{c.categorie}</div></td>
                        <td><span className={badgeStatut(c.statut)}>{c.statut}</span></td>
                        <td className="small tnum">{jour(c.dateOuverture)}</td>
                        <td className="num">{c.lignesTitres}</td>
                        <td className={`num ${c.soldeEspeces < 0 ? 'neg bold' : ''}`}>{nombre(c.soldeEspeces)}</td>
                      </tr>
                    ))}
                    {!fiche.comptes.length && <tr><td colSpan={6} className="vide-cell muted">Aucun compte.</td></tr>}
                  </tbody>
                </table>
              </div>
            ) : onglet === 'dossier' ? (
              <OngletDossier idClient={fiche.id} typePersonne={fiche.typePersonne} dossier={dossier} comptes={fiche.comptes} change={chargerDossier} />
            ) : (
              <Historique chemin={`/clients/${fiche.id}/historique`} />
            )}
          </div>

          {fiche.intervenants.length > 0 && (
            <div className="card liquid">
              <div className="card-head gradient"><h3>Intervenants</h3></div>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead><tr><th>Rôle</th><th>Nom</th><th>Compte</th><th className="num">Détention</th><th className="tnum">Du</th><th className="tnum">Au</th></tr></thead>
                  <tbody>
                    {fiche.intervenants.map((i, n) => (
                      <tr key={n}>
                        <td className="small">{i.role}</td>
                        <td>{i.nom}</td>
                        <td className="mono small">{i.compte ?? '—'}</td>
                        <td className="num">{i.pourcentage === null ? '—' : `${nombre(i.pourcentage, 2)} %`}</td>
                        <td className="small tnum">{jour(i.dateDebut)}</td>
                        <td className="small tnum">{jour(i.dateFin)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {fiche.memo && (
            <div className="card liquid">
              <div className="card-head gradient"><h3>Mémo</h3></div>
              <div className="card-body small" style={{ whiteSpace: 'pre-wrap' }}>{fiche.memo}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const ETATS = {
  PRESENTE: { icone: <CheckCircle className="icone-inline pos" />, libelle: 'Présente' },
  EXPIREE: { icone: <AlertTriangle className="icone-inline neg" />, libelle: 'Expirée' },
  MANQUANTE: { icone: <XCircle className="icone-inline neg" />, libelle: 'Manquante' },
};

/** Dossier client (EXF-134) : pièces exigées (RGM-025), pièces jointes de la personne, de ses comptes et demandes, comptes bancaires. */
function OngletDossier({ idClient, typePersonne, dossier, comptes, change }: {
  idClient: number; typePersonne: 'PP' | 'PM'; dossier: DossierClient | null; comptes: Fiche['comptes']; change: () => void;
}) {
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<{ idCompte: number; modele: ModeleDocumentCompte | 'ATTESTATION_CLOTURE' } | null>(null);
  if (!dossier) return <div className="card-body small muted">Chargement du dossier…</div>;
  const autres = dossier.documents?.filter((d) => d.typeEntite !== 'CLIENT' && d.typeEntite !== 'TIERS' && !d.retireLe) ?? [];
  return (
    <div className="card-body stack">
      <div>
        <div className="section-titre">Pièces exigées</div>
        {dossier.pieces.length ? (
          <ul className="stack small" style={{ gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
            {dossier.pieces.map((p) => (
              <li key={p.idTypeDocument}>
                {ETATS[p.etat].icone} <strong>{p.libelle}</strong> · {ETATS[p.etat].libelle}
                {p.finValidite && <span className="muted"> · valable jusqu’au {jour(p.finValidite)}</span>}
              </li>
            ))}
          </ul>
        ) : <div className="small muted">Aucune pièce exigée pour ce client.</div>}
        {dossier.manquants.filter((m) => m.startsWith('Pièce d’identité')).map((m) => (
          <div key={m} className="small neg" style={{ marginTop: 4 }}><AlertTriangle className="icone-inline" /> {m}</div>
        ))}
      </div>

      <Documents typeEntite="CLIENT" idEntite={idClient} typePersonne={typePersonne} titre="Pièces du client" change={change} carte={false} />

      {dossier.documents?.some((d) => d.typeEntite === 'TIERS') && (
        <Documents typeEntite="TIERS" idEntite={dossier.idTiers} typePersonne={typePersonne} titre="Pièces reprises d’Atlantis"
          change={change} carte={false} joindre={false} />
      )}

      {dossier.documents && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="section-titre">Pièces des comptes et des demandes</div>
          {erreur && <div className="banner danger small"><AlertTriangle /> {erreur}</div>}
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Pièce</th><th>Rattachée à</th><th className="tnum">Validité</th><th>Déposée par</th><th /></tr></thead>
              <tbody>
                {autres.map((d) => <LigneDocument key={d.id} d={d} erreur={setErreur} retirer={null} rattachement />)}
                {!autres.length && <tr><td colSpan={5} className="vide-cell muted">Aucune pièce.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="xs muted">Les pièces d’un compte ou d’une demande se déposent et se retirent depuis leur fiche.</div>
        </div>
      )}

      <div>
        <div className="section-titre">Documents à éditer</div>
        {comptes.length ? (
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Compte titre</th><th>Type</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {comptes.map((c) => (
                  <tr key={c.id}>
                    <td className="mono small">{c.numero}{c.intitule && <div className="cell-sub">{c.intitule}</div>}</td>
                    <td className="small">{c.typeCompte ?? c.categorie}</td>
                    <td><span className={badgeStatut(c.statut)}>{c.statut}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <MenuDocumentsCompte compte={c} classe="btn sm" choisir={(modele) => setEdition({ idCompte: c.id, modele })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="small muted">Aucun compte : l’avis d’ouverture et les conventions s’éditent une fois le compte ouvert.</div>}
        <div className="xs muted" style={{ marginTop: 4 }}>Avis d’ouverture, conventions et attestations ; chaque tirage est inscrit à l’historique du compte.</div>
      </div>
      {edition?.modele === 'ATTESTATION_CLOTURE' && <AttestationClotureApercu idCompte={edition.idCompte} fermer={() => setEdition(null)} />}
      {edition && edition.modele !== 'ATTESTATION_CLOTURE' && (
        <DocumentCompteApercu idCompte={edition.idCompte} modele={edition.modele} fermer={() => setEdition(null)} />
      )}

      <div>
        <div className="section-titre">Comptes bancaires</div>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Compte titre</th><th>Banque</th><th>N° de compte</th><th>Statut</th></tr></thead>
            <tbody>
              {dossier.comptesBancaires.map((b) => (
                <tr key={b.id} className={b.actif ? undefined : 'muted'}>
                  <td className="mono small">{b.compte}</td>
                  <td className="small">{b.banque ?? '—'}{b.agence && <div className="cell-sub">{b.agence}</div>}</td>
                  <td className="mono small">{b.numero}{b.iban && <div className="cell-sub">{b.iban}</div>}</td>
                  <td><span className={`badge ${b.actif ? 'b-green' : 'b-grey'}`}>{b.actif ? 'Actif' : 'Inactif'}</span></td>
                </tr>
              ))}
              {!dossier.comptesBancaires.length && <tr><td colSpan={4} className="vide-cell muted">Aucun compte bancaire.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
