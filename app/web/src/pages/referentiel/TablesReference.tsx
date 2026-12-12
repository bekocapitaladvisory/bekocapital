import { AlertTriangle, Database, Pencil, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  catalogueReferences,
  creerReference,
  listerReferences,
  messageErreur as message,
  modifierReference,
  type CatalogueReferences,
  type ChampReference,
  type LigneReference,
  type TableReference,
} from '../../api';
import { useSession } from '../../session';

const sansAccents = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const PERSONNE: Record<string, string> = { PP: 'Physique', PM: 'Morale' };

export default function TablesReference() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.PARAMETRES.GERER');
  const [parametres, setParametres] = useSearchParams();
  const [catalogue, setCatalogue] = useState<CatalogueReferences | null>(null);
  const [lignes, setLignes] = useState<LigneReference[] | null>(null);
  const [recherche, setRecherche] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [edition, setEdition] = useState<LigneReference | 'nouvelle' | null>(null);

  const choisie = parametres.get('table') ?? catalogue?.tables[0]?.code ?? null;
  const table = catalogue?.tables.find((t) => t.code === choisie) ?? null;

  const libelles = useMemo(() => {
    const m = { pays: new Map<number, string>(), localite: new Map<number, string>() };
    for (const p of catalogue?.options.pays ?? []) m.pays.set(p.id, p.libelle);
    for (const l of catalogue?.options.localites ?? []) m.localite.set(l.id, l.libelle);
    return m;
  }, [catalogue]);

  const afficher = useCallback(
    (c: ChampReference, v: unknown): string => {
      if (v == null || v === '') return '—';
      switch (c.type) {
        case 'booleen':
          return v ? 'Oui' : '—';
        case 'personne':
          return PERSONNE[v as string] ?? String(v);
        case 'choix':
          return c.choix?.find((x) => x.valeur === v)?.libelle ?? String(v);
        case 'pays':
          return libelles.pays.get(v as number) ?? '—';
        case 'localite':
          return libelles.localite.get(v as number) ?? '—';
        case 'entier':
          return (v as number).toLocaleString('fr-FR');
        default:
          return String(v);
      }
    },
    [libelles],
  );

  const chargerLignes = useCallback(async () => {
    if (!choisie) return;
    setLignes(null);
    try {
      setLignes(await listerReferences(choisie));
    } catch (e) {
      setErreur(message(e));
    }
  }, [choisie]);

  useEffect(() => {
    catalogueReferences().then(setCatalogue, (e) => setErreur(message(e)));
  }, []);
  useEffect(() => {
    void chargerLignes();
  }, [chargerLignes]);

  const groupes = useMemo(() => {
    const m = new Map<string, TableReference[]>();
    for (const t of catalogue?.tables ?? []) m.set(t.groupe, [...(m.get(t.groupe) ?? []), t]);
    return [...m.entries()];
  }, [catalogue]);

  const visibles = useMemo(() => {
    const f = sansAccents(recherche.trim());
    if (!f || !table || !lignes) return lignes;
    return lignes.filter((l) => sansAccents(table.champs.map((c) => afficher(c, l[c.cle])).join(' ')).includes(f));
  }, [lignes, recherche, table, afficher]);

  const colonnes = table?.champs.filter((c) => c.cle !== 'actif') ?? [];

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Tables de référence</h1>
          <div className="muted">
            Référentiels à attributs des paramètres généraux (EXF-293, EXF-294) : classement des clients et des comptes, documents
            KYC, géographie, devises et plages de numéros. Un code ne change pas après création ; aucune ligne ne se supprime.
          </div>
        </div>
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      <div className="parametres-grille">
        <aside className="card navigateur-listes">
          <div className="navigateur-corps" style={{ paddingTop: 10 }}>
            {groupes.map(([groupe, liste]) => (
              <div key={groupe} className="navigateur-theme">
                <div className="navigateur-titre">{groupe}</div>
                {liste.map((t) => (
                  <button
                    key={t.code}
                    className={`navigateur-lien ${t.code === choisie ? 'on' : ''}`}
                    onClick={() => {
                      setRecherche('');
                      setParametres({ table: t.code }, { replace: true });
                    }}
                  >
                    <span className="navigateur-libelle">{t.libelle}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>

        <section className="card">
          {table && (
            <div className="card-head gradient">
              <div>
                <h3>{table.libelle}</h3>
                <div className="small muted">{table.description}</div>
              </div>
              <div className="row">
                <div className="search">
                  <Search />
                  <input placeholder="Filtrer" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
                </div>
                {gerer && (
                  <button className="btn primary sm" onClick={() => setEdition('nouvelle')}>
                    <Plus /> Ajouter
                  </button>
                )}
              </div>
            </div>
          )}
          {visibles && !visibles.length ? (
            <div className="vide">
              <Database />
              <div className="bold">{recherche ? 'Aucune ligne ne correspond' : 'Table vide'}</div>
              {!recherche && gerer && <div className="muted small">Ajoutez la première ligne.</div>}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    {colonnes.map((c) => (
                      <th key={c.cle} className={c.type === 'entier' ? 'num' : ''}>{c.libelle}</th>
                    ))}
                    {table?.libelleUsages && <th className="num">{table.libelleUsages}</th>}
                    {table?.avecActif && <th>État</th>}
                    {gerer && <th className="col-actions" />}
                  </tr>
                </thead>
                <tbody>
                  {!visibles && <tr><td colSpan={20} className="vide-cell">Chargement…</td></tr>}
                  {table && visibles?.map((l) => (
                    <tr key={l.id} className={l.actif === false ? 'inactif' : ''}>
                      {colonnes.map((c, i) => (
                        <td
                          key={c.cle}
                          className={[c.type === 'entier' && 'num tnum', c.unique && 'mono bold', c.cle === 'libelle' && 'cell-title']
                            .filter(Boolean).join(' ')}
                        >
                          {afficher(c, l[c.cle])}
                        </td>
                      ))}
                      {table.libelleUsages && <td className="num tnum muted">{l.usages ?? 0}</td>}
                      {table.avecActif && (
                        <td>{l.actif ? <span className="badge b-green"><span className="dot" />Actif</span> : <span className="badge b-grey"><span className="dot" />Inactif</span>}</td>
                      )}
                      {gerer && (
                        <td className="col-actions">
                          <button className="btn sm warning" onClick={() => setEdition(l)}>
                            <Pencil /> Modifier
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {edition && table && catalogue && (
        <EditionLigne
          table={table}
          ligne={edition === 'nouvelle' ? null : edition}
          options={catalogue.options}
          fermer={() => setEdition(null)}
          fait={async () => {
            setEdition(null);
            await chargerLignes();
          }}
        />
      )}
    </div>
  );
}

function EditionLigne({
  table,
  ligne,
  options,
  fermer,
  fait,
}: {
  table: TableReference;
  ligne: LigneReference | null;
  options: CatalogueReferences['options'];
  fermer: () => void;
  fait: () => void;
}) {
  const initial = Object.fromEntries(
    table.champs.map((c) => {
      const v = ligne?.[c.cle];
      if (c.type === 'booleen') return [c.cle, ligne ? Boolean(v) : c.cle === 'actif'];
      if (c.type === 'choix' && v == null) return [c.cle, c.choix?.[0]?.valeur ?? ''];
      return [c.cle, v == null ? '' : String(v)];
    }),
  ) as Record<string, string | boolean>;
  const [valeurs, setValeurs] = useState(initial);
  const [erreur, setErreur] = useState<string | null>(null);
  const saisis = table.champs.filter((c) => !c.lecture);
  const textes = saisis.filter((c) => c.type !== 'booleen' && !(c.cle === 'actif' && !ligne));
  const bascules = saisis.filter((c) => c.type === 'booleen' && !(c.cle === 'actif' && !ligne));
  const titre = ligne ? String(ligne.code ?? ligne.libelle ?? '') : '';

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps: Record<string, unknown> = {};
    for (const c of saisis) {
      if (ligne && c.fige) continue;
      const v = valeurs[c.cle];
      if (c.type === 'booleen') corps[c.cle] = v === true;
      else if (c.type === 'entier' || c.type === 'pays' || c.type === 'localite') corps[c.cle] = v === '' ? null : Number(v);
      else corps[c.cle] = v === '' ? null : v;
    }
    try {
      if (ligne) await modifierReference(table.code, ligne.id, corps);
      else await creerReference(table.code, corps);
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  const maj = (cle: string, v: string | boolean) => setValeurs({ ...valeurs, [cle]: v });

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{ligne ? `Modifier « ${titre} »` : `Ajouter — ${table.libelle}`}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            {textes.map((c) => (
              <div key={c.cle} className="field" style={c.cle === 'libelle' ? { gridColumn: '1 / -1' } : undefined}>
                <label>
                  {c.libelle}
                  {c.requis && ' *'}
                </label>
                <ChampSaisie champ={c} valeur={String(valeurs[c.cle] ?? '')} options={options} desactive={!!ligne && !!c.fige} maj={(v) => maj(c.cle, v)} />
                {c.aide && <span className="hint small muted">{c.aide}</span>}
              </div>
            ))}
          </div>
          {bascules.map((c) => (
            <label key={c.cle} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="bold">{c.libelle}</span>
              <button type="button" className={`switch ${valeurs[c.cle] ? 'on' : ''}`} onClick={() => maj(c.cle, !valeurs[c.cle])} aria-pressed={valeurs[c.cle] === true} />
            </label>
          ))}
          {table.champs.filter((c) => c.lecture && ligne).map((c) => (
            <div key={c.cle} className="small muted">
              {c.libelle} : <span className="bold">{c.type === 'booleen' ? (ligne![c.cle] ? 'Oui' : 'Non') : String(ligne![c.cle] ?? '—')}</span>
            </div>
          ))}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{ligne ? 'Enregistrer' : <><Plus /> Ajouter</>}</button>
        </div>
      </form>
    </div>
  );
}

function ChampSaisie({
  champ: c,
  valeur,
  options,
  desactive,
  maj,
}: {
  champ: ChampReference;
  valeur: string;
  options: CatalogueReferences['options'];
  desactive: boolean;
  maj: (v: string) => void;
}) {
  if (c.type === 'personne') {
    return (
      <select className="select" value={valeur} onChange={(e) => maj(e.target.value)}>
        <option value="">Toutes</option>
        <option value="PP">Personne physique</option>
        <option value="PM">Personne morale</option>
      </select>
    );
  }
  if (c.type === 'choix') {
    return (
      <select className="select" value={valeur} onChange={(e) => maj(e.target.value)} required={c.requis}>
        {c.choix?.map((x) => <option key={x.valeur} value={x.valeur}>{x.libelle}</option>)}
      </select>
    );
  }
  if (c.type === 'pays' || c.type === 'localite') {
    const liste = c.type === 'pays' ? options.pays : options.localites;
    return (
      <select className="select" value={valeur} onChange={(e) => maj(e.target.value)}>
        <option value="">—</option>
        {liste.map((x) => <option key={x.id} value={x.id}>{x.libelle}</option>)}
      </select>
    );
  }
  return (
    <input
      className={`input ${c.majuscules ? 'mono' : ''} ${c.type === 'entier' ? 'tnum' : ''}`}
      type={c.type === 'entier' ? 'number' : 'text'}
      min={c.type === 'entier' ? c.min : undefined}
      max={c.type === 'entier' ? c.max : undefined}
      maxLength={c.type === 'texte' ? c.max : undefined}
      pattern={c.motif && !c.majuscules ? c.motif.replace(/^\^|\$$/g, '') : undefined}
      required={c.requis}
      disabled={desactive}
      value={valeur}
      onChange={(e) => maj(c.majuscules ? e.target.value.toUpperCase() : e.target.value)}
      title={desactive ? 'Enregistré sur les fiches : ne se modifie pas.' : undefined}
    />
  );
}
