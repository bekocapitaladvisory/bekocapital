import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ajouterJourFerie,
  creerCalendrier,
  listerCalendriers,
  listerJoursFeries,
  messageErreur as message,
  modifierCalendrier,
  retirerJourFerie,
  type Calendrier,
  type JourFerie,
} from '../../api';
import { useSession } from '../../session';

const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const iso = (a: number, m: number, j: number) => `${a}-${String(m + 1).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
const dateLongue = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export default function Calendriers() {
  const { peut } = useSession();
  const gerer = peut('REFERENTIEL.PARAMETRES.GERER');
  const [calendriers, setCalendriers] = useState<Calendrier[] | null>(null);
  const [dateFigee, setDateFigee] = useState<string | null>(null);
  const [idCalendrier, setIdCalendrier] = useState<number | null>(null);
  const [annee, setAnnee] = useState(new Date().getFullYear());
  const [jours, setJours] = useState<JourFerie[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [saisie, setSaisie] = useState({ date: '', libelle: '' });
  const [edition, setEdition] = useState<Calendrier | 'nouveau' | null>(null);

  const calendrier = calendriers?.find((c) => c.id === idCalendrier) ?? null;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const fige = (d: string) => !!dateFigee && d <= dateFigee;

  const chargerCalendriers = useCallback(async () => {
    try {
      const r = await listerCalendriers();
      setCalendriers(r.calendriers);
      setDateFigee(r.dateFigee);
      setIdCalendrier((id) => id ?? r.calendriers[0]?.id ?? null);
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  const chargerJours = useCallback(async () => {
    if (idCalendrier == null) return;
    try {
      setJours((await listerJoursFeries(idCalendrier, annee)).jours);
    } catch (e) {
      setErreur(message(e));
    }
  }, [idCalendrier, annee]);

  useEffect(() => {
    void chargerCalendriers();
  }, [chargerCalendriers]);
  useEffect(() => {
    void chargerJours();
  }, [chargerJours]);

  const parDate = useMemo(() => new Map((jours ?? []).map((j) => [j.date, j])), [jours]);

  const ajouter = async (e: FormEvent) => {
    e.preventDefault();
    if (idCalendrier == null) return;
    setErreur(null);
    try {
      await ajouterJourFerie(idCalendrier, saisie.date, saisie.libelle.trim());
      setSaisie({ date: '', libelle: '' });
      await Promise.all([chargerJours(), chargerCalendriers()]);
    } catch (err) {
      setErreur(message(err));
    }
  };

  const retirer = async (j: JourFerie) => {
    if (!window.confirm(`Retirer le jour férié du ${dateLongue(j.date)} (${j.libelle ?? 'sans libellé'}) ?`)) return;
    setErreur(null);
    try {
      await retirerJourFerie(j.id);
      await Promise.all([chargerJours(), chargerCalendriers()]);
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Calendriers et jours fériés</h1>
          <div className="muted">
            Les séances ne s’ouvrent ni le week-end ni un jour férié du calendrier de la société ou du marché de l’établissement (EXF-295).
            {dateFigee && <> Les jours jusqu’au {dateFigee.split('-').reverse().join('/')}, couverts par une séance, ne se modifient plus.</>}
          </div>
        </div>
        {gerer && (
          <div className="row">
            <button className="btn" onClick={() => setEdition('nouveau')}>
              <Plus /> Nouveau calendrier
            </button>
          </div>
        )}
      </div>

      {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}

      {calendriers && calendriers.length > 1 && (
        <div className="tabs inline onglets-defilants">
          {calendriers.map((c) => (
            <button key={c.id} className={`tab ${c.id === idCalendrier ? 'on' : ''}`} onClick={() => setIdCalendrier(c.id)}>
              {c.libelle} <span className="count">{c.jours}</span>
            </button>
          ))}
        </div>
      )}

      {calendrier && (
        <div className="parametres-grille calendrier">
          <aside className="card">
            <div className="card-head gradient">
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h3>{calendrier.libelle}</h3>
                  {gerer && (
                    <button className="btn sm warning icone" onClick={() => setEdition(calendrier)} aria-label="Modifier le calendrier">
                      <Pencil />
                    </button>
                  )}
                </div>
                <div className="small muted">
                  <span className="mono">{calendrier.code}</span>
                  {calendrier.pays && <> · {calendrier.pays}</>}
                  {calendrier.marches ? <> · marchés {calendrier.marches}</> : calendrier.code === 'SOCIETE' && <> · tous les marchés sans calendrier propre</>}
                </div>
              </div>
            </div>
            <div className="annee-selecteur">
              <button className="btn sm violet icone" onClick={() => setAnnee(annee - 1)} aria-label="Année précédente"><ChevronLeft /></button>
              <span className="bold tnum">{annee}</span>
              <button className="btn sm violet icone" onClick={() => setAnnee(annee + 1)} aria-label="Année suivante"><ChevronRight /></button>
              <span className="small muted">{jours?.length ?? '…'} jour{(jours?.length ?? 0) > 1 ? 's' : ''} férié{(jours?.length ?? 0) > 1 ? 's' : ''}</span>
            </div>

            {gerer && (
              <form className="ajout-ferie" onSubmit={ajouter}>
                <input
                  className="input"
                  type="date"
                  required
                  value={saisie.date}
                  onChange={(e) => setSaisie({ ...saisie, date: e.target.value })}
                />
                <input
                  className="input"
                  required
                  maxLength={255}
                  placeholder="Libellé (Fête nationale…)"
                  value={saisie.libelle}
                  onChange={(e) => setSaisie({ ...saisie, libelle: e.target.value })}
                />
                <button className="btn primary sm" disabled={!saisie.date || fige(saisie.date)} title={fige(saisie.date) ? 'Date couverte par une séance' : undefined}>
                  <Plus /> Ajouter
                </button>
              </form>
            )}

            {jours && !jours.length ? (
              <div className="vide">
                <CalendarDays />
                <div className="bold">Aucun jour férié en {annee}</div>
                <div className="muted small">{gerer ? 'Choisissez une date ci-dessus ou cliquez sur un jour du calendrier.' : 'Seuls les week-ends sont chômés.'}</div>
              </div>
            ) : (
              <ul className="liste-feries">
                {jours?.map((j) => (
                  <li key={j.id} className={j.date < aujourdhui ? 'passe' : ''}>
                    <span className="ferie-date">
                      <span className="ferie-jour tnum">{Number(j.date.slice(8))}</span>
                      <span className="ferie-mois">{MOIS[Number(j.date.slice(5, 7)) - 1]!.slice(0, 3)}</span>
                    </span>
                    <span className="ferie-texte">
                      <span className="bold">{j.libelle ?? 'Jour férié'}</span>
                      <span className="small muted">{dateLongue(j.date)}</span>
                    </span>
                    {fige(j.date) ? (
                      <Lock className="ferie-verrou" aria-label="Date couverte par une séance" />
                    ) : (
                      gerer && (
                        <button className="btn sm danger icone" onClick={() => retirer(j)} aria-label={`Retirer ${j.libelle ?? j.date}`}>
                          <Trash2 />
                        </button>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <section className="card annee-grille">
            {MOIS.map((nom, m) => {
              const decalage = (new Date(annee, m, 1).getDay() + 6) % 7;
              const nbJours = new Date(annee, m + 1, 0).getDate();
              return (
                <div key={nom} className="mois">
                  <div className="mois-titre">{nom}</div>
                  <div className="mois-jours">
                    {JOURS.map((j, i) => <span key={i} className="mois-entete">{j}</span>)}
                    {Array.from({ length: decalage }, (_, i) => <span key={`v${i}`} />)}
                    {Array.from({ length: nbJours }, (_, i) => {
                      const d = iso(annee, m, i + 1);
                      const ferie = parDate.get(d);
                      const weekEnd = (decalage + i) % 7 >= 5;
                      const cliquable = gerer && !ferie && !weekEnd && !fige(d);
                      const classes = ['jour', ferie && 'ferie', weekEnd && 'week-end', fige(d) && 'fige', d === aujourdhui && 'aujourdhui', cliquable && 'cliquable']
                        .filter(Boolean).join(' ');
                      return (
                        <button
                          key={d}
                          type="button"
                          className={classes}
                          title={ferie ? (ferie.libelle ?? 'Jour férié') : undefined}
                          disabled={!cliquable}
                          onClick={() => setSaisie({ ...saisie, date: d })}
                        >
                          {i + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      {edition && (
        <EditionCalendrier
          calendrier={edition === 'nouveau' ? null : edition}
          fermer={() => setEdition(null)}
          fait={async (id) => {
            setEdition(null);
            if (id) setIdCalendrier(id);
            await chargerCalendriers();
          }}
        />
      )}
    </div>
  );
}

function EditionCalendrier({ calendrier, fermer, fait }: { calendrier: Calendrier | null; fermer: () => void; fait: (id?: number) => void }) {
  const [code, setCode] = useState(calendrier?.code ?? '');
  const [libelle, setLibelle] = useState(calendrier?.libelle ?? '');
  const [erreur, setErreur] = useState<string | null>(null);

  const soumettre = async (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    try {
      if (calendrier) {
        await modifierCalendrier(calendrier.id, { libelle: libelle.trim(), idPays: calendrier.idPays });
        fait();
      } else {
        const { id } = await creerCalendrier({ code: code.trim().toUpperCase(), libelle: libelle.trim(), idPays: null });
        fait(id);
      }
    } catch (err) {
      setErreur(message(err));
    }
  };

  return (
    <div className="overlay center">
      <form className="modal" onSubmit={soumettre}>
        <div className="modal-head">
          <h3>{calendrier ? `Modifier le calendrier ${calendrier.code}` : 'Nouveau calendrier'}</h3>
        </div>
        <div className="modal-body stack">
          {erreur && <div className="banner danger"><AlertTriangle /> {erreur}</div>}
          <div className="form-grid" style={{ gridTemplateColumns: '160px 1fr' }}>
            <div className="field">
              <label>Code</label>
              <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={32} disabled={!!calendrier} autoFocus={!calendrier} placeholder="BVMAC" />
            </div>
            <div className="field">
              <label>Libellé</label>
              <input className="input" value={libelle} onChange={(e) => setLibelle(e.target.value)} required maxLength={255} placeholder="Jours fériés de la BVMAC" />
            </div>
          </div>
          {!calendrier && (
            <span className="small muted">Rattachez ensuite le calendrier à un marché depuis l’écran Marchés boursiers.</span>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn close" onClick={fermer}>Annuler</button>
          <button className="btn primary">{calendrier ? 'Enregistrer' : <><Plus /> Créer</>}</button>
        </div>
      </form>
    </div>
  );
}
