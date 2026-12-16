import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import { formatBRL, getCurrentYearMonth } from '@shared/formatters.js';
import type { GoalWithProgress } from '@shared/types.js';
import type { ObligationView } from '@shared/obligations.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  goalContributions,
  goals,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  transactions,
} from '../db/schema.js';
import { STRICT_YEAR_MONTH_RE } from '../services/recurring.service.js';

export function buildGoalsWithProgressList(db: AppDatabase): GoalWithProgress[] {
  const allGoals = db
    .select()
    .from(goals)
    .orderBy(desc(goals.createdAt))
    .all();
  const allContribs = db.select().from(goalContributions).all();
  const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));

  const statsByGoal = new Map<string, { saved: number; count: number }>();
  for (const c of allContribs) {
    const curr = statsByGoal.get(c.goalId) || { saved: 0, count: 0 };
    curr.saved += c.type === 'deposit' ? c.amountCents : -c.amountCents;
    curr.count += 1;
    statsByGoal.set(c.goalId, curr);
  }

  return allGoals.map((g) => {
    const st = statsByGoal.get(g.id) || { saved: 0, count: 0 };
    const savedAmountCents = Math.max(0, st.saved);
    const remainingCents = Math.max(0, g.targetAmountCents - savedAmountCents);
    const percentComplete =
      g.targetAmountCents > 0
        ? Math.min(
            100,
            Math.round((savedAmountCents / g.targetAmountCents) * 1000) / 10
          )
        : 0;

    return {
      ...g,
      linkedAccountName: g.linkedAccountId
        ? (accMap.get(g.linkedAccountId)?.name ?? null)
        : null,
      savedAmountCents,
      remainingCents,
      percentComplete,
      contributionsCount: st.count,
    };
  });
}

export function buildObligationView(
  db: AppDatabase,
  row: typeof obligations.$inferSelect
): ObligationView {
  const activePayment = isNull(obligationPayments.reversedAt);
  const amounts = db
    .select()
    .from(obligationAllocations)
    .innerJoin(
      obligationPayments,
      eq(obligationPayments.id, obligationAllocations.paymentId)
    )
    .where(and(eq(obligationPayments.obligationId, row.id), activePayment))
    .all();

  const installments = db
    .select()
    .from(obligationInstallments)
    .where(eq(obligationInstallments.obligationId, row.id))
    .orderBy(obligationInstallments.number)
    .all()
    .map((item) => ({
      ...item,
      openCents: item.historicalPaid
        ? 0
        : item.amountCents -
          amounts.reduce(
            (sum, entry) =>
              sum +
              (entry.obligation_allocations.installmentNumber === item.number
                ? entry.obligation_allocations.amountCents
                : 0),
            0
          ),
    }));

  const payments = db
    .select({
      id: obligationPayments.id,
      paidDate: obligationPayments.paidDate,
      amountCents: obligationPayments.amountCents,
      origin: obligationPayments.origin,
      reversedAt: obligationPayments.reversedAt,
    })
    .from(obligationPayments)
    .where(eq(obligationPayments.obligationId, row.id))
    .all();

  return {
    id: row.id,
    description: row.description,
    creditor: row.creditor,
    source: row.source,
    purchaseDate: row.purchaseDate,
    installments,
    payments,
    openCents: installments.reduce((sum, item) => sum + item.openCents, 0),
  };
}

export function listObligationViewsForUser(
  db: AppDatabase,
  userId: string
): ObligationView[] {
  return db
    .select()
    .from(obligations)
    .where(eq(obligations.userId, userId))
    .all()
    .map((row) => buildObligationView(db, row));
}

export function computeSpendingAnalytics(
  db: AppDatabase,
  options: {
    fromMonth?: string;
    toMonth?: string;
    includePending?: boolean;
    topLimit?: number;
  }
) {
  const currentMonth = getCurrentYearMonth();
  const fromMonth = options.fromMonth || currentMonth;
  const toMonth = options.toMonth || fromMonth;

  if (!STRICT_YEAR_MONTH_RE.test(fromMonth) || !STRICT_YEAR_MONTH_RE.test(toMonth)) {
    throw new Error('Período inválido (esperado AAAA-MM).');
  }
  if (fromMonth > toMonth) {
    throw new Error('fromMonth não pode ser posterior a toMonth.');
  }

  const rows = db
    .select()
    .from(transactions)
    .where(
      and(
        gte(transactions.competenceMonth, fromMonth),
        lte(transactions.competenceMonth, toMonth)
      )
    )
    .all();

  const catMap = new Map(db.select().from(categories).all().map((c) => [c.id, c]));
  const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));
  const cardMap = new Map(db.select().from(creditCards).all().map((c) => [c.id, c]));

  const includePending = options.includePending ?? true;
  const topLimit = Math.max(1, Math.min(30, options.topLimit ?? 10));

  let totalIncomeCents = 0;
  let totalExpenseCents = 0;
  let expenseCount = 0;
  let incomeCount = 0;

  const byMonth = new Map<string, { incomeCents: number; expenseCents: number }>();
  const byCategory = new Map<
    string,
    { categoryId: string | null; name: string; auvpBucket: string | null; totalCents: number; count: number }
  >();
  const byAuvpBucket = new Map<string, { bucket: string; totalCents: number; count: number }>();
  const byPaymentMethod = new Map<
    string,
    { kind: 'account' | 'card' | 'other'; id: string | null; name: string; totalCents: number; count: number }
  >();

  const expenses: Array<{
    id: string;
    date: string;
    description: string;
    amountCents: number;
    amountFormatted: string;
    categoryName: string;
    paymentMethod: string;
    status: string;
  }> = [];

  for (const tx of rows) {
    if (!includePending && tx.status !== 'paid') continue;
    if (tx.type !== 'income' && tx.type !== 'expense') continue;

    const m = byMonth.get(tx.competenceMonth) || { incomeCents: 0, expenseCents: 0 };
    if (tx.type === 'income') {
      totalIncomeCents += tx.amountCents;
      incomeCount += 1;
      m.incomeCents += tx.amountCents;
    } else {
      totalExpenseCents += tx.amountCents;
      expenseCount += 1;
      m.expenseCents += tx.amountCents;

      const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
      const parentCat = cat?.parentId ? catMap.get(cat.parentId) : null;
      const catKey = cat ? cat.id : '__uncategorized__';
      const catName = cat
        ? parentCat
          ? `${parentCat.name} > ${cat.name}`
          : cat.name
        : 'Sem categoria';
      const bucket = cat?.auvpBucket ?? parentCat?.auvpBucket ?? null;

      const cEntry = byCategory.get(catKey) || {
        categoryId: cat?.id ?? null,
        name: catName,
        auvpBucket: bucket,
        totalCents: 0,
        count: 0,
      };
      cEntry.totalCents += tx.amountCents;
      cEntry.count += 1;
      byCategory.set(catKey, cEntry);

      const bucketKey = bucket || 'unclassified';
      const bEntry = byAuvpBucket.get(bucketKey) || {
        bucket: bucketKey,
        totalCents: 0,
        count: 0,
      };
      bEntry.totalCents += tx.amountCents;
      bEntry.count += 1;
      byAuvpBucket.set(bucketKey, bEntry);

      const card = tx.creditCardId ? cardMap.get(tx.creditCardId) : null;
      const acc = tx.accountId ? accMap.get(tx.accountId) : null;
      const pmKey = card ? `card:${card.id}` : acc ? `acc:${acc.id}` : 'other';
      const pmName = card ? `Cartão: ${card.name}` : acc ? `Conta: ${acc.name}` : 'Outro';
      const pmKind: 'account' | 'card' | 'other' = card ? 'card' : acc ? 'account' : 'other';
      const pmEntry = byPaymentMethod.get(pmKey) || {
        kind: pmKind,
        id: card?.id ?? acc?.id ?? null,
        name: pmName,
        totalCents: 0,
        count: 0,
      };
      pmEntry.totalCents += tx.amountCents;
      pmEntry.count += 1;
      byPaymentMethod.set(pmKey, pmEntry);

      expenses.push({
        id: tx.id,
        date: tx.date,
        description: tx.description,
        amountCents: tx.amountCents,
        amountFormatted: formatBRL(tx.amountCents),
        categoryName: catName,
        paymentMethod: pmName,
        status: tx.status,
      });
    }
    byMonth.set(tx.competenceMonth, m);
  }

  expenses.sort((a, b) => b.amountCents - a.amountCents);
  const topExpenses = expenses.slice(0, topLimit);

  const balanceCents = totalIncomeCents - totalExpenseCents;
  const savingsRatePercent =
    totalIncomeCents > 0
      ? Math.round((balanceCents / totalIncomeCents) * 1000) / 10
      : null;

  return {
    period: { fromMonth, toMonth, includePending },
    summary: {
      totalIncomeCents,
      totalIncomeFormatted: formatBRL(totalIncomeCents),
      totalExpenseCents,
      totalExpenseFormatted: formatBRL(totalExpenseCents),
      balanceCents,
      balanceFormatted: formatBRL(balanceCents),
      savingsRatePercent,
      incomeCount,
      expenseCount,
    },
    monthlySeries: Array.from(byMonth.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([month, v]) => ({
        month,
        incomeCents: v.incomeCents,
        expenseCents: v.expenseCents,
        balanceCents: v.incomeCents - v.expenseCents,
      })),
    byCategory: Array.from(byCategory.values())
      .sort((a, b) => b.totalCents - a.totalCents)
      .map((item) => ({
        ...item,
        totalFormatted: formatBRL(item.totalCents),
        percentOfExpenses:
          totalExpenseCents > 0
            ? Math.round((item.totalCents / totalExpenseCents) * 1000) / 10
            : 0,
      })),
    byAuvpBucket: Array.from(byAuvpBucket.values())
      .sort((a, b) => b.totalCents - a.totalCents)
      .map((item) => ({
        ...item,
        totalFormatted: formatBRL(item.totalCents),
        percentOfExpenses:
          totalExpenseCents > 0
            ? Math.round((item.totalCents / totalExpenseCents) * 1000) / 10
            : 0,
      })),
    byPaymentMethod: Array.from(byPaymentMethod.values())
      .sort((a, b) => b.totalCents - a.totalCents)
      .map((item) => ({
        ...item,
        totalFormatted: formatBRL(item.totalCents),
      })),
    topExpenses,
  };
}
