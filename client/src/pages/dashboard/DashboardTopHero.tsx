import React from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { formatDayMonthBR } from '@shared/card-cycle';
import { formatBRL, formatMonthShortBR } from '@shared/formatters';
import type {
  CreditCardWithSummary,
  DashboardData,
  DueSoonItem,
} from '@shared/types';
import { Button, Card, Skeleton } from '@/components/ui/primitives';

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

interface DashboardTopHeroProps {
  month: string;
  isCurrentCalendarMonth: boolean;
  loading: boolean;
  data: DashboardData | null;
  cards: CreditCardWithSummary[];
  payingTxId: string | null;
  onNavigate: (path: string) => void;
  onOpenPayDueInvoice: (item: DueSoonItem) => void;
  onMarkExpensePaid: (item: DueSoonItem) => void;
}

export function DashboardTopHero({
  month,
  isCurrentCalendarMonth,
  loading,
  data,
  cards,
  payingTxId,
  onNavigate,
  onOpenPayDueInvoice,
  onMarkExpensePaid,
}: DashboardTopHeroProps) {
  const summary = data?.summary;
  const freeNow = data?.freeNow;
  const dueSoon = data?.dueSoon ?? [];
  const monthBalance = summary?.monthBalanceCents ?? 0;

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
    <>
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
              onClick={() => onNavigate('/carteira?tab=contas')}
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
              <span>
                Nenhuma fatura ou conta pendente vence nos próximos 7 dias.
              </span>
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
                        onClick={() => onOpenPayDueInvoice(item)}
                      >
                        Pagar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        isLoading={payingTxId === item.transactionId}
                        onClick={() => onMarkExpensePaid(item)}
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
          onClick={() => onNavigate('/lancamentos?tab=lancamentos&type=income')}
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
          onClick={() =>
            onNavigate('/lancamentos?tab=lancamentos&type=expense')
          }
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
          onClick={() => onNavigate('/carteira?tab=faturas')}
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
    </>
  );
}
