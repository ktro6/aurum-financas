import React, { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Spinner } from '@astryxdesign/core/Spinner';
import { AuthProvider, useAuth } from '@/lib/auth';
import { ThemeProvider } from '@/lib/theme';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';

const AppShell = lazy(() =>
  import('@/components/layout/AppShell').then((m) => ({
    default: m.AppShell,
  }))
);
const QuickAddModal = lazy(() =>
  import('@/components/layout/QuickAddFab').then((m) => ({
    default: m.QuickAddModal,
  }))
);
const SetupPage = lazy(() =>
  import('@/pages/SetupPage').then((m) => ({ default: m.SetupPage }))
);
const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const WalletPage = lazy(() =>
  import('@/pages/WalletPage').then((m) => ({ default: m.WalletPage }))
);
const TransactionsPage = lazy(() =>
  import('@/pages/TransactionsPage').then((m) => ({
    default: m.TransactionsPage,
  }))
);
const BudgetPage = lazy(() =>
  import('@/pages/BudgetPage').then((m) => ({ default: m.BudgetPage }))
);
const GoalsPage = lazy(() =>
  import('@/pages/GoalsPage').then((m) => ({ default: m.GoalsPage }))
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

function FullscreenFallback({ label = 'Carregando Aurum Finanças...' }: { label?: string }) {
  return (
    <div className="min-h-screen aurum-canvas flex items-center justify-center">
      <Spinner size="lg" label={label} />
    </div>
  );
}

function RouteFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center py-12">
      <Spinner size="md" label="Carregando tela..." />
    </div>
  );
}

function AppRoutes() {
  const { loading, needsSetup, user } = useAuth();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddMounted, setQuickAddMounted] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const triggerRefresh = () => setRefreshKey((k) => k + 1);
  const openQuickAdd = () => {
    setQuickAddMounted(true);
    setQuickAddOpen(true);
  };

  if (loading) {
    return <FullscreenFallback />;
  }

  if (needsSetup) {
    return (
      <Suspense fallback={<FullscreenFallback />}>
        <Routes>
          <Route path="*" element={<SetupPage />} />
        </Routes>
      </Suspense>
    );
  }

  if (!user) {
    return (
      <Suspense fallback={<FullscreenFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<FullscreenFallback />}>
      <AppShell
        onQuickAdd={openQuickAdd}
        isModalOpen={quickAddOpen}
        refreshKey={refreshKey}
      >
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route
              path="/"
              element={
                <DashboardPage
                  refreshKey={refreshKey}
                  onOpenQuickAdd={openQuickAdd}
                  onDataChanged={triggerRefresh}
                />
              }
            />
            <Route
              path="/carteira"
              element={
                <WalletPage
                  refreshKey={refreshKey}
                  onDataChanged={triggerRefresh}
                />
              }
            />
            <Route
              path="/lancamentos"
              element={
                <TransactionsPage
                  refreshKey={refreshKey}
                  onOpenQuickAdd={openQuickAdd}
                  onDataChanged={triggerRefresh}
                />
              }
            />
            <Route path="/orcamento" element={<BudgetPage refreshKey={refreshKey} />} />
            <Route
              path="/metas"
              element={
                <GoalsPage
                  refreshKey={refreshKey}
                  onDataChanged={triggerRefresh}
                />
              }
            />
            <Route
              path="/ferramentas"
              element={
                <SettingsPage
                  refreshKey={refreshKey}
                  onDataChanged={triggerRefresh}
                />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>

      {quickAddMounted && (
        <Suspense fallback={null}>
          <QuickAddModal
            open={quickAddOpen}
            onClose={() => setQuickAddOpen(false)}
            onSuccess={triggerRefresh}
          />
        </Suspense>
      )}
    </Suspense>
  );
}

export { AppErrorBoundary };

export function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  );
}
