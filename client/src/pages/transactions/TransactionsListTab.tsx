import React from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Layers,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import {
  formatBRL,
  formatDateBR,
  formatMonthBR,
} from '@shared/formatters';
import {
  TRANSACTION_TYPE_LABELS,
  type TransactionItem,
} from '@shared/types';
import {
  Button,
  Card,
  EmptyState,
  Pill,
  TableSkeleton,
} from '@/components/ui/primitives';

interface TransactionsListTabProps {
  month: string;
  search: string;
  onSearchChange: (val: string) => void;
  typeFilter: string;
  onTypeFilterChange: (val: string) => void;
  statusFilter: string;
  onTogglePendingFilter: () => void;
  onlyInstallments: boolean;
  onToggleInstallmentsFilter: () => void;
  onClearFilters: () => void;
  totals: {
    incomeCents: number;
    expenseCents: number;
    balanceCents: number;
  };
  transactions: TransactionItem[];
  loading: boolean;
  onOpenQuickAdd: () => void;
  onToggleStatus: (tx: TransactionItem) => void;
  onEditTx: (tx: TransactionItem) => void;
  onDeleteTx: (tx: TransactionItem, scope: 'single' | 'group') => void;
}

export function TransactionsListTab({
  month,
  search,
  onSearchChange,
  typeFilter,
  onTypeFilterChange,
  statusFilter,
  onTogglePendingFilter,
  onlyInstallments,
  onToggleInstallmentsFilter,
  onClearFilters,
  totals,
  transactions,
  loading,
  onOpenQuickAdd,
  onToggleStatus,
  onEditTx,
  onDeleteTx,
}: TransactionsListTabProps) {
  const hasActiveFilters = Boolean(
    search.trim() ||
      typeFilter !== 'all' ||
      statusFilter !== 'all' ||
      onlyInstallments
  );

  return (
    <>
      {/* Barra de pesquisa e filtros inspirada na referência */}
      <div data-tour="tx-filters" className="mb-5 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[240px] max-w-md">
            <TextInput
              label="Pesquisar lançamentos"
              isLabelHidden
              type="search"
              value={search}
              onChange={onSearchChange}
              placeholder="Pesquisar descrição, categoria, conta ou cartão..."
              startIcon={<Search className="w-4 h-4" />}
              hasClear
              enterKeyHint="search"
              width="100%"
            />
          </div>
          <Button onClick={onOpenQuickAdd}>
            <Plus className="w-4 h-4" /> Novo lançamento
          </Button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
          <Pill
            active={typeFilter === 'all'}
            onClick={() => onTypeFilterChange('all')}
            className="shrink-0"
          >
            Todos
          </Pill>
          <Pill
            active={typeFilter === 'expense'}
            onClick={() => onTypeFilterChange('expense')}
            className="shrink-0"
          >
            Despesas
          </Pill>
          <Pill
            active={typeFilter === 'income'}
            variant="emerald"
            onClick={() => onTypeFilterChange('income')}
            className="shrink-0"
          >
            Receitas
          </Pill>
          <Pill
            active={typeFilter === 'transfer'}
            onClick={() => onTypeFilterChange('transfer')}
            className="shrink-0"
          >
            Transferências
          </Pill>
          <Pill
            active={onlyInstallments}
            onClick={onToggleInstallmentsFilter}
            className="shrink-0"
          >
            Parceladas
          </Pill>
          <Pill
            active={statusFilter === 'pending'}
            onClick={onTogglePendingFilter}
            className="shrink-0"
          >
            Pendentes
          </Pill>
        </div>
      </div>

      {/* Totais do período filtrado — 2 colunas + Balanço full no mobile */}
      <div
        data-tour="tx-totals"
        className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-5"
      >
        <Card className="p-4 sm:py-4">
          <p className="text-xs text-[var(--text-muted)]">Receitas</p>
          <p className="text-base sm:text-lg font-bold num text-[var(--accent-emerald)] mt-0.5 truncate">
            {formatBRL(totals.incomeCents)}
          </p>
        </Card>
        <Card className="p-4 sm:py-4">
          <p className="text-xs text-[var(--text-muted)]">Despesas</p>
          <p className="text-base sm:text-lg font-bold num text-[var(--accent-danger)] mt-0.5 truncate">
            {formatBRL(totals.expenseCents)}
          </p>
        </Card>
        <Card className="col-span-2 sm:col-span-1 p-4 sm:py-4 flex sm:block items-center justify-between">
          <p className="text-xs text-[var(--text-muted)]">Balanço do Filtro</p>
          <p
            className="text-base sm:text-lg font-bold num sm:mt-0.5"
            style={{
              color:
                totals.balanceCents >= 0
                  ? 'var(--accent-emerald)'
                  : 'var(--accent-danger)',
            }}
          >
            {formatBRL(totals.balanceCents, { showSign: true })}
          </p>
        </Card>
      </div>

      {/* Tabela principal com cabeçalho dourado */}
      <Card data-tour="tx-table" className="p-0 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4">
          <h2 className="text-lg font-bold text-[var(--text-primary)]">
            {onlyInstallments
              ? `Parceladas em ${formatMonthBR(month)}`
              : `Extrato de ${formatMonthBR(month)}`}
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            {transactions.length} registro(s)
          </span>
        </div>

        {loading ? (
          <TableSkeleton rows={6} />
        ) : transactions.length === 0 ? (
          <div className="p-6">
            {hasActiveFilters ? (
              <EmptyState
                icon={<Search className="w-6 h-6" />}
                title="Nenhum lançamento corresponde aos filtros"
                description={`Não encontramos registros em ${formatMonthBR(month)} para os critérios selecionados.`}
                action={
                  <Button variant="outline" onClick={onClearFilters}>
                    Limpar filtros
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<ArrowLeftRight className="w-6 h-6" />}
                title={`Nenhum lançamento em ${formatMonthBR(month)}`}
                description="Clique abaixo para registrar receitas, despesas, compras parceladas ou transferências."
                action={
                  <Button onClick={onOpenQuickAdd}>
                    <Plus className="w-4 h-4" /> Novo lançamento
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <>
            {/* Lista mobile nativa sem scroll horizontal */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {transactions.map((tx) => (
                <div key={tx.id} className="px-4 py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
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
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] num">
                            {tx.installmentNumber}/{tx.installmentTotal}
                          </span>
                        )}
                        {tx.recurringRuleId && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]">
                            Fixa
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5 num truncate">
                        {formatDateBR(tx.date)} ·{' '}
                        {tx.type === 'transfer'
                          ? `${tx.accountName || '?'} → ${tx.destinationAccountName || '?'}`
                          : tx.creditCardName || tx.accountName || '—'}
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
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleStatus(tx)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full cursor-pointer"
                      style={{
                        backgroundColor:
                          tx.status === 'paid'
                            ? 'var(--accent-emerald-soft)'
                            : 'var(--accent-gold-soft)',
                        color:
                          tx.status === 'paid'
                            ? 'var(--accent-emerald)'
                            : 'var(--accent-gold)',
                      }}
                    >
                      {tx.status === 'paid' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Pago
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" /> Pendente
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onEditTx(tx)}
                      >
                        <Pencil className="w-3.5 h-3.5" /> Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onDeleteTx(tx, 'single')}
                        aria-label="Excluir lançamento"
                      >
                        <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                      </Button>
                      {tx.installmentGroupId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onDeleteTx(tx, 'group')}
                          className="text-xs text-[var(--accent-danger)] px-2"
                        >
                          Todas
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Tabela desktop */}
            <div className="hidden md:block overflow-x-auto px-4 pb-5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                    <th className="py-3 px-4 rounded-l-md">Data</th>
                    <th className="py-3 px-4">Descrição</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4">Origem / Cartão</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4 text-right rounded-r-md">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                  {transactions.map((tx) => (
                    <tr
                      key={tx.id}
                      className="hover:bg-[var(--bg-surface-elevated)]/60 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono text-xs text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateBR(tx.date)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[var(--text-primary)] flex flex-wrap items-center gap-2">
                          <span>{tx.description}</span>
                          {tx.installmentNumber && tx.installmentTotal && (
                            <Badge
                              variant="info"
                              label={`${tx.installmentNumber}/${tx.installmentTotal}`}
                            />
                          )}
                          {tx.recurringRuleId && (
                            <Badge variant="neutral" label="Fixa" />
                          )}
                        </div>
                        {tx.notes && (
                          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-xs">
                            {tx.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {tx.categoryName ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{
                                backgroundColor: tx.categoryColor || '#DDB15B',
                              }}
                            />
                            <span>
                              {tx.parentCategoryName
                                ? `${tx.parentCategoryName} › ${tx.categoryName}`
                                : tx.categoryName}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">
                            {TRANSACTION_TYPE_LABELS[tx.type]}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                        {tx.type === 'transfer'
                          ? `${tx.accountName || '?'} → ${tx.destinationAccountName || '?'}`
                          : tx.creditCardName
                            ? `Cartão: ${tx.creditCardName}`
                            : tx.accountName || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <Tooltip
                          content={
                            tx.status === 'paid'
                              ? 'Clique para marcar como pendente'
                              : 'Clique para marcar como pago/recebido'
                          }
                        >
                          <button
                            type="button"
                            onClick={() => onToggleStatus(tx)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full cursor-pointer transition-opacity hover:opacity-80"
                            style={{
                              backgroundColor:
                                tx.status === 'paid'
                                  ? 'var(--accent-emerald-soft)'
                                  : 'var(--accent-gold-soft)',
                              color:
                                tx.status === 'paid'
                                  ? 'var(--accent-emerald)'
                                  : 'var(--accent-gold)',
                            }}
                          >
                            {tx.status === 'paid' ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" /> Pago
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5" /> Pendente
                              </>
                            )}
                          </button>
                        </Tooltip>
                      </td>
                      <td
                        className="py-3.5 px-4 text-right font-mono font-bold whitespace-nowrap"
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
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="gold"
                            onClick={() => onEditTx(tx)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          {tx.installmentGroupId ? (
                            <DropdownMenu
                              placement="below"
                              alignment="end"
                              presentation="adaptive"
                              items={[
                                {
                                  id: 'delete-single',
                                  label: `Excluir somente parcela ${tx.installmentNumber}/${tx.installmentTotal}`,
                                  icon: <Trash2 className="w-4 h-4" />,
                                  variant: 'destructive',
                                  onClick: () => onDeleteTx(tx, 'single'),
                                },
                                {
                                  id: 'delete-group',
                                  label: `Excluir todas as ${tx.installmentTotal} parcelas`,
                                  description:
                                    'Remove todo o parcelamento vinculado',
                                  icon: <Layers className="w-4 h-4" />,
                                  variant: 'destructive',
                                  onClick: () => onDeleteTx(tx, 'group'),
                                },
                              ]}
                              renderTrigger={(triggerProps) => (
                                <button
                                  {...triggerProps}
                                  type="button"
                                  aria-label="Opções de exclusão do parcelamento"
                                  className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-danger)] hover:bg-[var(--bg-surface-elevated)] transition-colors cursor-pointer"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>
                              )}
                            />
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onDeleteTx(tx, 'single')}
                              title="Excluir este lançamento"
                            >
                              <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
