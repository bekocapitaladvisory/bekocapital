import { AlertTriangle, ChevronDown, Coins, Download, Eye, EyeOff, Layers, Lock, PieChart, Search, TrendingUp, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  exporterPortefeuilleSdb,
  lireExtraitTitre,
  lirePortefeuilleSdb,
  messageErreur,
  PERIMETRES_SDB,
  type ExtraitTitre,
  type GroupeSdb,
  type LigneSdb,
  type PerimetreSdb,
  type PortefeuilleSdb as Portefeuille,
  type SourceCours,
} from '../../api';
import { jour, montant, nombre } from '../../format';
import { useSession } from '../../session';

const TONS: Record<GroupeSdb['code'], string> = { ACTIONS: 'actions', OBLIGATIONS: 'obligations', BONS: 'bons', AUTRES: 'autres' };

const SOURCES: Record<SourceCours, { libelle: string; aide: string }> = {
  COURS: { libelle: 'Cours', aide: 'Dernier cours de clôture validé' },
  THEORIQUE: { libelle: 'Théorique', aide: 'Pas de cours plus récent : prix théorique validé du pricing (pied de coupon)' },
  SOUSCRIPTION: { libelle: 'Souscription', aide: 'Titre non coté ou sans cours : prix de souscription' },
  NOMINAL: { libelle: 'Nominal', aide: 'Titre non coté ou sans cours : nominal restant dû' },
};

const pourcent = (p: number) => (p > 0 && p < 0.005 ? '< 0,01 %' : `${nombre(p, 2)} %`);

/** Montant en milliards ou millions pour les tuiles ; la valeur exacte est dans l'infobulle. */
const abrege = (m: number) =>
  Math.abs(m) >= 1e9 ? `${nombre(m / 1e9, 2)} Md` : Math.abs(m) >= 1e6 ? `${nombre(m / 1e6, 1)} M` : nombre(m);

/** Portefeuille SDB (EXF-117) : les titres conservés par la société, en trois panneaux et une ligne de total. */
export default function PortefeuilleSdb() {
  const { peut } = useSession();
  const [parametres, setParametres] = useSearchParams();
  const perimetre = (PERIMETRES_SDB.find((p) => p.code === parametres.get('perimetre'))?.code ?? 'CONSERVATION') as PerimetreSdb;
  const [donnees, setDonnees] = useState<Portefeuille | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [recherche, setRecherche] = useState('');
  const [replies, setReplies] = useState<Set<string>>(new Set());
  const [extrait, setExtrait] = useState<LigneSdb | null>(null);

  useEffect(() => {
    setDonnees(null);
    setErreur(null);
    lirePortefeuilleSdb(perimetre).then(setDonnees, (e) => setErreur(messageErreur(e)));
  }, [perimetre]);

  const filtre = recherche.trim().toLowerCase();
  const groupes = useMemo(
    () =>
      donnees?.groupes.map((g) => ({
        ...g,
        visibles: filtre
          ? g.lignes.filter((l) => [l.code, l.libelle, l.isin ?? ''].some((v) => v.toLowerCase().includes(filtre)))
          : g.lignes,
      })),
    [donnees, filtre],
  );

  const basculer = (code: string) => {
    const s = new Set(replies);
    if (s.has(code)) s.delete(code);
    else s.add(code);
    setReplies(s);
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Portefeuille SDB</h1>
          <div className="muted">
            {donnees
              ? `Au ${jour(donnees.aujourdhui)} : dernier cours validé, intérêts courus jusqu’au règlement du ${jour(donnees.reglement)} pour le marché financier.`
              : 'Titres détenus par la société, tous comptes confondus.'}
          </div>
        </div>
        <div className="row">
          {peut('COMPTE.MOUVEMENTS.EXPORTER') && (
            <button className="btn sm" onClick={() => exporterPortefeuilleSdb(perimetre).catch((e) => setErreur(messageErreur(e)))} disabled={!donnees?.total.lignes}>
              <Download /> CSV
            </button>
          )}
        </div>
      </div>

      <div className="segmente" role="tablist" aria-label="Périmètre">
        {PERIMETRES_SDB.map((p) => (
          <button
            key={p.code}
            role="tab"
            aria-selected={p.code === perimetre}
            className={p.code === perimetre ? 'on' : ''}
            title={p.aide}
            onClick={() => setParametres(p.code === 'CONSERVATION' ? {} : { perimetre: p.code }, { replace: true })}
          >
            {p.libelle}
          </button>
        ))}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      {donnees && (
        <>
          <div className="kpi-strip">
            <div className="kpi-tile">
              <PieChart />
              <div>
                <div className="kpi-val tnum" title={montant(donnees.total.valorisation)}>{abrege(donnees.total.valorisation)} <small>FCFA</small></div>
                <div className="kpi-lbl">Valorisation, intérêts courus compris</div>
              </div>
            </div>
            <div className="kpi-tile">
              <Layers />
              <div>
                <div className="kpi-val tnum" title={montant(donnees.total.montant)}>{abrege(donnees.total.montant)} <small>FCFA</small></div>
                <div className="kpi-lbl">Montant au nominal</div>
              </div>
            </div>
            <div className="kpi-tile">
              <Coins />
              <div>
                <div className="kpi-val tnum" title={montant(donnees.total.interets)}>{abrege(donnees.total.interets)} <small>FCFA</small></div>
                <div className="kpi-lbl">Intérêts courus nets</div>
              </div>
            </div>
            <div className="kpi-tile">
              <TrendingUp />
              <div>
                <div className="kpi-val tnum">{donnees.total.lignes}</div>
                <div className="kpi-lbl">Lignes de titres</div>
              </div>
            </div>
          </div>

          {donnees.total.valorisation > 0 && (
            <div className="card repartition-sdb">
              <div className="repartition-barre" role="img" aria-label="Répartition par portefeuille">
                {donnees.groupes.filter((g) => g.poids > 0).map((g) => (
                  <span key={g.code} className={`ton-${TONS[g.code]}`} style={{ flexGrow: g.poids }} title={`${g.libelle} : ${pourcent(g.poids)}`} />
                ))}
              </div>
              <div className="repartition-legende">
                {donnees.groupes.filter((g) => g.lignes.length).map((g) => (
                  <a key={g.code} href={`#${g.code}`} className="repartition-item">
                    <span className={`pastille ton-${TONS[g.code]}`} />
                    <span>{g.libelle.replace('Portefeuille ', '')}</span>
                    <span className="bold tnum">{pourcent(g.poids)}</span>
                    <span className="muted small tnum">{montant(g.valorisation)}</span>
                  </a>
                ))}
              </div>
            </div>
          )}

          {donnees.echus.length > 0 && (
            <div className="banner warn">
              <AlertTriangle />
              <span>
                {donnees.echus.length} titre{donnees.echus.length > 1 ? 's' : ''} arrivé{donnees.echus.length > 1 ? 's' : ''} à échéance
                encore en position, hors valorisation comme dans Atlantis :{' '}
                {donnees.echus.map((e) => `${e.code} (${nombre(e.quantite)} sur ${e.comptes} compte${e.comptes > 1 ? 's' : ''})`).join(', ')}.
              </span>
            </div>
          )}

          {donnees.total.lignes > 0 && (
            <label className="search filtre-sdb">
              <Search />
              <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Filtrer par code, libellé ou ISIN" />
            </label>
          )}

          {!donnees.total.lignes && (
            <div className="card vide">
              <PieChart />
              <div className="bold">Aucun titre dans ce périmètre</div>
              <div className="muted small">
                {perimetre === 'PROPRE'
                  ? 'Les comptes propres de la société ne détiennent aucun titre à ce jour.'
                  : 'Aucune position ouverte.'}
              </div>
            </div>
          )}

          {donnees.total.lignes > 0 && groupes?.map((g) => {
            if (!g.lignes.length) {
              return (
                <section key={g.code} id={g.code} className={`card panneau-sdb vide-sdb ton-${TONS[g.code]}`}>
                  <div className="panneau-sdb-tete">
                    <span className="pastille" />
                    <h3>{g.libelle}</h3>
                    <span className="muted small">Aucun titre dans ce périmètre.</span>
                  </div>
                </section>
              );
            }
            const ouvert = !replies.has(g.code);
            return (
              <section key={g.code} id={g.code} className={`card panneau-sdb ton-${TONS[g.code]}`}>
                <button className="panneau-sdb-tete" onClick={() => basculer(g.code)} aria-expanded={ouvert}>
                  <ChevronDown className={`chevron ${ouvert ? '' : 'replie'}`} />
                  <span className="pastille" />
                  <h3>{g.libelle}</h3>
                  <span className="count">{g.lignes.length}</span>
                  <span className="grow" />
                  <span className="muted small">Poids</span> <span className="bold tnum">{pourcent(g.poids)}</span>
                  <span className="separateur" />
                  <span className="bold tnum">{montant(g.valorisation)}</span>
                </button>
                {ouvert && (
                  <div className="table-wrap">
                    <table className="tbl dense">
                      <thead>
                        <tr>
                          <th className="num">N°</th>
                          <th>Titre</th>
                          <th className="num">Quantité</th>
                          <th className="num">Nominal</th>
                          <th className="num">Montant</th>
                          <th className="num">Cours</th>
                          {g.interets > 0 && <th className="num">Intérêts courus</th>}
                          <th className="num">Valorisation</th>
                          <th className="num col-poids">Poids</th>
                          <th className="col-actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {g.visibles.map((l) => (
                          <tr key={l.idTitre}>
                            <td className="num faint tnum">{g.lignes.indexOf(l) + 1}</td>
                            <td>
                              <div className="cell-title">{l.code}</div>
                              <div className="cell-sub">{l.libelle}</div>
                            </td>
                            <td className="num tnum">
                              <span className="bold">{nombre(l.quantite)}</span>
                              {l.disponible !== l.quantite && <div className="cell-sub">{nombre(l.disponible)} disponibles</div>}
                              {l.nantie > 0 && <div className="cell-sub"><Lock className="icone-inline" /> {nombre(l.nantie)} nantis</div>}
                              <div className="cell-sub">{l.comptes} compte{l.comptes > 1 ? 's' : ''}</div>
                            </td>
                            <td className="num tnum">
                              {nombre(l.valeurNominale, 2)}
                              {l.nominalOrigine !== null && l.valeurNominale !== l.nominalOrigine && (
                                <div className="cell-sub" title="Nominal d’émission">sur {nombre(l.nominalOrigine, 2)}</div>
                              )}
                            </td>
                            <td className="num tnum">{l.valeurNominale === null ? <span className="faint">—</span> : nombre(l.montant)}</td>
                            <td className="num tnum">
                              {nombre(l.cours, 2)}
                              <div className="cell-sub">
                                <span className={`source-cours ${l.source.toLowerCase()}`} title={SOURCES[l.source].aide}>
                                  {SOURCES[l.source].libelle}
                                </span>
                                {l.dateCours && ` ${jour(l.dateCours)}`}
                              </div>
                            </td>
                            {g.interets > 0 && <td className="num tnum">{l.interets ? nombre(l.interets) : <span className="faint">—</span>}</td>}
                            <td className="num tnum bold">{nombre(l.valorisation)}</td>
                            <td className="num col-poids">
                              <span className="tnum">{pourcent(l.poids)}</span>
                              <span className="jauge"><span style={{ width: `${Math.min(100, (l.poids / Math.max(...g.lignes.map((x) => x.poids))) * 100)}%` }} /></span>
                            </td>
                            <td className="col-actions">
                              <button className="btn sm info" onClick={() => setExtrait(l)}>
                                <Eye /> Extrait
                              </button>
                            </td>
                          </tr>
                        ))}
                        {!g.visibles.length && (
                          <tr><td colSpan={g.interets > 0 ? 10 : 9} className="vide-cell muted">Aucun titre ne correspond au filtre.</td></tr>
                        )}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td />
                          <td className="bold">Total {g.libelle.replace('Portefeuille ', '').toLowerCase()}</td>
                          <td colSpan={2} />
                          <td className="num tnum bold">{nombre(g.montant)}</td>
                          <td />
                          {g.interets > 0 && <td className="num tnum bold">{nombre(g.interets)}</td>}
                          <td className="num tnum bold">{nombre(g.valorisation)}</td>
                          <td className="num tnum bold">{pourcent(g.poids)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </section>
            );
          })}

          {donnees.total.lignes > 0 && (
            <div className="card total-sdb">
              <span className="bold">TOTAL</span>
              <span className="grow" />
              <span className="muted small">Montant</span> <span className="tnum bold">{montant(donnees.total.montant)}</span>
              <span className="separateur" />
              <span className="muted small">Intérêts courus</span> <span className="tnum bold">{montant(donnees.total.interets)}</span>
              <span className="separateur" />
              <span className="muted small">Valorisation</span> <span className="tnum total-valeur">{montant(donnees.total.valorisation)}</span>
              <span className="separateur" />
              <span className="tnum bold">100 %</span>
            </div>
          )}
        </>
      )}

      {!donnees && !erreur && <div className="card vide"><div className="muted">Calcul du portefeuille…</div></div>}

      {extrait && <TiroirExtrait ligne={extrait} perimetre={perimetre} fermer={() => setExtrait(null)} />}
    </div>
  );
}

function TiroirExtrait({ ligne, perimetre, fermer }: { ligne: LigneSdb; perimetre: PerimetreSdb; fermer: () => void }) {
  const [extrait, setExtrait] = useState<ExtraitTitre | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    lireExtraitTitre(ligne.idTitre, perimetre).then(setExtrait, (e) => setErreur(messageErreur(e)));
  }, [ligne.idTitre, perimetre]);

  useEffect(() => {
    const echap = (e: KeyboardEvent) => e.key === 'Escape' && fermer();
    window.addEventListener('keydown', echap);
    return () => window.removeEventListener('keydown', echap);
  }, [fermer]);

  return (
    <div className="overlay" onClick={fermer}>
      <aside className="drawer drawer-large" onClick={(e) => e.stopPropagation()} aria-label={`Extrait du titre ${ligne.code}`}>
        <div className="drawer-head row">
          <div>
            <div className="small muted">Extrait du titre</div>
            <h3>{ligne.code}</h3>
            <div className="small muted">{ligne.libelle}{ligne.isin && ` · ${ligne.isin}`}</div>
          </div>
          <span className="grow" />
          <button className="btn sm danger icone" onClick={fermer} aria-label="Fermer"><X /></button>
        </div>
        <div className="drawer-body">
          <div className="extrait-chiffres">
            <div><span className="muted small">Quantité</span><span className="bold tnum">{nombre(ligne.quantite)}</span></div>
            <div><span className="muted small">Cours</span><span className="bold tnum">{nombre(ligne.cours, 2)}</span></div>
            <div><span className="muted small">Valorisation</span><span className="bold tnum">{montant(ligne.valorisation)}</span></div>
            <div><span className="muted small">Poids</span><span className="bold tnum">{pourcent(ligne.poids)}</span></div>
          </div>
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          {!extrait && !erreur && <div className="muted">Chargement…</div>}
          {extrait && (
            <>
              <section className="stack" style={{ gap: 8 }}>
                <h4>Détenteurs <span className="count">{extrait.detenteurs.length}</span></h4>
                {extrait.masques.comptes > 0 && (
                  <div className="banner info">
                    <EyeOff /> {extrait.masques.comptes} compte{extrait.masques.comptes > 1 ? 's' : ''} hors de votre périmètre détien
                    {extrait.masques.comptes > 1 ? 'nent' : 't'} {nombre(extrait.masques.quantite)} titres.
                  </div>
                )}
                <div className="table-wrap">
                  <table className="tbl dense">
                    <thead>
                      <tr><th>Compte</th><th>Titulaire</th><th className="num">Quantité</th><th className="num">Part</th></tr>
                    </thead>
                    <tbody>
                      {extrait.detenteurs.map((d) => (
                        <tr key={d.idCompte}>
                          <td>
                            <Link to={`/comptes/${d.idCompte}`} className="mono">{d.numero}</Link>
                            <div className="cell-sub">{d.categorie}</div>
                          </td>
                          <td className="small">{d.client ?? d.intitule ?? '—'}</td>
                          <td className="num tnum">
                            <span className="bold">{nombre(d.quantite)}</span>
                            {d.nantie > 0 && <div className="cell-sub"><Lock className="icone-inline" /> {nombre(d.nantie)}</div>}
                          </td>
                          <td className="num tnum small">{pourcent((d.quantite / ligne.quantite) * 100)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="stack" style={{ gap: 8 }}>
                <h4>Derniers mouvements</h4>
                {!extrait.mouvements.length ? (
                  <div className="muted small">Aucun mouvement.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="tbl dense">
                      <thead>
                        <tr><th>Date valeur</th><th>Opération</th><th>Compte</th><th className="num">Quantité</th></tr>
                      </thead>
                      <tbody>
                        {extrait.mouvements.map((m) => (
                          <tr key={m.id}>
                            <td className="tnum small">{jour(m.dateValeur)}</td>
                            <td className="small">
                              {m.typeOperation}
                              <div className="cell-sub mono">{m.operation}</div>
                            </td>
                            <td><Link to={`/comptes/${m.idCompte}`} className="mono small">{m.compte}</Link></td>
                            <td className={`num tnum bold ${m.sens === 'CREDIT' ? 'pos' : 'neg'}`}>
                              {m.sens === 'CREDIT' ? '+' : '−'}{nombre(m.quantite)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {extrait.mouvements.length === 50 && <div className="muted xs">Les 50 derniers ; l’historique complet est sur la fiche de chaque compte.</div>}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
