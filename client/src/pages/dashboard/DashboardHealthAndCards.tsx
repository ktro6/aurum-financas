import React from 'react';
import { ArrowRight, CreditCard } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { formatDayMonthBR } from '@shared/card-cycle';
import {
  formatBRL,
  formatMonthBR,
  formatMonthShortBR,
} from '@shared/formatters';
import type { CreditCardWithSummary, DashboardData } from '@shared/types';
import { getIncomeSourceBadgeLabel } from '@/lib/auvp';
import { EmergencyFundCard } from '@/components/EmergencyFundCard';
import { Card, Skeleton } from '@/components/ui/primitives';

interface DashboardHealthAndCardsProps {
  month: string;
  loading: boolean;
  data: DashboardData | null;
  cards: CreditCardWithSummary[];
  onNavigate: (path: string) => void;
}

export function DashboardHealthAndCards({
  month,
  loading,
  data,
  cards,
  onNavigate,
}: DashboardHealthAndCardsProps) {
  return (
    <>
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
            onNavigate={() => onNavigate('/metas')}
          />
        </div>

        <Card
          interactive
          aria-label="Abrir Divisão da Renda em 6 Baldes"
          onClick={() => onNavigate('/orcamento?tab=divisao')}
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
                      {formatBRL(freedom.actualCents)} ({freedom.percentOfIncome}
                      %)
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
              onClick={() => onNavigate('/carteira?tab=faturas')}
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
                        onNavigate(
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
                      onNavigate(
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
    </>
  );
}
