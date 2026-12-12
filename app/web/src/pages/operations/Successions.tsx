import { AlertTriangle, CheckCircle, Plus, Scale, Split, Trash2, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ONGLETS_SUCCESSION, annulerSuccession, comptesSuccession, compteursSuccessions, declarerSuccession, enregistrerAyantsDroit, ficheSuccession,
  listerSuccessions, messageErreur, partagerSuccession, rejeterSuccession, tiersSuccession, validerSuccession,
  type FicheSuccession, type OngletSuccession, type Page, type SituationCompte, type Succession, type TiersAyantDroit,
} from '../../api';
import { ChoixRecherche } from '../../components/Choix';
import { ChoixCompte, CompteChoisi } from '../../components/ChoixCompteEspeces';
import Documents from '../../components/Documents';
import Pagination from '../../components/Pagination';
import {
  ActionMotivee, ActionsValidation, Erreur, Etapes, FicheVide, LigneVide, Onglets, Recherche, Statut, enNombre, useFiche, useOnglet,
} from '../../components/Traitement';
import { useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, jour, nombre } from '../../format';
import { useSession } from '../../session';

const LIBELLES: Record<OngletSuccession, string> = {
  EN_ATTENTE: 'En instruction', PARTAGE_EN_ATTENTE: 'Partage à valider', PARTAGE: 'Partagées', ANNULE: 'Annulées',
};

export default function Successions() {
  const { peut, seance } = useSession();
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = useOnglet<OngletSuccession>(ONGLETS_SUCCESSION);
  const recherche = lire('q');
  const [liste, setListe] = useState<Page<Succession> | null>(null);
  const [compteurs, setCompteurs] = useState<Record<OngletSuccession, number> | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [declaration, setDeclaration] = useState(false);
  const [edition, setEdition] = useState(false);
  const seanceOuverte = Boolean(seance?.ouverte);
  const saisir = peut('SUCCESSION.SAISIR');

  const charger = () => {
    listerSuccessions(onglet, recherche || undefined, page).then(setListe, (e) => f.setErreur(messageErreur(e)));
    compteursSuccessions().then(setCompteurs, () => undefined);
  };
  const f = useFiche(ficheSuccession, charger, setInfo);
  useEffect(charger, [onglet, recherche, page]);
  const s = f.fiche?.succession;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Successions</h1>
          <div className="muted">
            Le décès déclaré gèle le compte du défunt (RGM-059, ALR-102). Ayants droit et quotes-parts (100 % au total), pièces légales, puis
            partage des titres au prorata par transfert interne au CMP du défunt (EXF-177, RGM-058), validé par un second intervenant.
          </div>
        </div>
        {saisir && <button type="button" className="btn primary" disabled={!seanceOuverte} onClick={() => setDeclaration(true)}><Plus /> Déclarer un décès</button>}
      </div>
      {!seanceOuverte && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : consultation seule (RGM-015).</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}
      <Erreur message={f.erreur} />

      <div className="especes-grille">
        <div className="card">
          <Onglets onglets={ONGLETS_SUCCESSION} libelles={LIBELLES} actif={onglet} compteurs={compteurs} />
          <Recherche placeholder="N° de succession, compte, nom du défunt…" />
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Succession</th><th>Défunt</th><th>Décès</th><th className="num">Ayants droit</th><th className="num">Pièces</th></tr></thead>
              <tbody>
                {liste?.lignes.map((x) => (
                  <tr key={x.id} className={f.idActif === x.id ? 'selected' : ''} onClick={() => f.ouvrir(x.id)}>
                    <td className="mono nowrap">{x.numero}<div className="xs muted">déclarée le {jour(x.dateDeclaration)}</div></td>
                    <td><div className="ellipse">{x.defunt ?? '—'}</div><div className="xs muted mono">{x.compte}</div></td>
                    <td className="nowrap small">{jour(x.dateDeces)}</td>
                    <td className="num nowrap">{x.ayantsDroit}<div className={`xs ${x.totalQuotesParts === 100 ? 'muted' : ''}`}>{nombre(x.totalQuotesParts, 2)} %</div></td>
                    <td className="num">{x.documents}</td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && <LigneVide colonnes={5} texte="Aucune succession dans cet onglet." />}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        {f.fiche && s ? (
          <div className="card detail-mouvement">
            <div className="mouvement-entete retrait">
              <div className="row-between">
                <span className="type"><Scale /> Succession</span>
                <Statut statut={s.statut} libelles={LIBELLES} />
              </div>
              <div className="montant-principal">{s.defunt ?? '—'}</div>
              <div className="small"><span className="mono">{s.numero}</span> · compte <span className="mono">{s.compte}</span> · {s.statutCompte === 'SUCCESSION' ? 'gelé' : s.statutCompte.toLowerCase()}</div>
            </div>
            <div className="card-body stack">
              <dl className="kv compact">
                <dt>Décès</dt><dd>{jour(s.dateDeces)}</dd>
                <dt>Déclaration</dt><dd>{jour(s.dateDeclaration)} par {s.saisiPar}</dd>
                {s.datePartage && (<><dt>Partage</dt><dd>{jour(s.datePartage)}</dd></>)}
                {s.observation && (<><dt>Observation</dt><dd>{s.observation}</dd></>)}
              </dl>

              <div>
                <div className="section-titre">Titres du défunt</div>
                <div className="table-wrap">
                  <table className="tbl dense">
                    <thead><tr><th>Titre</th><th className="num">Quantité</th><th className="num">Disponible</th><th className="num">CMP</th></tr></thead>
                    <tbody>
                      {f.fiche.positions.map((p) => (
                        <tr key={p.idTitre}>
                          <td className="small"><span className="mono">{p.code}</span> <span className="muted">{p.libelle}</span></td>
                          <td className="num">{nombre(p.quantite)}</td>
                          <td className="num">{nombre(p.disponible)}{p.nantie ? <div className="xs muted">{nombre(p.nantie)} nantis</div> : null}</td>
                          <td className="num">{p.cmp != null ? nombre(p.cmp) : '—'}</td>
                        </tr>
                      ))}
                      {f.fiche.positions.length === 0 && <LigneVide colonnes={4} texte="Aucun titre en compte." />}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="row-between">
                  <div className="section-titre">Ayants droit · {nombre(s.totalQuotesParts, 2)} %</div>
                  {seanceOuverte && saisir && f.fiche.actions.modifier && (
                    <button type="button" className="btn warning" onClick={() => setEdition(true)}><Users /> Modifier</button>
                  )}
                </div>
                <div className="table-wrap">
                  <table className="tbl dense">
                    <thead><tr><th>Ayant droit</th><th className="num">Quote-part</th><th>Compte</th><th>Transfert</th></tr></thead>
                    <tbody>
                      {f.fiche.ayantsDroit.map((a) => (
                        <tr key={a.id}>
                          <td className="small">{a.nom}{a.lienParente ? <div className="xs muted">{a.lienParente}</div> : null}</td>
                          <td className="num">{nombre(a.quotePart, 2)} %</td>
                          <td className="mono small">{a.compteDestination ?? '—'}</td>
                          <td className="mono small">{a.transfert ?? '—'}</td>
                        </tr>
                      ))}
                      {f.fiche.ayantsDroit.length === 0 && <LigneVide colonnes={4} texte="Aucun ayant droit enregistré." />}
                    </tbody>
                  </table>
                </div>
              </div>

              {f.fiche.partage.length > 0 && (
                <div>
                  <div className="section-titre">Partage</div>
                  <div className="table-wrap">
                    <table className="tbl dense">
                      <thead><tr><th>Transfert</th><th>Ayant droit</th><th>Titre</th><th className="num">Quantité</th></tr></thead>
                      <tbody>
                        {f.fiche.partage.map((p, i) => (
                          <tr key={i}>
                            <td className="mono small">{p.transfert}</td>
                            <td className="small">{f.fiche!.ayantsDroit.find((a) => a.id === p.idAyantDroit)?.nom ?? '—'}</td>
                            <td className="mono small">{p.titre}</td>
                            <td className="num">{nombre(p.quantite)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <Documents key={`${s.id}-${s.documents}`} typeEntite="SUCCESSION" idEntite={s.id} titre="Pièces légales (acte de décès, dévolution…)" carte={false}
                change={() => f.ouvrir(s.id)} joindre={saisir && s.statut === 'EN_ATTENTE'} />

              {s.statut === 'EN_ATTENTE' && !f.fiche.actions.partager && (
                <div className="xs muted">
                  Le partage demande des quotes-parts totalisant 100 % ({nombre(s.totalQuotesParts, 2)} %), un compte de destination par ayant droit et
                  au moins une pièce légale ({s.documents}).
                </div>
              )}
              {seanceOuverte && saisir && f.fiche.actions.partager && (
                <button type="button" className="btn primary" disabled={f.occupe}
                  onClick={() => f.agir(() => partagerSuccession(s.id), (r) => `${s.numero} : partage préparé (${(r as { operations: number }).operations} opération(s)), en attente de validation.`)}>
                  <Split /> Préparer le partage
                </button>
              )}
              <Etapes etapes={f.fiche.etapes} />
              <ActionsValidation
                visible={seanceOuverte && s.statut === 'PARTAGE_EN_ATTENTE' && peut('SUCCESSION.VALIDER')}
                validation={f.fiche.validation} occupe={f.occupe} libelleValider="Valider le partage"
                valider={() => f.agir(() => validerSuccession(s.id), (r) => (r as { statut: string }).statut === 'PARTAGE'
                  ? `${s.numero} partagée : titres transférés aux ayants droit.` : `${s.numero} validée à ce niveau.`)}
                rejeter={(m) => f.agir(() => rejeterSuccession(s.id, m), `Partage de ${s.numero} rejeté : la succession revient en instruction.`)}
              />
              <ActionMotivee visible={seanceOuverte && saisir && f.fiche.actions.annuler} occupe={f.occupe} libelle="Annuler la déclaration" icone={<Trash2 />}
                agir={(m) => f.agir(() => annulerSuccession(s.id, m), `${s.numero} annulée : le compte redevient opérationnel.`)} />
            </div>
          </div>
        ) : (
          <FicheVide chargement={f.idActif != null} texte="Sélectionnez une succession pour en voir les ayants droit, les pièces et le partage." />
        )}
      </div>

      {declaration && <FormulaireDeclaration fermer={() => setDeclaration(false)} enregistre={(m, id) => { setDeclaration(false); setInfo(m); charger(); void f.ouvrir(id); }} />}
      {edition && f.fiche && (
        <EditionAyantsDroit fiche={f.fiche} fermer={() => setEdition(false)}
          enregistre={() => { setEdition(false); setInfo('Ayants droit enregistrés.'); charger(); void f.ouvrir(f.fiche!.succession.id); }} />
      )}
    </div>
  );
}

function FormulaireDeclaration(props: { fermer: () => void; enregistre: (m: string, id: number) => void }) {
  const [compte, setCompte] = useState<SituationCompte | null>(null);
  const [dateDeces, setDateDeces] = useState('');
  const [observation, setObservation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await declarerSuccession({ idCompteTitre: compte!.idCompteTitre, dateDeces, observation: observation.trim() || null });
      props.enregistre(`${r.numero} ouverte : le compte ${compte!.numero} est gelé (ALR-102).`, r.id);
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide">
        <div className="modal-head">
          <h3>Déclarer un décès</h3>
          <div className="muted">Le compte du défunt passe au statut Succession : plus aucune opération ordinaire jusqu’au partage ou à l’annulation.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          {compte ? <CompteChoisi compte={compte} changer={() => setCompte(null)} /> : <ChoixCompte choisir={setCompte} chercher={comptesSuccession} autoFocus />}
          <div className="form-grid">
            <div className="field">
              <label>Date du décès *</label>
              <input className="input" type="date" max={aujourdhui()} value={dateDeces} onChange={(e) => setDateDeces(e.target.value)} />
            </div>
            <div className="field span-2">
              <label>Observation</label>
              <input className="input" value={observation} maxLength={2000} onChange={(e) => setObservation(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn danger" disabled={!compte || !dateDeces || envoi} onClick={soumettre}>Déclarer et geler le compte</button>
        </div>
      </div>
    </div>
  );
}

interface LigneAyantDroit {
  cle: number; tiers: TiersAyantDroit | null; lien: string; quotePart: string;
  destination: { id: number; numero: string } | null; choisirCompte: boolean;
}

function EditionAyantsDroit(props: { fiche: FicheSuccession; fermer: () => void; enregistre: () => void }) {
  const s = props.fiche.succession;
  const [lignes, setLignes] = useState<LigneAyantDroit[]>(() => props.fiche.ayantsDroit.map((a) => ({
    cle: a.id, tiers: { id: a.idTiers, nom: a.nom, compte: a.compteDestination, idCompteTitre: a.idCompteTitreDestination }, lien: a.lienParente ?? '',
    quotePart: String(a.quotePart), destination: a.idCompteTitreDestination ? { id: a.idCompteTitreDestination, numero: a.compteDestination ?? '' } : null,
    choisirCompte: false,
  })));
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const total = lignes.reduce((t, l) => t + (enNombre(l.quotePart) || 0), 0);
  const maj = (cle: number, p: Partial<LigneAyantDroit>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...p } : l)));
  const ajouter = () => setLignes((ls) => [...ls, { cle: Math.random(), tiers: null, lien: '', quotePart: '', destination: null, choisirCompte: false }]);
  const pret = lignes.every((l) => l.tiers && enNombre(l.quotePart) > 0) && total <= 100.0001
    && new Set(lignes.map((l) => l.tiers?.id)).size === lignes.length;

  const soumettre = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      await enregistrerAyantsDroit(s.id, lignes.map((l) => ({
        idTiers: l.tiers!.id, lienParente: l.lien.trim() || null, quotePart: enNombre(l.quotePart), idCompteTitreDestination: l.destination?.id ?? null,
      })));
      props.enregistre();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="overlay center">
      <div className="modal wide saisie-lot">
        <div className="modal-head">
          <h3>Ayants droit de {s.defunt ?? s.compte}</h3>
          <div className="muted">Quote-part de chacun (100 % au total avant le partage) et compte titres qui recevra sa part.</div>
        </div>
        <div className="modal-body stack">
          <Erreur message={erreur} />
          {lignes.map((l) => (
            <div key={l.cle} className="form-grid">
              <div className="field span-2">
                <label>Ayant droit *</label>
                <ChoixRecherche chercher={tiersSuccession} valeur={l.tiers} placeholder="Nom du tiers"
                  libelle={(t) => `${t.nom}${t.compte ? ` · ${t.compte}` : ''}`}
                  changer={(t) => maj(l.cle, { tiers: t, destination: t?.idCompteTitre ? { id: t.idCompteTitre, numero: t.compte ?? '' } : l.destination })} />
              </div>
              <div className="field">
                <label>Lien de parenté</label>
                <input className="input" value={l.lien} maxLength={128} onChange={(e) => maj(l.cle, { lien: e.target.value })} />
              </div>
              <div className="field">
                <label>Quote-part (%) *</label>
                <input className="input num" inputMode="decimal" value={l.quotePart} onChange={(e) => maj(l.cle, { quotePart: e.target.value })} />
              </div>
              <div className="field span-2">
                <label>Compte de destination</label>
                {l.choisirCompte ? (
                  <ChoixCompte chercher={comptesSuccession} exclus={[s.idCompteTitre]}
                    choisir={(c) => maj(l.cle, { destination: { id: c.idCompteTitre, numero: c.numero }, choisirCompte: false })} />
                ) : (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="mono">{l.destination?.numero ?? 'Aucun'}</span>
                    <button type="button" className="btn success" onClick={() => maj(l.cle, { choisirCompte: true })}>Choisir</button>
                  </div>
                )}
              </div>
              <div className="field" style={{ alignSelf: 'end' }}>
                <button type="button" className="btn danger" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}><Trash2 /> Retirer</button>
              </div>
            </div>
          ))}
          <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} disabled={lignes.length >= 30} onClick={ajouter}><Plus /> Ajouter un ayant droit</button>
        </div>
        <div className="modal-foot">
          <span className={`grow small ${total > 100.0001 ? '' : 'muted'}`}>Total : {nombre(total, 2)} %{total > 100.0001 ? ' — dépasse 100 %' : ''}</span>
          <button type="button" className="btn close" onClick={props.fermer}>Fermer</button>
          <button type="button" className="btn primary" disabled={!pret || envoi} onClick={soumettre}>Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
