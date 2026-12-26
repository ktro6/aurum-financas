import React from 'react';
import { Plus, Wallet } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import {
  formatBRL,
  formatDateBR,
  formatMonthShortBR,
} from '@shared/formatters';
import type { DashboardData } from '@shared/types';
import {
  Button,
  Card,
  EmptyState,
  TableSkeleton,
} from '@/components/ui/primitives';

interface DashboardRecentTransactionsProps {
  loading: boolean;
  data: DashboardData | null;
  hasAccounts: boolean;
  onNavigate: (path: string) => void;
  onOpenQuickAdd: () => void;
  onOpenFirstAccount: () => void;
}

export function DashboardRecentTransactions({
  loading,
  data,
  hasAccounts,
  onNavigate,
  onOpenQuickAdd,
  onOpenFirstAccount,
}: DashboardRecentTransactionsProps) {
  return (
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
            onClick={() => onNavigate('/lancamentos')}
          >
            Ver extrato
          </Button>
          {hasAccounts ? (
            <Button size="sm" onClick={onOpenQuickAdd}>
              <Plus className="w-4 h-4" /> Lançar
            </Button>
          ) : (
            <Button size="sm" onClick={onOpenFirstAccount}>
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
              <Button onClick={onOpenFirstAccount}>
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
                onClick={() => onNavigate('/lancamentos')}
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
  );
}
