import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  formatBRL,
  formatMonthBR,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters';
import type {
  AccountWithBalance,
  CardInvoiceSummary,
  CreditCardWithSummary,
  TransactionItem,
} from '@shared/types';
import { api } from '@/lib/api';
import { MonthPicker } from '@/components/layout/MonthPicker';
import { Card, SubNavTabs } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { ObligationsPanel } from './ObligationsPanel';
import { WalletAccountsTab } from './wallet/WalletAccountsTab';
import { WalletCardsTab } from './wallet/WalletCardsTab';
import { WalletInvoicesTab } from './wallet/WalletInvoicesTab';
import {
  AccountFormModal,
  CreditCardFormModal,
  PayInvoiceModal,
  type AccountFormState,
  type CreditCardFormState,
  type PayInvoiceFormState,
} from './wallet/WalletModals';

type WalletTab = 'contas' | 'cartoes' | 'faturas' | 'compromissos';
const VALID_WALLET_TABS: WalletTab[] = [
  'contas',
  'cartoes',
  'faturas',
  'compromissos',
];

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
  const [archivedAccounts, setArchivedAccounts] = useState<AccountWithBalance[]>(
    []
  );
  const [totalBalanceCents, setTotalBalanceCents] = useState(0);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [archivedCards, setArchivedCards] = useState<CreditCardWithSummary[]>(
    []
  );
  const [invoices, setInvoices] = useState<CardInvoiceSummary[]>([]);
  const [selectedCardId, setSelectedCardId] = useState<string>(
    paramCardId || ''
  );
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
  const [editingAccount, setEditingAccount] =
    useState<AccountWithBalance | null>(null);
  const [accForm, setAccForm] = useState<AccountFormState>({
    name: '',
    type: 'checking',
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
  const [editingCard, setEditingCard] =
    useState<CreditCardWithSummary | null>(null);
  const [cardForm, setCardForm] = useState<CreditCardFormState>({
    name: '',
    brand: 'mastercard',
    lastFour: '',
    limitCents: 500000,
    closingDay: 25,
    dueDay: 5,
    defaultPaymentAccountId: '',
    color: '#DDB15B',
  });

  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payForm, setPayForm] = useState<PayInvoiceFormState>({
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
        api.get<{ invoices: CardInvoiceSummary[] }>(
          `/api/invoices?month=${month}`
        ),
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
  }, [
    month,
    monthInitialized,
    notify,
    rawParamCardId,
    searchParams,
    selectedCardId,
    setSearchParams,
  ]);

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
      actionLabel: hasNonZeroBalance
        ? 'Arquivar mesmo assim'
        : 'Arquivar conta',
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
      rightSlot={
        tab === 'compromissos' ? undefined : (
          <MonthPicker month={month} onChange={handleMonthChange} />
        )
      }
    />
  );

  if (tab === 'compromissos') {
    return (
      <>
        {navigation}
        <ObligationsPanel accounts={accounts} onChanged={onDataChanged} />
      </>
    );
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
            {accounts.filter((a) => a.includeInTotal).length} conta(s)
            incluída(s)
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

      {tab === 'contas' && (
        <WalletAccountsTab
          accounts={accounts}
          archivedAccounts={archivedAccounts}
          loading={loading}
          onCreateAccount={openCreateAccount}
          onEditAccount={openEditAccount}
          onArchiveAccount={(acc) => void archiveAccount(acc)}
          onUnarchiveAccount={(acc) => void unarchiveAccount(acc)}
        />
      )}

      {tab === 'cartoes' && (
        <WalletCardsTab
          cards={cards}
          archivedCards={archivedCards}
          onCreateCard={openCreateCard}
          onEditCard={openEditCard}
          onArchiveCard={(card) => void archiveCard(card)}
          onUnarchiveCard={(card) => void unarchiveCard(card)}
          onOpenCardInvoice={openCardInvoice}
        />
      )}

      {tab === 'faturas' && (
        <WalletInvoicesTab
          cards={cards}
          selectedCardId={selectedCardId}
          selectedCardObj={selectedCardObj}
          month={month}
          invoiceDetail={invoiceDetail}
          onSelectCard={(card) => {
            setSelectedCardId(card.id);
            setMonthInitialized(true);
            setMonthState(card.nextInvoiceMonth);
          }}
          onMonthChange={handleMonthChange}
          onGoToCards={() => setTab('cartoes')}
          onPayInvoice={openPayInvoice}
        />
      )}

      <AccountFormModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        editingAccount={editingAccount}
        accForm={accForm}
        setAccForm={setAccForm}
        accAdvancedOpen={accAdvancedOpen}
        setAccAdvancedOpen={setAccAdvancedOpen}
        freeBalanceTouched={freeBalanceTouched}
        setFreeBalanceTouched={setFreeBalanceTouched}
        onSubmit={saveAccount}
      />

      <CreditCardFormModal
        open={cardModalOpen}
        onClose={() => setCardModalOpen(false)}
        editingCard={editingCard}
        cardForm={cardForm}
        setCardForm={setCardForm}
        cardAdvancedOpen={cardAdvancedOpen}
        setCardAdvancedOpen={setCardAdvancedOpen}
        accounts={accounts}
        onSubmit={saveCard}
      />

      <PayInvoiceModal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        payForm={payForm}
        setPayForm={setPayForm}
        accounts={accounts}
        onSubmit={submitPayInvoice}
      />
    </div>
  );
}
