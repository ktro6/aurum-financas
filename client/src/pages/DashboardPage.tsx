import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Plus,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@astryxdesign/core/Badge';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { formatDayMonthBR } from '@shared/card-cycle';
import {
  formatBRL,
  formatDateBR,
  formatMonthBR,
  formatMonthShortBR,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters';
import type {
  AccountWithBalance,
  CreditCardWithSummary,
  DashboardData,
  DueSoonItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { getIncomeSourceBadgeLabel } from '@/components/AuvpBudgetSection';
import { EmergencyFundCard } from '@/components/EmergencyFundCard';
import { MonthPicker } from '@/components/layout/MonthPicker';
import {
  Button,
  Card,
  CollapsibleSection,
  CurrencyInput,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  TableSkeleton,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

function formatDueDaysLabel(
  daysUntilDue: number,
  dueDate: string,
  isOverdue?: boolean
): string {
  if (isOverdue || daysUntilDue < 0) {
    const overdueDays = Math.abs(daysUntilDue);
    return `Atrasada (${overdueDays}d) · venceu ${formatDayMonthBR(dueDate)}`;
  }
  if (daysUntilDue === 0) return 'Vence hoje';
  if (daysUntilDue === 1) return 'Amanhã';
  return `Vence ${formatDayMonthBR(dueDate)}`;
}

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
  const navigate = useNavigate();
  const [month, setMonth] = useState(getCurrentYearMonth());
  const [chartType, setChartType] = useState<'donut' | 'bar'>('donut');
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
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
  const [payInvoiceItem, setPayInvoiceItem] = useState<DueSoonItem | null>(null);
  const [payForm, setPayForm] = useState({
    accountId: '',
    amountCents: 0,
    date: getTodayISO(),
  });
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      await api.post('/api/recurring/materialize', { month }).catch(() => undefined);
      const [dashRes, accRes, cardRes] = await Promise.all([
        api.get<DashboardData>(`/api/dashboard?month=${encodeURIComponent(month)}`),
        api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
        api.get<{ cards: CreditCardWithSummary[] }>(`/api/cards?month=${encodeURIComponent(month)}`),
      ]);
      setData(dashRes);
      setAccounts(accRes.accounts.filter((a) => !a.archived));
      setCards(cardRes.cards.filter((c) => !c.archived));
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
        err instanceof Error ? err.message : 'Não foi possível marcar como pago.',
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

  const summary = data?.summary;
  const freeNow = data?.freeNow;
  const dueSoon = data?.dueSoon ?? [];
  const monthBalance = summary?.monthBalanceCents ?? 0;
  const isCurrentCalendarMonth = month === getCurrentYearMonth();
  const hasAccounts = accounts.length > 0;

  const closedDueTotalCents = cards.reduce(
    (sum, c) => sum + c.closedInvoiceOpenCents,
    0
  );
  const openAccumulatingTotalCents = cards.reduce(
    (sum, c) => sum + c.openInvoiceOpenCents,
    0
  );
  const nextPayableInvoicesTotalCents = cards.reduce(
    (sum, c) =>
      sum +
      (c.closedInvoiceOpenCents > 0
        ? c.closedInvoiceOpenCents
        : c.openInvoiceOpenCents),
    0
  );
  const displayedInvoicesKpiCents =
    isCurrentCalendarMonth && cards.length > 0
      ? nextPayableInvoicesTotalCents
      : (summary?.openInvoicesTotalCents ?? 0);

  return (
    <div>
      <PageHeader
        title="Visão Geral"
        subtitle={`Quanto você pode gastar agora e resumo de ${formatMonthBR(month)}`}
        rightSlot={<MonthPicker month={month} onChange={setMonth} />}
      />

      {/* Topo operacional: "Livre agora" + "Vence em breve (7 dias)" */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 mb-5 items-stretch">
        {/* Card Líder — Livre agora */}
        <Card
          data-tour="dashboard-free-now"
          className="xl:col-span-7 flex flex-col justify-between gap-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-[13px] font-semibold text-[var(--text-secondary)]">
                Livre agora
              </span>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Contas líquidas descontando faturas do ciclo atual e pendências do mês
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/carteira?tab=contas')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-gold)] hover:underline cursor-pointer shrink-0"
            >
              Contas <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading && !data ? (
            <Skeleton className="h-10 w-52" />
          ) : (
            <div
              className={`text-3xl sm:text-[34px] font-extrabold tracking-tight num leading-none ${
                (freeNow?.freeNowCents ?? 0) < 0
                  ? 'text-[var(--accent-danger)]'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {formatBRL(freeNow?.freeNowCents ?? 0)}
            </div>
          )}

          {/* Decomposição transparente em 3 colunas hairline */}
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-[var(--border-subtle)] text-xs">
            <div className="min-w-0">
              <div className="text-[var(--text-muted)] truncate">
                Contas líquidas
              </div>
              <div className="num font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                {formatBRL(freeNow?.liquidBalanceCents ?? 0)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[var(--text-muted)] truncate">
                − Faturas ciclo
              </div>
              <div className="num font-semibold text-[var(--accent-gold)] mt-0.5 truncate">
                {formatBRL(freeNow?.currentCycleInvoicesCents ?? 0)}
              </div>
              {(freeNow?.overdueInvoicesOpenCents ?? 0) > 0 && (
                <div className="text-[10px] font-semibold text-[var(--accent-danger)] num truncate">
                  Inclui {formatBRL(freeNow!.overdueInvoicesOpenCents)} atrasada
                </div>
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[var(--text-muted)] truncate">
                − Pendências mês
              </div>
              <div className="num font-semibold text-[var(--accent-danger)] mt-0.5 truncate">
                {formatBRL(freeNow?.pendingAccountExpensesCents ?? 0)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)] text-xs">
            <span className="text-[var(--text-muted)] num">
              Saldo total consolidado:{' '}
              <strong className="text-[var(--text-secondary)]">
                {formatBRL(summary?.totalBalanceCents ?? 0)}
              </strong>
            </span>
            <Badge
              variant={monthBalance >= 0 ? 'success' : 'error'}
              label={
                <span className="num font-bold">
                  Balanço {formatMonthShortBR(month)}:{' '}
                  {formatBRL(monthBalance, { showSign: true })}
                </span>
              }
            />
          </div>
        </Card>

        {/* Bloco "Vence em breve" (próximos 7 dias) */}
        <Card
          data-tour="dashboard-due-soon"
          className="xl:col-span-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarClock className="w-4 h-4 text-[var(--accent-gold)] shrink-0" />
              <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                Vence em breve
              </h2>
            </div>
            <Badge
              variant={
                dueSoon.some((i) => i.isOverdue)
                  ? 'error'
                  : dueSoon.length > 0
                    ? 'warning'
                    : 'neutral'
              }
              label={
                dueSoon.some((i) => i.isOverdue)
                  ? `${dueSoon.filter((i) => i.isOverdue).length} atrasada(s) · ${dueSoon.length} total`
                  : dueSoon.length > 0
                    ? `${dueSoon.length} nos próx. 7d`
                    : 'Próximos 7 dias'
              }
            />
          </div>

          {loading && !data ? (
            <div className="space-y-2.5">
              <Skeleton className="h-10 rounded-lg" />
              <Skeleton className="h-10 rounded-lg" index={1} />
            </div>
          ) : dueSoon.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-5 text-xs text-[var(--text-muted)]">
              <CheckCircle2 className="w-5 h-5 text-[var(--accent-emerald)] mb-1.5" />
              <span>Nenhuma fatura ou conta pendente vence nos próximos 7 dias.</span>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] max-h-[210px] overflow-y-auto pr-0.5">
              {dueSoon.map((item) => (
                <div
                  key={item.id}
                  className="py-2.5 first:pt-2.5 last:pb-0 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            item.kind === 'invoice'
                              ? item.cardColor || 'var(--accent-gold)'
                              : item.categoryColor || 'var(--accent-danger)',
                        }}
                      />
                      <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {item.title}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 num truncate">
                      <span
                        className={
                          item.isOverdue
                            ? 'text-[var(--accent-danger)] font-semibold'
                            : item.daysUntilDue <= 1
                              ? 'text-[var(--accent-warning)] font-semibold'
                              : undefined
                        }
                      >
                        {formatDueDaysLabel(
                          item.daysUntilDue,
                          item.dueDate,
                          item.isOverdue
                        )}
                      </span>{' '}
                      · {item.subtitle}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="num text-xs font-bold text-[var(--text-primary)] whitespace-nowrap">
                      {formatBRL(item.amountCents)}
                    </span>
                    {item.kind === 'invoice' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openPayDueInvoice(item)}
                      >
                        Pagar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        isLoading={payingTxId === item.transactionId}
                        onClick={() => void handleMarkExpensePaid(item)}
                      >
                        Pago
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {dueSoon.length > 0 && (
            <div className="flex items-center justify-between pt-2.5 border-t border-[var(--border-subtle)] text-xs">
              <span className="text-[var(--text-muted)]">Total próx. 7 dias</span>
              <span className="num font-bold text-[var(--accent-gold)]">
                {formatBRL(dueSoon.reduce((s, i) => s + i.amountCents, 0))}
              </span>
            </div>
          )}
        </Card>
      </div>

      {/* 3 KPIs mensais clicáveis com deep-link inteligente */}
      <div
        data-tour="dashboard-kpis"
        className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-6"
      >
        <Card
          interactive
          aria-label="Ver receitas no extrato"
          onClick={() => navigate('/lancamentos?tab=lancamentos&type=income')}
          className="p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between text-xs sm:text-[13px] font-medium text-[var(--text-secondary)]">
            <span>Receitas ({formatMonthShortBR(month)})</span>
            <ArrowUpRight className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
          </div>
          <div className="mt-2">
            {loading && !data ? (
              <Skeleton className="h-7 w-24" index={1} />
            ) : (
              <div className="text-lg sm:text-xl font-bold num text-[var(--accent-emerald)] truncate">
                {formatBRL(summary?.monthIncomeCents ?? 0)}
              </div>
            )}
            <div className="text-[11px] sm:text-xs text-[var(--text-muted)] mt-1 num truncate">
              {summary?.pendingIncomeCents
                ? `Pend.: ${formatBRL(summary.pendingIncomeCents)}`
                : 'Tudo recebido'}
            </div>
          </div>
        </Card>

        <Card
          interactive
          aria-label="Ver despesas no extrato"
          onClick={() => navigate('/lancamentos?tab=lancamentos&type=expense')}
          className="p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between text-xs sm:text-[13px] font-medium text-[var(--text-secondary)]">
            <span>Despesas ({formatMonthShortBR(month)})</span>
            <ArrowDownLeft className="w-4 h-4 text-[var(--accent-danger)] shrink-0" />
          </div>
          <div className="mt-2">
            {loading && !data ? (
              <Skeleton className="h-7 w-24" index={2} />
            ) : (
              <div className="text-lg sm:text-xl font-bold num text-[var(--accent-danger)] truncate">
                {formatBRL(summary?.monthExpenseCents ?? 0)}
              </div>
            )}
            <div className="text-[11px] sm:text-xs text-[var(--text-muted)] mt-1 num truncate">
              {summary?.pendingExpenseCents
                ? `Pend.: ${formatBRL(summary.pendingExpenseCents)}`
                : 'Em dia'}
            </div>
          </div>
        </Card>

        <Card
          interactive
          aria-label="Abrir faturas dos cartões"
          onClick={() => navigate('/carteira?tab=faturas')}
          className="col-span-2 sm:col-span-1 p-4 sm:p-5 flex sm:flex-col items-center sm:items-stretch justify-between gap-2"
        >
          <div className="flex items-center gap-2 sm:justify-between text-xs sm:text-[13px] font-medium text-[var(--text-secondary)]">
            <CreditCard className="w-4 h-4 text-[var(--accent-gold)] sm:order-2 shrink-0" />
            <span>
              {isCurrentCalendarMonth && cards.length > 0
                ? 'Próximas Faturas'
                : 'Faturas em Aberto'}
            </span>
          </div>
          <div className="text-right sm:text-left sm:mt-2">
            {loading && !data ? (
              <Skeleton className="h-7 w-24" index={3} />
            ) : (
              <div className="text-lg sm:text-xl font-bold num text-[var(--accent-gold)]">
                {formatBRL(displayedInvoicesKpiCents)}
              </div>
            )}
            <div className="text-[11px] sm:text-xs text-[var(--text-muted)] sm:mt-1 num truncate">
              {isCurrentCalendarMonth && closedDueTotalCents > 0
                ? `Fechada: ${formatBRL(closedDueTotalCents)}`
                : isCurrentCalendarMonth && openAccumulatingTotalCents > 0
                  ? 'Aberta · acumulando'
                  : 'Abrir faturas →'}
            </div>
          </div>
        </Card>
      </div>

      {/* Saúde Financeira + Planejamento único (6 Baldes) */}
      <div
        data-tour="dashboard-health"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6 items-stretch"
      >
        <div className="lg:col-span-6 flex">
          <EmergencyFundCard
            compact
            data={data?.emergencyFund ?? null}
            loading={loading && !data}
            onNavigate={() => navigate('/metas')}
          />
        </div>

        <Card
          interactive
          aria-label="Abrir Divisão da Renda em 6 Baldes"
          onClick={() => navigate('/orcamento?tab=divisao')}
          className="lg:col-span-6 h-full flex flex-col justify-between gap-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Divisão da Renda — 6 Baldes
                </h2>
                {data?.auvpBudget && data.auvpBudget.incomeSource !== 'none' && (
                  <Badge
                    variant="neutral"
                    label={getIncomeSourceBadgeLabel(
                      data.auvpBudget.incomeSource
                    )}
                  />
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 num truncate">
                {data?.auvpBudget && data.auvpBudget.incomeBaseCents > 0
                  ? `${formatBRL(data.auvpBudget.incomeBaseCents)} · ${data.auvpBudget.overallPercentUsed}% alocado`
                  : `Divisão percentual de ${formatMonthBR(month)}`}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-gold)] shrink-0">
              Abrir <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </div>

          {loading && !data ? (
            <Skeleton className="h-28 rounded-lg" />
          ) : data?.auvpBudget ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
              {data.auvpBudget.buckets.map((bucket) => {
                const barVariant =
                  bucket.kind === 'saving'
                    ? bucket.health === 'healthy'
                      ? 'success'
                      : 'accent'
                    : bucket.health === 'exceeded'
                      ? 'error'
                      : bucket.health === 'warning' ||
                          bucket.health === 'critical'
                        ? 'warning'
                        : 'success';
                return (
                  <div key={bucket.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span className="font-semibold text-[var(--text-secondary)] truncate">
                        {bucket.shortLabel}
                      </span>
                      <span className="num text-[11px] text-[var(--text-muted)] shrink-0">
                        {bucket.percentOfIncome}%/{bucket.targetPercent}%
                      </span>
                    </div>
                    <ProgressBar
                      label={bucket.label}
                      isLabelHidden
                      value={Math.min(100, bucket.percentOfTarget)}
                      max={100}
                      variant={barVariant}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}

          {data?.auvpBudget && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)] text-xs">
              {(() => {
                const freedom = data.auvpBudget.buckets.find(
                  (b) => b.key === 'financial_freedom'
                );
                if (!freedom) return null;
                return (
                  <>
                    <span className="text-[var(--text-muted)]">
                      Liberdade Financeira (meta {freedom.targetPercent}%)
                    </span>
                    <span
                      className={`font-bold num ${
                        freedom.health === 'healthy'
                          ? 'text-[var(--accent-emerald)]'
                          : 'text-[var(--accent-gold)]'
                      }`}
                    >
                      {formatBRL(freedom.actualCents)} ({freedom.percentOfIncome}%)
                    </span>
                  </>
                );
              })()}
            </div>
          )}
        </Card>
      </div>

      {/* Cartões de Crédito: leitura rápida Fechada vs. Aberta */}
      {cards.length > 0 && (
        <Card data-tour="dashboard-cards" className="mb-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                Cartões de Crédito
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Situação real da fatura fechada e da fatura aberta em acumulação
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/carteira?tab=faturas')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-gold)] hover:underline cursor-pointer shrink-0"
            >
              Ver faturas <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {cards.map((card) => (
              <div
                key={card.id}
                className="py-3.5 first:pt-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: `${card.color}22`,
                      color: card.color,
                    }}
                  >
                    <CreditCard className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                      {card.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] num">
                      Disp.: {formatBRL(card.availableLimitCents)} de{' '}
                      {formatBRL(card.limitCents)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:min-w-[280px] gap-1">
                  {card.closedInvoiceOpenCents > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/carteira?tab=faturas&cardId=${card.id}&month=${card.closedInvoiceMonth}`
                        )
                      }
                      className="flex items-center justify-between gap-3 text-xs py-1 px-2 -mx-2 rounded-md hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                    >
                      <span className="font-semibold text-[var(--accent-warning)] flex items-center gap-1.5 num">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0" />
                        Fechada · vence{' '}
                        {formatDayMonthBR(card.closedInvoiceDueDate)}
                      </span>
                      <span className="num font-bold text-[var(--accent-gold)] whitespace-nowrap">
                        {formatBRL(card.closedInvoiceOpenCents)}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/carteira?tab=faturas&cardId=${card.id}&month=${card.openInvoiceMonth}`
                      )
                    }
                    className="flex items-center justify-between gap-3 text-xs py-1 px-2 -mx-2 rounded-md hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                  >
                    <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-emerald)] shrink-0" />
                      Aberta · acumulando{' '}
                      <span className="text-[var(--text-muted)] num">
                        ({formatMonthShortBR(card.openInvoiceMonth)})
                      </span>
                    </span>
                    <span className="num font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {formatBRL(card.openInvoiceOpenCents)}
                    </span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Últimos lançamentos (ordenados pela data real da transação/criação) */}
      <Card data-tour="dashboard-recent" className="p-0 overflow-hidden mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Últimos Lançamentos
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Registros mais recentes pela data da transação
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('/lancamentos')}
            >
              Ver extrato
            </Button>
            {hasAccounts ? (
              <Button size="sm" onClick={onOpenQuickAdd}>
                <Plus className="w-4 h-4" /> Lançar
              </Button>
            ) : (
              <Button size="sm" onClick={() => setFirstAccountModalOpen(true)}>
                <Plus className="w-4 h-4" /> Criar conta
              </Button>
            )}
          </div>
        </div>

        {loading && !data ? (
          <TableSkeleton rows={4} />
        ) : !hasAccounts && (!data || data.recentTransactions.length === 0) ? (
          <div className="p-6">
            <EmptyState
              icon={<Wallet className="w-6 h-6" />}
              title="Adicione sua primeira conta para começar"
              description="Crie sua conta principal em poucos segundos informando apenas nome e saldo atual — sem sair desta tela."
              action={
                <Button onClick={() => setFirstAccountModalOpen(true)}>
                  <Plus className="w-4 h-4" /> Criar primeira conta
                </Button>
              }
            />
          </div>
        ) : !data || data.recentTransactions.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Wallet className="w-6 h-6" />}
              title="Nenhum lançamento registrado ainda"
              description="Registre sua primeira receita, despesa ou compra no cartão para acompanhar seu fluxo diário."
              action={
                <Button onClick={onOpenQuickAdd}>
                  <Plus className="w-4 h-4" /> Novo lançamento
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* Lista mobile nativa sem scroll horizontal */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {data.recentTransactions.map((tx) => (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => navigate('/lancamentos')}
                  className="w-full text-left flex items-center justify-between gap-3 px-4 py-3.5 active:bg-[var(--bg-surface-elevated)] hover:bg-[var(--bg-surface-elevated)]/40 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            tx.categoryColor || 'var(--accent-gold)',
                        }}
                      />
                      <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
                        {tx.description}
                      </span>
                      {tx.installmentNumber && tx.installmentTotal && (
                        <Badge
                          variant="info"
                          label={`${tx.installmentNumber}/${tx.installmentTotal}`}
                        />
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate num">
                      {formatDateBR(tx.date)} ·{' '}
                      {tx.creditCardName || tx.accountName || '—'}
                      {tx.creditCardId &&
                      tx.billingMonth &&
                      tx.billingMonth !== tx.date.slice(0, 7)
                        ? ` · Fatura ${formatMonthShortBR(tx.billingMonth)}`
                        : ''}
                      {tx.categoryName ? ` · ${tx.categoryName}` : ''}
                    </div>
                  </div>
                  <div
                    className="num font-bold text-sm whitespace-nowrap shrink-0"
                    style={{
                      color:
                        tx.type === 'income'
                          ? 'var(--accent-emerald)'
                          : tx.type === 'expense'
                            ? 'var(--accent-danger)'
                            : 'var(--accent-gold)',
                    }}
                  >
                    {tx.type === 'income'
                      ? '+'
                      : tx.type === 'expense'
                        ? '-'
                        : ''}
                    {formatBRL(tx.amountCents)}
                  </div>
                </button>
              ))}
            </div>

            {/* Tabela desktop */}
            <div className="hidden md:block overflow-x-auto px-5 pb-5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="aurum-gold-header text-xs font-bold uppercase tracking-wider">
                    <th className="py-3 px-4 rounded-l-md">Data</th>
                    <th className="py-3 px-4">Descrição</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4">Conta / Cartão</th>
                    <th className="py-3 px-4 text-right rounded-r-md">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                  {data.recentTransactions.map((tx) => (
                    <tr
                      key={tx.id}
                      className="hover:bg-[var(--bg-surface-elevated)]/55 transition-colors"
                    >
                      <td className="py-3.5 px-4 num text-xs text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateBR(tx.date)}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-[var(--text-primary)]">
                        <span className="inline-flex items-center gap-2">
                          <span>{tx.description}</span>
                          {tx.installmentNumber && tx.installmentTotal && (
                            <Badge
                              variant="info"
                              label={`${tx.installmentNumber}/${tx.installmentTotal}`}
                            />
                          )}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                        {tx.categoryName || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                        <span>{tx.creditCardName || tx.accountName || '—'}</span>
                        {tx.creditCardId &&
                          tx.billingMonth &&
                          tx.billingMonth !== tx.date.slice(0, 7) && (
                            <span className="ml-2 text-[11px] text-[var(--text-muted)] num">
                              (Fatura {formatMonthShortBR(tx.billingMonth)})
                            </span>
                          )}
                      </td>
                      <td
                        className="py-3.5 px-4 text-right num font-bold whitespace-nowrap"
                        style={{
                          color:
                            tx.type === 'income'
                              ? 'var(--accent-emerald)'
                              : tx.type === 'expense'
                                ? 'var(--accent-danger)'
                                : 'var(--accent-gold)',
                        }}
                      >
                        {tx.type === 'income'
                          ? '+'
                          : tx.type === 'expense'
                            ? '-'
                            : ''}
                        {formatBRL(tx.amountCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* Seção recolhível secundária: gráficos históricos, despesas por categoria (rosca/barras) e previsão de faturas */}
      <Card className="py-4 px-5 sm:px-6">
        <CollapsibleSection
          title="Análises e Histórico (6 meses)"
          hint="Receitas vs. Despesas, categorias e previsão de faturas"
          isOpen={analyticsOpen}
          onOpenChange={setAnalyticsOpen}
          className="border-t-0 pt-0"
        >
          {analyticsOpen && (
            <div className="space-y-6 pt-2">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 border-t border-[var(--border-subtle)] pt-5">
                {/* Evolução 6 meses */}
                <div className="lg:col-span-7">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Receitas vs. Despesas
                      </h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Últimos 6 meses · sem transferências nem pagamentos de fatura
                      </p>
                    </div>
                    <TrendingUp className="w-4 h-4 text-[var(--accent-gold)]" />
                  </div>

                  <div className="h-[250px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={(data?.evolutionLast6Months ?? []).map((d) => ({
                          label: d.label,
                          Receitas: d.incomeCents / 100,
                          Despesas: d.expenseCents / 100,
                        }))}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                        barGap={6}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-subtle)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                          axisLine={{ stroke: 'var(--border-subtle)' }}
                          tickLine={false}
                        />
                        <YAxis
                          width={48}
                          tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) =>
                            Number(v) >= 1000
                              ? `${(Number(v) / 1000).toFixed(Number(v) % 1000 === 0 ? 0 : 1)}k`
                              : `${v}`
                          }
                        />
                        <RechartsTooltip
                          cursor={{
                            fill: 'var(--bg-surface-elevated)',
                            opacity: 0.45,
                          }}
                          formatter={(value: number) =>
                            formatBRL(Math.round(Number(value) * 100))
                          }
                          contentStyle={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-strong)',
                            borderRadius: '10px',
                            color: 'var(--text-primary)',
                            fontSize: '12px',
                            boxShadow: '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                          }}
                          itemStyle={{
                            fontWeight: 600,
                          }}
                          labelStyle={{
                            color: 'var(--text-secondary)',
                            fontWeight: 600,
                            marginBottom: '2px',
                          }}
                        />
                        <Legend
                          wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                        />
                        <Bar
                          dataKey="Receitas"
                          fill="var(--accent-emerald)"
                          radius={[5, 5, 0, 0]}
                          maxBarSize={26}
                        />
                        <Bar
                          dataKey="Despesas"
                          fill="var(--accent-danger)"
                          radius={[5, 5, 0, 0]}
                          maxBarSize={26}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Despesas por categoria com alternador Rosca / Barras */}
                <div className="lg:col-span-5 flex flex-col lg:border-l lg:border-[var(--border-subtle)] lg:pl-6">
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Despesas por Categoria
                      </h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        {formatMonthBR(month)}
                      </p>
                    </div>
                    <SegmentedControl
                      label="Formato do gráfico de despesas"
                      value={chartType}
                      size="sm"
                      onChange={(val) => setChartType(val as 'donut' | 'bar')}
                    >
                      <SegmentedControlItem value="donut" label="Rosca" />
                      <SegmentedControlItem value="bar" label="Barras" />
                    </SegmentedControl>
                  </div>

                  {!data || data.expensesByCategory.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center py-10 text-sm text-[var(--text-muted)]">
                      Nenhuma despesa registrada neste mês.
                    </div>
                  ) : chartType === 'donut' ? (
                    <div className="flex-1 flex flex-col">
                      <div className="h-[175px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={data.expensesByCategory}
                              dataKey="totalCents"
                              nameKey="categoryName"
                              innerRadius={48}
                              outerRadius={76}
                              paddingAngle={2}
                              strokeWidth={0}
                            >
                              {data.expensesByCategory.map((entry, index) => (
                                <Cell key={index} fill={entry.color} />
                              ))}
                            </Pie>
                            <RechartsTooltip
                              formatter={(val: number) =>
                                formatBRL(Number(val))
                              }
                              contentStyle={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-strong)',
                                borderRadius: '10px',
                                color: 'var(--text-primary)',
                                fontSize: '12px',
                                boxShadow:
                                  '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                              }}
                              itemStyle={{
                                color: 'var(--text-primary)',
                                fontWeight: 600,
                              }}
                              labelStyle={{
                                color: 'var(--text-secondary)',
                                fontWeight: 600,
                                marginBottom: '2px',
                              }}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="space-y-2 mt-3 max-h-[120px] overflow-y-auto pr-1">
                        {data.expensesByCategory.map((item) => (
                          <div
                            key={item.categoryName}
                            className="flex items-center justify-between text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: item.color }}
                              />
                              <span className="truncate text-[var(--text-secondary)] font-medium">
                                {item.categoryName}
                              </span>
                            </div>
                            <span className="num font-semibold text-[var(--text-primary)] whitespace-nowrap ml-2">
                              {formatBRL(item.totalCents)}{' '}
                              <span className="text-[var(--text-muted)] font-normal">
                                ({item.percent}%)
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 flex-1 overflow-y-auto pr-1 max-h-[260px]">
                      {data.expensesByCategory.map((item) => (
                        <div key={item.categoryName}>
                          <div className="flex justify-between text-xs mb-1.5">
                            <span className="text-[var(--text-secondary)] font-semibold">
                              {item.categoryName}
                            </span>
                            <span className="num text-[var(--text-primary)] font-semibold">
                              {formatBRL(item.totalCents)}{' '}
                              <span className="text-[var(--text-muted)] font-normal">
                                ({item.percent}%)
                              </span>
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--bg-surface-elevated)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, item.percent)}%`,
                                backgroundColor: item.color,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Previsão de Faturas dos próximos 6 meses */}
              <div className="border-t border-[var(--border-subtle)] pt-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[var(--accent-gold)]" />
                      Previsão de Faturas
                    </h3>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Próximos 6 meses · parcelas lançadas + recorrências ativas
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => navigate('/carteira?tab=faturas')}
                  >
                    Ver faturas
                  </Button>
                </div>

                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={(data?.upcomingInvoices ?? []).map((item) => ({
                        label: item.label,
                        Previsto: item.totalCents / 100,
                      }))}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="var(--border-subtle)"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                        axisLine={{ stroke: 'var(--border-subtle)' }}
                        tickLine={false}
                      />
                      <YAxis
                        width={48}
                        tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) =>
                          Number(v) >= 1000
                            ? `${(Number(v) / 1000).toFixed(Number(v) % 1000 === 0 ? 0 : 1)}k`
                            : `${v}`
                        }
                      />
                      <RechartsTooltip
                        cursor={{
                          fill: 'var(--bg-surface-elevated)',
                          opacity: 0.45,
                        }}
                        formatter={(val: number) =>
                          formatBRL(Math.round(Number(val) * 100))
                        }
                        contentStyle={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          borderRadius: '10px',
                          color: 'var(--text-primary)',
                          fontSize: '12px',
                          boxShadow: '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                        }}
                        itemStyle={{
                          color: 'var(--accent-gold)',
                          fontWeight: 600,
                        }}
                        labelStyle={{
                          color: 'var(--text-secondary)',
                          fontWeight: 600,
                          marginBottom: '2px',
                        }}
                      />
                      <Bar
                        dataKey="Previsto"
                        fill="var(--accent-gold)"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={36}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </CollapsibleSection>
      </Card>

      {/* Modal rápido de criação da primeira conta direto do Dashboard */}
      <Modal
        open={firstAccountModalOpen}
        onClose={() => setFirstAccountModalOpen(false)}
        title="Criar primeira conta"
        subtitle="Informe o nome e o saldo atual para começar a lançar suas movimentações."
      >
        <form onSubmit={handleCreateFirstAccount} className="space-y-4">
          <div>
            <Label htmlFor="first-acc-name">Nome da conta</Label>
            <Input
              id="first-acc-name"
              value={firstAccountName}
              onChange={(e) => setFirstAccountName(e.target.value)}
              placeholder="Ex: Nubank, Itaú CC, Carteira"
              autoFocus
              required
            />
          </div>
          <div>
            <Label htmlFor="first-acc-balance">Saldo atual</Label>
            <CurrencyInput
              id="first-acc-balance"
              valueCents={firstAccountBalanceCents}
              onChangeCents={setFirstAccountBalanceCents}
              allowNegative
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFirstAccountModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" isLoading={creatingAccount}>
              Criar conta
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal pré-preenchido para pagar fatura direto do bloco "Vence em breve" */}
      <Modal
        open={Boolean(payInvoiceItem)}
        onClose={() => setPayInvoiceItem(null)}
        title={`Pagar ${payInvoiceItem?.title ?? 'Fatura'}`}
        subtitle={
          payInvoiceItem?.billingMonth
            ? `Referência ${formatMonthBR(payInvoiceItem.billingMonth)}. Abate o saldo da conta sem duplicar despesas.`
            : undefined
        }
      >
        <form onSubmit={handlePayDueInvoice} className="space-y-4">
          <div>
            <Label htmlFor="dash-pay-acc">Conta de origem</Label>
            <Select
              id="dash-pay-acc"
              value={payForm.accountId}
              onChange={(e) =>
                setPayForm({ ...payForm, accountId: e.target.value })
              }
              required
            >
              <option value="">Selecione a conta</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatBRL(a.currentBalanceCents)})
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="dash-pay-val">Valor pago</Label>
              <CurrencyInput
                id="dash-pay-val"
                valueCents={payForm.amountCents}
                onChangeCents={(c) =>
                  setPayForm({ ...payForm, amountCents: c })
                }
                required
              />
            </div>
            <div>
              <Label htmlFor="dash-pay-date">Data do pagamento</Label>
              <Input
                id="dash-pay-date"
                type="date"
                value={payForm.date}
                onChange={(e) =>
                  setPayForm({ ...payForm, date: e.target.value })
                }
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPayInvoiceItem(null)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="emerald" isLoading={submittingPayment}>
              Confirmar pagamento
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
