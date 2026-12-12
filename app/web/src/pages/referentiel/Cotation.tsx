import { AlertTriangle, CheckCircle, CheckSquare, ClipboardEdit, Copy, FileUp, History, LineChart, RotateCcw, Save, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  annulerValidationCours,
  appel,
  formatImportCours,
  importerCours,
  listerCours,
  lotsCours,
  messageErreur,
  saisirCours,
  validerCours,
  type CategorieCours,
  type Cotation as DonneesCotation,
  type LigneCours,
  type SaisieCours,
  type Seance,
} from '../../api';
import { DialogueImport, FenetreLots } from '../../components/ImportFichier';
import { dateHeure, jour, nombre } from '../../format';
import { useSession } from '../../session';

type Onglet = 'saisie' | 'validation';
type Champ = 'coursOuverture' | 'coursCloture' | 'coursCloturePourcentage' | 'coursHaut' | 'coursBas';
type Brouillon = Record<Champ, string>;

const CHAMPS: Champ[] = ['coursOuverture', 'coursCloture', 'coursCloturePourcentage', 'coursHaut', 'coursBas'];
/** Écart au cours précédent au-delà duquel la ligne est signalée au valideur. */
const ECART_SIGNALE = 10;

const versTexte = (n: number | null) => (n === null || n === 0 ? '' : String(n).replace('.', ','));
const versNombre = (t: string) => {
  const s = t.replace(/\s/g, '').replace(',', '.');
  return s === '' ? null : Number(s);
};
const brouillonDe = (l: LigneCours): Brouillon =>
  Object.fromEntries(CHAMPS.map((c) => [c, versTexte(l[c])])) as Brouillon;
const renseigne = (l: LigneCours) => (l.coursCloture ?? 0) > 0 || (l.coursCloturePourcentage ?? 0) > 0;
const ecart = (l: LigneCours) =>
  l.coursPrecedent && l.coursCloture && l.coursCloture > 0 ? ((l.coursCloture - l.coursPrecedent) / l.coursPrecedent) * 100 : null;

function Etat({ l }: { l: LigneCours }) {
  if (!renseigne(l)) return <span className="badge b-amber">À saisir</span>;
  if (l.valide) return <span className="badge b-green" title={l.validePar ? `Validé par ${l.validePar}` : undefined}>Validé</span>;
  return <span className="badge b-blue">Saisi</span>;
}

function Progression({ icone: Icone, libelle, fait, total }: { icone: LucideIcon; libelle: string; fait: number; total: number }) {
  const part = total ? Math.round((fait / total) * 100) : 0;
  return (
    <div className={`kpi-tile ${total && fait >= total ? 'complet' : ''}`}>
      <Icone />
      <div>
        <div className="row-between">
          <div className="kpi-val">{fait} <small>/ {total}</small></div>
          <span className="small bold muted">{part} %</span>
        </div>
        <div className="kpi-lbl">{libelle}</div>
        <div className="kpi-barre"><span style={{ width: `${part}%` }} /></div>
      </div>
    </div>
  );
}

export default function Cotation() {
  const { peut, moi, seance: courante } = useSession();
  const saisir = peut('REFERENTIEL.COURS.SAISIR');
  const valider = peut('REFERENTIEL.COURS.VALIDER');
  const [seances, setSeances] = useState<Seance[]>([]);
  const [idSeance, setIdSeance] = useState<number | null>(null);
  const [onglet, setOnglet] = useState<Onglet>(saisir || !valider ? 'saisie' : 'validation');
  const [categorie, setCategorie] = useState<CategorieCours>('ACTION');
  const [tous, setTous] = useState(false);
  const [donnees, setDonnees] = useState<DonneesCotation | null>(null);
  const [brouillons, setBrouillons] = useState<Record<number, Brouillon>>({});
  const [coches, setCoches] = useState<Set<number>>(new Set());
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [fenetre, setFenetre] = useState<'import' | 'lots' | null>(null);

  useEffect(() => {
    appel<Seance[]>('/seances').then(
      (s) => {
        setSeances(s);
        setIdSeance((id) => id ?? (s.find((x) => x.statut === 'OUVERTE') ?? s[0])?.id ?? null);
      },
      (e) => setErreur(messageErreur(e)),
    );
  }, [courante?.ouverte?.id]);

  const charger = useCallback(async () => {
    if (!idSeance) return;
    try {
      const d = await listerCours(idSeance, categorie, tous);
      setDonnees(d);
      setBrouillons(Object.fromEntries(d.lignes.map((l) => [l.idTitre, brouillonDe(l)])));
      setCoches(new Set());
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }, [idSeance, categorie, tous]);

  useEffect(() => {
    setErreur(null);
    void charger();
  }, [charger]);

  const ouverte = donnees?.seance.statut === 'OUVERTE';
  const obligations = categorie === 'OBLIGATION';
  const lignes = donnees?.lignes ?? [];

  const modifiees = useMemo(
    () =>
      lignes.filter((l) => {
        const b = brouillons[l.idTitre];
        return b && CHAMPS.some((c) => b[c] !== versTexte(l[c]));
      }),
    [lignes, brouillons],
  );

  const changer = (idTitre: number, champ: Champ, valeur: string) =>
    setBrouillons((b) => ({ ...b, [idTitre]: { ...b[idTitre]!, [champ]: valeur } }));

  const reprendrePrecedents = () =>
    setBrouillons((b) => {
      const suite = { ...b };
      for (const l of lignes) {
        const actuel = suite[l.idTitre]!;
        if (actuel.coursCloture || actuel.coursCloturePourcentage) continue;
        if (!l.coursPrecedent && !l.coursPrecedentPourcentage) continue;
        suite[l.idTitre] = {
          ...actuel,
          coursCloture: versTexte(l.coursPrecedent),
          coursCloturePourcentage: obligations ? versTexte(l.coursPrecedentPourcentage) : actuel.coursCloturePourcentage,
        };
      }
      return suite;
    });

  const enregistrer = async () => {
    if (!idSeance || !modifiees.length) return;
    const saisies: SaisieCours[] = [];
    for (const l of modifiees) {
      const b = brouillons[l.idTitre]!;
      const valeurs = Object.fromEntries(CHAMPS.map((c) => [c, versNombre(b[c])])) as Record<Champ, number | null>;
      const invalide = CHAMPS.find((c) => valeurs[c] !== null && !Number.isFinite(valeurs[c]));
      if (invalide) {
        setErreur(`${l.code} : valeur non numérique.`);
        return;
      }
      saisies.push({ idTitre: l.idTitre, ...valeurs });
    }
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await saisirCours(idSeance, saisies);
      setInfo(
        `${r.crees + r.modifies} cours enregistré(s)` + (r.devalides ? ` ; ${r.devalides} validation(s) retirée(s) par la modification.` : '.'),
      );
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const aValider = lignes.filter((l) => l.idCours && renseigne(l));
  const cochables = aValider.filter((l) => !l.valide && l.saisiPar !== moi?.login);
  const cochesNonValides = aValider.filter((l) => coches.has(l.idCours!) && !l.valide);
  const cochesValides = aValider.filter((l) => coches.has(l.idCours!) && l.valide);

  const basculer = (id: number) =>
    setCoches((c) => {
      const suite = new Set(c);
      if (suite.has(id)) suite.delete(id);
      else suite.add(id);
      return suite;
    });

  const validerSelection = async () => {
    if (!idSeance || !cochesNonValides.length) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await validerCours(idSeance, cochesNonValides.map((l) => l.idCours!));
      setInfo(`${r.valides} cours validé(s).`);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const annulerSelection = async () => {
    if (!idSeance || !cochesValides.length) return;
    const motif = prompt('Motif de l’annulation de validation (10 caractères min.) :')?.trim();
    if (!motif) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await annulerValidationCours(idSeance, cochesValides.map((l) => l.idCours!), motif);
      setInfo(`${r.annules} validation(s) annulée(s).`);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnvoi(false);
    }
  };

  const champ = (l: LigneCours, c: Champ) => (
    <td className="num">
      <input
        className="input sm num cours-input"
        inputMode="decimal"
        value={brouillons[l.idTitre]?.[c] ?? ''}
        onChange={(e) => changer(l.idTitre, c, e.target.value)}
        disabled={!ouverte || !saisir || envoi}
      />
    </td>
  );

  return (
    <div className="stack">
      <div className="page-head row-between">
        <div className="page-hero">
          <h1>Cotation</h1>
          <div className="muted">Saisie puis validation des cours du jour, par séance (EXF-210, EXF-211, RGM-071).</div>
        </div>
        {saisir && (
          <div className="row">
            <button type="button" className="btn info" onClick={() => setFenetre('lots')}><History /> Lots importés</button>
            <button type="button" className="btn violet" disabled={!courante?.ouverte} onClick={() => setFenetre('import')}><FileUp /> Importer les cours</button>
          </div>
        )}
        <label className="field">
          <span className="small">Séance</span>
          <select className="input" value={idSeance ?? ''} onChange={(e) => setIdSeance(Number(e.target.value))}>
            {seances.map((s) => (
              <option key={s.id} value={s.id}>
                {jour(s.dateSeance)} · {s.statut === 'OUVERTE' ? 'ouverte' : 'clôturée'}
              </option>
            ))}
          </select>
        </label>
      </div>

      {donnees && !ouverte && (
        <div className="banner warn"><AlertTriangle /> Séance du {jour(donnees.seance.dateSeance)} clôturée : ses cours sont en lecture seule.</div>
      )}
      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {info && !erreur && <div className="banner info"><CheckCircle /> {info}</div>}

      {donnees && (
        <div className="kpi-strip">
          <div className="kpi-tile">
            <LineChart />
            <div>
              <div className="kpi-val">{donnees.attendus}</div>
              <div className="kpi-lbl">Titres cotés actifs</div>
              <div className="xs muted" style={{ marginTop: 6 }}>Requis pour la clôture</div>
            </div>
          </div>
          <Progression icone={ClipboardEdit} libelle="Cours saisis" fait={donnees.saisis} total={donnees.attendus} />
          <Progression icone={CheckSquare} libelle="Cours validés" fait={donnees.valides} total={donnees.attendus} />
        </div>
      )}

      <div className="card liquid">
        <div className="card-head gradient row-between filtres-liste">
          <div className="tabs inline">
            <button className={`tab ${onglet === 'saisie' ? 'on' : ''}`} onClick={() => setOnglet('saisie')}>
              <ClipboardEdit /> Saisie des cours
            </button>
            <button className={`tab ${onglet === 'validation' ? 'on' : ''}`} onClick={() => setOnglet('validation')}>
              <CheckSquare /> Validation des cours
            </button>
          </div>
          <div className="row">
            <select className="input sm" value={categorie} onChange={(e) => setCategorie(e.target.value as CategorieCours)}>
              <option value="ACTION">Actions et droits</option>
              <option value="OBLIGATION">Obligations et bons</option>
            </select>
            <label className="row small" style={{ color: 'inherit' }}>
              <input type="checkbox" checked={tous} onChange={(e) => setTous(e.target.checked)} /> Inclure les non cotés
            </label>
          </div>
        </div>

        {onglet === 'saisie' && (
          <>
            {ouverte && saisir && (
              <div className="card-body row-between">
                <span className="small muted">
                  {modifiees.length ? `${modifiees.length} ligne(s) modifiée(s), non enregistrée(s).` : 'Seules les lignes modifiées sont enregistrées.'}
                </span>
                <div className="row">
                  <button className="btn violet sm" onClick={reprendrePrecedents} disabled={envoi}>
                    <Copy /> Reprendre le cours précédent (lignes vides)
                  </button>
                  <button className="btn primary sm" onClick={enregistrer} disabled={envoi || !modifiees.length}>
                    <Save /> Enregistrer
                  </button>
                </div>
              </div>
            )}
            <div className="table-wrap">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th>Symbole</th>
                    <th>Titre</th>
                    <th className="num">Précédent</th>
                    <th className="num">Ouverture</th>
                    <th className="num">Clôture</th>
                    {obligations && <th className="num">Clôture %</th>}
                    <th className="num">Plus haut</th>
                    <th className="num">Plus bas</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l) => (
                    <tr key={l.idTitre} className={modifiees.includes(l) ? 'selected' : ''}>
                      <td className="mono small bold">{l.code}</td>
                      <td className="small">
                        {l.libelle}
                        {!l.estCote && <span className="badge b-grey" style={{ marginLeft: 6 }}>Non coté</span>}
                      </td>
                      <td className="num small muted">
                        {obligations && l.coursPrecedentPourcentage ? `${nombre(l.coursPrecedentPourcentage, 4)} %` : nombre(l.coursPrecedent, 2)}
                      </td>
                      {champ(l, 'coursOuverture')}
                      {champ(l, 'coursCloture')}
                      {obligations && champ(l, 'coursCloturePourcentage')}
                      {champ(l, 'coursHaut')}
                      {champ(l, 'coursBas')}
                      <td><Etat l={l} /></td>
                    </tr>
                  ))}
                  {donnees && !lignes.length && (
                    <tr><td colSpan={obligations ? 9 : 8} className="vide-cell muted">Aucun titre dans cette catégorie.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {onglet === 'validation' && (
          <>
            {ouverte && valider && (
              <div className="card-body row-between">
                <span className="small muted">
                  Un cours se valide par une autre personne que celle qui l’a saisi. Écart signalé au-delà de {ECART_SIGNALE} %.
                </span>
                <div className="row">
                  <button className="btn success sm" onClick={() => setCoches(new Set(cochables.map((l) => l.idCours!)))} disabled={envoi || !cochables.length}>
                    Tout cocher ({cochables.length})
                  </button>
                  <button className="btn danger sm" onClick={annulerSelection} disabled={envoi || !cochesValides.length}>
                    <RotateCcw /> Annuler la validation ({cochesValides.length})
                  </button>
                  <button className="btn primary sm" onClick={validerSelection} disabled={envoi || !cochesNonValides.length}>
                    <CheckCircle /> Valider ({cochesNonValides.length})
                  </button>
                </div>
              </div>
            )}
            <div className="table-wrap">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th className="col-actions" />
                    <th>Symbole</th>
                    <th>Titre</th>
                    <th className="num">Précédent</th>
                    <th className="num">Clôture</th>
                    <th className="num">Écart</th>
                    <th>Saisi par</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {aValider.map((l) => {
                    const e = ecart(l);
                    const sien = !l.valide && l.saisiPar === moi?.login;
                    return (
                      <tr key={l.idTitre} className={coches.has(l.idCours!) ? 'selected' : ''}>
                        <td className="col-actions">
                          <input
                            type="checkbox"
                            checked={coches.has(l.idCours!)}
                            onChange={() => basculer(l.idCours!)}
                            disabled={!ouverte || !valider || envoi || sien}
                            title={sien ? 'Vous avez saisi ce cours : une autre personne doit le valider.' : undefined}
                          />
                        </td>
                        <td className="mono small bold">{l.code}</td>
                        <td className="small">{l.libelle}</td>
                        <td className="num small muted">{nombre(l.coursPrecedent, 2)}</td>
                        <td className="num bold">
                          {l.coursCloture && l.coursCloture > 0 ? nombre(l.coursCloture, 2) : ''}
                          {l.coursCloturePourcentage ? <div className="xs muted">{nombre(l.coursCloturePourcentage, 4)} %</div> : null}
                        </td>
                        <td className="num">
                          {e === null ? '—' : (
                            <span className={Math.abs(e) > ECART_SIGNALE ? 'badge b-red' : 'small'}>
                              {e > 0 ? '+' : ''}{nombre(e, 2)} %
                            </span>
                          )}
                        </td>
                        <td className="small">
                          {l.saisiPar ?? '—'}
                          <div className="xs faint">{l.source === 'ATLANTIS' ? 'Reprise Atlantis' : l.source === 'IMPORT' ? `Fichier · ${dateHeure(l.saisiLe)}` : dateHeure(l.saisiLe)}</div>
                        </td>
                        <td>
                          <Etat l={l} />
                          {l.valide && l.validePar && <div className="xs faint">{l.validePar}</div>}
                        </td>
                      </tr>
                    );
                  })}
                  {donnees && !aValider.length && (
                    <tr><td colSpan={8} className="vide-cell muted">Aucun cours saisi dans cette catégorie.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {fenetre === 'lots' && (
        <FenetreLots titre="Fichiers de cours importés" charger={lotsCours} vide="Aucun fichier de cours importé." fermer={() => setFenetre(null)} />
      )}
      {fenetre === 'import' && (
        <DialogueImport
          titre="Importer les cours de la séance ouverte"
          description="Cours du fichier de la bourse (FLX-007), enregistrés comme une saisie de la séance ouverte : ils restent à valider. Une variation de plus de 10 % par rapport au dernier cours validé est signalée (ALR-078)."
          format={formatImportCours}
          descriptions={{
            codeTitre: 'Code du titre au référentiel', coursOuverture: 'Cours d’ouverture', coursHaut: 'Plus haut',
            coursBas: 'Plus bas', coursCloture: 'Cours de clôture', coursPourcentage: 'Cours en pourcentage du nominal (obligations)',
          }}
          exemple={{ codeTitre: 'SEMC', coursOuverture: '35000', coursHaut: '35500', coursBas: '34900', coursCloture: '35200', coursPourcentage: '' }}
          importer={importerCours}
          complement={(b) => b.anormaux.length > 0 && (
            <div className="banner warn small">
              <AlertTriangle /> Variation de plus de 10 % à vérifier avant validation : {b.anormaux.map((x) => `${x.titre} (${x.variation > 0 ? '+' : ''}${nombre(x.variation, 2)} %)`).join(', ')}.
            </div>
          )}
          importe={(b) => {
            setInfo(`Lot ${b.reference} : ${b.acceptees} cours enregistré(s), à valider.`);
            setIdSeance(courante?.ouverte?.id ?? null);
            void charger();
          }}
          fermer={() => setFenetre(null)}
        />
      )}
    </div>
  );
}
