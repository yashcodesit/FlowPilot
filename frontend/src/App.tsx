import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Routes, Route, Outlet, useLocation } from 'react-router-dom';
import { LandingPage } from './pages/LandingPage';
import './pages/landing.css';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppLayout } from './components/layout/AppLayout';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { RecoveryPage } from './pages/RecoveryPage';
import { PrivacyPage } from './pages/PrivacyPage';
const SamplePage = React.lazy(() => import('./pages/SamplePage'));
import { RegisterPage } from './pages/RegisterPage';
import { NotFoundPage } from './pages/NotFoundPage';

const DashboardPage = React.lazy(() => import('./pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const WorkflowBuilderPage = React.lazy(() => import('./pages/WorkflowBuilderPage').then(m => ({ default: m.WorkflowBuilderPage })));
const WorkflowDetailPage = React.lazy(() => import('./pages/WorkflowDetailPage').then(m => ({ default: m.WorkflowDetailPage })));

const PublicHome = () => {
  const { isAuthenticated, token } = useAuth();
  // ProtectedRoute handles session restoration and retries while the API wakes up.
  return isAuthenticated || token ? <Navigate to="/dashboard" replace /> : <LandingPage />;
};

function RouteMetadata() {
  const { pathname } = useLocation();
  useEffect(() => {
    const home = pathname === '/';
    document.querySelector('meta[name="robots"]')?.setAttribute('content', home ? 'index,follow' : 'noindex,follow');
    const titles: Record<string, string> = {
      '/sample': 'Sample project', '/privacy': 'Privacy', '/forgot-password': 'Request reset', '/reset-password': 'Reset password',
      '/login': 'Log in', '/register': 'Create an account', '/dashboard': 'Dashboard', '/builder': 'Workflow builder',
    };
    document.title = home ? 'FlowPilot | AI Workflow Planner' : `${titles[pathname] || 'Workflow'} | FlowPilot`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) canonical.href = new URL(pathname, canonical.href).href;
  }, [pathname]);
  return null;
}

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <AuthProvider>
        <RouteMetadata />
        <Routes>
          <Route path="/" element={<PublicHome />} />
          <Route element={<AppLayout><React.Suspense fallback={<p role="status">Loading page…</p>}><Outlet /></React.Suspense></AppLayout>}>
            {/* Public Auth Routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<RecoveryPage key="request" />} />
            <Route path="/reset-password" element={<RecoveryPage key="reset" reset />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/sample" element={<SamplePage />} />
            <Route path="/register" element={<RegisterPage />} />

            {/* Protected App Routes */}
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/builder"
              element={
                <ProtectedRoute>
                  <WorkflowBuilderPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/workflows/:workflowId"
              element={
                <ProtectedRoute>
                  <WorkflowDetailPage />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
};

export default App;
