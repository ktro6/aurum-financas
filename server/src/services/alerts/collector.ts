import { and, eq, isNull } from 'drizzle-orm';
import {
  formatDayMonthBR,
  getCardCurrentCycles,
  getInvoiceDates,
} from '@shared/card-cycle.js';
import {
  addDaysISO,
  addMonthsYM,
  diffDaysISO,
  formatMonthShortBR,
  getTodayISO,
} from '@shared/formatters.js';
import type {
  DueAlertItem,
  DueAlertsActiveResponse,
} from '@shared/types.js';
import type { AppDatabase } from '../../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  recurringRules,
  recurringSkips,
  transactions,
} from '../../db/schema.js';
import { getRuleOccurrencesForMonth } from '../recurring.service.js';
import {
  getDueAlertsState,
  getStoredDueAlertsConfig,
  type StoredDueAlertsConfig,
} from './config.js';

const MAX_ALERT_ITEMS = 100;

function collectCardInvoiceAlerts(params: {
  db: AppDatabase;
  allTx: Array<typeof transactions.$inferSelect>;
  config: StoredDueAlertsConfig;
  todayISO: string;
  endISO: string;
}): DueAlertItem[] {
  const { db, allTx, config, todayISO, endISO } = params;
  if (!config.includeInvoiceClosing && !config.includeInvoiceDue) {
    return [];
  }

  const items: DueAlertItem[] = [];
  const activeCards = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.archived, false))
    .all();

  const invoiceTotals = new Map<
    string,
    { expensesCents: number; refundsCents: number; paidCents: number }
  >();
  const monthsByCard = new Map<string, Set<string>>();

  for (const tx of allTx) {
    if (!tx.creditCardId || !tx.billingMonth) continue;
    let months = monthsByCard.get(tx.creditCardId);
    if (!months) {
      months = new Set<string>();
      monthsByCard.set(tx.creditCardId, months);
    }
    months.add(tx.billingMonth);

    const key = `${tx.creditCardId}::${tx.billingMonth}`;
    let acc = invoiceTotals.get(key);
    if (!acc) {
      acc = { expensesCents: 0, refundsCents: 0, paidCents: 0 };
      invoiceTotals.set(key, acc);
    }
    if (tx.type === 'expense') acc.expensesCents += tx.amountCents;
    else if (tx.type === 'income') acc.refundsCents += tx.amountCents;
    else if (tx.type === 'card_payment' && tx.status !== 'pending') {
      acc.paidCents += tx.amountCents;
    }
  }

  const getInvoiceOpen = (cardId: string, bm: string): number => {
    const acc = invoiceTotals.get(`${cardId}::${bm}`);
    if (!acc) return 0;
    const total = Math.max(0, acc.expensesCents - acc.refundsCents);
    return Math.max(0, total - acc.paidCents);
  };

  for (const card of activeCards) {
    const cycles = getCardCurrentCycles(card.closingDay, card.dueDay, todayISO);

    // 1. Fatura aberta prestes a fechar
    if (config.includeInvoiceClosing) {
      const openCents = getInvoiceOpen(card.id, cycles.openBillingMonth);
      if (
        openCents > 0 &&
        cycles.openClosingDate >= todayISO &&
        cycles.openClosingDate <= endISO
      ) {
        items.push({
          id: `invoice_closing:${card.id}:${cycles.openBillingMonth}`,
          kind: 'invoice_closing',
          title: `Fatura fechando · ${card.name}`,
          subtitle: `Fecha em ${formatDayMonthBR(cycles.openClosingDate)} · Ref. ${formatMonthShortBR(cycles.openBillingMonth)}`,
          eventDate: cycles.openClosingDate,
          daysUntil: diffDaysISO(todayISO, cycles.openClosingDate),
          isOverdue: false,
          amountCents: openCents,
          actionPath: `/carteira?tab=faturas&cardId=${card.id}&month=${cycles.openBillingMonth}`,
        });
      }
    }

    // 2. Faturas vencendo ou atrasadas
    if (config.includeInvoiceDue) {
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
        const openCents = getInvoiceOpen(card.id, bm);
        if (openCents <= 0) continue;
        const { dueDate } = getInvoiceDates(bm, card.closingDay, card.dueDay);
        const isOverdue = dueDate < todayISO;
        if (!isOverdue && dueDate > endISO) continue;
        items.push({
          id: `invoice_due:${card.id}:${bm}`,
          kind: 'invoice_due',
          title: `Fatura ${card.name}`,
          subtitle: `Ref. ${formatMonthShortBR(bm)} · Venc. ${formatDayMonthBR(dueDate)}`,
          eventDate: dueDate,
          daysUntil: diffDaysISO(todayISO, dueDate),
          isOverdue,
          amountCents: openCents,
          actionPath: `/carteira?tab=faturas&cardId=${card.id}&month=${bm}`,
        });
      }
    }
  }

  return items;
}

function collectFixedExpenseAlerts(params: {
  db: AppDatabase;
  allTx: Array<typeof transactions.$inferSelect>;
  accountNameMap: Map<string, string>;
  categoryNameMap: Map<string, string>;
  todayISO: string;
  endISO: string;
}): DueAlertItem[] {
  const { db, allTx, accountNameMap, categoryNameMap, todayISO, endISO } =
    params;
  const items: DueAlertItem[] = [];
  const overdueCutoff = addDaysISO(todayISO, -30);
  const materializedKeys = new Set<string>();

  for (const tx of allTx) {
    if (tx.recurringRuleId && tx.recurrencePeriod) {
      materializedKeys.add(`${tx.recurringRuleId}::${tx.recurrencePeriod}`);
    }
    if (tx.type !== 'expense' || tx.status !== 'pending' || tx.creditCardId) {
      continue;
    }
    if (tx.date < overdueCutoff || tx.date > endISO) continue;
    const isOverdue = tx.date < todayISO;
    const accName = tx.accountId ? accountNameMap.get(tx.accountId) : null;
    const catName = tx.categoryId ? categoryNameMap.get(tx.categoryId) : null;
    items.push({
      id: `fixed_expense:${tx.id}`,
      kind: 'fixed_expense',
      title: tx.description,
      subtitle: [
        accName || catName || 'Conta fixa',
        tx.recurringRuleId ? 'Recorrente' : 'Pendente',
      ]
        .filter(Boolean)
        .join(' · '),
      eventDate: tx.date,
      daysUntil: diffDaysISO(todayISO, tx.date),
      isOverdue,
      amountCents: tx.amountCents,
      actionPath: '/lancamentos?tab=lancamentos&type=expense',
    });
  }

  // Recorrências ativas de conta que vencem na janela e ainda não foram materializadas
  const activeRules = db
    .select()
    .from(recurringRules)
    .where(
      and(eq(recurringRules.active, true), eq(recurringRules.type, 'expense'))
    )
    .all()
    .filter((r) => !r.creditCardId);

  if (activeRules.length > 0) {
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

    const candidateMonths = new Set<string>([
      todayISO.slice(0, 7),
      endISO.slice(0, 7),
    ]);
    // Se janela cruzar mês (ex.: 30 dias), inclui o mês intermediário
    const midYM = addMonthsYM(todayISO.slice(0, 7), 1);
    if (midYM <= endISO.slice(0, 7)) {
      candidateMonths.add(midYM);
    }

    for (const rule of activeRules) {
      for (const ym of candidateMonths) {
        const occs = getRuleOccurrencesForMonth(rule, ym, null);
        for (const occ of occs) {
          if (occ.date < todayISO || occ.date > endISO) continue;
          const key = `${rule.id}::${occ.period}`;
          if (materializedKeys.has(key) || skippedKeys.has(key)) continue;
          const accName = rule.accountId
            ? accountNameMap.get(rule.accountId)
            : null;
          const catName = rule.categoryId
            ? categoryNameMap.get(rule.categoryId)
            : null;
          items.push({
            id: `recurring_due:${rule.id}:${occ.period}`,
            kind: 'fixed_expense',
            title: rule.description,
            subtitle: `${accName || catName || 'Conta fixa'} · Recorrência prevista`,
            eventDate: occ.date,
            daysUntil: diffDaysISO(todayISO, occ.date),
            isOverdue: false,
            amountCents: rule.amountCents,
            actionPath: '/lancamentos?tab=recorrencias',
          });
        }
      }
    }
  }

  return items;
}

function collectObligationAlerts(params: {
  db: AppDatabase;
  todayISO: string;
  endISO: string;
  userId?: string;
}): DueAlertItem[] {
  const { db, todayISO, endISO, userId } = params;
  const allObligations = userId
    ? db.select().from(obligations).where(eq(obligations.userId, userId)).all()
    : db.select().from(obligations).all();
  if (allObligations.length === 0) return [];

  const allInstallments = db.select().from(obligationInstallments).all();
  const activeAllocations = db
    .select({
      obligationId: obligationPayments.obligationId,
      installmentNumber: obligationAllocations.installmentNumber,
      amountCents: obligationAllocations.amountCents,
    })
    .from(obligationAllocations)
    .innerJoin(
      obligationPayments,
      eq(obligationPayments.id, obligationAllocations.paymentId)
    )
    .where(isNull(obligationPayments.reversedAt))
    .all();

  const paidByInstallment = new Map<string, number>();
  for (const alloc of activeAllocations) {
    const key = `${alloc.obligationId}::${alloc.installmentNumber}`;
    paidByInstallment.set(
      key,
      (paidByInstallment.get(key) ?? 0) + alloc.amountCents
    );
  }

  const countByObligation = new Map<string, number>();
  for (const inst of allInstallments) {
    countByObligation.set(
      inst.obligationId,
      (countByObligation.get(inst.obligationId) ?? 0) + 1
    );
  }

  const obligationById = new Map(allObligations.map((o) => [o.id, o]));
  const items: DueAlertItem[] = [];

  for (const inst of allInstallments) {
    if (inst.historicalPaid) continue;
    const paid =
      paidByInstallment.get(`${inst.obligationId}::${inst.number}`) ?? 0;
    const openCents = Math.max(0, inst.amountCents - paid);
    if (openCents <= 0) continue;

    const isOverdue = inst.dueDate < todayISO;
    if (!isOverdue && inst.dueDate > endISO) continue;

    const ob = obligationById.get(inst.obligationId);
    if (!ob) continue;
    const totalCount = countByObligation.get(inst.obligationId) ?? 1;

    items.push({
      id: `obligation:${ob.id}:${inst.number}`,
      kind: 'obligation',
      title:
        totalCount > 1
          ? `${ob.description} (${inst.number}/${totalCount})`
          : ob.description,
      subtitle: `${ob.creditor} · ${ob.source}`,
      eventDate: inst.dueDate,
      daysUntil: diffDaysISO(todayISO, inst.dueDate),
      isOverdue,
      amountCents: openCents,
      actionPath: '/carteira?tab=compromissos',
    });
  }

  return items;
}

/**
 * Coleta proativamente todos os vencimentos e fechamentos na janela configurada:
 * 1. Faturas fechando (cartões com saldo parcial na fatura aberta)
 * 2. Faturas vencendo ou em atraso
 * 3. Contas fixas (despesas pendentes + recorrências ativas ainda não materializadas)
 * 4. Compromissos / obrigações em aberto
 */
export function collectDueAlerts(
  db: AppDatabase,
  options?: {
    referenceDateISO?: string;
    config?: StoredDueAlertsConfig;
    userId?: string;
  }
): DueAlertItem[] {
  const config = options?.config ?? getStoredDueAlertsConfig(db);
  if (!config.enabled) return [];

  const todayISO = options?.referenceDateISO ?? getTodayISO();
  const endISO = addDaysISO(todayISO, config.daysAhead);
  const allTx = db.select().from(transactions).all();

  const items: DueAlertItem[] = [
    ...collectCardInvoiceAlerts({ db, allTx, config, todayISO, endISO }),
  ];

  if (config.includeFixedExpenses) {
    const accountNameMap = new Map(
      db
        .select()
        .from(accounts)
        .all()
        .map((a) => [a.id, a.name])
    );
    const categoryNameMap = new Map(
      db
        .select()
        .from(categories)
        .all()
        .map((c) => [c.id, c.name])
    );
    items.push(
      ...collectFixedExpenseAlerts({
        db,
        allTx,
        accountNameMap,
        categoryNameMap,
        todayISO,
        endISO,
      })
    );
  }

  if (config.includeObligations) {
    items.push(
      ...collectObligationAlerts({
        db,
        todayISO,
        endISO,
        userId: options?.userId,
      })
    );
  }

  return items
    .sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      if (a.eventDate !== b.eventDate)
        return a.eventDate < b.eventDate ? -1 : 1;
      return b.amountCents - a.amountCents;
    })
    .slice(0, MAX_ALERT_ITEMS);
}

export function buildActiveDueAlertsResponse(
  db: AppDatabase,
  referenceDateISO = getTodayISO(),
  options?: { userId?: string; includeDeliveries?: boolean }
): DueAlertsActiveResponse {
  const config = getStoredDueAlertsConfig(db);
  const state = getDueAlertsState(db);
  const items = collectDueAlerts(db, {
    referenceDateISO,
    config,
    userId: options?.userId,
  });

  const counts = {
    total: items.length,
    overdue: items.filter((i) => i.isOverdue).length,
    invoiceClosing: items.filter((i) => i.kind === 'invoice_closing').length,
    invoiceDue: items.filter((i) => i.kind === 'invoice_due').length,
    fixedExpense: items.filter((i) => i.kind === 'fixed_expense').length,
    obligation: items.filter((i) => i.kind === 'obligation').length,
  };

  return {
    generatedAt: new Date().toISOString(),
    daysAhead: config.daysAhead,
    inAppEnabled: config.enabled && config.inAppEnabled,
    items,
    counts,
    lastAutoCheckAt: state.lastAutoCheckAt,
    recentDeliveries:
      options?.includeDeliveries === false ? [] : state.recentDeliveries,
  };
}
