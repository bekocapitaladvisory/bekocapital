import { AlertTriangle, Building, History, Landmark, Pencil, Plus, Search, TableProperties } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  changerStatutTitre,
  compteursTitres,
  ficheTitre,
  listerEmetteurs,
  listerTitres,
  messageErreur,
  optionsTitres,
  type Emetteur,
  type FicheTitre,
  type OptionsTitres,
  type Page,
  type StatutTitre,
  type TitreResume,
  type TypeTitre,
  type Vue,
} from '../../api';
import Champs from '../../components/Champs';
import Historique from '../../components/Historique';
import Pagination from '../../components/Pagination';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';
import { DetailEmetteur, FormulaireEmetteur, ListeEmetteurs } from './Emetteurs';
import FormulaireTitre from './FormulaireTitre';
import { BASES_CALCUL, LIBELLES_TYPE, REPARTITIONS, STATUTS, TYPES_DIFFERE, TYPES_MARCHE } from './libelles';
import TableauAmortissement from './TableauAmortissement';

type Onglet = TypeTitre | 'EMT';
const ONGLETS: TypeTitre[] = ['OBL', 'ACT', 'BON', 'OPC', 'DRO', 'DAT'];

/** Sous-onglets des obligations (EXF-292) ; les autres types filtrent sur le statut. */
const SOUS_ONGLETS_OBL = [
  { cle: 'MF', libelle: 'Marché financier', vue: 'ACTIFS' as Vue, typeMarche: 'MARCHE_FINANCIER' },
  { cle: 'MM', libelle: 'Marché monétaire', vue: 'ACTIFS' as Vue, typeMarche: 'MARCHE_MONETAIRE' },
  { cle: 'ECHUS', libelle: 'Échues', vue: 'ECHUS' as Vue },
  { cle: 'INACTIFS', libelle: 'Désactivées', vue: 'INACTIFS' as Vue },
];
const VUES: { vue: Vue; libelle: string }[] = [
  { vue: 'ACTIFS', libelle: 'Actifs' },
  { vue: 'ECHUS', libelle: 'Échus' },
  { vue: 'INACTIFS', libelle: 'Désactivés' },
  { vue: 'TOUS', libelle: 'Tous' },
];

const ouiNon = (b: boolean) => (b ? 'Oui' : 'Non');
const pct = (n: unknown) => (n === null || n === undefined ? null : `${nombre(Number(n), 6)} %`);

export default function Instruments() {
  const { peut } = useSession();
  const creer = peut('REFERENTIEL.TITRES.CREER');
  const modifier = peut('REFERENTIEL.TITRES.MODIFIER');
  const [onglet, setOnglet] = useState<Onglet>('OBL');
  const [sousOnglet, setSousOnglet] = useState('MF');
  const [vue, setVue] = useState<Vue>('ACTIFS');
  const [saisie, setSaisie] = useState('');
  const [recherche, setRecherche] = useState('');
  const [page, setPage] = useState(1);
  const [options, setOptions] = useState<OptionsTitres | null>(null);
  const [compteurs, setCompteurs] = useState<Record<string, number>>({});
  const [titres, setTitres] = useState<Page<TitreResume> | null>(null);
  const [emetteurs, setEmetteurs] = useState<Emetteur[]>([]);
  const [selection, setSelection] = useState<number | null>(null);
  const [fiche, setFiche] = useState<FicheTitre | null>(null);
  const [edition, setEdition] = useState<'nouveau' | 'modifier' | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const requeteFiche = useRef(0);

  const filtre = useMemo(() => {
    if (onglet !== 'OBL') return { vue, typeMarche: undefined };
    const s = SOUS_ONGLETS_OBL.find((x) => x.cle === sousOnglet)!;
    return { vue: s.vue, typeMarche: s.typeMarche };
  }, [onglet, sousOnglet, vue]);

  const rafraichirCompteurs = () =>
    compteursTitres().then((c) => {
      const n: Record<string, number> = {};
      for (const x of c) if (x.statut === 'ACTIF' || x.statut === 'SUSPENDU') n[x.type] = (n[x.type] ?? 0) + x.n;
      setCompteurs(n);
    }, () => undefined);

  useEffect(() => {
    optionsTitres().then(setOptions, (e) => setErreur(messageErreur(e)));
    void rafraichirCompteurs();
  }, []);

  const charger = useCallback(async () => {
    setErreur(null);
    try {
      if (onglet === 'EMT') setEmetteurs(await listerEmetteurs(recherche || undefined));
      else setTitres(await listerTitres({ type: onglet, ...filtre, recherche: recherche || undefined, page }));
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [onglet, filtre, recherche, page]);

  useEffect(() => {
    void charger();
  }, [charger]);

  const changerOnglet = (o: Onglet) => {
    setOnglet(o);
    setPage(1);
    setSelection(null);
    setFiche(null);
  };

  const ouvrir = (id: number) => {
    setSelection(id);
    if (onglet === 'EMT') return;
    const jeton = ++requeteFiche.current;
    ficheTitre(id).then(
      (f) => requeteFiche.current === jeton && setFiche(f),
      (e) => requeteFiche.current === jeton && setErreur(messageErreur(e)),
    );
  };

  const rechercher = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setRecherche(saisie.trim());
  };

  const emetteurChoisi = onglet === 'EMT' ? emetteurs.find((e) => e.id === selection) ?? null : null;
  const ficheVisible = onglet !== 'EMT' && fiche && fiche.id === selection ? fiche : null;

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Instruments financiers</h1>
          <div className="muted">Titres par nature et émetteurs (EXF-292, EXD-020, EXD-021). Chaque modification est historisée.</div>
        </div>
        {creer && (
          <button className="btn primary" onClick={() => setEdition('nouveau')} disabled={!options}>
            <Plus /> {onglet === 'EMT' ? 'Nouvel émetteur' : `Nouveau titre — ${LIBELLES_TYPE[onglet]}`}
          </button>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="card liquid">
        <div className="card-head gradient">
          <div className="tabs inline onglets-defilants">
            {ONGLETS.map((t) => (
              <button key={t} className={`tab ${onglet === t ? 'on' : ''}`} onClick={() => changerOnglet(t)}>
                {LIBELLES_TYPE[t]} <span className="count">{compteurs[t] ?? 0}</span>
              </button>
            ))}
            <button className={`tab ${onglet === 'EMT' ? 'on' : ''}`} onClick={() => changerOnglet('EMT')}>
              <Building /> Émetteurs
            </button>
          </div>
        </div>
        <div className="card-body row-between filtres-instruments">
          {onglet === 'OBL' ? (
            <div className="seg">
              {SOUS_ONGLETS_OBL.map((s) => (
                <button key={s.cle} className={sousOnglet === s.cle ? 'on' : ''} onClick={() => { setSousOnglet(s.cle); setPage(1); }}>{s.libelle}</button>
              ))}
            </div>
          ) : onglet !== 'EMT' ? (
            <div className="seg">
              {VUES.map((v) => (
                <button key={v.vue} className={vue === v.vue ? 'on' : ''} onClick={() => { setVue(v.vue); setPage(1); }}>{v.libelle}</button>
              ))}
            </div>
          ) : <span />}
          <form className="search" onSubmit={rechercher}>
            <Search />
            <input value={saisie} onChange={(e) => { setSaisie(e.target.value); if (!e.target.value.trim() && recherche) { setRecherche(''); setPage(1); } }} placeholder={onglet === 'EMT' ? 'Code, nom, sigle…' : 'Symbole, ISIN, libellé, émetteur…'} />
          </form>
        </div>
      </div>

      <div className="instruments-grille">
        <div className="card">
          {onglet === 'EMT' ? (
            <ListeEmetteurs emetteurs={emetteurs} selection={selection} choisir={ouvrir} />
          ) : (
            <>
              <div className="table-wrap">
                <table className="tbl dense">
                  <thead>
                    <tr>
                      <th>Symbole</th><th>Libellé</th><th>Émetteur</th>
                      {onglet === 'OBL' && <th className="num">Taux brut</th>}
                      <th>Échéance</th><th className="num">Détenteurs</th><th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {titres?.lignes.map((t) => (
                      <tr key={t.id} className={`click ${selection === t.id ? 'selected' : ''}`} onClick={() => ouvrir(t.id)}>
                        <td>
                          <div className="mono small bold">{t.code}</div>
                          <div className="xs faint mono">{t.codeIsin ?? ''}</div>
                        </td>
                        <td className="small">
                          {t.libelle}
                          {t.estCote && <span className="badge b-blue" style={{ marginLeft: 6 }}>Coté</span>}
                        </td>
                        <td className="small">{t.emetteur ?? <span className="faint">—</span>}</td>
                        {onglet === 'OBL' && <td className="num small">{t.tauxBrut === null ? '—' : `${nombre(t.tauxBrut, 4)} %`}</td>}
                        <td className="small">{t.echeance && t.echeance < '2099-01-01' ? jour(t.echeance) : '—'}</td>
                        <td className="num tnum">{t.detenteurs || <span className="faint">0</span>}</td>
                        <td><span className={STATUTS[t.statut]?.badge ?? 'badge'}>{STATUTS[t.statut]?.libelle ?? t.statut}</span></td>
                      </tr>
                    ))}
                    {titres && !titres.lignes.length && (
                      <tr><td colSpan={onglet === 'OBL' ? 7 : 6} className="vide-cell muted">Aucun titre dans cette vue.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {titres && <Pagination page={page} suivante={titres.suivante} changer={setPage} />}
            </>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h3>Détail</h3></div>
          {!selection && <div className="card-body muted">Sélectionnez une ligne.</div>}
          {emetteurChoisi && <DetailEmetteur e={emetteurChoisi} modifier={() => setEdition('modifier')} peutModifier={modifier} />}
          {onglet !== 'EMT' && selection && !ficheVisible && <div className="card-body muted">Chargement…</div>}
          {ficheVisible && options && (
            <DetailTitre
              f={ficheVisible}
              options={options}
              peutModifier={modifier}
              modifier={() => setEdition('modifier')}
              statutChange={(f) => {
                setFiche(f);
                void charger();
                void rafraichirCompteurs();
              }}
            />
          )}
        </div>
      </div>

      {edition && options && onglet !== 'EMT' && (
        <FormulaireTitre
          type={edition === 'modifier' && ficheVisible ? ficheVisible.typeTitre : onglet}
          fiche={edition === 'modifier' ? ficheVisible : null}
          options={options}
          fermer={() => setEdition(null)}
          fait={(f) => {
            setEdition(null);
            setSelection(f.id);
            setFiche(f);
            void charger();
            void rafraichirCompteurs();
          }}
        />
      )}
      {edition && options && onglet === 'EMT' && (
        <FormulaireEmetteur
          emetteur={edition === 'modifier' ? emetteurChoisi : null}
          options={options}
          fermer={() => setEdition(null)}
          fait={async (e) => {
            setEdition(null);
            setSelection(e.id);
            await charger();
            setOptions(await optionsTitres());
          }}
        />
      )}
    </div>
  );
}

function DetailTitre({
  f,
  options,
  peutModifier,
  modifier,
  statutChange,
}: {
  f: FicheTitre;
  options: OptionsTitres;
  peutModifier: boolean;
  modifier: () => void;
  statutChange: (f: FicheTitre) => void;
}) {
  const [historique, setHistorique] = useState(false);
  const [tableau, setTableau] = useState(false);
  const [statut, setStatut] = useState<StatutTitre | ''>('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const libelle = (liste: { code: string; libelle: string }[], code: unknown) =>
    code ? liste.find((x) => x.code === code)?.libelle ?? String(code) : null;
  const o = f.obligation;

  const appliquerStatut = async () => {
    if (!statut) return;
    setErreur(null);
    try {
      statutChange(await changerStatutTitre(f.id, statut, motif));
      setStatut('');
      setMotif('');
    } catch (e) {
      setErreur(messageErreur(e));
    }
  };

  return (
    <div className="card-body stack">
      <div className="row-between">
        <div>
          <div className="mono bold">{f.code}</div>
          <div className="small">{f.libelle}</div>
        </div>
        <span className={STATUTS[f.statut]?.badge ?? 'badge'}>{STATUTS[f.statut]?.libelle ?? f.statut}</span>
      </div>

      <section>
        <h4 className="titre-section"><Landmark /> Identification</h4>
        <Champs
          champs={[
            ['ISIN', f.codeIsin && <span className="mono">{f.codeIsin}</span>],
            ['Code interne', f.codeInterne],
            ['Émetteur', f.emetteur],
            ['Catégorie', libelle(options.categories, f.categorieTitre)],
            ['Marché', f.marche],
            ['Dépositaire', f.depositaire],
            ['Devise', f.codeDevise],
            ['Coté', ouiNon(f.estCote)],
            ['Conservé au DCBR', ouiNon(f.conserveDepositaire)],
            ['Droits de garde facturés', ouiNon(f.estFacture)],
            ['Valeur nominale', f.valeurNominale === null ? null : nombre(f.valeurNominale, 2)],
            ['Cours de souscription', f.coursSouscription === null ? null : nombre(f.coursSouscription, 2)],
            ['Émission', f.dateEmission && jour(f.dateEmission)],
            ['Cotation', f.dateCotation && jour(f.dateCotation)],
            ['Fin', f.dateFin && f.dateFin < '2099-01-01' ? jour(f.dateFin) : null],
          ]}
        />
      </section>

      {o && (
        <section>
          <h4 className="titre-section">Obligation</h4>
          <Champs
            champs={[
              ['Type de marché', o.typeMarche ? TYPES_MARCHE[String(o.typeMarche)] ?? String(o.typeMarche) : null],
              ['Montant émis', o.montantEmis === null ? null : nombre(Number(o.montantEmis), 0)],
              ['Taux brut', pct(o.tauxBrut)],
              ['Taux IRCM', pct(o.tauxIrcm)],
              ['Taux net', pct(o.tauxNet)],
              ['Jouissance', o.dateJouissance && jour(String(o.dateJouissance))],
              ['Échéance', o.dateEcheance && jour(String(o.dateEcheance))],
              ['Échéances / différés', o.nombrePeriodes === null ? null : `${o.nombrePeriodes} / ${o.nombreDifferes ?? 0}`],
              ['Type de différé', o.typeDiffere ? TYPES_DIFFERE[String(o.typeDiffere)] ?? String(o.typeDiffere) : null],
              ['Amortissement', libelle(options.modesAmortissement, o.modeAmortissement)],
              ...(o.modeAmortissement === 'ACS'
                ? [['Répartition', o.repartitionAmortissement ? REPARTITIONS[String(o.repartitionAmortissement)] : null] as [string, string | null]]
                : []),
              ['Périodicité', libelle(options.periodicites, o.periodicite)],
              ['Base des intérêts', o.baseCalculInterets ? BASES_CALCUL[String(o.baseCalculInterets)] ?? String(o.baseCalculInterets) : null],
              ['Base de génération', o.baseGenerationTableau ? String(o.baseGenerationTableau).replace('BASE_', '').replace('_', '/') : null],
            ]}
          />
          <div className="row-between tableau-resume">
            <span className="small muted">
              {f.tableauAmortissement
                ? `Tableau v${f.tableauAmortissement.version} ${f.tableauAmortissement.statut === 'VALIDE' ? 'validé' : 'en brouillon'}, ${f.tableauAmortissement.echeances} échéances`
                : 'Aucun tableau d’amortissement'}
            </span>
            <button type="button" className="btn sm gold" onClick={() => setTableau(true)}><TableProperties /> Tableau d’amortissement</button>
          </div>
        </section>
      )}

      {f.bon && (
        <section>
          <h4 className="titre-section">Bon</h4>
          <Champs
            champs={[
              ['Montant émis', f.bon.montantEmis === null ? null : nombre(Number(f.bon.montantEmis), 0)],
              ['Taux', pct(f.bon.tauxInteret)],
              ['Convention', f.bon.conventionTaux === 'PRECOMPTE' ? 'Précompté' : f.bon.conventionTaux === 'IN_FINE' ? 'In fine' : null],
              ['Durée', f.bon.dureeJours === null ? null : `${f.bon.dureeJours} jours`],
              ['Début', f.bon.dateDebut && jour(String(f.bon.dateDebut))],
              ['Fin', f.bon.dateFin && jour(String(f.bon.dateFin))],
            ]}
          />
        </section>
      )}

      <section>
        <h4 className="titre-section">Portefeuille et cours</h4>
        <Champs
          champs={[
            ['Comptes détenteurs', String(f.detenteurs)],
            ['Quantité totale', f.quantiteTotale === null ? null : nombre(f.quantiteTotale, 6)],
            ['Dernier cours validé', f.dernierCours
              ? `${f.dernierCours.cours ? nombre(f.dernierCours.cours, 2) : `${nombre(f.dernierCours.coursPourcentage, 4)} %`} au ${jour(f.dernierCours.dateSeance)}`
              : null],
          ]}
        />
      </section>

      <div className="xs faint">
        {f.reprisAtlantis ? 'Repris d’Atlantis' : `Créé par ${f.creePar ?? '—'} le ${dateHeure(f.creeLe)}`}
        {f.modifieLe && ` · modifié par ${f.modifiePar ?? '—'} le ${dateHeure(f.modifieLe)}`}
      </div>

      {erreur && <div className="banner danger small"><AlertTriangle /> {erreur}</div>}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        {peutModifier && <button className="btn sm warning" onClick={modifier}><Pencil /> Modifier</button>}
        <button className={`btn sm ${historique ? 'on-toggle' : 'info'}`} onClick={() => setHistorique(!historique)}><History /> Historique</button>
      </div>

      {peutModifier && (
        <div className="stack statut-titre">
          <div className="row">
            <select className="input sm" value={statut} onChange={(e) => setStatut(e.target.value as StatutTitre)}>
              <option value="">Changer le statut…</option>
              {(Object.keys(STATUTS) as StatutTitre[]).filter((s) => s !== f.statut).map((s) => (
                <option key={s} value={s}>{STATUTS[s].libelle}</option>
              ))}
            </select>
            {statut && (
              <button className="btn sm primary" disabled={motif.trim().length < 10} onClick={appliquerStatut}>Appliquer</button>
            )}
          </div>
          {statut && (
            <>
              <textarea className="input" rows={2} placeholder="Motif (10 caractères min.)" value={motif} onChange={(e) => setMotif(e.target.value)} />
              {statut === 'INACTIF' && f.detenteurs > 0 && (
                <div className="banner warn small">{f.detenteurs} compte(s) détiennent ce titre : leurs positions restent, mais le titre ne sera plus proposé aux opérations.</div>
              )}
            </>
          )}
        </div>
      )}

      {historique && <Historique chemin={`/titres/${f.id}/historique`} />}
      {tableau && (
        <TableauAmortissement fiche={f} fermer={() => setTableau(false)} change={() => void ficheTitre(f.id).then(statutChange)} />
      )}
    </div>
  );
}
