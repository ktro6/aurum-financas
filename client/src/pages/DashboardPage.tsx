import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Spinner } from '@astryxdesign/core/Spinner';
import {
  formatMonthBR,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters';
import type {
  AccountWithBalance,
  AutoBackupStatusResponse,
  CreditCardWithSummary,
  DashboardData,
  DueSoonItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { MonthPicker } from '@/components/layout/MonthPicker';
import {
  Banner,
  Button,
  Card,
  CollapsibleSection,
  PageHeader,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { DashboardHealthAndCards } from './dashboard/DashboardHealthAndCards';
import {
  FirstAccountModal,
  QuickPayInvoiceModal,
} from './dashboard/DashboardModals';
import { DashboardRecentTransactions } from './dashboard/DashboardRecentTransactions';
import { DashboardTopHero } from './dashboard/DashboardTopHero';

const DashboardAnalyticsCharts = lazy(() =>
  import('@/components/DashboardAnalyticsCharts').then((m) => ({
    default: m.DashboardAnalyticsCharts,
  }))
);

export function DashboardPage({
  refreshKey,
  onOpenQuickAdd,
  onDataChanged,
}: {
  refreshKey: number;
  onOpenQuickAdd: () => void;
  onDataChanged?: () => void;
}) {
  const { notify } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [month, setMonth] = useState(getCurrentYearMonth());
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
  const [backupStatus, setBackupStatus] =
    useState<AutoBackupStatusResponse | null>(null);
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [payingTxId, setPayingTxId] = useState<string | null>(null);

  // Criação rápida da primeira conta (sem sair do Dashboard)
  const [firstAccountModalOpen, setFirstAccountModalOpen] = useState(false);
  const [firstAccountName, setFirstAccountName] = useState('');
  const [firstAccountBalanceCents, setFirstAccountBalanceCents] = useState(0);
  const [creatingAccount, setCreatingAccount] = useState(false);

  // Pagamento rápido de fatura direto do bloco "Vence em breve"
  const [payInvoiceItem, setPayInvoiceItem] = useState<DueSoonItem | null>(
    null
  );
  const [payForm, setPayForm] = useState({
    accountId: '',
    amountCents: 0,
    date: getTodayISO(),
  });
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      await api
        .post('/api/recurring/materialize', { month })
        .catch(() => undefined);
      const [dashRes, accRes, cardRes, backupRes] = await Promise.all([
        api.get<DashboardData>(
          `/api/dashboard?month=${encodeURIComponent(month)}`
        ),
        api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
        api.get<{ cards: CreditCardWithSummary[] }>(
          `/api/cards?month=${encodeURIComponent(month)}`
        ),
        api
          .get<AutoBackupStatusResponse>('/api/data/backups/status')
          .catch(() => null),
      ]);
      setData(dashRes);
      setAccounts(accRes.accounts.filter((a) => !a.archived));
      setCards(cardRes.cards.filter((c) => !c.archived));
      setBackupStatus(backupRes);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o painel.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [month, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const handleCreateFirstAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = firstAccountName.trim();
    if (!trimmed) {
      notify('Informe o nome da conta.', 'error');
      return;
    }

    setCreatingAccount(true);
    try {
      await api.post('/api/accounts', {
        name: trimmed,
        type: 'checking',
        initialBalanceCents: firstAccountBalanceCents,
        includeInTotal: true,
      });
      notify(`Conta "${trimmed}" criada com sucesso.`);
      setFirstAccountName('');
      setFirstAccountBalanceCents(0);
      setFirstAccountModalOpen(false);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível criar a conta.',
        'error'
      );
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleMarkExpensePaid = async (item: DueSoonItem) => {
    if (!item.transactionId) return;
    setPayingTxId(item.transactionId);
    try {
      await api.patch(`/api/transactions/${item.transactionId}/status`, {
        status: 'paid',
      });
      notify(`"${item.title}" marcado como pago.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível marcar como pago.',
        'error'
      );
    } finally {
      setPayingTxId(null);
    }
  };

  const openPayDueInvoice = (item: DueSoonItem) => {
    const preferredAccount =
      item.defaultPaymentAccountId &&
      accounts.some((a) => a.id === item.defaultPaymentAccountId)
        ? item.defaultPaymentAccountId
        : accounts[0]?.id || '';
    setPayForm({
      accountId: preferredAccount,
      amountCents: item.amountCents,
      date: getTodayISO(),
    });
    setPayInvoiceItem(item);
  };

  const handlePayDueInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payInvoiceItem?.cardId || !payInvoiceItem.billingMonth) return;
    setSubmittingPayment(true);
    try {
      await api.post(`/api/cards/${payInvoiceItem.cardId}/pay-invoice`, {
        billingMonth: payInvoiceItem.billingMonth,
        accountId: payForm.accountId,
        amountCents: payForm.amountCents,
        date: payForm.date,
      });
      notify('Pagamento da fatura registrado sem duplicidade de despesa.');
      setPayInvoiceItem(null);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível pagar a fatura.',
        'error'
      );
    } finally {
      setSubmittingPayment(false);
    }
  };

  const isCurrentCalendarMonth = month === getCurrentYearMonth();
  const hasAccounts = accounts.length > 0;

  return (
    <div>
      <PageHeader
        title="Visão Geral"
        subtitle={`Quanto você pode gastar agora e resumo de ${formatMonthBR(month)}`}
        rightSlot={<MonthPicker month={month} onChange={setMonth} />}
      />

      {user?.role === 'admin' &&
        backupStatus &&
        backupStatus.isStale &&
        backupStatus.daysSinceLastBackup !== null && (
          <div className="mb-4">
            <Banner
              status="warning"
              title={`Último backup realizado há ${backupStatus.daysSinceLastBackup} dia(s)`}
              description="Seu backup está acima do limite configurado. Acesse Ferramentas → Backup para gerar um snapshot SQLite agora."
              endContent={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate('/ferramentas?tab=backup')}
                >
                  Abrir Backup
                </Button>
              }
            />
          </div>
        )}

      <DashboardTopHero
        month={month}
        isCurrentCalendarMonth={isCurrentCalendarMonth}
        loading={loading}
        data={data}
        cards={cards}
        payingTxId={payingTxId}
        onNavigate={(path) => navigate(path)}
        onOpenPayDueInvoice={openPayDueInvoice}
        onMarkExpensePaid={(item) => void handleMarkExpensePaid(item)}
      />

      <DashboardHealthAndCards
        month={month}
        loading={loading}
        data={data}
        cards={cards}
        onNavigate={(path) => navigate(path)}
      />

      <DashboardRecentTransactions
        loading={loading}
        data={data}
        hasAccounts={hasAccounts}
        onNavigate={(path) => navigate(path)}
        onOpenQuickAdd={onOpenQuickAdd}
        onOpenFirstAccount={() => setFirstAccountModalOpen(true)}
      />

      {/* Seção recolhível secundária: gráficos históricos, despesas por categoria (rosca/barras) e previsão de faturas */}
      <Card data-tour="dashboard-analytics" className="py-4 px-5 sm:px-6">
        <CollapsibleSection
          title="Análises e Histórico (6 meses)"
          hint="Receitas vs. Despesas, categorias e previsão de faturas"
          isOpen={analyticsOpen}
          onOpenChange={setAnalyticsOpen}
          className="border-t-0 pt-0"
        >
          {analyticsOpen && (
            <Suspense
              fallback={
                <div className="py-10 flex items-center justify-center">
                  <Spinner size="md" label="Carregando gráficos..." />
                </div>
              }
            >
              <DashboardAnalyticsCharts
                data={data}
                month={month}
                onNavigateToInvoices={() => navigate('/carteira?tab=faturas')}
              />
            </Suspense>
          )}
        </CollapsibleSection>
      </Card>

      <FirstAccountModal
        open={firstAccountModalOpen}
        name={firstAccountName}
        balanceCents={firstAccountBalanceCents}
        submitting={creatingAccount}
        onNameChange={setFirstAccountName}
        onBalanceChange={setFirstAccountBalanceCents}
        onClose={() => setFirstAccountModalOpen(false)}
        onSubmit={handleCreateFirstAccount}
      />

      <QuickPayInvoiceModal
        item={payInvoiceItem}
        accounts={accounts}
        payForm={payForm}
        setPayForm={setPayForm}
        submitting={submittingPayment}
        onClose={() => setPayInvoiceItem(null)}
        onSubmit={handlePayDueInvoice}
      />
    </div>
  );
}
