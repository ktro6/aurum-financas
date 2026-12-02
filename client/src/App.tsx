import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Spinner } from '@astryxdesign/core/Spinner';
import { AuthProvider, useAuth } from '@/lib/auth';
import { ThemeProvider } from '@/lib/theme';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';
import { AppShell } from '@/components/layout/AppShell';
import { QuickAddModal } from '@/components/layout/QuickAddFab';
import { SetupPage } from '@/pages/SetupPage';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { WalletPage } from '@/pages/WalletPage';
import { TransactionsPage } from '@/pages/TransactionsPage';
import { BudgetPage } from '@/pages/BudgetPage';
import { GoalsPage } from '@/pages/GoalsPage';
import { SettingsPage } from '@/pages/SettingsPage';

function AppRoutes() {
  const { loading, needsSetup, user } = useAuth();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const triggerRefresh = () => setRefreshKey((k) => k + 1);

  if (loading) {
    return (
      <div className="min-h-screen aurum-canvas flex items-center justify-center">
        <Spinner size="lg" label="Carregando Aurum Finanças..." />
      </div>
    );
  }

  if (needsSetup) {
    return (
      <Routes>
        <Route path="*" element={<SetupPage />} />
      </Routes>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <>
      <AppShell
        onQuickAdd={() => setQuickAddOpen(true)}
        isModalOpen={quickAddOpen}
      >
        <Routes>
          <Route
            path="/"
            element={
              <DashboardPage
                refreshKey={refreshKey}
                onOpenQuickAdd={() => setQuickAddOpen(true)}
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
                onOpenQuickAdd={() => setQuickAddOpen(true)}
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
      </AppShell>

      <QuickAddModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onSuccess={triggerRefresh}
      />
    </>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen aurum-canvas flex flex-col items-center justify-center gap-4 p-6 text-center">
          <h1 className="text-lg font-bold text-[var(--text-primary)]">
            Algo inesperado aconteceu ao renderizar esta tela.
          </h1>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-[var(--accent-gold)] text-[#09090B] font-semibold text-sm cursor-pointer"
          >
            Recarregar aplicativo
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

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
