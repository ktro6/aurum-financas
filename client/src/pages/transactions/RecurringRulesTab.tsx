import React from 'react';
import { Pencil, Plus, RefreshCw, Repeat, Trash2 } from 'lucide-react';
import {
  formatBRL,
  formatDateBR,
  formatMonthShortBR,
} from '@shared/formatters';
import { FREQUENCY_LABELS, type RecurringRuleItem } from '@shared/types';
import { Button, Card, EmptyState } from '@/components/ui/primitives';

interface RecurringRulesTabProps {
  month: string;
  rules: RecurringRuleItem[];
  onMaterializeMonth: () => void;
  onCreateRule: () => void;
  onEditRule: (rule: RecurringRuleItem) => void;
  onDeleteRule: (rule: RecurringRuleItem) => void;
}

export function RecurringRulesTab({
  month,
  rules,
  onMaterializeMonth,
  onCreateRule,
  onEditRule,
  onDeleteRule,
}: RecurringRulesTabProps) {
  return (
    <Card data-tour="tx-recurring-body" className="p-0 overflow-hidden">
      <div
        data-tour="tx-recurring-header"
        className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
      >
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)]">
            Contas Fixas & Assinaturas
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Geradas automaticamente ao abrir o painel ou extrato (ocorrências excluídas não voltam a ser recriadas).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onMaterializeMonth}>
            <RefreshCw className="w-4 h-4" /> Sincronizar{' '}
            {formatMonthShortBR(month)}
          </Button>
          <Button onClick={onCreateRule}>
            <Plus className="w-4 h-4" /> Nova recorrência
          </Button>
        </div>
      </div>

      {rules.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={<Repeat className="w-6 h-6" />}
            title="Nenhuma conta fixa ou assinatura"
            description="Cadastre aluguel, internet, streaming, academia ou salário recorrente para automatizar seus lançamentos."
            action={
              <Button onClick={onCreateRule}>
                <Plus className="w-4 h-4" /> Cadastrar recorrência
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* Lista mobile nativa para recorrências */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {rules.map((r) => (
              <div
                key={r.id}
                className={`px-4 py-3.5 space-y-2 ${!r.active ? 'opacity-50' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                      {r.description}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                      {FREQUENCY_LABELS[r.frequency]}
                      {r.frequency === 'monthly' && r.dayOfMonth
                        ? ` (dia ${r.dayOfMonth})`
                        : ''}{' '}
                      · {r.creditCardName || r.accountName || '—'}
                    </div>
                  </div>
                  <div
                    className="num font-bold text-sm whitespace-nowrap shrink-0"
                    style={{
                      color:
                        r.type === 'income'
                          ? 'var(--accent-emerald)'
                          : 'var(--accent-danger)',
                    }}
                  >
                    {r.type === 'income' ? '+' : '-'}
                    {formatBRL(r.amountCents)}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-xs text-[var(--text-muted)]">
                    {r.categoryName || 'Sem categoria'}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onEditRule(r)}
                    >
                      <Pencil className="w-3.5 h-3.5" /> Editar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onDeleteRule(r)}
                      aria-label="Excluir recorrência"
                    >
                      <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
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
                  <th className="py-3 px-4 rounded-l-md">Descrição</th>
                  <th className="py-3 px-4">Frequência</th>
                  <th className="py-3 px-4">Conta / Cartão</th>
                  <th className="py-3 px-4 text-right">Valor</th>
                  <th className="py-3 px-4 text-right rounded-r-md">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                {rules.map((r) => (
                  <tr key={r.id} className={!r.active ? 'opacity-50' : ''}>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {r.description}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {r.categoryName || 'Sem categoria'} • Início:{' '}
                        {formatDateBR(r.startDate)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                      {FREQUENCY_LABELS[r.frequency]}
                      {r.frequency === 'monthly' && r.dayOfMonth
                        ? ` (dia ${r.dayOfMonth})`
                        : ''}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                      {r.creditCardName
                        ? `Cartão: ${r.creditCardName}`
                        : r.accountName || '—'}
                    </td>
                    <td
                      className="py-3.5 px-4 text-right font-mono font-bold"
                      style={{
                        color:
                          r.type === 'income'
                            ? 'var(--accent-emerald)'
                            : 'var(--accent-danger)',
                      }}
                    >
                      {r.type === 'income' ? '+' : '-'}
                      {formatBRL(r.amountCents)}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="gold"
                          onClick={() => onEditRule(r)}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Editar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onDeleteRule(r)}
                        >
                          <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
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
  );
}
