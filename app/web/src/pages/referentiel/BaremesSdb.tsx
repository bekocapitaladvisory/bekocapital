import { AlertTriangle, CalendarClock, Layers, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  annulerProgrammation,
  creerGroupe,
  listerBaremes,
  listerGroupes,
  messageErreur as message,
  modifierGroupe,
  programmerBareme,
  PERIODICITES,
  type CommissionBareme,
  type GroupeClient,
  type OptionsSdb,
  type Periodicite,
  type Tranche,
  type VersionBareme,
} from '../../api';

const nb = (v: number, max = 6) => v.toLocaleString('fr-FR', { maximumFractionDigits: max });
const date = (d: string) => d.split('-').reverse().join('/');
const libellePeriodicite = (p: Periodicite | null) => PERIODICITES.find((x) => x.code === p)?.libelle ?? '—';

function montantTranche(t: Tranche) {
  const base = t.taux != null ? `${nb(t.taux)} %` : t.frais != null ? `${nb(t.frais, 0)} XAF` : '—';
  const bornes = [t.fraisMin != null && `min. ${nb(t.fraisMin, 0)}`, t.fraisMax != null && `max. ${nb(t.fraisMax, 0)}`].filter(Boolean);
  return bornes.length ? `${base} (${bornes.join(', ')})` : base;
}

function resume(v: VersionBareme) {
  if (v.tranches.length === 1) return montantTranche(v.tranches[0]!);
  const taux = v.tranches.map((t) => montantTranche(t));
  return `${v.tranches.length} tranches : ${taux[0]} → ${taux[taux.length - 1]}`;
}

const libelleTranche = (t: Tranche) =>
  t.montantMin == null && t.montantMax == null
    ? 'Tout montant'
    : t.montantMax == null
      ? `Au-delà de ${nb(t.montantMin ?? 0, 0)}`
      : `De ${nb(t.montantMin ?? 0, 0)} à ${nb(t.montantMax, 0)}`;

export default function BaremesSdb({ options, gererGroupes, tarifer }: { options: OptionsSdb; gererGroupes: boolean; tarifer: boolean }) {
  const [groupes, setGroupes] = useState<GroupeClient[] | null>(null);
  const [idGroupe, setIdGroupe] = useState<number | null>(null);
  const [commissions, setCommissions] = useState<CommissionBareme[] | null>(null);
  const [aujourdhui, setAujourdhui] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [editionGroupe, setEditionGroupe] = useState<GroupeClient | 'nouveau' | null>(null);
  const [programmation, setProgrammation] = useState<CommissionBareme | null>(null);
  const [toutes, setToutes] = useState(false);

  const groupe = groupes?.find((g) => g.id === idGroupe) ?? null;

  const chargerGroupes = useCallback(async () => {
    try {
      setGroupes(await listerGroupes());
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  const chargerBaremes = useCallback(async () => {
    setCommissions(null);
    try {
      const r = await listerBaremes(idGroupe ?? undefined);
      setAujourdhui(r.aujourdhui);
      setCommissions(r.commissions);
    } catch (e) {
      setErreur(message(e));
    }
  }, [idGroupe]);

  useEffect(() => {
    void chargerGroupes();
  }, [chargerGroupes]);
  useEffect(() => {
    void chargerBaremes();
  }, [chargerBaremes]);

  const annuler = async (c: CommissionBareme, dateEffet: string) => {
    if (!window.confirm(`Annuler ce qui est programmé au ${date(dateEffet)} pour « ${c.libelle} » ?`)) return;
    setErreur(null);
    try {
      await annulerProgrammation({ idGroupe, idTypeCommission: c.id, dateEffet });
      await chargerBaremes();
    } catch (e) {
      setErreur(message(e));
    }
  };

  const avecBareme = (c: CommissionBareme) => c.enVigueur || c.aVenir.length || c.standard;
  const visibles = commissions?.filter((c) => toutes || avecBareme(c));
  const masquees = (commissions?.length ?? 0) - (commissions?.filter(avecBareme).length ?? 0);

  return (
    <div className="parametres-grille">
      <aside className="card navigateur-listes">
        <div className="navigateur-corps" style={{ paddingTop: 10 }}>
          <div className="navigateur-theme">
            <div className="navigateur-titre">Tous les clients</div>
            <button className={`navigateur-lien ${idGroupe == null ? 'on' : ''}`} onClick={() => setIdGroupe(null)}>
              <span className="navigateur-libelle">Barème standard</span>
            </button>
          </div>
          <div className="navigateur-theme">
            <div className="navigateur-titre">Groupes de clients</div>
            {groupes?.map((g) => (
              <button key={g.id} className={`navigateur-lien ${g.id === idGroupe ? 'on' : ''}`} onClick={() => setIdGroupe(g.id)}>
                <span className="navigateur-libelle" style={g.actif ? undefined : { textDecoration: 'line-through' }}>{g.libelle}</span>
                <span className="count" title="Clients du groupe">{g.clients}</span>
              </button>
            ))}
            {gererGroupes && (
              <button className="navigateur-lien" onClick={() => setEditionGroupe('nouveau')}>
                <Plus style={{ width: 14, height: 14 }} /> <span className="navigateur-libelle muted">Nouveau groupe</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      <section className="card">
        <div className="card-head gradient">
          <div>
            <div className="row" style={{ gap: 8 }}>
              <h3>{groupe ? groupe.libelle : 'Barème standard'}</h3>
              {groupe && <span className="badge b-grey mono">{groupe.code}</span>}
              {groupe && !groupe.actif && <span className="badge b-grey">Inactif</span>}
              {groupe && gererGroupes && (
                <button className="btn sm warning icone" onClick={() => setEditionGroupe(groupe)} aria-label="Modifier le groupe"><Pencil /></button>
              )}
            </div>
            <div className="small muted">
              {groupe
                ? `${groupe.clients} client${groupe.clients > 1 ? 's' : ''}, ${groupe.comptes} compte${groupe.comptes > 1 ? 's' : ''}. Une commission sans barème propre suit le standard (RGM-080).`
                : 'S’applique à tous les clients, sauf dérogation de leur groupe ou de leur compte (RGM-080).'}
            </div>
          </div>
          {masquees > 0 && (
            <label className="row small" style={{ gap: 8 }}>
              <button type="button" className={`switch ${toutes ? 'on' : ''}`} onClick={() => setToutes(!toutes)} aria-pressed={toutes} />
              {masquees} commission{masquees > 1 ? 's' : ''} sans barème
            </label>
          )}
        </div>
        {erreur && <div className="banner danger" style={{ margin: 16 }}><AlertTriangle /> {erreur}</div>}
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Commission</th>
                <th>En vigueur</th>
                <th>Périodicité</th>
                <th>Depuis</th>
                <th>Programmé</th>
                {tarifer && <th className="col-actions" />}
              </tr>
            </thead>
            <tbody>
              {!visibles && <tr><td colSpan={6} className="vide-cell">Chargement…</td></tr>}
              {visibles?.map((c) => {
                const v = c.enVigueur;
                const arret = v?.dateFin && !c.aVenir.length ? v.dateFin : null;
                return (
                  <tr key={c.id} className={c.actif ? '' : 'inactif'}>
                    <td className="cell-title">
                      {c.libelle}
                      <div className="small faint mono">{c.code}</div>
                    </td>
                    <td className="tnum">
                      {v ? (
                        <span className="bold">{resume(v)}</span>
                      ) : c.standard ? (
                        <span className="muted" title="Aucun barème propre au groupe">Standard : {resume(c.standard)}</span>
                      ) : (
                        <span className="faint">Non facturée</span>
                      )}
                    </td>
                    <td className="small">{libellePeriodicite((v ?? c.standard)?.periodicite ?? null)}</td>
                    <td className="small muted tnum">{v ? date(v.dateDebut) : '—'}</td>
                    <td className="small">
                      {c.aVenir.map((a) => (
                        <div key={a.dateDebut} className="row programme">
                          <span className="badge b-violet"><CalendarClock /> {date(a.dateDebut)}</span> {resume(a)}
                          {tarifer && <button className="btn sm danger icone" onClick={() => annuler(c, a.dateDebut)} aria-label="Annuler"><Undo2 /></button>}
                        </div>
                      ))}
                      {arret && (
                        <div className="row programme">
                          <span className="badge b-amber"><X /> après le {date(arret)}</span>
                          {tarifer && arret >= aujourdhui && (
                            <button className="btn sm danger icone" onClick={() => annuler(c, lendemain(arret))} aria-label="Annuler l’arrêt"><Undo2 /></button>
                          )}
                        </div>
                      )}
                      {!c.aVenir.length && !arret && <span className="faint">—</span>}
                    </td>
                    {tarifer && (
                      <td className="col-actions">
                        <button className="btn sm warning" onClick={() => setProgrammation(c)} disabled={!c.actif}>
                          <Pencil /> Changer
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {programmation && (
        <ProgrammationBareme
          commission={programmation}
          groupe={groupe}
          aujourdhui={aujourdhui}
          fermer={() => setProgrammation(null)}
          fait={async () => {
            setProgrammation(null);
            await chargerBaremes();
          }}
        />
      )}
      {editionGroupe && (
        <EditionGroupe
          groupe={editionGroupe === 'nouveau' ? null : editionGroupe}
          options={options}
          fermer={() => setEditionGroupe(null)}
          fait={async (id) => {
            setEditionGroupe(null);
            await chargerGroupes();
            if (id) setIdGroupe(id);
          }}
        />
      )}
    </div>
  );
}

function lendemain(d: string) {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}

type LigneSaisie = { montantMin: string; montantMax: string; valeur: string; nature: 'taux' | 'frais'; fraisMin: string; fraisMax: string };

const versSaisie = (t: Tranche): LigneSaisie => ({
  montantMin: t.montantMin?.toString() ?? '',
  montantMax: t.montantMax?.toString() ?? '',
  valeur: (t.taux ?? t.frais)?.toString().replace('.', ',') ?? '',
  nature: t.taux != null || t.frais == null ? 'taux' : 'frais',
  fraisMin: t.fraisMin?.toString() ?? '',
  fraisMax: t.fraisMax?.toString() ?? '',
});

const lire = (s: string) => (s.trim() === '' ? null : Number(s.replace(/\s/g, '').replace(',', '.')));

function ProgrammationBareme({
  commission: c,
  groupe,
  aujourdhui,
  fermer,
  fait,
}: {
  commission: CommissionBareme;
  groupe: GroupeClient | null;
  aujourdhui: string;
  fermer: () => void;
  fait: () => void;
}) {
  const base = c.aVenir[c.aVenir.length - 1] ?? c.enVigueur ?? c.standard;
  const natureParDefaut = c.modeCalcul === 'FRAIS' ? 'frais' : 'taux';
  const [dateDebut, setDateDebut] = useState(lendemain(aujourdhui));
  const [periodicite, setPeriodicite] = useState<Periodicite>(base?.periodicite ?? 'A_L_EXECUTION');
  const [lignes, setLignes] = useState<LigneSaisie[]>(
    base?.tranches.length ? base.tranches.map(versSaisie) : [{ montantMin: '', montantMax: '', valeur: '', nature: natureParDefaut, fraisMin: '', fraisMax: '' }],
  );
  const [arreter, setArreter] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const minimum = c.aVenir.length ? lendemain(c.aVenir[c.aVenir.length - 1]!.dateDebut) : aujourdhui;

  const majLigne = (i: number, k: keyof LigneSaisie, v: string) => setLignes(lignes.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const ajouterTranche = () => {
    const derniere = lignes[lignes.length - 1]!;
    setLignes([...lignes, { montantMin: derniere.montantMax, montantMax: '', valeur: '', nature: derniere.nature, fraisMin: '', fraisMax: '' }]);
  };

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const tranches: Tranche[] = arreter
      ? []
      : lignes.map((l) => {
          const valeur = lire(l.valeur);
          return {
            montantMin: lignes.length > 1 ? (lire(l.montantMin) ?? 0) : lire(l.montantMin),
            montantMax: lire(l.montantMax),
            taux: l.nature === 'taux' ? valeur : null,
            frais: l.nature === 'frais' ? valeur : null,
            fraisMin: lire(l.fraisMin),
            fraisMax: lire(l.fraisMax),
          };
        });
    try {
      await programmerBareme({ idGroupe: groupe?.id ?? null, idTypeCommission: c.id, dateDebut, periodicite, tranches });
      fait();
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal wide" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{c.libelle} — {groupe ? groupe.libelle : 'standard'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="banner info">
            <CalendarClock /> Le nouveau barème prend effet à la date choisie ; le barème actuel s’arrête la veille. Les opérations
            passées gardent le taux de leur époque (RGM-082).
          </div>
          <div className="form-grid trois">
            <div className="field">
              <label>Prend effet le *</label>
              <input className="input" type="date" value={dateDebut} min={minimum} onChange={(e) => setDateDebut(e.target.value)} required />
            </div>
            <div className="field">
              <label>Périodicité</label>
              <select className="select" value={periodicite} onChange={(e) => setPeriodicite(e.target.value as Periodicite)} disabled={arreter}>
                {PERIODICITES.map((p) => <option key={p.code} value={p.code}>{p.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Mode de calcul</label>
              <input className="input" disabled value={{ TAUX: 'Taux', FRAIS: 'Forfait', TAUX_OU_FRAIS: 'Taux ou forfait' }[c.modeCalcul]} />
            </div>
          </div>

          {(c.enVigueur || c.aVenir.length > 0) && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">{groupe ? 'Arrêter la dérogation du groupe' : 'Ne plus facturer cette commission'}</span>
                <span className="small muted" style={{ display: 'block' }}>
                  {groupe ? 'À partir de cette date, le groupe suit le barème standard.' : 'À partir de cette date, la commission n’est plus calculée.'}
                </span>
              </span>
              <button type="button" className={`switch ${arreter ? 'on' : ''}`} onClick={() => setArreter(!arreter)} aria-pressed={arreter} />
            </label>
          )}

          {!arreter && (
            <div className="table-wrap">
              <table className="tbl tranches">
                <thead>
                  <tr>
                    <th className="num">Assiette de</th>
                    <th className="num">à</th>
                    {c.modeCalcul === 'TAUX_OU_FRAIS' && <th>Nature</th>}
                    <th className="num">{c.modeCalcul === 'FRAIS' ? 'Forfait (XAF)' : c.modeCalcul === 'TAUX' ? 'Taux (%)' : 'Valeur'}</th>
                    <th className="num">Minimum</th>
                    <th className="num">Maximum</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l, i) => (
                    <tr key={i}>
                      <td><input className="input tnum num" inputMode="decimal" value={l.montantMin} placeholder="0" onChange={(e) => majLigne(i, 'montantMin', e.target.value)} disabled={i === 0 && lignes.length > 1} /></td>
                      <td><input className="input tnum num" inputMode="decimal" value={l.montantMax} placeholder={i === lignes.length - 1 ? 'Sans limite' : ''} onChange={(e) => majLigne(i, 'montantMax', e.target.value)} /></td>
                      {c.modeCalcul === 'TAUX_OU_FRAIS' && (
                        <td>
                          <select className="select" value={l.nature} onChange={(e) => majLigne(i, 'nature', e.target.value)}>
                            <option value="taux">Taux (%)</option>
                            <option value="frais">Forfait (XAF)</option>
                          </select>
                        </td>
                      )}
                      <td><input className="input tnum num bold" inputMode="decimal" value={l.valeur} onChange={(e) => majLigne(i, 'valeur', e.target.value)} required autoFocus={i === 0} aria-label="Valeur" /></td>
                      <td><input className="input tnum num" inputMode="decimal" value={l.fraisMin} onChange={(e) => majLigne(i, 'fraisMin', e.target.value)} aria-label="Minimum" /></td>
                      <td><input className="input tnum num" inputMode="decimal" value={l.fraisMax} onChange={(e) => majLigne(i, 'fraisMax', e.target.value)} aria-label="Maximum" /></td>
                      <td>
                        {lignes.length > 1 && (
                          <button type="button" className="btn sm danger icone" onClick={() => setLignes(lignes.filter((_, j) => j !== i))} aria-label="Retirer la tranche"><Trash2 /></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="btn sm success" style={{ margin: 8 }} onClick={ajouterTranche}>
                <Layers /> Ajouter une tranche
              </button>
            </div>
          )}

          {(c.enVigueur || c.passees.length > 0) && (
            <details className="historique-bareme">
              <summary className="small bold">Versions précédentes</summary>
              <ul>
                {[...(c.enVigueur ? [c.enVigueur] : []), ...c.passees].map((v) => (
                  <li key={v.dateDebut} className="small">
                    <span className="tnum muted">{date(v.dateDebut)} → {v.dateFin ? date(v.dateFin) : 'aujourd’hui'}</span>
                    <span>
                      {v.tranches.map((t, i) => (
                        <span key={i} style={{ display: 'block' }}>{v.tranches.length > 1 && <span className="faint">{libelleTranche(t)} : </span>}{montantTranche(t)}</span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{arreter ? 'Programmer l’arrêt' : 'Programmer le barème'}</button>
        </div>
      </form>
    </div>
  );
}

function EditionGroupe({
  groupe,
  options,
  fermer,
  fait,
}: {
  groupe: GroupeClient | null;
  options: OptionsSdb;
  fermer: () => void;
  fait: (id?: number) => void;
}) {
  const [g, setG] = useState({
    code: groupe?.code ?? '',
    libelle: groupe?.libelle ?? '',
    modeGestion: groupe?.modeGestion ?? '',
    typePersonne: groupe?.typePersonne ?? '',
  });
  const [actif, setActif] = useState(groupe?.actif ?? true);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (k: keyof typeof g) => (e: { target: { value: string } }) => setG({ ...g, [k]: e.target.value });

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const corps = {
      libelle: g.libelle.trim(), modeGestion: g.modeGestion || null, typePersonne: (g.typePersonne || null) as 'PP' | 'PM' | null,
    };
    try {
      if (groupe) {
        await modifierGroupe(groupe.id, { ...corps, actif });
        fait();
      } else {
        const { id } = await creerGroupe({ ...corps, code: g.code.trim().toUpperCase() });
        fait(id);
      }
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head"><h3>{groupe ? `Groupe ${groupe.code}` : 'Nouveau groupe de clients'}</h3></div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="small muted">Les clients d’un groupe partagent son barème (EXF-137) ; le groupe se choisit sur la fiche du client.</div>
          <div className="form-grid" style={{ gridTemplateColumns: '140px 1fr' }}>
            <div className="field">
              <label>Code *</label>
              <input className="input mono" value={g.code} onChange={maj('code')} required maxLength={32} disabled={!!groupe} autoFocus={!groupe} />
            </div>
            <div className="field">
              <label>Libellé *</label>
              <input className="input" value={g.libelle} onChange={maj('libelle')} required maxLength={255} autoFocus={!!groupe} />
            </div>
          </div>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Mode de gestion</label>
              <select className="select" value={g.modeGestion} onChange={maj('modeGestion')}>
                <option value="">Tous</option>
                {options.modesGestion.map((m) => <option key={m.code} value={m.code}>{m.libelle}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Type de personne</label>
              <select className="select" value={g.typePersonne} onChange={maj('typePersonne')}>
                <option value="">Toutes</option>
                <option value="PP">Personne physique</option>
                <option value="PM">Personne morale</option>
              </select>
            </div>
          </div>
          {groupe && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <span className="bold">Groupe actif</span>
                <span className="small muted" style={{ display: 'block' }}>Un groupe inactif n’est plus proposé ; ses clients le gardent.</span>
              </span>
              <button type="button" className={`switch ${actif ? 'on' : ''}`} onClick={() => setActif(!actif)} aria-pressed={actif} />
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{groupe ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
