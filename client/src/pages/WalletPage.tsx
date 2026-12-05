import { ObligationsPanel } from "./ObligationsPanel";
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Pencil,
  Plus,
  Receipt,
  Wallet as WalletIcon,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Switch } from '@astryxdesign/core/Switch';
import { formatDayMonthBR } from '@shared/card-cycle';
import {
  formatBRL,
  formatDateBR,
  formatMonthBR,
  formatMonthShortBR,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters';
import {
  ACCOUNT_TYPE_LABELS,
  CARD_BRAND_LABELS,
  type AccountType,
  type AccountWithBalance,
  type CardBrand,
  type CardInvoiceSummary,
  type CreditCardWithSummary,
  type TransactionItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { COLOR_SWATCHES, DynamicIcon } from '@/lib/icons';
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
  Pill,
  Select,
  SubNavTabs,
  TableSkeleton,
} from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

type WalletTab = 'contas' | 'cartoes' | 'faturas' | 'compromissos';
const VALID_WALLET_TABS: WalletTab[] = ['contas', 'cartoes', 'faturas', 'compromissos'];
const ACCOUNT_ICON_CHOICES = [
  'wallet',
  'landmark',
  'piggy-bank',
  'trending-up',
  'briefcase',
  'shield',
] as const;

export function WalletPage({
  refreshKey,
  onDataChanged,
}: {
  refreshKey: number;
  onDataChanged?: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as WalletTab | null;
  const rawParamCardId = searchParams.get('cardId');
  const paramCardId =
    rawParamCardId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      rawParamCardId
    )
      ? rawParamCardId
      : null;
  const paramMonth = searchParams.get('month');

  const [tab, setTabState] = useState<WalletTab>(
    paramTab && VALID_WALLET_TABS.includes(paramTab) ? paramTab : 'contas'
  );
  const [month, setMonthState] = useState(
    paramMonth && /^\d{4}-\d{2}$/.test(paramMonth)
      ? paramMonth
      : getCurrentYearMonth()
  );
  const [monthInitialized, setMonthInitialized] = useState(
    Boolean(paramMonth && /^\d{4}-\d{2}$/.test(paramMonth))
  );

  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [archivedAccounts, setArchivedAccounts] = useState<AccountWithBalance[]>([]);
  const [totalBalanceCents, setTotalBalanceCents] = useState(0);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [archivedCards, setArchivedCards] = useState<CreditCardWithSummary[]>([]);
  const [invoices, setInvoices] = useState<CardInvoiceSummary[]>([]);
  const [selectedCardId, setSelectedCardId] = useState<string>(paramCardId || '');
  const [invoiceDetail, setInvoiceDetail] = useState<{
    summary: CardInvoiceSummary;
    transactions: TransactionItem[];
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (paramTab && VALID_WALLET_TABS.includes(paramTab)) {
      setTabState(paramTab);
    }
    if (paramCardId) {
      setSelectedCardId(paramCardId);
    }
    if (paramMonth && /^\d{4}-\d{2}$/.test(paramMonth)) {
      setMonthState(paramMonth);
      setMonthInitialized(true);
    }
  }, [paramTab, paramCardId, paramMonth]);

  const setTab = (next: WalletTab) => {
    setTabState(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const handleMonthChange = (nextMonth: string) => {
    setMonthInitialized(true);
    setMonthState(nextMonth);
  };

  const openCardInvoice = (cardId: string, targetMonth: string) => {
    setSelectedCardId(cardId);
    setMonthInitialized(true);
    setMonthState(targetMonth);
    setTabState('faturas');
    setSearchParams(
      { tab: 'faturas', cardId, month: targetMonth },
      { replace: true }
    );
  };

  // Modais
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accAdvancedOpen, setAccAdvancedOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountWithBalance | null>(
    null
  );
  const [accForm, setAccForm] = useState({
    name: '',
    type: 'checking' as AccountType,
    institution: '',
    initialBalanceCents: 0,
    color: '#DDB15B',
    icon: 'wallet',
    includeInTotal: true,
    includeInFreeBalance: true,
  });
  const [freeBalanceTouched, setFreeBalanceTouched] = useState(false);

  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardAdvancedOpen, setCardAdvancedOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CreditCardWithSummary | null>(
    null
  );
  const [cardForm, setCardForm] = useState({
    name: '',
    brand: 'mastercard' as CardBrand,
    lastFour: '',
    limitCents: 500000,
    closingDay: 25,
    dueDay: 5,
    defaultPaymentAccountId: '',
    color: '#DDB15B',
  });

  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payForm, setPayForm] = useState({
    cardId: '',
    cardName: '',
    billingMonth: month,
    accountId: '',
    amountCents: 0,
    date: getTodayISO(),
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [accRes, cardRes, invRes] = await Promise.all([
        api.get<{ accounts: AccountWithBalance[]; totalBalanceCents: number }>(
          '/api/accounts?includeArchived=true'
        ),
        api.get<{ cards: CreditCardWithSummary[] }>(
          `/api/cards?month=${month}&includeArchived=true`
        ),
        api.get<{ invoices: CardInvoiceSummary[] }>(`/api/invoices?month=${month}`),
      ]);

      const activeAccounts = accRes.accounts.filter((a) => !a.archived);
      const archivedAccs = accRes.accounts.filter((a) => a.archived);
      const activeCards = cardRes.cards.filter((c) => !c.archived);
      const archivedCrds = cardRes.cards.filter((c) => c.archived);

      setAccounts(activeAccounts);
      setArchivedAccounts(archivedAccs);
      setTotalBalanceCents(accRes.totalBalanceCents);
      setCards(activeCards);
      setArchivedCards(archivedCrds);
      setInvoices(invRes.invoices);

      if (rawParamCardId && !activeCards.some((c) => c.id === rawParamCardId)) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('cardId');
        setSearchParams(nextParams, { replace: true });
      }

      if (activeCards.length > 0) {
        const activeCard =
          activeCards.find((c) => c.id === selectedCardId) ?? activeCards[0];
        if (activeCard.id !== selectedCardId) {
          setSelectedCardId(activeCard.id);
        }

        // Seleciona por padrão a próxima fatura a pagar em vez de travar no mês do calendário
        if (!monthInitialized) {
          const cardWithClosedDue = activeCards.find(
            (c) => c.closedInvoiceOpenCents > 0
          );
          const preferredCard =
            selectedCardId && activeCards.some((c) => c.id === selectedCardId)
              ? activeCard
              : (cardWithClosedDue ?? activeCard);
          setMonthInitialized(true);
          if (preferredCard.nextInvoiceMonth !== month) {
            setMonthState(preferredCard.nextInvoiceMonth);
          }
          if (!selectedCardId && preferredCard.id !== activeCard.id) {
            setSelectedCardId(preferredCard.id);
          }
        }
      } else {
        setSelectedCardId('');
        setInvoiceDetail(null);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao carregar carteira',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [month, monthInitialized, notify, rawParamCardId, searchParams, selectedCardId, setSearchParams]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  useEffect(() => {
    if (!selectedCardId || !cards.some((c) => c.id === selectedCardId)) {
      setInvoiceDetail(null);
      return;
    }
    api
      .get<{ summary: CardInvoiceSummary; transactions: TransactionItem[] }>(
        `/api/cards/${encodeURIComponent(selectedCardId)}/invoice?month=${encodeURIComponent(month)}`
      )
      .then((res) =>
        setInvoiceDetail(
          res && typeof res === 'object' && 'summary' in res && res.summary
            ? res
            : null
        )
      )
      .catch(() => setInvoiceDetail(null));
  }, [selectedCardId, month, refreshKey, cards]);

  // Handlers de Conta
  const openCreateAccount = () => {
    setEditingAccount(null);
    setAccAdvancedOpen(false);
    setFreeBalanceTouched(false);
    setAccForm({
      name: '',
      type: 'checking',
      institution: '',
      initialBalanceCents: 0,
      color: '#DDB15B',
      icon: 'wallet',
      includeInTotal: true,
      includeInFreeBalance: true,
    });
    setAccountModalOpen(true);
  };

  const openEditAccount = (acc: AccountWithBalance) => {
    setEditingAccount(acc);
    setAccAdvancedOpen(false);
    setFreeBalanceTouched(true);
    setAccForm({
      name: acc.name,
      type: acc.type,
      institution: acc.institution || '',
      initialBalanceCents: acc.initialBalanceCents,
      color: acc.color,
      icon: acc.icon,
      includeInTotal: acc.includeInTotal,
      includeInFreeBalance: acc.includeInFreeBalance,
    });
    setAccountModalOpen(true);
  };

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...accForm,
        institution: accForm.institution.trim() || null,
      };
      if (editingAccount) {
        await api.put(`/api/accounts/${editingAccount.id}`, payload);
        notify('Conta atualizada com sucesso.');
      } else {
        await api.post('/api/accounts', payload);
        notify('Conta cadastrada com sucesso.');
      }
      setAccountModalOpen(false);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao salvar conta',
        'error'
      );
    }
  };

  const archiveAccount = async (acc: AccountWithBalance) => {
    const hasNonZeroBalance = acc.currentBalanceCents !== 0;
    const ok = await confirm({
      title: `Arquivar conta "${acc.name}"?`,
      description: hasNonZeroBalance
        ? `Esta conta possui saldo atual de ${formatBRL(acc.currentBalanceCents)}. Ao arquivá-la, ela sairá dos seletores de novos lançamentos e do saldo consolidado, sem apagar nenhum lançamento do histórico.`
        : 'A conta sairá dos seletores de novos lançamentos, mantendo todo o histórico de lançamentos e relatórios preservado.',
      actionLabel: hasNonZeroBalance ? 'Arquivar mesmo assim' : 'Arquivar conta',
      variant: hasNonZeroBalance ? 'destructive' : 'primary',
    });
    if (!ok) return;
    try {
      await api.put(`/api/accounts/${acc.id}`, { archived: true });
      notify('Conta arquivada. Histórico preservado.');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao arquivar conta',
        'error'
      );
    }
  };

  const unarchiveAccount = async (acc: AccountWithBalance) => {
    try {
      await api.put(`/api/accounts/${acc.id}`, { archived: false });
      notify(`Conta "${acc.name}" reativada.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao reativar conta',
        'error'
      );
    }
  };

  // Handlers de Cartão
  const openCreateCard = () => {
    setEditingCard(null);
    setCardAdvancedOpen(false);
    setCardForm({
      name: '',
      brand: 'mastercard',
      lastFour: '',
      limitCents: 500000,
      closingDay: 25,
      dueDay: 5,
      defaultPaymentAccountId: accounts[0]?.id || '',
      color: '#DDB15B',
    });
    setCardModalOpen(true);
  };

  const openEditCard = (card: CreditCardWithSummary) => {
    setEditingCard(card);
    setCardAdvancedOpen(false);
    setCardForm({
      name: card.name,
      brand: card.brand,
      lastFour: card.lastFour || '',
      limitCents: card.limitCents,
      closingDay: card.closingDay,
      dueDay: card.dueDay,
      defaultPaymentAccountId: card.defaultPaymentAccountId || '',
      color: card.color,
    });
    setCardModalOpen(true);
  };

  const saveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...cardForm,
        lastFour: cardForm.lastFour.trim() || null,
        defaultPaymentAccountId: cardForm.defaultPaymentAccountId || null,
      };
      if (editingCard) {
        await api.put(`/api/cards/${editingCard.id}`, payload);
        notify('Cartão atualizado com sucesso.');
      } else {
        await api.post('/api/cards', payload);
        notify('Cartão cadastrado com sucesso.');
      }
      setCardModalOpen(false);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao salvar cartão',
        'error'
      );
    }
  };

  const archiveCard = async (card: CreditCardWithSummary) => {
    const hasOpenBalance = card.usedLimitCents > 0;
    const ok = await confirm({
      title: `Arquivar cartão "${card.name}"?`,
      description: hasOpenBalance
        ? `Este cartão ainda possui ${formatBRL(card.usedLimitCents)} de limite utilizado em compras ou faturas em aberto. Ao arquivá-lo, ele sairá dos seletores de novos lançamentos sem apagar o histórico de faturas e compras.`
        : 'O cartão sairá dos seletores de novos lançamentos, mantendo todo o histórico de compras e faturas preservado.',
      actionLabel: hasOpenBalance ? 'Arquivar mesmo assim' : 'Arquivar cartão',
      variant: hasOpenBalance ? 'destructive' : 'primary',
    });
    if (!ok) return;
    try {
      await api.put(`/api/cards/${card.id}`, { archived: true });
      notify('Cartão arquivado. Histórico preservado.');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao arquivar cartão',
        'error'
      );
    }
  };

  const unarchiveCard = async (card: CreditCardWithSummary) => {
    try {
      await api.put(`/api/cards/${card.id}`, { archived: false });
      notify(`Cartão "${card.name}" reativado.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao reativar cartão',
        'error'
      );
    }
  };

  // Pagamento de Fatura (pré-preenchido em 1 clique — apenas contas ativas)
  const openPayInvoice = (inv: CardInvoiceSummary) => {
    const card = cards.find((c) => c.id === inv.cardId);
    const preferredAccId =
      card?.defaultPaymentAccountId &&
      accounts.some((a) => a.id === card.defaultPaymentAccountId)
        ? card.defaultPaymentAccountId
        : accounts[0]?.id || '';
    setPayForm({
      cardId: inv.cardId,
      cardName: inv.cardName,
      billingMonth: inv.billingMonth,
      accountId: preferredAccId,
      amountCents: inv.openCents,
      date: getTodayISO(),
    });
    setPayModalOpen(true);
  };

  const submitPayInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/api/cards/${payForm.cardId}/pay-invoice`, {
        billingMonth: payForm.billingMonth,
        accountId: payForm.accountId,
        amountCents: payForm.amountCents,
        date: payForm.date,
      });
      notify('Pagamento da fatura registrado sem duplicidade de despesa.');
      setPayModalOpen(false);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao pagar fatura',
        'error'
      );
    }
  };

  const totalOpenInvoices = invoices.reduce((sum, i) => sum + i.openCents, 0);
  const selectedCardObj = cards.find((c) => c.id === selectedCardId) ?? null;

  const navigation = (
    <SubNavTabs
      title="Carteira"
      dataTour="wallet-tabs"
      tabs={[
        { id: 'contas', label: 'Contas' },
        { id: 'cartoes', label: 'Cartões' },
        { id: 'faturas', label: 'Faturas' },
        { id: 'compromissos', label: 'Dívidas' },
      ]}
      active={tab}
      onChange={setTab}
      rightSlot={tab === 'compromissos' ? undefined : <MonthPicker month={month} onChange={handleMonthChange} />}
    />
  );

  if (tab === 'compromissos') {
    return <>{navigation}<ObligationsPanel accounts={accounts} onChanged={onDataChanged} /></>;
  }

  return (
    <div>
      {navigation}

      {/* Resumo rápido do topo — layout compacto 2 colunas no mobile */}
      <div
        data-tour="wallet-kpis"
        className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-6"
      >
        <Card className="col-span-2 sm:col-span-1 p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)]">
            Saldo Total Consolidado
          </p>
          <p className="text-2xl font-bold mt-1 text-[var(--text-primary)] num">
            {formatBRL(totalBalanceCents)}
          </p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {accounts.filter((a) => a.includeInTotal).length} conta(s) incluída(s)
          </p>
        </Card>
        <Card className="p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)] truncate">
            Faturas ({formatMonthBR(month)})
          </p>
          <p className="text-lg sm:text-2xl font-bold mt-1 text-[var(--accent-gold)] num truncate">
            {formatBRL(totalOpenInvoices)}
          </p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            {cards.length} cartão(ões) ativo(s)
          </p>
        </Card>
        <Card className="p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)] truncate">
            Limite Disponível
          </p>
          <p className="text-lg sm:text-2xl font-bold mt-1 text-[var(--accent-emerald)] num truncate">
            {formatBRL(cards.reduce((s, c) => s + c.availableLimitCents, 0))}
          </p>
          <p className="text-xs text-[var(--text-muted)] mt-1 truncate num">
            De {formatBRL(cards.reduce((s, c) => s + c.limitCents, 0))}
          </p>
        </Card>
      </div>

      {/* ABA CONTAS */}
      {tab === 'contas' && (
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
              <Button onClick={openCreateAccount}>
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
                    <Button onClick={openCreateAccount}>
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
                            onClick={() => openEditAccount(acc)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void archiveAccount(acc)}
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
                                onClick={() => openEditAccount(acc)}
                              >
                                <Pencil className="w-3.5 h-3.5" /> Editar
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void archiveAccount(acc)}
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
                        onClick={() => void unarchiveAccount(acc)}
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
      )}

      {/* ABA CARTÕES — sem cards aninhados */}
      {tab === 'cartoes' && (
        <div className="space-y-5">
          <div
            data-tour="wallet-cards-header"
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                Cartões de Crédito
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Fechamento e vencimento definem automaticamente a fatura mensal de cada compra.
              </p>
            </div>
            <Button onClick={openCreateCard}>
              <Plus className="w-4 h-4" /> Novo cartão
            </Button>
          </div>

          <div data-tour="wallet-cards-grid">
          {cards.length === 0 ? (
            <EmptyState
              icon={<CreditCardIcon className="w-6 h-6" />}
              title="Nenhum cartão ativo"
              description="Cadastre seus cartões com limite, fechamento e vencimento para acompanhar faturas e parcelamentos."
              action={
                <Button onClick={openCreateCard}>
                  <Plus className="w-4 h-4" /> Cadastrar cartão
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {cards.map((card) => {
                const usedPct =
                  card.limitCents > 0
                    ? Math.min(
                        100,
                        Math.round((card.usedLimitCents / card.limitCents) * 100)
                      )
                    : 0;
                return (
                  <Card
                    key={card.id}
                    className="flex flex-col justify-between gap-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: `${card.color}22`,
                            color: card.color,
                          }}
                        >
                          <CreditCardIcon className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-bold text-base text-[var(--text-primary)] truncate">
                            {card.name}
                          </h3>
                          <p className="text-xs text-[var(--text-muted)] mt-0.5 num truncate">
                            {CARD_BRAND_LABELS[card.brand]}
                            {card.lastFour ? ` •••• ${card.lastFour}` : ''} · Fecha
                            dia {card.closingDay} · Vence dia {card.dueDay}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="sm"
                          variant="gold"
                          onClick={() => openEditCard(card)}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Editar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void archiveCard(card)}
                          aria-label={`Arquivar cartão ${card.name}`}
                          tooltip="Arquivar cartão"
                        >
                          <Archive className="w-4 h-4 text-[var(--text-muted)]" />
                        </Button>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-2">
                        <span className="text-[var(--text-muted)]">
                          Limite utilizado ({usedPct}%)
                        </span>
                        <span className="num font-semibold text-[var(--text-primary)]">
                          {formatBRL(card.usedLimitCents)} /{' '}
                          {formatBRL(card.limitCents)}
                        </span>
                      </div>
                      <ProgressBar
                        label={`Limite utilizado de ${card.name}`}
                        isLabelHidden
                        value={usedPct}
                        max={100}
                        variant={
                          usedPct > 90
                            ? 'error'
                            : usedPct > 70
                              ? 'warning'
                              : 'success'
                        }
                      />

                      {/* Duas linhas claras: Fechada (quando houver saldo não pago) vs. Aberta acumulando */}
                      <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] space-y-2">
                        {card.closedInvoiceOpenCents > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              openCardInvoice(card.id, card.closedInvoiceMonth)
                            }
                            className="w-full flex items-center justify-between gap-2 text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                          >
                            <span className="text-xs font-semibold text-[var(--accent-warning)] flex items-center gap-2 min-w-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0" />
                              <span className="num truncate">
                                Fechada · vence{' '}
                                {formatDayMonthBR(card.closedInvoiceDueDate)}
                              </span>
                            </span>
                            <span className="num font-bold text-sm text-[var(--accent-gold)] whitespace-nowrap shrink-0">
                              {formatBRL(card.closedInvoiceOpenCents)}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            openCardInvoice(card.id, card.openInvoiceMonth)
                          }
                          className="w-full flex items-center justify-between gap-2 text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                        >
                          <span className="text-xs text-[var(--text-secondary)] flex items-center gap-2 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-emerald)] shrink-0" />
                            <span className="truncate">
                              Aberta · acumulando{' '}
                              <span className="text-[var(--text-muted)] num">
                                ({formatMonthShortBR(card.openInvoiceMonth)})
                              </span>
                            </span>
                          </span>
                          <span className="num font-semibold text-sm text-[var(--text-primary)] whitespace-nowrap shrink-0">
                            {formatBRL(card.openInvoiceOpenCents)}
                          </span>
                        </button>

                        <div className="flex items-center justify-between gap-2 pt-2">
                          <span className="text-[11px] text-[var(--text-muted)] num">
                            Disp.: {formatBRL(card.availableLimitCents)}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              openCardInvoice(card.id, card.nextInvoiceMonth)
                            }
                          >
                            Ver próxima fatura
                          </Button>
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
          </div>

          {archivedCards.length > 0 && (
            <Card className="py-3.5 px-5">
              <CollapsibleSection
                title={`Cartões arquivados (${archivedCards.length})`}
                hint="Fora dos seletores de novos lançamentos, histórico preservado"
                className="border-t-0 pt-0"
              >
                <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                  {archivedCards.map((card) => (
                    <div
                      key={card.id}
                      className="py-3 flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--text-secondary)] truncate">
                          {card.name}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] num">
                          {CARD_BRAND_LABELS[card.brand]}
                          {card.lastFour ? ` •••• ${card.lastFour}` : ''} · Limite
                          utilizado: {formatBRL(card.usedLimitCents)}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void unarchiveCard(card)}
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
      )}

      {/* ABA FATURAS */}
      {tab === 'faturas' && (
        <div data-tour="wallet-faturas-section" className="space-y-4">
          {cards.length === 0 ? (
            <EmptyState
              icon={<Receipt className="w-6 h-6" />}
              title="Cadastre um cartão para ver faturas"
              description="Adicione pelo menos um cartão de crédito na aba Cartões."
              action={
                <Button onClick={() => setTab('cartoes')}>Ir para Cartões</Button>
              }
            />
          ) : (
            <>
              <div
                data-tour="wallet-invoice-selector"
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {cards.map((c) => (
                    <Pill
                      key={c.id}
                      active={selectedCardId === c.id}
                      variant="gold"
                      onClick={() => {
                        setSelectedCardId(c.id);
                        setMonthInitialized(true);
                        setMonthState(c.nextInvoiceMonth);
                      }}
                    >
                      {c.name}
                    </Pill>
                  ))}
                </div>

                {selectedCardObj && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {selectedCardObj.closedInvoiceOpenCents > 0 &&
                      month !== selectedCardObj.closedInvoiceMonth && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            handleMonthChange(selectedCardObj.closedInvoiceMonth)
                          }
                        >
                          Fechada · vence{' '}
                          {formatDayMonthBR(selectedCardObj.closedInvoiceDueDate)}
                        </Button>
                      )}
                    {month !== selectedCardObj.openInvoiceMonth && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          handleMonthChange(selectedCardObj.openInvoiceMonth)
                        }
                      >
                        Aberta ({formatMonthShortBR(selectedCardObj.openInvoiceMonth)})
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {invoiceDetail && (
                <Card
                  data-tour="wallet-invoice-detail"
                  className="p-0 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-[var(--border-subtle)]">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h2 className="text-lg font-bold text-[var(--text-primary)]">
                          Fatura {invoiceDetail.summary.cardName} —{' '}
                          {formatMonthBR(invoiceDetail.summary.billingMonth)}
                        </h2>
                        <Badge
                          variant={
                            invoiceDetail.summary.status === 'paid'
                              ? 'success'
                              : invoiceDetail.summary.status === 'empty'
                                ? 'neutral'
                                : 'warning'
                          }
                          label={
                            invoiceDetail.summary.status === 'paid'
                              ? 'Paga'
                              : invoiceDetail.summary.status === 'partial'
                                ? 'Parcialmente paga'
                                : invoiceDetail.summary.status === 'empty'
                                  ? 'Sem lançamentos'
                                  : selectedCardObj?.openInvoiceMonth ===
                                      invoiceDetail.summary.billingMonth
                                    ? 'Aberta · acumulando'
                                    : 'Fechada · em aberto'
                          }
                        />
                      </div>
                      <p className="text-xs text-[var(--text-muted)] mt-1 num">
                        Fechamento:{' '}
                        {formatDateBR(invoiceDetail.summary.closingDate)} •
                        Vencimento: {formatDateBR(invoiceDetail.summary.dueDate)}{' '}
                        • Total:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {formatBRL(invoiceDetail.summary.totalCents)}
                        </strong>{' '}
                        • Pago:{' '}
                        <strong className="text-[var(--accent-emerald)]">
                          {formatBRL(invoiceDetail.summary.paidCents)}
                        </strong>
                      </p>
                    </div>

                    {invoiceDetail.summary.openCents > 0 && (
                      <Button
                        variant="emerald"
                        onClick={() => openPayInvoice(invoiceDetail.summary)}
                      >
                        <CheckCircle2 className="w-4 h-4" /> Pagar fatura (
                        {formatBRL(invoiceDetail.summary.openCents)})
                      </Button>
                    )}
                  </div>

                  {invoiceDetail.transactions.length === 0 ? (
                    <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                      Nenhum lançamento nesta fatura.
                    </div>
                  ) : (
                    <>
                      {/* Lista mobile nativa dos itens da fatura */}
                      <div className="md:hidden divide-y divide-[var(--border-subtle)]">
                        {invoiceDetail.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between gap-3 px-4 py-3.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                                {tx.description}
                              </div>
                              <div className="text-xs text-[var(--text-muted)] mt-0.5 num">
                                {formatDateBR(tx.date)} ·{' '}
                                {tx.installmentNumber && tx.installmentTotal
                                  ? `Parcela ${tx.installmentNumber}/${tx.installmentTotal}`
                                  : tx.type === 'card_payment'
                                    ? 'Pagamento'
                                    : 'À vista'}
                              </div>
                            </div>
                            <div
                              className="num font-bold text-sm whitespace-nowrap shrink-0"
                              style={{
                                color:
                                  tx.type === 'expense'
                                    ? 'var(--accent-danger)'
                                    : 'var(--accent-emerald)',
                              }}
                            >
                              {tx.type === 'expense' ? '-' : '+'}
                              {formatBRL(tx.amountCents)}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="hidden md:block overflow-x-auto px-4 py-4">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                              <th className="py-3 px-4 rounded-l-md">Data</th>
                              <th className="py-3 px-4">Descrição</th>
                              <th className="py-3 px-4">Parcela</th>
                              <th className="py-3 px-4 text-right rounded-r-md">
                                Valor
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                            {invoiceDetail.transactions.map((tx) => (
                              <tr key={tx.id}>
                                <td className="py-3.5 px-4 text-xs text-[var(--text-muted)] font-mono">
                                  {formatDateBR(tx.date)}
                                </td>
                                <td className="py-3.5 px-4 font-medium text-[var(--text-primary)]">
                                  {tx.description}
                                  {tx.type === 'card_payment' && (
                                    <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]">
                                      Pagamento
                                    </span>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 text-xs text-[var(--text-muted)]">
                                  {tx.installmentNumber && tx.installmentTotal
                                    ? `${tx.installmentNumber}/${tx.installmentTotal}`
                                    : 'À vista'}
                                </td>
                                <td
                                  className="py-3.5 px-4 text-right font-mono font-semibold"
                                  style={{
                                    color:
                                      tx.type === 'expense'
                                        ? 'var(--accent-danger)'
                                        : 'var(--accent-emerald)',
                                  }}
                                >
                                  {tx.type === 'expense' ? '-' : '+'}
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
              )}
            </>
          )}
        </div>
      )}

      {/* Modal Conta (enxuto: nome, tipo e saldo inicial no nível principal) */}
      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title={editingAccount ? 'Editar conta' : 'Nova conta'}
        subtitle="Informe o saldo inicial de abertura da conta."
      >
        <form onSubmit={saveAccount} className="space-y-4">
          <div>
            <Label htmlFor="acc-name">Nome da conta</Label>
            <Input
              id="acc-name"
              value={accForm.name}
              onChange={(e) => setAccForm({ ...accForm, name: e.target.value })}
              placeholder="Ex: Nubank, Itaú CC, Carteira"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="acc-type">Tipo</Label>
              <Select
                id="acc-type"
                value={accForm.type}
                onChange={(e) => {
                  const nextType = e.target.value as AccountType;
                  setAccForm({
                    ...accForm,
                    type: nextType,
                    includeInFreeBalance: freeBalanceTouched
                      ? accForm.includeInFreeBalance
                      : nextType === 'checking' || nextType === 'cash',
                  });
                }}
              >
                {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="acc-initial">Saldo inicial</Label>
              <CurrencyInput
                id="acc-initial"
                valueCents={accForm.initialBalanceCents}
                onChangeCents={(c) =>
                  setAccForm({ ...accForm, initialBalanceCents: c })
                }
                allowNegative
              />
            </div>
          </div>

          <CollapsibleSection
            title="Avançado"
            hint="Instituição, cor, ícone e visibilidade"
            isOpen={accAdvancedOpen}
            onOpenChange={setAccAdvancedOpen}
          >
            <div>
              <Label htmlFor="acc-inst">Instituição (opcional)</Label>
              <Input
                id="acc-inst"
                value={accForm.institution}
                onChange={(e) =>
                  setAccForm({ ...accForm, institution: e.target.value })
                }
                placeholder="Ex: Banco Inter"
              />
            </div>

            <div>
              <Label>Cor de destaque</Label>
              <div className="flex flex-wrap gap-2">
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Selecionar cor ${c}`}
                    aria-pressed={accForm.color === c}
                    onClick={() => setAccForm({ ...accForm, color: c })}
                    className="w-7 h-7 rounded-full cursor-pointer transition-transform"
                    style={{
                      backgroundColor: c,
                      transform:
                        accForm.color === c ? 'scale(1.18)' : 'scale(1)',
                      outline: accForm.color === c ? '2px solid white' : 'none',
                    }}
                  />
                ))}
              </div>
            </div>

            <div>
              <Label>Ícone</Label>
              <div className="flex flex-wrap gap-2">
                {ACCOUNT_ICON_CHOICES.map((iconName) => {
                  const selected = accForm.icon === iconName;
                  return (
                    <button
                      key={iconName}
                      type="button"
                      aria-label={`Selecionar ícone ${iconName}`}
                      aria-pressed={selected}
                      onClick={() => setAccForm({ ...accForm, icon: iconName })}
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                        selected
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <DynamicIcon name={iconName} className="w-4 h-4" />
                    </button>
                  );
                })}
              </div>
            </div>

            <Switch
              label="Incluir no Saldo Total do Dashboard"
              description="Desative para contas de controle separado."
              value={accForm.includeInTotal}
              onChange={(checked) =>
                setAccForm({ ...accForm, includeInTotal: checked })
              }
            />

            <Switch
              label="Incluir no saldo Livre agora"
              description="Contas líquidas do dia a dia (desativado por padrão para Poupança e Investimentos)."
              value={accForm.includeInFreeBalance}
              onChange={(checked) => {
                setFreeBalanceTouched(true);
                setAccForm({ ...accForm, includeInFreeBalance: checked });
              }}
            />
          </CollapsibleSection>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAccountModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar conta</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Cartão (enxuto: nome, limite, fechamento e vencimento no nível principal) */}
      <Modal
        open={cardModalOpen}
        onClose={() => setCardModalOpen(false)}
        title={editingCard ? 'Editar cartão' : 'Novo cartão de crédito'}
        subtitle="Configure limite, dia de fechamento e dia de vencimento da fatura."
      >
        <form onSubmit={saveCard} className="space-y-4">
          <div>
            <Label htmlFor="card-name">Nome do cartão</Label>
            <Input
              id="card-name"
              value={cardForm.name}
              onChange={(e) =>
                setCardForm({ ...cardForm, name: e.target.value })
              }
              placeholder="Ex: Nubank Ultravioleta, XP Infinite"
              required
            />
          </div>

          <div>
            <Label htmlFor="card-limit">Limite total</Label>
            <CurrencyInput
              id="card-limit"
              valueCents={cardForm.limitCents}
              onChangeCents={(c) =>
                setCardForm({ ...cardForm, limitCents: c })
              }
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="card-closing">Dia de fechamento (1–31)</Label>
              <Input
                id="card-closing"
                type="number"
                min={1}
                max={31}
                value={cardForm.closingDay}
                onChange={(e) =>
                  setCardForm({
                    ...cardForm,
                    closingDay: Number(e.target.value),
                  })
                }
                required
              />
            </div>
            <div>
              <Label htmlFor="card-due">Dia de vencimento (1–31)</Label>
              <Input
                id="card-due"
                type="number"
                min={1}
                max={31}
                value={cardForm.dueDay}
                onChange={(e) =>
                  setCardForm({ ...cardForm, dueDay: Number(e.target.value) })
                }
                required
              />
            </div>
          </div>

          <CollapsibleSection
            title="Avançado"
            hint="Bandeira, últimos 4 dígitos, conta de pagamento e cor"
            isOpen={cardAdvancedOpen}
            onOpenChange={setCardAdvancedOpen}
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="card-brand">Bandeira</Label>
                <Select
                  id="card-brand"
                  value={cardForm.brand}
                  onChange={(e) =>
                    setCardForm({
                      ...cardForm,
                      brand: e.target.value as CardBrand,
                    })
                  }
                >
                  {Object.entries(CARD_BRAND_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="card-last4">Últimos 4 dígitos (opcional)</Label>
                <Input
                  id="card-last4"
                  maxLength={4}
                  value={cardForm.lastFour}
                  onChange={(e) =>
                    setCardForm({
                      ...cardForm,
                      lastFour: e.target.value.replace(/\D/g, ''),
                    })
                  }
                  placeholder="1234"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="card-pay-acc">Conta padrão para pagamento</Label>
              <Select
                id="card-pay-acc"
                value={cardForm.defaultPaymentAccountId}
                onChange={(e) =>
                  setCardForm({
                    ...cardForm,
                    defaultPaymentAccountId: e.target.value,
                  })
                }
              >
                <option value="">Selecionar ao pagar</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label>Cor</Label>
              <div className="flex flex-wrap gap-2">
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Selecionar cor ${c}`}
                    aria-pressed={cardForm.color === c}
                    onClick={() => setCardForm({ ...cardForm, color: c })}
                    className="w-7 h-7 rounded-full cursor-pointer"
                    style={{
                      backgroundColor: c,
                      outline: cardForm.color === c ? '2px solid white' : 'none',
                    }}
                  />
                ))}
              </div>
            </div>
          </CollapsibleSection>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCardModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar cartão</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Pagar Fatura */}
      <Modal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title={`Pagar Fatura — ${payForm.cardName}`}
        subtitle={`Referência ${formatMonthBR(payForm.billingMonth)}. O pagamento abate o saldo da conta sem duplicar despesas do mês.`}
      >
        <form onSubmit={submitPayInvoice} className="space-y-4">
          <div>
            <Label>Conta de origem</Label>
            <Select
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
              <Label>Valor pago</Label>
              <CurrencyInput
                valueCents={payForm.amountCents}
                onChangeCents={(c) =>
                  setPayForm({ ...payForm, amountCents: c })
                }
                required
              />
            </div>
            <div>
              <Label>Data do pagamento</Label>
              <Input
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
              onClick={() => setPayModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="emerald">
              Confirmar pagamento
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
