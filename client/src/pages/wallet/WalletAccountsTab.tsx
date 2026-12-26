import React from 'react';
import {
  Archive,
  ArchiveRestore,
  Pencil,
  Plus,
  Wallet as WalletIcon,
} from 'lucide-react';
import { formatBRL } from '@shared/formatters';
import { ACCOUNT_TYPE_LABELS, type AccountWithBalance } from '@shared/types';
import { DynamicIcon } from '@/lib/icons';
import {
  Button,
  Card,
  CollapsibleSection,
  EmptyState,
  TableSkeleton,
} from '@/components/ui/primitives';

interface WalletAccountsTabProps {
  accounts: AccountWithBalance[];
  archivedAccounts: AccountWithBalance[];
  loading: boolean;
  onCreateAccount: () => void;
  onEditAccount: (acc: AccountWithBalance) => void;
  onArchiveAccount: (acc: AccountWithBalance) => void;
  onUnarchiveAccount: (acc: AccountWithBalance) => void;
}

export function WalletAccountsTab({
  accounts,
  archivedAccounts,
  loading,
  onCreateAccount,
  onEditAccount,
  onArchiveAccount,
  onUnarchiveAccount,
}: WalletAccountsTabProps) {
  return (
    <div className="space-y-5">
      <Card data-tour="wallet-accounts-list" className="p-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              Minhas Contas
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Saldo atual calculado automaticamente a partir do saldo inicial e lançamentos pagos.
            </p>
          </div>
          <Button onClick={onCreateAccount}>
            <Plus className="w-4 h-4" /> Nova conta
          </Button>
        </div>

        {loading ? (
          <TableSkeleton rows={4} />
        ) : accounts.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<WalletIcon className="w-6 h-6" />}
              title="Nenhuma conta ativa"
              description="Adicione sua conta corrente, carteira ou poupança para começar a acompanhar seu saldo."
              action={
                <Button onClick={onCreateAccount}>
                  <Plus className="w-4 h-4" /> Cadastrar primeira conta
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* Lista mobile nativa para contas */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {accounts.map((acc) => (
                <div key={acc.id} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${acc.color}22`,
                          color: acc.color,
                        }}
                      >
                        <DynamicIcon name={acc.icon} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                          {acc.name}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {ACCOUNT_TYPE_LABELS[acc.type]}
                          {acc.institution ? ` · ${acc.institution}` : ''}
                        </div>
                      </div>
                    </div>
                    <div
                      className="num font-bold text-base whitespace-nowrap shrink-0"
                      style={{
                        color:
                          acc.currentBalanceCents >= 0
                            ? 'var(--accent-emerald)'
                            : 'var(--accent-danger)',
                      }}
                    >
                      {formatBRL(acc.currentBalanceCents)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-muted)] num">
                      Inicial: {formatBRL(acc.initialBalanceCents)}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onEditAccount(acc)}
                      >
                        <Pencil className="w-3.5 h-3.5" /> Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onArchiveAccount(acc)}
                        aria-label="Arquivar conta"
                        tooltip="Arquivar conta"
                      >
                        <Archive className="w-4 h-4 text-[var(--text-muted)]" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto px-4 pb-5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                    <th className="py-3 px-4 rounded-l-md">Conta</th>
                    <th className="py-3 px-4">Tipo</th>
                    <th className="py-3 px-4 text-right">Saldo Inicial</th>
                    <th className="py-3 px-4 text-right">Saldo Atual</th>
                    <th className="py-3 px-4 text-right rounded-r-md">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                  {accounts.map((acc) => (
                    <tr
                      key={acc.id}
                      className="hover:bg-[var(--bg-surface-elevated)]/60 transition-colors"
                    >
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-3">
                          <span
                            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: `${acc.color}22`,
                              color: acc.color,
                            }}
                          >
                            <DynamicIcon name={acc.icon} className="w-4 h-4" />
                          </span>
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                              {acc.name}
                              {!acc.includeInTotal && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]">
                                  Oculta no total
                                </span>
                              )}
                            </div>
                            {acc.institution && (
                              <div className="text-xs text-[var(--text-muted)]">
                                {acc.institution}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-4 text-xs text-[var(--text-secondary)]">
                        {ACCOUNT_TYPE_LABELS[acc.type]}
                      </td>
                      <td className="py-4 px-4 text-right font-mono text-xs text-[var(--text-muted)]">
                        {formatBRL(acc.initialBalanceCents)}
                      </td>
                      <td
                        className="py-4 px-4 text-right font-mono font-bold"
                        style={{
                          color:
                            acc.currentBalanceCents >= 0
                              ? 'var(--accent-emerald)'
                              : 'var(--accent-danger)',
                        }}
                      >
                        {formatBRL(acc.currentBalanceCents)}
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="gold"
                            onClick={() => onEditAccount(acc)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onArchiveAccount(acc)}
                            aria-label={`Arquivar conta ${acc.name}`}
                          >
                            <Archive className="w-3.5 h-3.5" /> Arquivar
                          </Button>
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

      {archivedAccounts.length > 0 && (
        <Card className="py-3.5 px-5">
          <CollapsibleSection
            title={`Contas arquivadas (${archivedAccounts.length})`}
            hint="Fora dos seletores de novos lançamentos, histórico preservado"
            className="border-t-0 pt-0"
          >
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {archivedAccounts.map((acc) => (
                <div
                  key={acc.id}
                  className="py-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-secondary)] truncate">
                      {acc.name}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] num">
                      {ACCOUNT_TYPE_LABELS[acc.type]} · Saldo:{' '}
                      {formatBRL(acc.currentBalanceCents)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onUnarchiveAccount(acc)}
                  >
                    <ArchiveRestore className="w-3.5 h-3.5" /> Reativar
                  </Button>
                </div>
              ))}
            </div>
          </CollapsibleSection>
        </Card>
      )}
    </div>
  );
}
