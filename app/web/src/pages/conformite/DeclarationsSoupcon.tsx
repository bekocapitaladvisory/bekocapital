import { AlertTriangle, CheckCircle, Eye, Paperclip, Save, Search, Send, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { messageErreur, type Page } from '../../api';
import {
  annulerDeclaration,
  compteursDeclarations,
  EXPOSE_MIN,
  ficheDeclaration,
  listerDeclarations,
  redigerDeclaration,
  telechargerPieceConformite,
  transmettreDeclaration,
  urlFicheDeclaration,
  verserPieceDeclaration,
  type DeclarationSoupcon,
  type FicheDeclaration,
  type StatutDeclaration,
} from '../../api/conformite';
import { taille } from '../../components/Documents';
import Pagination from '../../components/Pagination';
import { useFicheDemandee, useFiltresUrl } from '../../components/useFiltresUrl';
import { aujourdhui, dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

const STATUTS: Record<StatutDeclaration, { libelle: string; badge: string }> = {
  BROUILLON: { libelle: 'Brouillon', badge: 'badge b-amber' },
  TRANSMISE: { libelle: 'Transmise', badge: 'badge b-violet' },
  ANNULEE: { libelle: 'Annulée', badge: 'badge b-grey' },
};

const ONGLETS: { code: '' | StatutDeclaration; libelle: string }[] = [
  { code: 'BROUILLON', libelle: 'Brouillons' },
  { code: 'TRANSMISE', libelle: 'Transmises' },
  { code: 'ANNULEE', libelle: 'Annulées' },
  { code: '', libelle: 'Toutes' },
];

const MOTIF_MIN = 10;

export default function DeclarationsSoupcon() {
  const { peut } = useSession();
  const traiter = peut('CONFORMITE.ALERTES.TRAITER');
  const { lire, page, modifier } = useFiltresUrl();
  const onglet = (lire('onglet') === 'TOUTES' ? '' : (lire('onglet') || 'BROUILLON')) as '' | StatutDeclaration;
  const recherche = lire('q') || undefined;
  const [saisie, setSaisie] = useState(recherche ?? '');
  const [compteurs, setCompteurs] = useState<Record<StatutDeclaration, number> | null>(null);
  const [liste, setListe] = useState<Page<DeclarationSoupcon> | null>(null);
  const [fiche, setFiche] = useState<FicheDeclaration | null>(null);
  const [idActif, setIdActif] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const jeton = useRef(0);

  const chargerCompteurs = () => compteursDeclarations().then(setCompteurs, () => undefined);
  const charger = () => listerDeclarations({ page, statut: onglet || undefined, recherche }).then(setListe, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    chargerCompteurs();
  }, []);
  useEffect(() => {
    charger();
  }, [onglet, recherche, page]);

  const ouvrir = async (id: number) => {
    const t = ++jeton.current;
    setIdActif(id);
    try {
      const f = await ficheDeclaration(id);
      if (t === jeton.current) setFiche(f);
    } catch (e) {
      if (t === jeton.current) setErreur(messageErreur(e));
    }
  };
  useFicheDemandee(ouvrir);

  const agir = async (action: () => Promise<unknown>, message: string) => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      setInfo(message);
      charger();
      chargerCompteurs();
      if (idActif) await ouvrir(idActif);
      return true;
    } catch (e) {
      setErreur(messageErreur(e));
      return false;
    } finally {
      setOccupe(false);
    }
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    modifier({ q: saisie.trim() });
  };

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Déclarations de soupçon</h1>
          <div className="muted">
            Déclarations à l’ANIF ouvertes par la décision « déclarer le soupçon » sur une alerte LAB-FT. La conformité rédige l’exposé des faits,
            relit la fiche, puis la transmet : la fiche définitive est archivée et ne change plus. Ni le client ni le guichet n’en sont informés.
          </div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && <div className="banner ok"><CheckCircle /> {info}</div>}

      <div className="conformite-grille">
        <div className="card">
          <div className="tabs">
            {ONGLETS.map((o) => (
              <button key={o.code || 'TOUTES'} type="button" className={`tab ${onglet === o.code ? 'on' : ''}`}
                onClick={() => modifier({ onglet: o.code || 'TOUTES' })}>
                {o.libelle}
                {compteurs && o.code && compteurs[o.code] > 0 ? <span className="count">{nombre(compteurs[o.code])}</span> : null}
              </button>
            ))}
          </div>
          <form className="card-head filtres-legendes" onSubmit={rechercher}>
            <label className="champ client">
              <span>Recherche</span>
              <div className="search">
                <Search />
                <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim()) modifier({ q: '' }); }}
                  placeholder="Référence, code ou nom du client…" />
              </div>
            </label>
            <button type="submit" className="btn sm"><Search /> Filtrer</button>
          </form>
          <div className="table-wrap">
            <table className="tbl dense">
              <thead>
                <tr><th>Référence</th><th>Client</th><th>Alerte</th><th>Ouverte le</th><th>Transmise le</th><th>Statut</th></tr>
              </thead>
              <tbody>
                {liste?.lignes.map((d) => (
                  <tr key={d.id} className={idActif === d.id ? 'selected' : ''} onClick={() => ouvrir(d.id)}>
                    <td className="mono small nowrap">{d.reference}</td>
                    <td>
                      <div className="mono small">{d.codeClient}</div>
                      <div className="xs muted ellipse-large">{d.nomClient}</div>
                    </td>
                    <td className="small">{d.typeAlerte ?? '—'}</td>
                    <td className="small tnum nowrap">{dateHeure(d.creeLe)}</td>
                    <td className="small tnum nowrap">{jour(d.dateDeclaration)}</td>
                    <td><span className={STATUTS[d.statut].badge}>{STATUTS[d.statut].libelle}</span></td>
                  </tr>
                ))}
                {liste && liste.lignes.length === 0 && (
                  <tr><td colSpan={6} className="vide-cell muted">Aucune déclaration pour ces critères.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {liste && <Pagination page={page} suivante={liste.suivante} changer={(p) => modifier({ page: p })} />}
        </div>

        <div className="fiche-conformite">
          {fiche && fiche.declaration.id === idActif ? (
            <DetailDeclaration
              key={`${fiche.declaration.id}-${fiche.declaration.statut}-${fiche.pieces.length}`}
              fiche={fiche}
              traiter={traiter}
              occupe={occupe}
              agir={agir}
              signaler={setErreur}
            />
          ) : (
            <div className="card">
              <div className="card-body small muted">{idActif ? 'Chargement…' : 'Sélectionnez une déclaration pour l’ouvrir.'}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DetailDeclaration(props: {
  fiche: FicheDeclaration;
  traiter: boolean;
  occupe: boolean;
  agir: (action: () => Promise<unknown>, message: string) => Promise<boolean>;
  signaler: (erreur: string) => void;
}) {
  const { declaration: d, identite: i, operations, autresAlertes, pieces } = props.fiche;
  const [expose, setExpose] = useState(d.expose ?? '');
  const [fenetre, setFenetre] = useState<'apercu' | 'transmettre' | 'annuler' | null>(null);
  const choixFichier = useRef<HTMLInputElement>(null);
  const brouillon = d.statut === 'BROUILLON';
  const modifie = expose.trim() !== (d.expose ?? '').trim();
  const pret = (d.expose ?? '').trim().length >= EXPOSE_MIN && !modifie;

  return (
    <div className="card">
      <div className="card-head row-between">
        <div>
          <h3 className="mono">{d.reference}</h3>
          <div className="xs muted">
            {d.autorite} · ouverte le {dateHeure(d.creeLe)}{d.creePar ? ` par ${d.creePar}` : ''}
            {d.statut === 'TRANSMISE' && ` · transmise le ${jour(d.dateDeclaration)}${d.declarePar ? ` par ${d.declarePar}` : ''}`}
          </div>
        </div>
        <span className={STATUTS[d.statut].badge}>{STATUTS[d.statut].libelle}</span>
      </div>
      <div className="card-body stack">
        <div>
          <div className="small muted">Personne visée</div>
          <Link to={`/clients/${d.idClient}`} className="bold"><span className="mono">{d.codeClient}</span> {d.nomClient}</Link>
          {(i.ppe || i.procheP) && <span className="badge b-violet" style={{ marginLeft: 6 }}>{i.ppe ? 'PPE' : 'Proche de PPE'}</span>}
          <div className="xs muted">
            {[
              d.typePersonne === 'PM' ? i.rccm && `RCCM ${i.rccm}` : i.dateNaissance && `né(e) le ${jour(i.dateNaissance)}${i.lieuNaissance ? ` à ${i.lieuNaissance}` : ''}`,
              i.nationalite,
              i.profession ?? i.fonction,
              i.comptes && `comptes ${i.comptes}`,
            ].filter(Boolean).join(' · ')}
          </div>
        </div>

        {d.idAlerte && (
          <div className="small">
            Alerte <Link to={`/conformite/alertes?fiche=${d.idAlerte}`}>n° {d.idAlerte}</Link>{d.typeAlerte ? ` · ${d.typeAlerte}` : ''}
            {autresAlertes.length > 1 && <span className="muted"> · {nombre(autresAlertes.length - 1)} autre(s) alerte(s) sur ce client</span>}
          </div>
        )}

        {operations.map((o) => (
          <table key={o.numero} className="tbl dense">
            <tbody>
              <tr><td className="muted small">Opération</td><td><span className="mono">{o.numero}</span> · {o.type}</td></tr>
              <tr><td className="muted small">Montant</td><td className="bold">{nombre(o.montant, 2)} {o.devise ?? ''}</td></tr>
              <tr><td className="muted small">Date · compte</td><td>{jour(o.date)} · <span className="mono">{o.compte ?? '—'}</span></td></tr>
              {(o.modeReglement || o.origineFonds) && (
                <tr><td className="muted small">Règlement</td><td className="small">{[o.modeReglement, o.origineFonds && `origine : ${o.origineFonds}`].filter(Boolean).join(' · ')}</td></tr>
              )}
            </tbody>
          </table>
        ))}

        <div>
          <h4 className="small bold">Exposé des faits</h4>
          {brouillon && props.traiter ? (
            <>
              <textarea className="input expose-declaration" value={expose} onChange={(e) => setExpose(e.target.value)} maxLength={20_000}
                placeholder="Faits constatés, montants, dates, justificatifs demandés et obtenus, raisons du soupçon…" />
              <div className="row-between xs">
                <span className={expose.trim().length < EXPOSE_MIN ? 'muted' : undefined}>
                  {nombre(expose.trim().length)} caractère(s) · {EXPOSE_MIN} au moins pour transmettre
                </span>
                <button type="button" className="btn sm" disabled={props.occupe || !modifie || expose.trim().length < MOTIF_MIN}
                  onClick={() => props.agir(() => redigerDeclaration(d.id, expose.trim()), 'Exposé enregistré.')}>
                  <Save /> Enregistrer
                </button>
              </div>
            </>
          ) : (
            <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{d.expose || <span className="muted">—</span>}</div>
          )}
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn sm" onClick={() => setFenetre('apercu')}>
            <Eye /> {d.statut === 'TRANSMISE' ? 'Fiche transmise' : 'Aperçu de la fiche'}
          </button>
          <span className="grow" />
          {brouillon && props.traiter && (
            <>
              <button type="button" className="btn sm" disabled={props.occupe} onClick={() => setFenetre('annuler')}>
                <XCircle /> Annuler
              </button>
              <button type="button" className="btn sm danger" disabled={props.occupe || !pret} onClick={() => setFenetre('transmettre')}
                title={pret ? undefined : modifie ? 'Enregistrez d’abord l’exposé.' : `Rédigez l’exposé (${EXPOSE_MIN} caractères au moins).`}>
                <Send /> Transmettre à l’ANIF…
              </button>
            </>
          )}
        </div>

        <div>
          <div className="row-between">
            <h4 className="small bold">Pièces</h4>
            {props.traiter && d.statut !== 'ANNULEE' && (
              <>
                <input ref={choixFichier} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.csv,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void props.agir(() => verserPieceDeclaration(d.id, f, null), `Pièce « ${f.name} » versée à la déclaration.`);
                  }} />
                <button type="button" className="btn sm" disabled={props.occupe} onClick={() => choixFichier.current?.click()}>
                  <Paperclip /> Joindre une pièce
                </button>
              </>
            )}
          </div>
          {pieces.length === 0 && (
            <div className="small muted">
              Aucune pièce. La fiche transmise y est versée d’office ; joignez-y l’accusé de réception de l’ANIF et ses éventuelles réquisitions.
            </div>
          )}
          <ul className="dossier-alerte">
            {pieces.map((p) => (
              <li key={p.id}>
                <button type="button" className="lien-piece small"
                  onClick={() => telechargerPieceConformite(p.id).catch((e) => props.signaler(messageErreur(e)))}>
                  <Paperclip /> {p.nom}
                </button>
                <div className="xs muted">
                  {taille(p.taille)} · {dateHeure(p.deposeLe)}{p.deposePar ? ` · ${p.deposePar}` : ''}{p.id === d.idDocument ? ' · fiche transmise' : ''}
                  {p.observations ? ` · ${p.observations}` : ''}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {fenetre === 'apercu' && (
        <div className="overlay center">
          <div className="modal" style={{ width: 'min(960px, 94vw)', maxWidth: 'none' }}>
            <div className="modal-head row-between">
              <h3>{d.reference}{d.statut === 'TRANSMISE' ? '' : ' — projet'}</h3>
              <button type="button" className="btn close" onClick={() => setFenetre(null)}>Fermer</button>
            </div>
            <div className="modal-body">
              <iframe className="apercu-declaration" src={urlFicheDeclaration(d.id)} title={`Fiche ${d.reference}`} />
            </div>
          </div>
        </div>
      )}
      {fenetre === 'transmettre' && (
        <Transmission reference={d.reference} occupe={props.occupe} fermer={() => setFenetre(null)}
          transmettre={async (date) => {
            if (await props.agir(() => transmettreDeclaration(d.id, date), `Déclaration ${d.reference} transmise : la fiche définitive est archivée.`)) setFenetre(null);
          }} />
      )}
      {fenetre === 'annuler' && (
        <Annulation reference={d.reference} occupe={props.occupe} fermer={() => setFenetre(null)}
          annuler={async (motif) => {
            if (await props.agir(() => annulerDeclaration(d.id, motif), `Déclaration ${d.reference} annulée : l’alerte repart en analyse chez vous.`)) setFenetre(null);
          }} />
      )}
    </div>
  );
}

function Transmission(props: { reference: string; occupe: boolean; fermer: () => void; transmettre: (date: string) => void }) {
  const [date, setDate] = useState(aujourdhui());
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Transmettre {props.reference} à l’ANIF</h3>
          <div className="muted">
            Indiquez la date à laquelle la déclaration est partie. La fiche définitive est alors produite, archivée avec son empreinte et versée au
            dossier de l’alerte ; ni l’exposé ni la déclaration ne pourront plus être modifiés ou annulés.
          </div>
        </div>
        <div className="modal-body">
          <label className="field">
            <span className="small">Date de transmission</span>
            <input className="input" type="date" value={date} max={aujourdhui()} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Annuler</button>
          <button type="button" className="btn danger" disabled={props.occupe || !date || date > aujourdhui()} onClick={() => props.transmettre(date)}>
            <Send /> Transmettre
          </button>
        </div>
      </div>
    </div>
  );
}

function Annulation(props: { reference: string; occupe: boolean; fermer: () => void; annuler: (motif: string) => void }) {
  const [motif, setMotif] = useState('');
  return (
    <div className="overlay center">
      <div className="modal">
        <div className="modal-head">
          <h3>Annuler le brouillon {props.reference}</h3>
          <div className="muted">L’alerte d’origine est rouverte et repart en analyse chez vous, avec ce motif dans son dossier.</div>
        </div>
        <div className="modal-body">
          <label className="field">
            <span className="small">Motif ({MOTIF_MIN} caractères au moins)</span>
            <textarea className="input" rows={4} value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={4000} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={props.fermer}>Retour</button>
          <button type="button" className="btn primary" disabled={props.occupe || motif.trim().length < MOTIF_MIN} onClick={() => props.annuler(motif.trim())}>
            <XCircle /> Annuler la déclaration
          </button>
        </div>
      </div>
    </div>
  );
}
