import crypto from 'node:crypto';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  calculateBillingMonth,
  getCardCurrentCycles,
  getInvoiceDates,
} from '@shared/card-cycle.js';
import type {
  CardInvoiceSummary,
  CreditCardWithSummary,
  TransactionStatus,
  TransactionType,
} from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import { creditCards, transactions } from '../db/schema.js';

export { calculateBillingMonth, getInvoiceDates };

export interface ResolveUpdatedBillingInput {
  existing: {
    type: TransactionType;
    date: string;
    creditCardId: string | null;
    accountId: string | null;
    billingMonth: string | null;
    installmentGroupId: string | null;
  };
  patch: {
    date?: string;
    creditCardId?: string | null;
    accountId?: string | null;
    billingMonth?: string | null;
  };
  targetCard: { id: string; closingDay: number; dueDay: number } | null;
}

export interface ResolvedUpdatedBilling {
  nextDate: string;
  nextCardId: string | null;
  nextAccountId: string | null;
  nextBillingMonth: string | null;
  nextCompetenceMonth: string;
}

/**
 * Regra pura de recálculo de fatura (`billingMonth` e `competenceMonth`) na edição de lançamentos.
 * - Bloqueia troca de cartão em lançamentos parcelados já gerados (evita corromper série).
 * - Recalcula `billingMonth` sempre que o cartão ou a data de uma compra não-parcelada no cartão mudar.
 */
export function resolveUpdatedTransactionBilling(
  input: ResolveUpdatedBillingInput
): ResolvedUpdatedBilling {
  const { existing, patch, targetCard } = input;
  const nextDate = patch.date ?? existing.date;
  const nextCardId =
    patch.creditCardId !== undefined
      ? patch.creditCardId
      : existing.creditCardId;
  const cardChanged = nextCardId !== existing.creditCardId;
  const dateChanged = nextDate !== existing.date;

  if (cardChanged) {
    if (existing.installmentGroupId) {
      throw new Error(
        'Não é possível trocar o cartão de um lançamento parcelado. Exclua o parcelamento e lance novamente no cartão correto.'
      );
    }
    if (existing.type === 'transfer' || existing.type === 'card_payment') {
      throw new Error(
        'Não é possível alterar o cartão deste tipo de lançamento.'
      );
    }
  }

  if (nextCardId) {
    if (!targetCard || targetCard.id !== nextCardId) {
      throw new Error('Cartão de crédito não encontrado.');
    }

    if (existing.type === 'card_payment') {
      const nextAccountId =
        patch.accountId !== undefined ? patch.accountId : existing.accountId;
      if (!nextAccountId) {
        throw new Error(
          'O pagamento de fatura deve permanecer vinculado a uma conta de pagamento.'
        );
      }
      const nextBillingMonth =
        patch.billingMonth !== undefined && patch.billingMonth !== null
          ? patch.billingMonth
          : existing.billingMonth ||
            calculateBillingMonth(
              nextDate,
              targetCard.closingDay,
              targetCard.dueDay
            );

      return {
        nextDate,
        nextCardId,
        nextAccountId,
        nextBillingMonth,
        nextCompetenceMonth: nextBillingMonth,
      };
    }

    let nextBillingMonth: string;
    if (patch.billingMonth !== undefined && patch.billingMonth !== null) {
      nextBillingMonth = patch.billingMonth;
    } else if (existing.installmentGroupId && existing.billingMonth) {
      // Parcela individual de grupo já gerado mantém sua fatura da série
      nextBillingMonth = existing.billingMonth;
    } else if (cardChanged || dateChanged || !existing.billingMonth) {
      nextBillingMonth = calculateBillingMonth(
        nextDate,
        targetCard.closingDay,
        targetCard.dueDay
      );
    } else {
      nextBillingMonth = existing.billingMonth;
    }

    return {
      nextDate,
      nextCardId,
      nextAccountId: null,
      nextBillingMonth,
      nextCompetenceMonth: nextBillingMonth,
    };
  }

  const nextAccountId =
    patch.accountId !== undefined ? patch.accountId : existing.accountId;

  return {
    nextDate,
    nextCardId: null,
    nextAccountId,
    nextBillingMonth: null,
    nextCompetenceMonth: nextDate.slice(0, 7),
  };
}

export interface CardTxSlice {
  type: TransactionType;
  amountCents: number;
  creditCardId: string | null;
  billingMonth: string | null;
  status?: TransactionStatus;
}

export function computeCardInvoiceTotals(
  cardId: string,
  billingMonth: string,
  txList: CardTxSlice[]
): {
  expensesCents: number;
  refundsCents: number;
  totalCents: number;
  paidCents: number;
  openCents: number;
  status: 'open' | 'partial' | 'paid' | 'empty';
} {
  let expensesCents = 0;
  let refundsCents = 0;
  let paidCents = 0;

  for (const tx of txList) {
    if (tx.creditCardId !== cardId || tx.billingMonth !== billingMonth) continue;
    if (tx.type === 'expense') expensesCents += tx.amountCents;
    else if (tx.type === 'income') refundsCents += tx.amountCents;
    else if (tx.type === 'card_payment' && tx.status !== 'pending') {
      paidCents += tx.amountCents;
    }
  }

  const totalCents = Math.max(0, expensesCents - refundsCents);
  const openCents = Math.max(0, totalCents - paidCents);

  let status: 'open' | 'partial' | 'paid' | 'empty';
  if (totalCents === 0) {
    status = 'empty';
  } else if (openCents === 0) {
    status = 'paid';
  } else if (paidCents > 0) {
    status = 'partial';
  } else {
    status = 'open';
  }

  return { expensesCents, refundsCents, totalCents, paidCents, openCents, status };
}

export function computeCardUsedLimitCents(
  cardId: string,
  txList: CardTxSlice[]
): number {
  let expenses = 0;
  let refunds = 0;
  let payments = 0;

  for (const tx of txList) {
    if (tx.creditCardId !== cardId) continue;
    if (tx.type === 'expense') expenses += tx.amountCents;
    else if (tx.type === 'income') refunds += tx.amountCents;
    else if (tx.type === 'card_payment' && tx.status !== 'pending') {
      payments += tx.amountCents;
    }
  }

  return Math.max(0, expenses - refunds - payments);
}

export function listCardsWithSummary(
  db: AppDatabase,
  referenceMonth = getCurrentYearMonth(),
  options?: { includeArchived?: boolean }
): CreditCardWithSummary[] {
  const cards = options?.includeArchived
    ? db.select().from(creditCards).all()
    : db.select().from(creditCards).where(eq(creditCards.archived, false)).all();

  const cardTx = db
    .select({
      type: transactions.type,
      amountCents: transactions.amountCents,
      creditCardId: transactions.creditCardId,
      billingMonth: transactions.billingMonth,
      status: transactions.status,
    })
    .from(transactions)
    .where(isNotNull(transactions.creditCardId))
    .all();

  return cards.map((card) => {
    const usedLimitCents = computeCardUsedLimitCents(card.id, cardTx);
    const availableLimitCents = Math.max(0, card.limitCents - usedLimitCents);
    const invoice = computeCardInvoiceTotals(card.id, referenceMonth, cardTx);
    const cycles = getCardCurrentCycles(card.closingDay, card.dueDay);
    const closedInvoice = computeCardInvoiceTotals(
      card.id,
      cycles.closedBillingMonth,
      cardTx
    );
    const openInvoice = computeCardInvoiceTotals(
      card.id,
      cycles.openBillingMonth,
      cardTx
    );
    const nextInvoiceMonth =
      closedInvoice.openCents > 0
        ? cycles.closedBillingMonth
        : cycles.openBillingMonth;

    return {
      ...card,
      usedLimitCents,
      availableLimitCents,
      currentInvoiceMonth: referenceMonth,
      currentInvoiceTotalCents: invoice.totalCents,
      currentInvoicePaidCents: invoice.paidCents,
      currentInvoiceOpenCents: invoice.openCents,
      closedInvoiceMonth: cycles.closedBillingMonth,
      closedInvoiceDueDate: cycles.closedDueDate,
      closedInvoiceTotalCents: closedInvoice.totalCents,
      closedInvoiceOpenCents: closedInvoice.openCents,
      openInvoiceMonth: cycles.openBillingMonth,
      openInvoiceClosingDate: cycles.openClosingDate,
      openInvoiceDueDate: cycles.openDueDate,
      openInvoiceTotalCents: openInvoice.totalCents,
      openInvoiceOpenCents: openInvoice.openCents,
      nextInvoiceMonth,
    };
  });
}

export function getInvoiceDetail(
  db: AppDatabase,
  cardId: string,
  billingMonth: string
): {
  summary: CardInvoiceSummary;
  transactions: Array<typeof transactions.$inferSelect>;
} | null {
  const card = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.id, cardId))
    .get();
  if (!card) return null;

  const items = db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.creditCardId, cardId),
        eq(transactions.billingMonth, billingMonth)
      )
    )
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all();

  const totals = computeCardInvoiceTotals(cardId, billingMonth, items);
  const { closingDate, dueDate } = getInvoiceDates(
    billingMonth,
    card.closingDay,
    card.dueDay
  );

  return {
    summary: {
      cardId: card.id,
      cardName: card.name,
      cardColor: card.color,
      billingMonth,
      closingDate,
      dueDate,
      ...totals,
    },
    transactions: items,
  };
}

export function listAllInvoicesForMonth(
  db: AppDatabase,
  billingMonth: string
): CardInvoiceSummary[] {
  const cards = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.archived, false))
    .all();

  const txList = db
    .select({
      type: transactions.type,
      amountCents: transactions.amountCents,
      creditCardId: transactions.creditCardId,
      billingMonth: transactions.billingMonth,
      status: transactions.status,
    })
    .from(transactions)
    .where(
      and(
        isNotNull(transactions.creditCardId),
        eq(transactions.billingMonth, billingMonth)
      )
    )
    .all();

  return cards.map((card) => {
    const totals = computeCardInvoiceTotals(card.id, billingMonth, txList);
    const { closingDate, dueDate } = getInvoiceDates(
      billingMonth,
      card.closingDay,
      card.dueDay
    );
    return {
      cardId: card.id,
      cardName: card.name,
      cardColor: card.color,
      billingMonth,
      closingDate,
      dueDate,
      ...totals,
    };
  });
}

export function payCardInvoice(
  db: AppDatabase,
  userId: string,
  cardId: string,
  input: {
    billingMonth: string;
    accountId: string;
    amountCents: number;
    date: string;
    notes?: string | null;
  }
) {
  const card = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.id, cardId))
    .get();
  if (!card) {
    throw new Error('Cartão de crédito não encontrado.');
  }

  const now = new Date().toISOString();
  const [y, m] = input.billingMonth.split('-');
  const id = crypto.randomUUID();

  db.insert(transactions)
    .values({
      id,
      userId,
      type: 'card_payment',
      description: `Pagamento Fatura ${card.name} (${m}/${y})`,
      amountCents: input.amountCents,
      date: input.date,
      competenceMonth: input.billingMonth,
      billingMonth: input.billingMonth,
      status: 'paid',
      paidAt: input.date,
      accountId: input.accountId,
      destinationAccountId: null,
      creditCardId: cardId,
      categoryId: null,
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return db.select().from(transactions).where(eq(transactions.id, id)).get();
}
