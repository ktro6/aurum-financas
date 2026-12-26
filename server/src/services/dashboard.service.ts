import { and, desc, eq } from 'drizzle-orm';
import { getCardCurrentCycles, getInvoiceDates } from '@shared/card-cycle.js';
import {
  addDaysISO,
  addMonthsYM,
  diffDaysISO,
  formatMonthShortBR,
  getTodayISO,
} from '@shared/formatters.js';
import type {
  AccountType,
  DashboardData,
  DueSoonItem,
  FreeNowSummary,
  TransactionStatus,
  TransactionType,
} from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  categories,
  creditCards,
  recurringRules,
  recurringSkips,
  transactions,
} from '../db/schema.js';
import {
  buildAuvpBudgetSummary,
  buildEmergencyFundStatus,
  getEmergencyFundConfig,
} from './auvp.service.js';
import {
  computeTotalBalanceCents,
  listAccountsWithBalances,
} from './balance.service.js';
import { listBudgetsWithProgress } from './budget.service.js';
import { listAllInvoicesForMonth } from './card.service.js';
import { getRuleOccurrencesForMonth } from './recurring.service.js';
import { enrichTransactions } from '../routes/transactions.routes.js';

export interface FreeNowAccountInput {
  id: string;
  type: AccountType;
  currentBalanceCents: number;
  includeInTotal: boolean;
  includeInFreeBalance: boolean;
  archived: boolean;
}

export interface FreeNowCardInput {
  id: string;
  closingDay: number;
  dueDay: number;
  archived: boolean;
}

export interface FreeNowTxInput {
  type: TransactionType;
  amountCents: number;
  status: TransactionStatus;
  competenceMonth: string;
  billingMonth: string | null;
  creditCardId: string | null;
}

const MAX_DUE_SOON_ITEMS = 100;

function buildCardInvoiceIndex(
  txList: Array<{
    creditCardId: string | null;
    billingMonth: string | null;
    type: TransactionType;
    amountCents: number;
    status: TransactionStatus;
  }>
): {
  totalsByKey: Map<
    string,
    { expensesCents: number; refundsCents: number; paidCents: number }
  >;
  monthsByCard: Map<string, Set<string>>;
} {
  const totalsByKey = new Map<
    string,
    { expensesCents: number; refundsCents: number; paidCents: number }
  >();
  const monthsByCard = new Map<string, Set<string>>();

  for (const tx of txList) {
    if (!tx.creditCardId || !tx.billingMonth) continue;
    let months = monthsByCard.get(tx.creditCardId);
    if (!months) {
      months = new Set<string>();
      monthsByCard.set(tx.creditCardId, months);
    }
    months.add(tx.billingMonth);

    const key = `${tx.creditCardId}::${tx.billingMonth}`;
    let acc = totalsByKey.get(key);
    if (!acc) {
      acc = { expensesCents: 0, refundsCents: 0, paidCents: 0 };
      totalsByKey.set(key, acc);
    }
    if (tx.type === 'expense') acc.expensesCents += tx.amountCents;
    else if (tx.type === 'income') acc.refundsCents += tx.amountCents;
    else if (tx.type === 'card_payment' && tx.status !== 'pending') {
      acc.paidCents += tx.amountCents;
    }
  }

  return { totalsByKey, monthsByCard };
}

function getIndexedOpenCents(
  totalsByKey: Map<
    string,
    { expensesCents: number; refundsCents: number; paidCents: number }
  >,
  cardId: string,
  billingMonth: string
): number {
  const acc = totalsByKey.get(`${cardId}::${billingMonth}`);
  if (!acc) return 0;
  const totalCents = Math.max(0, acc.expensesCents - acc.refundsCents);
  return Math.max(0, totalCents - acc.paidCents);
}

/**
 * Calcula "Livre agora" em centavos exatos:
 *   saldo das contas líquidas
 *   − faturas do ciclo atual em aberto (fechada não paga + aberta atual, nunca parcelas futuras)
 *   − despesas pendentes de conta do mês (exclui transações de cartão e card_payment pendente)
 */
export function computeFreeNowSummary(params: {
  accounts: FreeNowAccountInput[];
  cards: FreeNowCardInput[];
  transactions: FreeNowTxInput[];
  emergencyAccountIds?: string[];
  referenceDateISO?: string;
}): FreeNowSummary {
  const referenceDateISO = params.referenceDateISO ?? getTodayISO();
  const referenceMonth = referenceDateISO.slice(0, 7);
  const emergencySet = new Set(params.emergencyAccountIds ?? []);

  const liquidAccounts = params.accounts.filter(
    (acc) =>
      !acc.archived &&
      acc.includeInTotal &&
      acc.includeInFreeBalance &&
      !emergencySet.has(acc.id)
  );
  const liquidBalanceCents = liquidAccounts.reduce(
    (sum, acc) => sum + acc.currentBalanceCents,
    0
  );

  const { totalsByKey, monthsByCard } = buildCardInvoiceIndex(params.transactions);

  let overdueInvoicesOpenCents = 0;
  let closedInvoicesOpenCents = 0;
  let openInvoicesOpenCents = 0;

  for (const card of params.cards) {
    if (card.archived) continue;
    const cycles = getCardCurrentCycles(
      card.closingDay,
      card.dueDay,
      referenceDateISO
    );

    // Coleta TODOS os meses de fatura fechados (billingMonth < openBillingMonth),
    // incluindo eventuais faturas atrasadas de 2+ meses atrás, nunca parcelas futuras (> openBillingMonth)
    const closedBillingMonths = new Set<string>([cycles.closedBillingMonth]);
    const cardMonths = monthsByCard.get(card.id);
    if (cardMonths) {
      for (const bm of cardMonths) {
        if (bm < cycles.openBillingMonth) {
          closedBillingMonths.add(bm);
        }
      }
    }

    for (const bm of closedBillingMonths) {
      const openCents = getIndexedOpenCents(totalsByKey, card.id, bm);
      if (openCents <= 0) continue;
      closedInvoicesOpenCents += openCents;
      const { dueDate } = getInvoiceDates(bm, card.closingDay, card.dueDay);
      if (dueDate < referenceDateISO) {
        overdueInvoicesOpenCents += openCents;
      }
    }

    openInvoicesOpenCents += getIndexedOpenCents(
      totalsByKey,
      card.id,
      cycles.openBillingMonth
    );
  }

  const currentCycleInvoicesCents =
    closedInvoicesOpenCents + openInvoicesOpenCents;

  let pendingAccountExpensesCents = 0;
  let pendingAccountExpensesCount = 0;

  for (const tx of params.transactions) {
    if (tx.type !== 'expense') continue;
    if (tx.status !== 'pending') continue;
    if (tx.creditCardId) continue;
    if (tx.competenceMonth !== referenceMonth) continue;
    pendingAccountExpensesCents += tx.amountCents;
    pendingAccountExpensesCount += 1;
  }

  const freeNowCents =
    liquidBalanceCents -
    currentCycleInvoicesCents -
    pendingAccountExpensesCents;

  return {
    freeNowCents,
    liquidBalanceCents,
    liquidAccountsCount: liquidAccounts.length,
    overdueInvoicesOpenCents,
    closedInvoicesOpenCents,
    openInvoicesOpenCents,
    currentCycleInvoicesCents,
    pendingAccountExpensesCents,
    pendingAccountExpensesCount,
    referenceMonth,
  };
}

/**
 * Lista faturas fechadas em atraso, faturas em aberto e despesas pendentes de conta
 * que vencem nos próximos N dias (padrão: 7 dias), ordenadas por data de vencimento crescente.
 */
export function buildDueSoonItems(params: {
  cards: Array<{
    id: string;
    name: string;
    color: string;
    closingDay: number;
    dueDay: number;
    defaultPaymentAccountId: string | null;
    archived: boolean;
  }>;
  transactions: Array<{
    id: string;
    type: TransactionType;
    description: string;
    amountCents: number;
    date: string;
    status: TransactionStatus;
    accountId: string | null;
    creditCardId: string | null;
    billingMonth: string | null;
    categoryId: string | null;
  }>;
  accountNames: Map<string, string>;
  categoryMap: Map<string, { name: string; color: string }>;
  referenceDateISO?: string;
  windowDays?: number;
}): DueSoonItem[] {
  const todayISO = params.referenceDateISO ?? getTodayISO();
  const endISO = addDaysISO(todayISO, params.windowDays ?? 7);
  const items: DueSoonItem[] = [];
  const { totalsByKey, monthsByCard } = buildCardInvoiceIndex(params.transactions);

  for (const card of params.cards) {
    if (card.archived) continue;
    const cycles = getCardCurrentCycles(card.closingDay, card.dueDay, todayISO);

    // Avalia todas as faturas fechadas (inclusive atrasadas de 2+ meses) e a fatura aberta do ciclo atual
    const candidateMonths = new Set<string>([
      cycles.closedBillingMonth,
      cycles.openBillingMonth,
    ]);
    const cardMonths = monthsByCard.get(card.id);
    if (cardMonths) {
      for (const bm of cardMonths) {
        if (bm <= cycles.openBillingMonth) {
          candidateMonths.add(bm);
        }
      }
    }

    for (const bm of candidateMonths) {
      const openCents = getIndexedOpenCents(totalsByKey, card.id, bm);
      if (openCents <= 0) continue;

      const { dueDate } = getInvoiceDates(bm, card.closingDay, card.dueDay);
      const isOverdue = dueDate < todayISO;
      // Inclui se estiver em atraso (fechada e não paga) OU vencer dentro da janela de próximos N dias
      if (!isOverdue && dueDate > endISO) continue;

      items.push({
        id: `invoice:${card.id}:${bm}`,
        kind: 'invoice',
        title: `Fatura ${card.name}`,
        subtitle: `Ref. ${formatMonthShortBR(bm)}`,
        dueDate,
        daysUntilDue: diffDaysISO(todayISO, dueDate),
        isOverdue,
        amountCents: openCents,
        cardId: card.id,
        cardName: card.name,
        cardColor: card.color,
        billingMonth: bm,
        defaultPaymentAccountId: card.defaultPaymentAccountId,
      });
    }
  }

  for (const tx of params.transactions) {
    if (tx.type !== 'expense' || tx.status !== 'pending' || tx.creditCardId) {
      continue;
    }
    if (tx.date < todayISO || tx.date > endISO) continue;
    const accName = tx.accountId
      ? (params.accountNames.get(tx.accountId) ?? null)
      : null;
    const cat = tx.categoryId ? params.categoryMap.get(tx.categoryId) : null;
    items.push({
      id: `tx:${tx.id}`,
      kind: 'expense',
      title: tx.description,
      subtitle: accName || cat?.name || 'Despesa pendente',
      dueDate: tx.date,
      daysUntilDue: diffDaysISO(todayISO, tx.date),
      isOverdue: false,
      amountCents: tx.amountCents,
      transactionId: tx.id,
      accountName: accName,
      categoryName: cat?.name ?? null,
      categoryColor: cat?.color ?? null,
    });
  }

  return items
    .sort((a, b) => {
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === 'invoice' ? -1 : 1;
      return b.amountCents - a.amountCents;
    })
    .slice(0, MAX_DUE_SOON_ITEMS);
}

export function buildDashboardData(
  db: AppDatabase,
  month: string,
  referenceDateISO = getTodayISO()
): DashboardData {
  // 1. Saldo total das contas
  const accountBalances = listAccountsWithBalances(db);
  const totalBalanceCents = computeTotalBalanceCents(accountBalances);

  // 2. Transações do mês selecionado
  const monthTx = db
    .select()
    .from(transactions)
    .where(eq(transactions.competenceMonth, month))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all();

  let monthIncomeCents = 0;
  let monthExpenseCents = 0;
  let pendingIncomeCents = 0;
  let pendingExpenseCents = 0;

  for (const tx of monthTx) {
    if (tx.type === 'income') {
      monthIncomeCents += tx.amountCents;
      if (tx.status === 'pending') pendingIncomeCents += tx.amountCents;
    } else if (tx.type === 'expense') {
      monthExpenseCents += tx.amountCents;
      if (tx.status === 'pending') pendingExpenseCents += tx.amountCents;
    }
  }

  // 3. Total de faturas em aberto no mês
  const monthInvoices = listAllInvoicesForMonth(db, month);
  const openInvoicesTotalCents = monthInvoices.reduce(
    (sum, inv) => sum + inv.openCents,
    0
  );

  // 4. Despesas por categoria (agrupando subcategorias sob a categoria pai)
  const allCategories = db.select().from(categories).all();
  const catMap = new Map(allCategories.map((c) => [c.id, c]));

  const expByRoot = new Map<
    string,
    { categoryId: string | null; categoryName: string; color: string; totalCents: number }
  >();

  for (const tx of monthTx) {
    if (tx.type !== 'expense') continue;
    const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
    const rootCat = cat?.parentId ? catMap.get(cat.parentId) || cat : cat;
    const key = rootCat ? rootCat.id : '__uncategorized__';
    const current = expByRoot.get(key) || {
      categoryId: rootCat?.id ?? null,
      categoryName: rootCat?.name ?? 'Sem categoria',
      color: rootCat?.color ?? '#64748B',
      totalCents: 0,
    };
    current.totalCents += tx.amountCents;
    expByRoot.set(key, current);
  }

  const expensesByCategory = Array.from(expByRoot.values())
    .sort((a, b) => b.totalCents - a.totalCents)
    .map((item) => ({
      ...item,
      percent:
        monthExpenseCents > 0
          ? Math.round((item.totalCents / monthExpenseCents) * 1000) / 10
          : 0,
    }));

  // 5. Evolução de Receitas vs Despesas nos últimos 6 meses (incluindo o mês atual)
  const last6Months = Array.from({ length: 6 }, (_, i) =>
    addMonthsYM(month, i - 5)
  );
  const allTx = db.select().from(transactions).all();

  const evolutionLast6Months = last6Months.map((ym) => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const tx of allTx) {
      if (tx.competenceMonth !== ym) continue;
      if (tx.type === 'income') incomeCents += tx.amountCents;
      else if (tx.type === 'expense') expenseCents += tx.amountCents;
    }
    return {
      month: ym,
      label: formatMonthShortBR(ym),
      incomeCents,
      expenseCents,
      balanceCents: incomeCents - expenseCents,
    };
  });

  // 6. Previsão de faturas dos próximos 6 meses (parcelas já lançadas + recorrências de cartão ainda não materializadas)
  const activeCards = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.archived, false))
    .all();

  const activeCardRules = db
    .select()
    .from(recurringRules)
    .where(
      and(
        eq(recurringRules.active, true),
        eq(recurringRules.type, 'expense')
      )
    )
    .all()
    .filter((r) => Boolean(r.creditCardId));

  const materializedKeys = new Set(
    allTx
      .filter((t) => t.recurringRuleId && t.recurrencePeriod)
      .map((t) => `${t.recurringRuleId}::${t.recurrencePeriod}`)
  );
  const skippedKeys = new Set(
    db
      .select({
        recurringRuleId: recurringSkips.recurringRuleId,
        recurrencePeriod: recurringSkips.recurrencePeriod,
      })
      .from(recurringSkips)
      .all()
      .map((s) => `${s.recurringRuleId}::${s.recurrencePeriod}`)
  );

  const forecastMonths = Array.from({ length: 6 }, (_, i) =>
    addMonthsYM(month, i)
  );

  const upcomingInvoices = forecastMonths.map((ym) => {
    const byCard = activeCards.map((card) => {
      let expenses = 0;
      let refunds = 0;
      for (const tx of allTx) {
        if (tx.creditCardId !== card.id || tx.billingMonth !== ym) continue;
        if (tx.type === 'expense') expenses += tx.amountCents;
        else if (tx.type === 'income') refunds += tx.amountCents;
      }
      const committedCents = Math.max(0, expenses - refunds);

      let projectedRecurringCents = 0;
      for (const rule of activeCardRules) {
        if (rule.creditCardId !== card.id) continue;
        const occs = getRuleOccurrencesForMonth(rule, ym, card);
        for (const occ of occs) {
          const occKey = `${rule.id}::${occ.period}`;
          if (!materializedKeys.has(occKey) && !skippedKeys.has(occKey)) {
            projectedRecurringCents += rule.amountCents;
          }
        }
      }

      return {
        cardId: card.id,
        cardName: card.name,
        color: card.color,
        committedCents,
        projectedRecurringCents,
        totalCents: committedCents + projectedRecurringCents,
      };
    });

    const totalCents = byCard.reduce((sum, c) => sum + c.totalCents, 0);
    return {
      month: ym,
      label: formatMonthShortBR(ym),
      totalCents,
      byCard,
    };
  });

  // 7. Bloco operacional: "Livre agora" e "Vence em breve" (próximos 7 dias)
  const emergencyConfig = getEmergencyFundConfig(db);
  const freeNow = computeFreeNowSummary({
    accounts: accountBalances,
    cards: activeCards,
    transactions: allTx,
    emergencyAccountIds: emergencyConfig.accountIds,
    referenceDateISO,
  });

  const accountNameMap = new Map(accountBalances.map((a) => [a.id, a.name]));
  const dueSoon = buildDueSoonItems({
    cards: activeCards,
    transactions: allTx,
    accountNames: accountNameMap,
    categoryMap: catMap,
    referenceDateISO,
    windowDays: 7,
  });

  // 8. Últimos lançamentos (ordenados pela data real da transação e criação, independente de competenceMonth)
  const sortedByRealDate = [...allTx].sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
    return (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0);
  });

  const seenInstallmentDates = new Set<string>();
  const recentRows: Array<typeof transactions.$inferSelect> = [];
  for (const tx of sortedByRealDate) {
    if (tx.type === 'debt_payment' && tx.status !== 'paid') {
      continue;
    }
    if (
      tx.installmentGroupId &&
      (tx.installmentNumber ?? 1) > 1 &&
      tx.status === 'pending' &&
      tx.date > referenceDateISO
    ) {
      continue;
    }
    if (tx.installmentGroupId) {
      const dedupeKey = `${tx.installmentGroupId}::${tx.date}`;
      if (seenInstallmentDates.has(dedupeKey)) continue;
      seenInstallmentDates.add(dedupeKey);
    }
    recentRows.push(tx);
    if (recentRows.length >= 8) break;
  }

  const recentTransactions = enrichTransactions(db, recentRows);
  const budgetHighlights = listBudgetsWithProgress(db, month).items.slice(0, 5);
  const auvpBudget = buildAuvpBudgetSummary(db, month);
  const emergencyFund = buildEmergencyFundStatus(db, month);

  return {
    month,
    freeNow,
    dueSoon,
    summary: {
      totalBalanceCents,
      monthIncomeCents,
      monthExpenseCents,
      monthBalanceCents: monthIncomeCents - monthExpenseCents,
      openInvoicesTotalCents,
      pendingIncomeCents,
      pendingExpenseCents,
    },
    expensesByCategory,
    evolutionLast6Months,
    upcomingInvoices,
    recentTransactions,
    budgetHighlights,
    auvpBudget,
    emergencyFund,
  };
}
