import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { StoreProvider } from './state/store';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Clients from './pages/Clients';
import ClientDetail from './pages/ClientDetail';
import Instruments from './pages/Instruments';
import NewOperation from './pages/NewOperation';
import Validation from './pages/Validation';
import Reconciliation from './pages/Reconciliation';
import Simulator from './pages/Simulator';
import Compliance from './pages/Compliance';
import Extranet from './pages/Extranet';
import Orders from './pages/Orders';
import Auctions from './pages/Auctions';
import AssetManagement from './pages/AssetManagement';
import Pricing from './pages/Pricing';
import Accounting from './pages/Accounting';
import Reporting from './pages/Reporting';

export default function App() {
  return (
    <StoreProvider>
      <HashRouter>
        <Routes>
          <Route path="/" element={<Login />} />
          <Route path="/extranet" element={<Extranet />} />
          <Route path="/app" element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="clients" element={<Clients />} />
            <Route path="clients/:id" element={<ClientDetail />} />
            <Route path="instruments" element={<Instruments />} />
            <Route path="operations/nouvelle" element={<NewOperation />} />
            <Route path="validation" element={<Validation />} />
            <Route path="rapprochements" element={<Reconciliation />} />
            <Route path="simulateur" element={<Simulator />} />
            <Route path="conformite" element={<Compliance />} />
            <Route path="ordres" element={<Orders />} />
            <Route path="adjudications" element={<Auctions />} />
            <Route path="gestion-actifs" element={<AssetManagement />} />
            <Route path="pricing" element={<Pricing />} />
            <Route path="comptabilite" element={<Accounting />} />
            <Route path="reporting" element={<Reporting />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </StoreProvider>
  );
}
