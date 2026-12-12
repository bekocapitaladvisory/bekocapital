import { AlertTriangle, ArrowLeftRight, CheckCircle2, Save } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { listerCoursChange, messageErreur as message, saisirCoursChange, type TableauChange } from '../../api';
import { useSession } from '../../session';

const nombre = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 8 });
const lire = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

export default function CoursChange() {
  const { peut } = useSession();
  const [tableau, setTableau] = useState<TableauChange | null>(null);
  const [saisies, setSaisies] = useState<Record<string, { taux: string; source: string }>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const ouverte = tableau?.seance?.statut === 'OUVERTE';
  const saisir = peut('REFERENTIEL.COURS.SAISIR') && ouverte;

  const charger = useCallback(async () => {
    try {
      const t = await listerCoursChange();
      setTableau(t);
      setSaisies(Object.fromEntries(t.cours.map((c) => [c.devise, { taux: c.taux == null ? '' : String(c.taux).replace('.', ','), source: c.source ?? '' }])));
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  const modifiees = (tableau?.cours ?? []).filter((c) => {
    const s = saisies[c.devise];
    if (!s || s.taux.trim() === '') return false;
    return lire(s.taux) !== c.taux || (s.source.trim() || null) !== c.source;
  });
  const invalides = modifiees.filter((c) => !(lire(saisies[c.devise]!.taux) > 0));

  const enregistrer = async () => {
    if (!tableau?.seance) return;
    setErreur(null);
    setSucces(null);
    setEnvoi(true);
    try {
      const r = await saisirCoursChange(
        tableau.seance.id,
        modifiees.map((c) => ({ devise: c.devise, taux: lire(saisies[c.devise]!.taux), source: saisies[c.devise]!.source.trim() || null })),
      );
      setSucces(`${r.modifies} cours enregistré${r.modifies > 1 ? 's' : ''}.`);
      await charger();
    } catch (e) {
      setErreur(message(e));
    } finally {
      setEnvoi(false);
    }
  };

  const seance = tableau?.seance;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Cours de change</h1>
          <div className="muted">
            Valeur d’une unité de chaque devise en {tableau?.deviseSysteme ?? 'devise système'}, fixée pour la séance (EXF-295). Elle sert à
            valoriser les avoirs et opérations libellés en devise étrangère.
          </div>
        </div>
        {saisir && (
          <div className="row">
            <button className="btn primary" onClick={enregistrer} disabled={!modifiees.length || invalides.length > 0 || envoi}>
              <Save /> Enregistrer{modifiees.length ? ` (${modifiees.length})` : ''}
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
      {succes && <div className="banner ok"><CheckCircle2 /> {succes}</div>}
      {tableau && !seance && <div className="banner warn"><AlertTriangle /> Aucune séance ouverte : les cours de change se saisissent sur la séance du jour.</div>}

      <div className="card">
        {seance && (
          <div className="card-head gradient">
            <div>
              <h3>Séance du {seance.dateSeance.split('-').reverse().join('/')}</h3>
              <div className="small muted">
                {tableau.cours.filter((c) => c.taux != null).length} / {tableau.cours.length} devises renseignées
              </div>
            </div>
            <span className={`badge ${ouverte ? 'b-green' : 'b-grey'}`}><span className="dot" />{ouverte ? 'Ouverte' : 'Clôturée'}</span>
          </div>
        )}
        {tableau && !tableau.cours.length ? (
          <div className="vide">
            <ArrowLeftRight />
            <div className="bold">Aucune devise étrangère active</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Devise</th>
                  <th className="num">Cours précédent</th>
                  <th className="num" style={{ width: 170 }}>Cours de la séance</th>
                  <th className="num">Variation</th>
                  <th style={{ width: 160 }}>Source</th>
                  <th>Saisi par</th>
                </tr>
              </thead>
              <tbody>
                {!tableau && <tr><td colSpan={6} className="vide-cell">Chargement…</td></tr>}
                {tableau?.cours.map((c) => {
                  const s = saisies[c.devise] ?? { taux: '', source: '' };
                  const taux = s.taux.trim() === '' ? null : lire(s.taux);
                  const variation = taux && c.tauxPrecedent ? (taux / c.tauxPrecedent - 1) * 100 : null;
                  const change = modifiees.includes(c);
                  return (
                    <tr key={c.devise} className={change ? 'ligne-modifiee' : ''}>
                      <td>
                        <span className="mono bold">{c.devise}</span> <span className="small muted">{c.libelle}</span>
                      </td>
                      <td className="num tnum muted">
                        {c.tauxPrecedent == null ? '—' : nombre(c.tauxPrecedent)}
                        {c.datePrecedente && <div className="small faint">{c.datePrecedente.split('-').reverse().join('/')}</div>}
                      </td>
                      <td className="num">
                        {saisir ? (
                          <input
                            className={`input tnum num ${taux != null && !(taux > 0) ? 'invalide' : ''}`}
                            inputMode="decimal"
                            value={s.taux}
                            placeholder={c.tauxPrecedent == null ? '' : nombre(c.tauxPrecedent)}
                            onChange={(e) => setSaisies({ ...saisies, [c.devise]: { ...s, taux: e.target.value } })}
                            aria-label={`Cours ${c.devise}`}
                          />
                        ) : (
                          <span className="tnum bold">{c.taux == null ? '—' : nombre(c.taux)}</span>
                        )}
                      </td>
                      <td className={`num tnum small ${variation == null ? 'faint' : variation > 0 ? 'pos' : variation < 0 ? 'neg' : 'muted'}`}>
                        {variation == null ? '—' : `${variation > 0 ? '+' : ''}${variation.toFixed(2)} %`}
                      </td>
                      <td>
                        {saisir ? (
                          <input
                            className="input"
                            maxLength={32}
                            value={s.source}
                            placeholder="BEAC…"
                            aria-label={`Source ${c.devise}`}
                            onChange={(e) => setSaisies({ ...saisies, [c.devise]: { ...s, source: e.target.value } })}
                          />
                        ) : (
                          <span className="small">{c.source ?? '—'}</span>
                        )}
                      </td>
                      <td className="small muted">{c.saisiPar ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
