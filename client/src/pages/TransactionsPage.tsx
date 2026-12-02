import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Layers,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { formatInvoiceNotice } from '@shared/card-cycle';
import {
  formatBRL,
  formatDateBR,
  formatMonthBR,
  formatMonthShortBR,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters';
import {
  FREQUENCY_LABELS,
  TRANSACTION_TYPE_LABELS,
  type AccountWithBalance,
  type CategoryItem,
  type CreditCardWithSummary,
  type RecurringFrequency,
  type RecurringRuleItem,
  type TransactionItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { MonthPicker } from '@/components/layout/MonthPicker';
import {
  Button,
  Card,
  CurrencyInput,
  EmptyState,
  Input,
  Label,
  Modal,
  Pill,
  Select,
  SubNavTabs,
  TableSkeleton,
} from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

type TxTab = 'lancamentos' | 'recorrencias';
const VALID_TX_TABS: TxTab[] = ['lancamentos', 'recorrencias'];

export function TransactionsPage({
  refreshKey,
  onOpenQuickAdd,
  onDataChanged,
}: {
  refreshKey: number;
  onOpenQuickAdd: () => void;
  onDataChanged: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawParamTab = searchParams.get('tab');
  const paramType = searchParams.get('type');
  const paramInstallments =
    searchParams.get('installments') === 'true' ||
    rawParamTab === 'parcelamentos';

  const [tab, setTabState] = useState<TxTab>(
    rawParamTab && VALID_TX_TABS.includes(rawParamTab as TxTab)
      ? (rawParamTab as TxTab)
      : 'lancamentos'
  );
  const [month, setMonth] = useState(getCurrentYearMonth());
  const [typeFilter, setTypeFilter] = useState<string>(
    paramType && ['expense', 'income', 'transfer'].includes(paramType)
      ? paramType
      : 'all'
  );
  const [onlyInstallments, setOnlyInstallments] = useState<boolean>(
    paramInstallments
  );

  useEffect(() => {
    if (
      rawParamTab &&
      VALID_TX_TABS.includes(rawParamTab as TxTab) &&
      rawParamTab !== tab
    ) {
      setTabState(rawParamTab as TxTab);
    } else if (rawParamTab === 'parcelamentos' && tab !== 'lancamentos') {
      setTabState('lancamentos');
    }
    if (
      paramType &&
      ['expense', 'income', 'transfer', 'all'].includes(paramType)
    ) {
      setTypeFilter(paramType);
    }
    if (paramInstallments) {
      setOnlyInstallments(true);
    }
  }, [rawParamTab, paramType, paramInstallments, tab]);

  const setTab = (next: TxTab) => {
    setTabState(next);
    setSearchParams({ tab: next }, { replace: true });
  };
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [totals, setTotals] = useState({
    incomeCents: 0,
    expenseCents: 0,
    balanceCents: 0,
  });
  const [rules, setRules] = useState<RecurringRuleItem[]>([]);
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [allCards, setAllCards] = useState<CreditCardWithSummary[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Edição de lançamento
  const [editTx, setEditTx] = useState<TransactionItem | null>(null);
  const [editForm, setEditForm] = useState({
    description: '',
    amountCents: 0,
    date: '',
    status: 'paid' as 'paid' | 'pending',
    creditCardId: '',
    categoryId: '',
    notes: '',
  });

  // Modal de recorrência
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringRuleItem | null>(null);
  const [ruleForm, setRuleForm] = useState({
    description: '',
    type: 'expense' as 'income' | 'expense',
    amountCents: 0,
    frequency: 'monthly' as RecurringFrequency,
    dayOfMonth: 10,
    monthOfYear: 1,
    dayOfWeek: 1,
    startDate: getTodayISO(),
    endDate: '',
    medium: 'account' as 'account' | 'card',
    accountId: '',
    creditCardId: '',
    categoryId: '',
    active: true,
    notes: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (month !== 'all') {
        await api.post('/api/recurring/materialize', { month }).catch(() => undefined);
      }
      const params = new URLSearchParams({ month });
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      if (onlyInstallments) params.set('onlyInstallments', 'true');

      const [txRes, recRes, accRes, cardRes, catRes] = await Promise.all([
        api.get<{
          transactions: TransactionItem[];
          totals: { incomeCents: number; expenseCents: number; balanceCents: number };
        }>(`/api/transactions?${params.toString()}`),
        api.get<{ rules: RecurringRuleItem[] }>('/api/recurring'),
        api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
        api.get<{ cards: CreditCardWithSummary[] }>(
          '/api/cards?includeArchived=true'
        ),
        api.get<{ categories: CategoryItem[] }>('/api/categories'),
      ]);

      setTransactions(txRes.transactions);
      setTotals(txRes.totals);
      setRules(recRes.rules);
      setAccounts(accRes.accounts.filter((a) => !a.archived));
      setAllCards(cardRes.cards);
      setCards(cardRes.cards.filter((c) => !c.archived));
      setCategories(catRes.categories.filter((c) => !c.archived));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar dados', 'error');
    } finally {
      setLoading(false);
    }
  }, [month, typeFilter, statusFilter, search, onlyInstallments, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const toggleStatus = async (tx: TransactionItem) => {
    try {
      await api.patch(`/api/transactions/${tx.id}/status`, {});
      notify(
        tx.status === 'paid' ? 'Marcado como pendente.' : 'Marcado como pago.'
      );
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar status', 'error');
    }
  };

  const openEditTx = (tx: TransactionItem) => {
    setEditTx(tx);
    setEditForm({
      description: tx.description,
      amountCents: tx.amountCents,
      date: tx.date,
      status: tx.status,
      creditCardId: tx.creditCardId || '',
      categoryId: tx.categoryId || '',
      notes: tx.notes || '',
    });
  };

  const saveEditTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTx) return;
    try {
      const canEditCard = Boolean(
        editTx.creditCardId &&
          !editTx.installmentGroupId &&
          editTx.type !== 'transfer' &&
          editTx.type !== 'card_payment'
      );
      const res = await api.put<{ transaction: TransactionItem }>(
        `/api/transactions/${editTx.id}`,
        {
          description: editForm.description,
          amountCents: editForm.amountCents,
          date: editForm.date,
          status: editForm.status,
          ...(canEditCard && editForm.creditCardId
            ? { creditCardId: editForm.creditCardId }
            : {}),
          categoryId: editForm.categoryId || null,
          notes: editForm.notes.trim() || null,
        }
      );
      const nextBilling = res.transaction?.billingMonth;
      if (nextBilling && nextBilling !== editTx.billingMonth) {
        notify(
          `Lançamento atualizado · movido para a fatura de ${formatMonthShortBR(nextBilling)}.`
        );
      } else {
        notify('Lançamento atualizado.');
      }
      setEditTx(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar', 'error');
    }
  };

  const deleteTx = async (tx: TransactionItem, scope: 'single' | 'group' = 'single') => {
    const ok = await confirm({
      title:
        scope === 'group'
          ? `Excluir todas as ${tx.installmentTotal} parcelas?`
          : `Excluir "${tx.description}"?`,
      description:
        scope === 'group'
          ? `Todas as ${tx.installmentTotal} parcelas vinculadas a "${tx.description}" serão removidas permanentemente e os saldos serão recalculados.`
          : `O lançamento de ${formatBRL(tx.amountCents)} em ${formatDateBR(tx.date)} será excluído permanentemente.`,
      actionLabel: scope === 'group' ? 'Excluir todas as parcelas' : 'Excluir lançamento',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/transactions/${tx.id}?scope=${scope}`);
      notify(scope === 'group' ? 'Parcelamento removido.' : 'Lançamento excluído.');
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir', 'error');
    }
  };

  // Recorrências
  const openCreateRule = () => {
    setEditingRule(null);
    setRuleForm({
      description: '',
      type: 'expense',
      amountCents: 0,
      frequency: 'monthly',
      dayOfMonth: 10,
      monthOfYear: 1,
      dayOfWeek: 1,
      startDate: getTodayISO(),
      endDate: '',
      medium: 'account',
      accountId: accounts[0]?.id || '',
      creditCardId: cards[0]?.id || '',
      categoryId: '',
      active: true,
      notes: '',
    });
    setRuleModalOpen(true);
  };

  const openEditRule = (r: RecurringRuleItem) => {
    setEditingRule(r);
    setRuleForm({
      description: r.description,
      type: r.type,
      amountCents: r.amountCents,
      frequency: r.frequency,
      dayOfMonth: r.dayOfMonth ?? 10,
      monthOfYear: r.monthOfYear ?? 1,
      dayOfWeek: r.dayOfWeek ?? 1,
      startDate: r.startDate,
      endDate: r.endDate || '',
      medium: r.creditCardId ? 'card' : 'account',
      accountId: r.accountId || accounts[0]?.id || '',
      creditCardId: r.creditCardId || cards[0]?.id || '',
      categoryId: r.categoryId || '',
      active: r.active,
      notes: r.notes || '',
    });
    setRuleModalOpen(true);
  };

  const saveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        description: ruleForm.description,
        type: ruleForm.type,
        amountCents: ruleForm.amountCents,
        frequency: ruleForm.frequency,
        dayOfMonth: ruleForm.frequency !== 'weekly' ? ruleForm.dayOfMonth : null,
        monthOfYear: ruleForm.frequency === 'yearly' ? ruleForm.monthOfYear : null,
        dayOfWeek: ruleForm.frequency === 'weekly' ? ruleForm.dayOfWeek : null,
        startDate: ruleForm.startDate,
        endDate: ruleForm.endDate || null,
        accountId: ruleForm.medium === 'account' ? ruleForm.accountId || null : null,
        creditCardId: ruleForm.medium === 'card' ? ruleForm.creditCardId || null : null,
        categoryId: ruleForm.categoryId || null,
        active: ruleForm.active,
        notes: ruleForm.notes.trim() || null,
      };
      if (editingRule) {
        await api.put(`/api/recurring/${editingRule.id}`, payload);
        notify('Recorrência atualizada.');
      } else {
        await api.post('/api/recurring', payload);
        notify('Recorrência cadastrada e sincronizada no mês.');
      }
      setRuleModalOpen(false);
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar recorrência', 'error');
    }
  };

  const deleteRule = async (r: RecurringRuleItem) => {
    const ok = await confirm({
      title: `Excluir recorrência "${r.description}"?`,
      description:
        'A regra recorrente será removida. Lançamentos já gerados anteriormente no extrato serão mantidos.',
      actionLabel: 'Excluir recorrência',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/recurring/${r.id}`);
      notify('Recorrência excluída.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir', 'error');
    }
  };

  const materializeMonth = async () => {
    try {
      const res = await api.post<{ createdCount: number }>('/api/recurring/materialize', {
        month,
      });
      notify(
        res.createdCount > 0
          ? `${res.createdCount} lançamento(s) recorrente(s) gerado(s) para ${formatMonthBR(month)}!`
          : `Todas as recorrências de ${formatMonthBR(month)} já estavam lançadas.`
      );
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao gerar recorrências', 'error');
    }
  };

  return (
    <div>
      <SubNavTabs
        title="Extrato e Lançamentos"
        dataTour="tx-tabs"
        tabs={[
          { id: 'lancamentos', label: 'Lançamentos' },
          { id: 'recorrencias', label: 'Recorrências & Assinaturas' },
        ]}
        active={tab}
        onChange={setTab}
        rightSlot={<MonthPicker month={month} onChange={setMonth} />}
      />

      {tab === 'lancamentos' && (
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
                  onChange={(val) => setSearch(val)}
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
                onClick={() => setTypeFilter('all')}
                className="shrink-0"
              >
                Todos
              </Pill>
              <Pill
                active={typeFilter === 'expense'}
                onClick={() => setTypeFilter('expense')}
                className="shrink-0"
              >
                Despesas
              </Pill>
              <Pill
                active={typeFilter === 'income'}
                variant="emerald"
                onClick={() => setTypeFilter('income')}
                className="shrink-0"
              >
                Receitas
              </Pill>
              <Pill
                active={typeFilter === 'transfer'}
                onClick={() => setTypeFilter('transfer')}
                className="shrink-0"
              >
                Transferências
              </Pill>
              <Pill
                active={onlyInstallments}
                onClick={() => setOnlyInstallments((prev) => !prev)}
                className="shrink-0"
              >
                Parceladas
              </Pill>
              <Pill
                active={statusFilter === 'pending'}
                onClick={() =>
                  setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))
                }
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
                {search.trim() ||
                typeFilter !== 'all' ||
                statusFilter !== 'all' ||
                onlyInstallments ? (
                  <EmptyState
                    icon={<Search className="w-6 h-6" />}
                    title="Nenhum lançamento corresponde aos filtros"
                    description={`Não encontramos registros em ${formatMonthBR(month)} para os critérios selecionados.`}
                    action={
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSearch('');
                          setTypeFilter('all');
                          setStatusFilter('all');
                          setOnlyInstallments(false);
                        }}
                      >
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
                                backgroundColor: tx.categoryColor || 'var(--accent-gold)',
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
                          onClick={() => toggleStatus(tx)}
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
                            onClick={() => openEditTx(tx)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteTx(tx, 'single')}
                            aria-label="Excluir lançamento"
                          >
                            <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                          </Button>
                          {tx.installmentGroupId && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => deleteTx(tx, 'group')}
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
                              onClick={() => toggleStatus(tx)}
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
                              onClick={() => openEditTx(tx)}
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
                                    onClick: () => void deleteTx(tx, 'single'),
                                  },
                                  {
                                    id: 'delete-group',
                                    label: `Excluir todas as ${tx.installmentTotal} parcelas`,
                                    description: 'Remove todo o parcelamento vinculado',
                                    icon: <Layers className="w-4 h-4" />,
                                    variant: 'destructive',
                                    onClick: () => void deleteTx(tx, 'group'),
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
                                onClick={() => deleteTx(tx, 'single')}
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
      )}

      {/* ABA RECORRÊNCIAS */}
      {tab === 'recorrencias' && (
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
              <Button variant="outline" onClick={materializeMonth}>
                <RefreshCw className="w-4 h-4" /> Sincronizar {formatMonthShortBR(month)}
              </Button>
              <Button onClick={openCreateRule}>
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
                  <Button onClick={openCreateRule}>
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
                          onClick={() => openEditRule(r)}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Editar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => deleteRule(r)}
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
                            onClick={() => openEditRule(r)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteRule(r)}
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
      )}

      {/* Modal Editar Lançamento */}
      <Modal
        open={Boolean(editTx)}
        onClose={() => setEditTx(null)}
        title="Editar lançamento"
      >
        <form onSubmit={saveEditTx} className="space-y-4">
          <div>
            <Label>Descrição</Label>
            <Input
              value={editForm.description}
              onChange={(e) =>
                setEditForm({ ...editForm, description: e.target.value })
              }
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Valor</Label>
              <CurrencyInput
                valueCents={editForm.amountCents}
                onChangeCents={(c) =>
                  setEditForm({ ...editForm, amountCents: c })
                }
                required
              />
            </div>
            <div>
              <Label>Data</Label>
              <Input
                type="date"
                value={editForm.date}
                onChange={(e) =>
                  setEditForm({ ...editForm, date: e.target.value })
                }
                required
              />
            </div>
          </div>
          {editTx && editTx.type !== 'transfer' && editTx.type !== 'card_payment' && (
            <>
              {editTx.creditCardId && (() => {
                const editCardChoices = cards.some(
                  (c) => c.id === editTx.creditCardId
                )
                  ? cards
                  : [
                      ...cards,
                      ...allCards.filter((c) => c.id === editTx.creditCardId),
                    ];
                const selectedEditCard = allCards.find(
                  (c) => c.id === editForm.creditCardId
                );
                const preview =
                  !editTx.installmentGroupId &&
                  selectedEditCard &&
                  editForm.date
                    ? formatInvoiceNotice(
                        editForm.date,
                        selectedEditCard.closingDay,
                        selectedEditCard.dueDay
                      )
                    : null;

                return editTx.installmentGroupId ? (
                  <div>
                    <Label>Cartão de Crédito</Label>
                    <Input
                      value={editTx.creditCardName || 'Cartão'}
                      disabled
                    />
                    <p className="text-[11px] text-[var(--text-muted)] mt-1">
                      Troca de cartão indisponível para compras parceladas. Exclua o parcelamento para lançar em outro cartão.
                    </p>
                  </div>
                ) : (
                  <div>
                    <Label htmlFor="edit-tx-card">Cartão de Crédito</Label>
                    <Select
                      id="edit-tx-card"
                      value={editForm.creditCardId}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          creditCardId: e.target.value,
                        })
                      }
                      required
                    >
                      {editCardChoices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.archived ? ' (arquivado)' : ''}
                        </option>
                      ))}
                    </Select>
                    {preview && (
                      <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 mt-1.5 num">
                        <CreditCard className="w-3.5 h-3.5 text-[var(--accent-gold)] shrink-0" />
                        <span>
                          {preview.label}
                          {editTx.billingMonth &&
                          preview.billingMonth !== editTx.billingMonth
                            ? ` (antes: ${formatMonthShortBR(editTx.billingMonth)})`
                            : ''}
                        </span>
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Categoria</Label>
                  <Select
                    value={editForm.categoryId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, categoryId: e.target.value })
                    }
                  >
                    <option value="">Sem categoria</option>
                    {categories
                      .filter((c) => c.type === editTx.type)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.parentId ? `↳ ${c.name}` : c.name}
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <Label>Status</Label>
                  <Select
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        status: e.target.value as 'paid' | 'pending',
                      })
                    }
                  >
                    <option value="paid">Pago / Recebido</option>
                    <option value="pending">Pendente</option>
                  </Select>
                </div>
              </div>
            </>
          )}
          <div>
            <Label>Observações</Label>
            <Input
              value={editForm.notes}
              onChange={(e) =>
                setEditForm({ ...editForm, notes: e.target.value })
              }
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditTx(null)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar alterações</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Recorrência */}
      <Modal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRule ? 'Editar recorrência' : 'Nova conta fixa / assinatura'}
      >
        <form onSubmit={saveRule} className="space-y-4">
          <SegmentedControl
            label="Tipo de recorrência"
            value={ruleForm.type}
            layout="fill"
            size="md"
            onChange={(val) =>
              setRuleForm({
                ...ruleForm,
                type: val as 'income' | 'expense',
                medium: val === 'income' ? 'account' : ruleForm.medium,
              })
            }
          >
            <SegmentedControlItem value="expense" label="Despesa fixa" />
            <SegmentedControlItem value="income" label="Receita fixa" />
          </SegmentedControl>

          <div>
            <Label>Descrição</Label>
            <Input
              value={ruleForm.description}
              onChange={(e) =>
                setRuleForm({ ...ruleForm, description: e.target.value })
              }
              placeholder="Ex: Aluguel, Netflix, Internet, Salário"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Valor</Label>
              <CurrencyInput
                valueCents={ruleForm.amountCents}
                onChangeCents={(c) =>
                  setRuleForm({ ...ruleForm, amountCents: c })
                }
                required
              />
            </div>
            <div>
              <Label>Frequência</Label>
              <Select
                value={ruleForm.frequency}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    frequency: e.target.value as RecurringFrequency,
                  })
                }
              >
                <option value="monthly">Mensal</option>
                <option value="yearly">Anual</option>
                <option value="weekly">Semanal</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Data de início</Label>
              <Input
                type="date"
                value={ruleForm.startDate}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, startDate: e.target.value })
                }
                required
              />
            </div>
            {ruleForm.frequency !== 'weekly' ? (
              <div>
                <Label>Dia do vencimento (1–31)</Label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={ruleForm.dayOfMonth}
                  onChange={(e) =>
                    setRuleForm({
                      ...ruleForm,
                      dayOfMonth: Number(e.target.value),
                    })
                  }
                />
              </div>
            ) : (
              <div>
                <Label>Dia da semana</Label>
                <Select
                  value={ruleForm.dayOfWeek}
                  onChange={(e) =>
                    setRuleForm({
                      ...ruleForm,
                      dayOfWeek: Number(e.target.value),
                    })
                  }
                >
                  <option value={0}>Domingo</option>
                  <option value={1}>Segunda-feira</option>
                  <option value={2}>Terça-feira</option>
                  <option value={3}>Quarta-feira</option>
                  <option value={4}>Quinta-feira</option>
                  <option value={5}>Sexta-feira</option>
                  <option value={6}>Sábado</option>
                </Select>
              </div>
            )}
          </div>

          {ruleForm.frequency === 'yearly' && (
            <div>
              <Label>Mês da cobrança anual (1–12)</Label>
              <Input
                type="number"
                min={1}
                max={12}
                value={ruleForm.monthOfYear}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    monthOfYear: Number(e.target.value),
                  })
                }
              />
            </div>
          )}

          {cards.length > 0 && ruleForm.type === 'expense' && (
            <SegmentedControl
              label="Meio de pagamento da recorrência"
              value={ruleForm.medium}
              layout="fill"
              size="sm"
              onChange={(val) =>
                setRuleForm({ ...ruleForm, medium: val as 'account' | 'card' })
              }
            >
              <SegmentedControlItem value="account" label="Conta" />
              <SegmentedControlItem value="card" label="Cartão de Crédito" />
            </SegmentedControl>
          )}

          <div className="grid grid-cols-2 gap-3">
            {ruleForm.medium === 'card' ? (
              <div>
                <Label>Cartão</Label>
                <Select
                  value={ruleForm.creditCardId}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, creditCardId: e.target.value })
                  }
                  required
                >
                  <option value="">Selecione</option>
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <div>
                <Label>Conta</Label>
                <Select
                  value={ruleForm.accountId}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, accountId: e.target.value })
                  }
                  required
                >
                  <option value="">Selecione</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div>
              <Label>Categoria</Label>
              <Select
                value={ruleForm.categoryId}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, categoryId: e.target.value })
                }
              >
                <option value="">Sem categoria</option>
                {categories
                  .filter((c) => c.type === ruleForm.type)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parentId ? `↳ ${c.name}` : c.name}
                    </option>
                  ))}
              </Select>
            </div>
          </div>

          <Switch
            label="Recorrência ativa"
            description="Quando desativada, não entra na geração mensal nem na previsão de faturas."
            value={ruleForm.active}
            onChange={(checked) => setRuleForm({ ...ruleForm, active: checked })}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRuleModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar recorrência</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
