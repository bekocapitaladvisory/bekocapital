import {
  Activity,
  Bell,
  Building2,
  CalendarCheck,
  CalendarDays,
  FileText,
  ScrollText,
  GitCompare,
  KeyRound,
  Landmark,
  Library,
  Mail,
  LineChart,
  ListChecks,
  Receipt,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { lienNotification, listerNotifications, marquerNotificationLue, type NotificationInterne } from '../api';
import { depuis, jour } from '../format';
import { useNotifications } from '../notifications';
import { useSession } from '../session';
import TableauDeBord from './TableauDeBord';

/** Ce qui attend l'utilisateur dans les circuits de validation (EXF-310) ; se vide à mesure que les objets sont traités. */
function FileATraiter() {
  const { aTraiter } = useNotifications();
  const navigate = useNavigate();
  const [liste, setListe] = useState<NotificationInterne[] | null>(null);

  useEffect(() => {
    listerNotifications(true).then((p) => setListe(p.lignes.filter((n) => n.nature === 'A_TRAITER')), () => setListe([]));
  }, [aTraiter]);

  if (!aTraiter || !liste?.length) return null;
  return (
    <div className="card">
      <div className="card-head">
        <h3>À traiter</h3>
        <span className="badge b-red">{aTraiter}</span>
      </div>
      <div className="file-a-traiter">
        {liste.slice(0, 6).map((n) => (
          <button
            type="button"
            key={n.id}
            className="cloche-item"
            onClick={() => {
              void marquerNotificationLue(n.id).catch(() => undefined);
              const lien = lienNotification(n);
              if (lien) navigate(lien);
            }}
          >
            <span className="cloche-item-icone"><Bell /></span>
            <span className="grow">
              <span className="cloche-item-titre">{n.titre}</span>
              {n.message && <span className="cloche-item-message">{n.message}</span>}
            </span>
            <span className="cloche-item-meta">{depuis(n.le)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

type LienRapide = {
  droit: string;
  vers: string;
  libelle: string;
  icone: LucideIcon;
  ton: 'sky' | 'violet' | 'gold' | 'amber' | 'green' | 'navy';
};

const LIENS: LienRapide[] = [
  { droit: 'SEANCE.CONSULTER', vers: '/seances', libelle: 'Séances de bourse', icone: CalendarDays, ton: 'sky' },
  { droit: 'SEANCE.CONSULTER', vers: '/seances#resume', libelle: 'Résumé de séance', icone: FileText, ton: 'sky' },
  { droit: 'EVENEMENT.VALEUR.CONSULTER', vers: '/operations/evenements', libelle: 'Événements sur valeurs', icone: CalendarCheck, ton: 'gold' },
  { droit: 'FACTURATION.CONSULTER', vers: '/operations/facturation', libelle: 'Facturation', icone: Receipt, ton: 'green' },
  { droit: 'REPORTING.CONSULTER', vers: '/reporting', libelle: 'Reporting', icone: Library, ton: 'navy' },
  { droit: 'MAILING.CONSULTER', vers: '/mailing', libelle: 'Mailing', icone: Mail, ton: 'navy' },
  { droit: 'REFERENTIEL.COURS.CONSULTER', vers: '/cotation', libelle: 'Cotation (cours du jour)', icone: LineChart, ton: 'sky' },
  { droit: 'REFERENTIEL.TITRES.CONSULTER', vers: '/instruments', libelle: 'Instruments et émetteurs', icone: Landmark, ton: 'gold' },
  { droit: 'ADMIN.UTILISATEURS.CONSULTER', vers: '/administration/utilisateurs', libelle: 'Utilisateurs et rôles', icone: Users, ton: 'violet' },
  { droit: 'ADMIN.ROLES.CONSULTER', vers: '/administration/droits', libelle: 'Droits des rôles', icone: KeyRound, ton: 'violet' },
  { droit: 'ADMIN.VALIDATION.CONSULTER', vers: '/administration/validation', libelle: 'Règles de validation', icone: ListChecks, ton: 'amber' },
  { droit: 'ADMIN.ALERTES.CONSULTER', vers: '/administration/alertes', libelle: 'Alertes', icone: Bell, ton: 'amber' },
  { droit: 'ADMIN.SUPERVISION.CONSULTER', vers: '/administration/supervision', libelle: 'Supervision', icone: Activity, ton: 'green' },
  { droit: 'COMPTE.SUSPENS.CONSULTER', vers: '/suspens', libelle: 'Suspens de rapprochement', icone: GitCompare, ton: 'amber' },
  { droit: 'ADMIN.REFERENTIELS.CONSULTER', vers: '/administration/agences', libelle: 'Agences', icone: Building2, ton: 'gold' },
  { droit: 'ADMIN.AUDIT.CONSULTER', vers: '/administration/journal', libelle: 'Journal d’audit', icone: ScrollText, ton: 'navy' },
];

export default function Accueil() {
  const { moi, peut, seance } = useSession();
  const liens = LIENS.filter((l) => peut(l.droit));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Bonjour{moi?.prenom ? ` ${moi.prenom}` : ''}</h1>
          <div className="muted">Rôles actifs : {moi?.profils.join(', ') || 'aucun'}.</div>
        </div>
      </div>
      {moi?.fonctionnalites.length === 0 && (
        <div className="banner warn">Aucun droit n’est encore attribué à vos rôles. Contactez l’administrateur.</div>
      )}
      {seance && !seance.ouverte && (
        <div className="banner warn">
          Aucune séance n’est ouverte{seance.derniere ? ` (dernière séance : ${jour(seance.derniere.dateSeance)})` : ''} : aucune opération ne peut être saisie (RGM-015).
        </div>
      )}
      <FileATraiter />
      {peut('COMPTE.PORTEFEUILLE_SDB.CONSULTER') && <TableauDeBord />}
      {liens.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h3>Accès rapides</h3>
          </div>
          <div className="card-body">
            <div className="quick">
              {liens.map((l) => {
                const Icone = l.icone;
                return (
                  <Link key={l.vers} className={`quick-item ton-${l.ton}`} to={l.vers}>
                    <span className="quick-icone" aria-hidden>
                      <Icone />
                    </span>
                    <span className="quick-libelle">{l.libelle}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}