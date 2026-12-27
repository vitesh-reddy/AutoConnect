import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import AppShell from './components/layout/AppShell.jsx';
import { WorkbenchProvider } from './context/WorkbenchContext.jsx';
import ActivityPage from './pages/ActivityPage.jsx';
import ConnectionsPage from './pages/ConnectionsPage.jsx';
import GuidePage from './pages/GuidePage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import ReviewPage from './pages/ReviewPage.jsx';
import SearchPage from './pages/SearchPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <WorkbenchProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<LandingPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/connections" element={<ConnectionsPage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </WorkbenchProvider>
    </BrowserRouter>
  );
}
