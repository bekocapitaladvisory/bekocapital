import {
  UserPlus,
  Bell,
  BookOpen,
  Building2,
  ArrowLeftRight,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Coins,
  Database,
  Settings2,
  UsersRound,
  Contact,
  Factory,
  FileCheck2,
  FilePlus2,
  FileStack,
  GitCompare,
  Globe2,
  Handshake,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Library,
  Mail,
  LineChart,
  Lock,
  LockKeyhole,
  PauseCircle,
  Percent,
  PieChart,
  ListChecks,
  Receipt,
  Repeat,
  Scale,
  ScrollText,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sigma,
  TrendingUp,
  UserSearch,
  Eye,
  Users,
  Users2,
  Wallet,
  type LucideIcon,
  History,
  FileWarning,
} from 'lucide-react';
import { EVENEMENTS_ECHEANCES, ORDRES_VIREMENT } from './fonctionnalites';
import { DROITS_MARCHES } from './api';

export interface LienNavigation {
  vers: string;
  libelle: string;
  icone: LucideIcon;
  /** Le lien s'affiche si l'utilisateur détient l'un de ces droits ; vide : toujours. */
  droits: string[];
  exact?: boolean;
}

export interface GroupeNavigation {
  id: string;
  titre: string | null;
  liens: LienNavigation[];
}

/**
 * Menu latéral, organisé par métier et non calqué sur les douze menus d'Atlantis.
 * Seuls les écrans livrés y figurent ; la correspondance avec Atlantis et les écrans à venir de chaque groupe
 * sont décrits dans docs/PLAN_ARCHITECTURE_LIVRAISON.md (§5 ter).
 */
export const NAVIGATION: GroupeNavigation[] = [
  {
    id: 'accueil',
    titre: null,
    liens: [{ vers: '/', libelle: 'Tableau de bord', icone: LayoutDashboard, droits: [], exact: true }],
  },
  {
    id: 'bourse',
    titre: 'Bourse',
    liens: [
      { vers: '/seances', libelle: 'Séances de bourse', icone: CalendarClock, droits: ['SEANCE.CONSULTER'] },
      { vers: '/bourse/ordres', libelle: 'Ordres de bourse', icone: TrendingUp, droits: ['ORDRE.BOURSE.CONSULTER'] },
      { vers: '/bourse/souscriptions', libelle: 'Marché primaire', icone: FilePlus2, droits: ['SOUSCRIPTION.CONSULTER'] },
      { vers: '/bourse/negociations', libelle: 'Négociations hors bourse', icone: Scale, droits: ['NEGOCIATION.CONSULTER'] },
      { vers: '/cotation', libelle: 'Cotation', icone: LineChart, droits: ['REFERENTIEL.COURS.CONSULTER'] },
      { vers: '/pricing', libelle: 'Pricing et courbe des taux', icone: Sigma, droits: ['REFERENTIEL.PRICING.CONSULTER'] },
      { vers: '/cours-change', libelle: 'Cours de change', icone: ArrowLeftRight, droits: ['REFERENTIEL.COURS.CONSULTER'] },
    ],
  },
  {
    id: 'clientele',
    titre: 'Clientèle',
    liens: [
      { vers: '/clients', libelle: 'Clients', icone: Contact, droits: ['CLIENT.FICHE.CONSULTER'] },
      { vers: '/comptes', libelle: 'Comptes et portefeuilles', icone: Wallet, droits: ['COMPTE.FICHE.CONSULTER'] },
      { vers: '/ouvertures', libelle: 'Ouvertures de compte', icone: UserPlus, droits: ['CLIENT.FICHE.CONSULTER'] },
      { vers: '/suspensions-clotures', libelle: 'Suspensions et clôtures', icone: PauseCircle, droits: ['COMPTE.FICHE.CONSULTER'] },
      { vers: '/blocages', libelle: 'Blocages', icone: LockKeyhole, droits: ['COMPTE.FICHE.CONSULTER'] },
      { vers: '/apporteurs', libelle: 'Apporteurs d’affaires', icone: Handshake, droits: ['REFERENTIEL.SOCIETES.CONSULTER'] },
      { vers: '/parametres/sdb?onglet=baremes', libelle: 'Groupes et barèmes', icone: UsersRound, droits: ['REFERENTIEL.PARAMETRES.CONSULTER'] },
    ],
  },
  {
    id: 'gestion',
    titre: 'Gestion d’actifs',
    liens: [{ vers: '/portefeuille-sdb', libelle: 'Portefeuille SDB', icone: PieChart, droits: ['COMPTE.PORTEFEUILLE_SDB.CONSULTER'] }],
  },
  {
    id: 'operations',
    titre: 'Opérations',
    liens: [
      { vers: '/operations/especes', libelle: 'Mouvements espèces', icone: Coins, droits: ['ESPECES.MOUVEMENTS.CONSULTER'] },
      { vers: '/operations/virements-internes', libelle: 'Virements espèce internes', icone: ArrowLeftRight, droits: ['ESPECES.MOUVEMENTS.CONSULTER'] },
      ...(ORDRES_VIREMENT
        ? [{ vers: '/operations/ordres-virement', libelle: 'Ordres de virement bancaire', icone: Send, droits: ['ESPECES.MOUVEMENTS.CONSULTER'] }]
        : []),
      {
        vers: '/operations/evenements', libelle: 'Événements sur valeurs', icone: CalendarCheck,
        droits: ['EVENEMENT.VALEUR.CONSULTER', ...(EVENEMENTS_ECHEANCES ? ['EVENEMENT.ECHEANCE.CONSULTER'] : [])],
      },
      { vers: '/operations/interets', libelle: 'Intérêts créditeurs', icone: Percent, droits: ['ESPECES.INTERETS.CONSULTER'] },
      { vers: '/operations/placements', libelle: 'Dépôts à terme', icone: Landmark, droits: ['PLACEMENT.CONSULTER'] },
      { vers: '/operations/facturation', libelle: 'Droits de garde', icone: Receipt, droits: ['FACTURATION.CONSULTER'] },
      { vers: '/operations/transferts', libelle: 'Transferts de titres', icone: Repeat, droits: ['TRANSFERT.CONSULTER'] },
      { vers: '/operations/nantissements', libelle: 'Nantissements', icone: Lock, droits: ['NANTISSEMENT.CONSULTER'] },
      { vers: '/operations/successions', libelle: 'Successions', icone: Users2, droits: ['SUCCESSION.CONSULTER'] },
      { vers: '/rapprochements', libelle: 'Rapprochement dépositaire', icone: FileCheck2, droits: ['COMPTE.SUSPENS.CONSULTER'] },
      { vers: '/suspens', libelle: 'Suspens de rapprochement', icone: GitCompare, droits: ['COMPTE.SUSPENS.CONSULTER'] },
    ],
  },
  {
    id: 'comptabilite',
    titre: 'Comptabilité',
    liens: [{ vers: '/comptabilite', libelle: 'Écritures et exports Sage', icone: BookOpen, droits: ['COMPTA.CONSULTER'] }],
  },
  {
    id: 'reporting',
    titre: 'Reporting',
    liens: [
      { vers: '/reporting', libelle: 'Bibliothèque d’états', icone: Library, droits: ['REPORTING.CONSULTER'] },
      { vers: '/mailing', libelle: 'Mailing', icone: Mail, droits: ['MAILING.CONSULTER'] },
    ],
  },
  {
    id: 'referentiels',
    titre: 'Référentiels',
    liens: [
      { vers: '/marches', libelle: 'Marchés boursiers', icone: Globe2, droits: DROITS_MARCHES },
      { vers: '/instruments', libelle: 'Instruments financiers', icone: Landmark, droits: ['REFERENTIEL.TITRES.CONSULTER'] },
      { vers: '/tombees', libelle: 'Tombées de coupons', icone: CalendarRange, droits: ['REFERENTIEL.TITRES.CONSULTER'] },
      { vers: '/societes', libelle: 'Sociétés', icone: Factory, droits: ['REFERENTIEL.SOCIETES.CONSULTER'] },
      { vers: '/administration/agences', libelle: 'Agences', icone: Building2, droits: ['ADMIN.REFERENTIELS.CONSULTER'] },
      { vers: '/parametres/listes', libelle: 'Listes de valeurs', icone: ListChecks, droits: ['REFERENTIEL.PARAMETRES.CONSULTER'] },
      { vers: '/parametres/tables', libelle: 'Tables de référence', icone: Database, droits: ['REFERENTIEL.PARAMETRES.CONSULTER'] },
      { vers: '/parametres/calendriers', libelle: 'Calendriers et jours fériés', icone: CalendarDays, droits: ['REFERENTIEL.PARAMETRES.CONSULTER'] },
      { vers: '/parametres/sdb', libelle: 'Paramètres SDB', icone: Settings2, droits: ['REFERENTIEL.PARAMETRES.CONSULTER'] },
    ],
  },
  {
    id: 'conformite',
    titre: 'Conformité',
    liens: [
      { vers: '/conformite/alertes', libelle: 'Corbeille d’alertes LAB-FT', icone: ShieldAlert, droits: ['CONFORMITE.ALERTES.CONSULTER'] },
      { vers: '/conformite/surveillance', libelle: 'Surveillance des clients', icone: Eye, droits: ['CONFORMITE.ALERTES.CONSULTER'] },
      { vers: '/conformite/declarations', libelle: 'Déclarations de soupçon', icone: FileWarning, droits: ['CONFORMITE.ALERTES.CONSULTER'] },
      { vers: '/conformite/historiques', libelle: 'Historiques des transactions', icone: History, droits: ['CONFORMITE.ALERTES.CONSULTER'] },
      { vers: '/conformite/listes', libelle: 'Listes et filtrage', icone: UserSearch, droits: ['CONFORMITE.ALERTES.CONSULTER'] },
      { vers: '/administration/alertes', libelle: 'Alertes et LAB-FT', icone: Bell, droits: ['ADMIN.ALERTES.CONSULTER'] },
      { vers: '/administration/journal', libelle: 'Journal d’audit', icone: ScrollText, droits: ['ADMIN.AUDIT.CONSULTER'] },
    ],
  },
  {
    id: 'administration',
    titre: 'Administration',
    liens: [
      { vers: '/administration/utilisateurs', libelle: 'Utilisateurs et rôles', icone: Users, droits: ['ADMIN.UTILISATEURS.CONSULTER'] },
      { vers: '/administration/droits', libelle: 'Droits des rôles', icone: KeyRound, droits: ['ADMIN.ROLES.CONSULTER'] },
      { vers: '/administration/validation', libelle: 'Règles de validation', icone: ShieldCheck, droits: ['ADMIN.VALIDATION.CONSULTER'] },
      { vers: '/administration/securite', libelle: 'Sécurité des accès', icone: LockKeyhole, droits: ['ADMIN.SECURITE.CONSULTER'] },
      { vers: '/administration/supervision', libelle: 'Supervision', icone: FileStack, droits: ['ADMIN.SUPERVISION.CONSULTER'] },
    ],
  },
];
