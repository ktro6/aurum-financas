import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  CategoryItem,
  CreditCardWithSummary,
  RecurringRuleItem,
  TransactionItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { MonthPicker } from '@/components/layout/MonthPicker';
import { SubNavTabs } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import {
  EditTransactionModal,
  type EditTransactionFormState,
} from './transactions/EditTransactionModal';
import {
  RecurringRuleModal,
  type RecurringRuleFormState,
} from './transactions/RecurringRuleModal';
import { RecurringRulesTab } from './transactions/RecurringRulesTab';
import { TransactionsListTab } from './transactions/TransactionsListTab';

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
  const [editForm, setEditForm] = useState<EditTransactionFormState>({
    description: '',
    amountCents: 0,
    date: '',
    status: 'paid',
    creditCardId: '',
    categoryId: '',
    notes: '',
  });

  // Modal de recorrência
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringRuleItem | null>(
    null
  );
  const [ruleForm, setRuleForm] = useState<RecurringRuleFormState>({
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
        await api
          .post('/api/recurring/materialize', { month })
          .catch(() => undefined);
      }
      const params = new URLSearchParams({ month });
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      if (onlyInstallments) params.set('onlyInstallments', 'true');

      const [txRes, recRes, accRes, cardRes, catRes] = await Promise.all([
        api.get<{
          transactions: TransactionItem[];
          totals: {
            incomeCents: number;
            expenseCents: number;
            balanceCents: number;
          };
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
      notify(
        err instanceof Error ? err.message : 'Erro ao carregar dados',
        'error'
      );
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
      notify(
        err instanceof Error ? err.message : 'Erro ao atualizar status',
        'error'
      );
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

  const deleteTx = async (
    tx: TransactionItem,
    scope: 'single' | 'group' = 'single'
  ) => {
    const ok = await confirm({
      title:
        scope === 'group'
          ? `Excluir todas as ${tx.installmentTotal} parcelas?`
          : `Excluir "${tx.description}"?`,
      description:
        scope === 'group'
          ? `Todas as ${tx.installmentTotal} parcelas vinculadas a "${tx.description}" serão removidas permanentemente e os saldos serão recalculados.`
          : `O lançamento de ${formatBRL(tx.amountCents)} em ${formatDateBR(tx.date)} será excluído permanentemente.`,
      actionLabel:
        scope === 'group' ? 'Excluir todas as parcelas' : 'Excluir lançamento',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/transactions/${tx.id}?scope=${scope}`);
      notify(
        scope === 'group' ? 'Parcelamento removido.' : 'Lançamento excluído.'
      );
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
        monthOfYear:
          ruleForm.frequency === 'yearly' ? ruleForm.monthOfYear : null,
        dayOfWeek: ruleForm.frequency === 'weekly' ? ruleForm.dayOfWeek : null,
        startDate: ruleForm.startDate,
        endDate: ruleForm.endDate || null,
        accountId:
          ruleForm.medium === 'account' ? ruleForm.accountId || null : null,
        creditCardId:
          ruleForm.medium === 'card' ? ruleForm.creditCardId || null : null,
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
      notify(
        err instanceof Error ? err.message : 'Erro ao salvar recorrência',
        'error'
      );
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
      const res = await api.post<{ createdCount: number }>(
        '/api/recurring/materialize',
        { month }
      );
      notify(
        res.createdCount > 0
          ? `${res.createdCount} lançamento(s) recorrente(s) gerado(s) para ${formatMonthBR(month)}!`
          : `Todas as recorrências de ${formatMonthBR(month)} já estavam lançadas.`
      );
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao gerar recorrências',
        'error'
      );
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
        <TransactionsListTab
          month={month}
          search={search}
          onSearchChange={setSearch}
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
          statusFilter={statusFilter}
          onTogglePendingFilter={() =>
            setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))
          }
          onlyInstallments={onlyInstallments}
          onToggleInstallmentsFilter={() =>
            setOnlyInstallments((prev) => !prev)
          }
          onClearFilters={() => {
            setSearch('');
            setTypeFilter('all');
            setStatusFilter('all');
            setOnlyInstallments(false);
          }}
          totals={totals}
          transactions={transactions}
          loading={loading}
          onOpenQuickAdd={onOpenQuickAdd}
          onToggleStatus={(tx) => void toggleStatus(tx)}
          onEditTx={openEditTx}
          onDeleteTx={(tx, scope) => void deleteTx(tx, scope)}
        />
      )}

      {tab === 'recorrencias' && (
        <RecurringRulesTab
          month={month}
          rules={rules}
          onMaterializeMonth={() => void materializeMonth()}
          onCreateRule={openCreateRule}
          onEditRule={openEditRule}
          onDeleteRule={(r) => void deleteRule(r)}
        />
      )}

      <EditTransactionModal
        editTx={editTx}
        editForm={editForm}
        setEditForm={setEditForm}
        cards={cards}
        allCards={allCards}
        categories={categories}
        onClose={() => setEditTx(null)}
        onSubmit={saveEditTx}
      />

      <RecurringRuleModal
        open={ruleModalOpen}
        editingRule={editingRule}
        ruleForm={ruleForm}
        setRuleForm={setRuleForm}
        accounts={accounts}
        cards={cards}
        categories={categories}
        onClose={() => setRuleModalOpen(false)}
        onSubmit={saveRule}
      />
    </div>
  );
}
