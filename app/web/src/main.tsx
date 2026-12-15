import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './Layout';
import Accueil from './pages/Accueil';
import Agences from './pages/Agences';
import Alertes from './pages/Alertes';
import SecuriteAcces from './pages/SecuriteAcces';
import ReglesValidation from './pages/ReglesValidation';
import Supervision from './pages/Supervision';
import ChangementMotDePasse from './pages/ChangementMotDePasse';
import Connexion from './pages/Connexion';
import DroitsRoles from './pages/DroitsRoles';
import JournalAudit from './pages/JournalAudit';
import Seances from './pages/Seances';
import Utilisateurs from './pages/Utilisateurs';
import Clients from './pages/portefeuille/Clients';
import Comptes from './pages/portefeuille/Comptes';
import FicheClient from './pages/portefeuille/FicheClient';
import EtatsComptes from './pages/portefeuille/EtatsComptes';
import Blocages from './pages/portefeuille/Blocages';
import Ouvertures from './pages/portefeuille/Ouvertures';
import FicheCompte from './pages/portefeuille/FicheCompte';
import Suspens from './pages/portefeuille/Suspens';
import MouvementsEspeces from './pages/operations/MouvementsEspeces';
import VirementsInternes from './pages/operations/VirementsInternes';
import OrdresVirement from './pages/operations/OrdresVirement';
import Echeances from './pages/operations/Echeances';
import Interets from './pages/operations/Interets';
import Placements from './pages/operations/Placements';
import Evenements from './pages/operations/Evenements';
import Facturation from './pages/operations/Facturation';
import Comptabilite from './pages/comptabilite/Comptabilite';
import CorbeilleAlertes from './pages/conformite/CorbeilleAlertes';
import ListesFiltrage from './pages/conformite/ListesFiltrage';
import SurveillanceClients from './pages/conformite/Surveillance';
import HistoriquesTransactions from './pages/conformite/HistoriquesTransactions';
import DeclarationsSoupcon from './pages/conformite/DeclarationsSoupcon';
import OrdresBourse from './pages/bourse/OrdresBourse';
import Souscriptions from './pages/bourse/Souscriptions';
import Negociations from './pages/bourse/Negociations';
import Transferts from './pages/operations/Transferts';
import Nantissements from './pages/operations/Nantissements';
import Successions from './pages/operations/Successions';
import Rapprochements from './pages/portefeuille/Rapprochements';
import { EVENEMENTS_ECHEANCES, ORDRES_VIREMENT } from './fonctionnalites';
import Cotation from './pages/referentiel/Cotation';
import Pricing from './pages/referentiel/Pricing';
import Instruments from './pages/referentiel/Instruments';
import TombeesCoupons from './pages/referentiel/TombeesCoupons';
import Apporteurs from './pages/referentiel/Apporteurs';
import Marches from './pages/referentiel/Marches';
import Societes from './pages/referentiel/Societes';
import Listes from './pages/referentiel/Listes';
import Calendriers from './pages/referentiel/Calendriers';
import CoursChange from './pages/referentiel/CoursChange';
import TablesReference from './pages/referentiel/TablesReference';
import ParametresSdb from './pages/referentiel/ParametresSdb';
import PortefeuilleSdb from './pages/portefeuille/PortefeuilleSdb';
import Bibliotheque from './pages/reporting/Bibliotheque';
import Mailing from './pages/reporting/Mailing';
import { DROITS_MARCHES } from './api';
import { FournisseurSession, useSession } from './session';
import './styles/index.css';

function Protege({ children, droit }: { children: ReactNode; droit?: string | string[] }) {
  const { moi, chargement, peut } = useSession();
  if (chargement) return null;
  if (!moi) return <Navigate to="/connexion" replace />;
  if (moi.doitChangerMotDePasse) return <Navigate to="/mot-de-passe" replace />;
  if (droit && ![droit].flat().some(peut)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FournisseurSession>
      <BrowserRouter>
        <Routes>
          <Route path="/connexion" element={<Connexion />} />
          <Route path="/mot-de-passe" element={<ChangementMotDePasse />} />
          <Route element={<Protege><Layout /></Protege>}>
            <Route index element={<Accueil />} />
            <Route path="seances" element={<Protege droit="SEANCE.CONSULTER"><Seances /></Protege>} />
            <Route path="bourse/ordres" element={<Protege droit="ORDRE.BOURSE.CONSULTER"><OrdresBourse /></Protege>} />
            <Route path="bourse/souscriptions" element={<Protege droit="SOUSCRIPTION.CONSULTER"><Souscriptions /></Protege>} />
            <Route path="bourse/negociations" element={<Protege droit="NEGOCIATION.CONSULTER"><Negociations /></Protege>} />
            <Route path="operations/transferts" element={<Protege droit="TRANSFERT.CONSULTER"><Transferts /></Protege>} />
            <Route path="operations/nantissements" element={<Protege droit="NANTISSEMENT.CONSULTER"><Nantissements /></Protege>} />
            <Route path="operations/successions" element={<Protege droit="SUCCESSION.CONSULTER"><Successions /></Protege>} />
            <Route path="rapprochements" element={<Protege droit="COMPTE.SUSPENS.CONSULTER"><Rapprochements /></Protege>} />
            <Route path="clients" element={<Protege droit="CLIENT.FICHE.CONSULTER"><Clients /></Protege>} />
            <Route path="clients/:id" element={<Protege droit="CLIENT.FICHE.CONSULTER"><FicheClient /></Protege>} />
            <Route path="comptes" element={<Protege droit="COMPTE.FICHE.CONSULTER"><Comptes /></Protege>} />
            <Route path="comptes/:id" element={<Protege droit="COMPTE.FICHE.CONSULTER"><FicheCompte /></Protege>} />
            <Route path="suspensions-clotures" element={<Protege droit="COMPTE.FICHE.CONSULTER"><EtatsComptes /></Protege>} />
            <Route path="blocages" element={<Protege droit="COMPTE.FICHE.CONSULTER"><Blocages /></Protege>} />
            <Route path="ouvertures" element={<Protege droit="CLIENT.FICHE.CONSULTER"><Ouvertures /></Protege>} />
            <Route path="suspens" element={<Protege droit="COMPTE.SUSPENS.CONSULTER"><Suspens /></Protege>} />
            <Route path="operations/especes" element={<Protege droit="ESPECES.MOUVEMENTS.CONSULTER"><MouvementsEspeces /></Protege>} />
            <Route path="operations/virements-internes" element={<Protege droit="ESPECES.MOUVEMENTS.CONSULTER"><VirementsInternes /></Protege>} />
            {ORDRES_VIREMENT && (
              <Route path="operations/ordres-virement" element={<Protege droit="ESPECES.MOUVEMENTS.CONSULTER"><OrdresVirement /></Protege>} />
            )}
            {EVENEMENTS_ECHEANCES && (
              <Route path="operations/echeances" element={<Protege droit="EVENEMENT.ECHEANCE.CONSULTER"><Echeances /></Protege>} />
            )}
            <Route
              path="operations/evenements"
              element={<Protege droit={['EVENEMENT.VALEUR.CONSULTER', 'EVENEMENT.ECHEANCE.CONSULTER']}><Evenements /></Protege>}
            />
            <Route path="operations/interets" element={<Protege droit="ESPECES.INTERETS.CONSULTER"><Interets /></Protege>} />
            <Route path="operations/placements" element={<Protege droit="PLACEMENT.CONSULTER"><Placements /></Protege>} />
            <Route path="operations/facturation" element={<Protege droit="FACTURATION.CONSULTER"><Facturation /></Protege>} />
            <Route path="comptabilite" element={<Protege droit="COMPTA.CONSULTER"><Comptabilite /></Protege>} />
            <Route path="conformite/alertes" element={<Protege droit="CONFORMITE.ALERTES.CONSULTER"><CorbeilleAlertes /></Protege>} />
            <Route path="conformite/surveillance" element={<Protege droit="CONFORMITE.ALERTES.CONSULTER"><SurveillanceClients /></Protege>} />
            <Route path="conformite/declarations" element={<Protege droit="CONFORMITE.ALERTES.CONSULTER"><DeclarationsSoupcon /></Protege>} />
            <Route path="conformite/historiques" element={<Protege droit="CONFORMITE.ALERTES.CONSULTER"><HistoriquesTransactions /></Protege>} />
            <Route path="conformite/listes" element={<Protege droit="CONFORMITE.ALERTES.CONSULTER"><ListesFiltrage /></Protege>} />
            <Route path="reporting" element={<Protege droit="REPORTING.CONSULTER"><Bibliotheque /></Protege>} />
            <Route path="mailing" element={<Protege droit="MAILING.CONSULTER"><Mailing /></Protege>} />
            <Route path="cotation" element={<Protege droit="REFERENTIEL.COURS.CONSULTER"><Cotation /></Protege>} />
            <Route path="pricing" element={<Protege droit="REFERENTIEL.PRICING.CONSULTER"><Pricing /></Protege>} />
            <Route path="instruments" element={<Protege droit="REFERENTIEL.TITRES.CONSULTER"><Instruments /></Protege>} />
            <Route path="tombees" element={<Protege droit="REFERENTIEL.TITRES.CONSULTER"><TombeesCoupons /></Protege>} />
            <Route path="marches" element={<Protege droit={DROITS_MARCHES}><Marches /></Protege>} />
            <Route path="societes" element={<Protege droit="REFERENTIEL.SOCIETES.CONSULTER"><Societes /></Protege>} />
            <Route path="apporteurs" element={<Protege droit="REFERENTIEL.SOCIETES.CONSULTER"><Apporteurs /></Protege>} />
            <Route path="parametres/listes" element={<Protege droit="REFERENTIEL.PARAMETRES.CONSULTER"><Listes /></Protege>} />
            <Route path="parametres/calendriers" element={<Protege droit="REFERENTIEL.PARAMETRES.CONSULTER"><Calendriers /></Protege>} />
            <Route path="parametres/tables" element={<Protege droit="REFERENTIEL.PARAMETRES.CONSULTER"><TablesReference /></Protege>} />
            <Route path="portefeuille-sdb" element={<Protege droit="COMPTE.PORTEFEUILLE_SDB.CONSULTER"><PortefeuilleSdb /></Protege>} />
            <Route path="parametres/sdb" element={<Protege droit="REFERENTIEL.PARAMETRES.CONSULTER"><ParametresSdb /></Protege>} />
            <Route path="cours-change" element={<Protege droit="REFERENTIEL.COURS.CONSULTER"><CoursChange /></Protege>} />
            <Route path="administration/utilisateurs" element={<Protege droit="ADMIN.UTILISATEURS.CONSULTER"><Utilisateurs /></Protege>} />
            <Route path="administration/droits" element={<Protege droit="ADMIN.ROLES.CONSULTER"><DroitsRoles /></Protege>} />
            <Route path="administration/journal" element={<Protege droit="ADMIN.AUDIT.CONSULTER"><JournalAudit /></Protege>} />
            <Route path="administration/agences" element={<Protege droit="ADMIN.REFERENTIELS.CONSULTER"><Agences /></Protege>} />
            <Route path="administration/validation" element={<Protege droit="ADMIN.VALIDATION.CONSULTER"><ReglesValidation /></Protege>} />
            <Route path="administration/alertes" element={<Protege droit="ADMIN.ALERTES.CONSULTER"><Alertes /></Protege>} />
            <Route path="administration/supervision" element={<Protege droit="ADMIN.SUPERVISION.CONSULTER"><Supervision /></Protege>} />
            <Route path="administration/securite" element={<Protege droit="ADMIN.SECURITE.CONSULTER"><SecuriteAcces /></Protege>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </FournisseurSession>
  </StrictMode>,
);
