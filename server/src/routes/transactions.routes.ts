import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getCurrentYearMonth, getTodayISO } from '@shared/formatters.js';
import {
  createTransactionSchema,
  updateTransactionSchema,
} from '@shared/schemas.js';
import type {
  TransactionDescriptionSuggestion,
  TransactionItem,
} from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  transactions,
} from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  hasAnyObligationPaymentLink,
  isObligationMovement,
} from './obligations.routes.js';
import { resolveUpdatedTransactionBilling } from '../services/card.service.js';
import { buildInstallmentTransactions } from '../services/installment.service.js';
import {
  recordRecurringSkip,
  STRICT_YEAR_MONTH_RE,
} from '../services/recurring.service.js';

const createTxRouteSchema = createTransactionSchema.extend({
  amountMode: z.enum(['total', 'per_installment']).default('total'),
});

export function enrichTransactions(
  db: AppDatabase,
  rows: Array<typeof transactions.$inferSelect>
): TransactionItem[] {
  const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));
  const cardMap = new Map(
    db.select().from(creditCards).all().map((c) => [c.id, c])
  );
  const catList = db.select().from(categories).all();
  const catMap = new Map(catList.map((c) => [c.id, c]));

  return rows.map((row) => {
    const acc = row.accountId ? accMap.get(row.accountId) : null;
    const destAcc = row.destinationAccountId
      ? accMap.get(row.destinationAccountId)
      : null;
    const card = row.creditCardId ? cardMap.get(row.creditCardId) : null;
    const cat = row.categoryId ? catMap.get(row.categoryId) : null;
    const parentCat = cat?.parentId ? catMap.get(cat.parentId) : null;

    return {
      ...row,
      accountName: acc?.name ?? null,
      destinationAccountName: destAcc?.name ?? null,
      creditCardName: card?.name ?? null,
      categoryName: cat?.name ?? null,
      categoryColor: cat?.color ?? null,
      categoryIcon: cat?.icon ?? null,
      parentCategoryName: parentCat?.name ?? null,
    };
  });
}

function normalizeSuggestionKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Agrupa lançamentos ordenados por (date DESC, createdAt DESC) em sugestões leves
 * com a última categoria utilizada para cada descrição.
 */
export function buildTransactionSuggestions(
  rows: Array<{
    type: string;
    description: string;
    categoryId: string | null;
    date: string;
  }>,
  options?: {
    type?: 'income' | 'expense';
    activeCategoryIds?: Set<string>;
    limit?: number;
  }
): TransactionDescriptionSuggestion[] {
  const limit = Math.max(1, Math.min(200, options?.limit ?? 150));
  const map = new Map<string, TransactionDescriptionSuggestion>();

  for (const row of rows) {
    if (row.type !== 'income' && row.type !== 'expense') continue;
    if (options?.type && row.type !== options.type) continue;

    const norm = normalizeSuggestionKey(row.description);
    if (!norm || norm === 'lancamento' || norm === 'transferencia') continue;

    const key = `${row.type}::${norm}`;
    const validCatId =
      row.categoryId &&
      (!options?.activeCategoryIds || options.activeCategoryIds.has(row.categoryId))
        ? row.categoryId
        : null;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        description: row.description.trim(),
        type: row.type,
        categoryId: validCatId,
        count: 1,
        lastDate: row.date,
      });
    } else {
      existing.count += 1;
      if (!existing.categoryId && validCatId) {
        existing.categoryId = validCatId;
      }
    }
  }

  return Array.from(map.values())
    .sort((a, b) => {
      if (a.lastDate !== b.lastDate) return a.lastDate > b.lastDate ? -1 : 1;
      return b.count - a.count;
    })
    .slice(0, limit);
}

export function registerTransactionRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{
    Querystring: {
      type?: string;
      limit?: string;
    };
  }>('/api/transactions/suggestions', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const typeFilter =
      request.query.type === 'income' || request.query.type === 'expense'
        ? request.query.type
        : undefined;
    const rawLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(200, Math.round(rawLimit))
        : 150;

    const activeCatIds = new Set(
      db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.archived, false))
        .all()
        .map((c) => c.id)
    );

    const rows = db
      .select({
        type: transactions.type,
        description: transactions.description,
        categoryId: transactions.categoryId,
        date: transactions.date,
      })
      .from(transactions)
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .all();

    const suggestions = buildTransactionSuggestions(rows, {
      type: typeFilter,
      activeCategoryIds: activeCatIds,
      limit,
    });

    return { suggestions };
  });
  app.get<{
    Querystring: {
      month?: string;
      type?: string;
      status?: string;
      accountId?: string;
      creditCardId?: string;
      categoryId?: string;
      search?: string;
      onlyInstallments?: string;
    };
  }>('/api/transactions', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const q = request.query;
    if (
      q.month !== undefined &&
      (typeof q.month !== 'string' ||
        (q.month !== 'all' && !STRICT_YEAR_MONTH_RE.test(q.month)))
    ) {
      return reply
        .code(400)
        .send({ error: 'Mês inválido (esperado AAAA-MM ou all).' });
    }

    const conditions: SQL[] = [];

    if (q.month && q.month !== 'all') {
      conditions.push(eq(transactions.competenceMonth, q.month));
    }
    if (
      q.type &&
      ['income', 'expense', 'transfer', 'card_payment', 'debt_payment'].includes(q.type)
    ) {
      conditions.push(
        eq(
          transactions.type,
          q.type as 'income' | 'expense' | 'transfer' | 'card_payment' | 'debt_payment'
        )
      );
    }
    if (q.status === 'paid' || q.status === 'pending') {
      conditions.push(eq(transactions.status, q.status));
    }
    if (q.accountId) {
      conditions.push(eq(transactions.accountId, q.accountId));
    }
    if (q.creditCardId) {
      conditions.push(eq(transactions.creditCardId, q.creditCardId));
    }
    if (q.categoryId) {
      conditions.push(eq(transactions.categoryId, q.categoryId));
    }

    const rows =
      conditions.length > 0
        ? db
            .select()
            .from(transactions)
            .where(and(...conditions))
            .orderBy(desc(transactions.date), desc(transactions.createdAt))
            .all()
        : db
            .select()
            .from(transactions)
            .orderBy(desc(transactions.date), desc(transactions.createdAt))
            .all();

    let enriched = enrichTransactions(db, rows).filter(
      (tx) => tx.type !== 'debt_payment' || tx.status === 'paid',
    );

    if (q.onlyInstallments === 'true') {
      enriched = enriched.filter((t) => Boolean(t.installmentGroupId));
    }

    if (q.search && q.search.trim()) {
      const needle = q.search.trim().toLowerCase();
      enriched = enriched.filter(
        (t) =>
          t.description.toLowerCase().includes(needle) ||
          (t.categoryName && t.categoryName.toLowerCase().includes(needle)) ||
          (t.accountName && t.accountName.toLowerCase().includes(needle)) ||
          (t.creditCardName && t.creditCardName.toLowerCase().includes(needle))
      );
    }

    // Totais do filtro (excluindo transferências e pagamentos de fatura de receita/despesa)
    let totalIncomeCents = 0;
    let totalExpenseCents = 0;
    for (const tx of enriched) {
      if (tx.type === 'income') totalIncomeCents += tx.amountCents;
      else if (tx.type === 'expense') totalExpenseCents += tx.amountCents;
    }

    return {
      month: q.month || getCurrentYearMonth(),
      transactions: enriched,
      totals: {
        incomeCents: totalIncomeCents,
        expenseCents: totalExpenseCents,
        balanceCents: totalIncomeCents - totalExpenseCents,
      },
    };
  });

  app.post('/api/transactions', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createTxRouteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const data = parsed.data;
    const now = new Date().toISOString();

    // Transferência entre contas
    if (data.type === 'transfer') {
      if (!data.accountId || !data.destinationAccountId) {
        return reply.code(400).send({
          error: 'Selecione a conta de origem e a conta de destino.',
        });
      }
      if (data.accountId === data.destinationAccountId) {
        return reply.code(400).send({
          error: 'A conta de origem e destino devem ser diferentes.',
        });
      }

      const id = crypto.randomUUID();
      db.insert(transactions)
        .values({
          id,
          userId: user.id,
          type: 'transfer',
          description: data.description,
          amountCents: data.amountCents,
          date: data.date,
          competenceMonth: data.date.slice(0, 7),
          billingMonth: null,
          status: data.status,
          paidAt: data.status === 'paid' ? data.date : null,
          accountId: data.accountId,
          destinationAccountId: data.destinationAccountId,
          creditCardId: null,
          categoryId: null,
          notes: data.notes ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const created = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, id))
        .all();
      return reply
        .code(201)
        .send({ transactions: enrichTransactions(db, created) });
    }

    // Receita ou Despesa (em conta ou cartão, à vista ou parcelada)
    let card: typeof creditCards.$inferSelect | null = null;
    if (data.creditCardId) {
      const found = db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, data.creditCardId))
        .get();
      if (!found) {
        return reply
          .code(404)
          .send({ error: 'Cartão de crédito não encontrado.' });
      }
      card = found;
    } else if (!data.accountId) {
      return reply.code(400).send({
        error: 'Selecione uma conta ou um cartão de crédito.',
      });
    }

    const builtRows = buildInstallmentTransactions({
      userId: user.id,
      type: data.type,
      description: data.description,
      amountCents: data.amountCents,
      amountMode: data.amountMode,
      date: data.date,
      status: data.status,
      accountId: card ? null : data.accountId || null,
      creditCard: card
        ? { id: card.id, closingDay: card.closingDay, dueDay: card.dueDay }
        : null,
      billingMonthOverride: data.billingMonthOverride || null,
      categoryId: data.categoryId || null,
      installments: data.installments,
      notes: data.notes ?? null,
    });

    db.transaction((tx) => {
      for (const row of builtRows) {
        tx.insert(transactions).values(row).run();
      }
    });

    const createdRows = builtRows
      .map((r) =>
        db.select().from(transactions).where(eq(transactions.id, r.id)).get()
      )
      .filter((r): r is typeof transactions.$inferSelect => Boolean(r));

    return reply
      .code(201)
      .send({ transactions: enrichTransactions(db, createdRows) });
  });

  app.put<{ Params: { id: string } }>(
    '/api/transactions/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, request.params.id))
        .get();
      if (existing && (existing.type === "debt_payment" || isObligationMovement(db, existing.id))) {
        return reply.code(409).send({ error: "Gerencie esse pagamento em Dívidas e compromissos." });
      }
      if (!existing) {
        return reply.code(404).send({ error: 'Lançamento não encontrado.' });
      }

      const parsed = updateTransactionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      const nextCardIdCandidate =
        parsed.data.creditCardId !== undefined
          ? parsed.data.creditCardId
          : existing.creditCardId;
      const targetCard = nextCardIdCandidate
        ? (db
            .select({
              id: creditCards.id,
              closingDay: creditCards.closingDay,
              dueDay: creditCards.dueDay,
            })
            .from(creditCards)
            .where(eq(creditCards.id, nextCardIdCandidate))
            .get() ?? null)
        : null;

      let resolved;
      try {
        resolved = resolveUpdatedTransactionBilling({
          existing: {
            type: existing.type,
            date: existing.date,
            creditCardId: existing.creditCardId,
            accountId: existing.accountId,
            billingMonth: existing.billingMonth,
            installmentGroupId: existing.installmentGroupId,
          },
          patch: {
            date: parsed.data.date,
            creditCardId: parsed.data.creditCardId,
            accountId: parsed.data.accountId,
            billingMonth: parsed.data.billingMonth,
          },
          targetCard,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Dados inválidos para edição.';
        const statusCode =
          message === 'Cartão de crédito não encontrado.' ? 404 : 400;
        return reply.code(statusCode).send({ error: message });
      }

      const nextStatus = parsed.data.status ?? existing.status;
      const nextDestinationAccountId =
        parsed.data.destinationAccountId !== undefined
          ? parsed.data.destinationAccountId
          : existing.destinationAccountId;

      if (existing.type === 'transfer') {
        if (!resolved.nextAccountId || !nextDestinationAccountId) {
          return reply.code(400).send({
            error: 'Transferências exigem conta de origem e conta de destino.',
          });
        }
        if (resolved.nextAccountId === nextDestinationAccountId) {
          return reply.code(400).send({
            error: 'A conta de origem e destino devem ser diferentes.',
          });
        }
      } else if (!resolved.nextAccountId && !resolved.nextCardId) {
        return reply.code(400).send({
          error:
            'O lançamento deve permanecer vinculado a uma conta ou a um cartão de crédito.',
        });
      }

      db.update(transactions)
        .set({
          description: parsed.data.description ?? existing.description,
          amountCents: parsed.data.amountCents ?? existing.amountCents,
          date: resolved.nextDate,
          competenceMonth: resolved.nextCompetenceMonth,
          billingMonth: resolved.nextBillingMonth,
          status: nextStatus,
          paidAt:
            nextStatus === 'paid' ? existing.paidAt || resolved.nextDate : null,
          accountId: resolved.nextAccountId,
          destinationAccountId: nextDestinationAccountId,
          creditCardId: resolved.nextCardId,
          categoryId:
            parsed.data.categoryId !== undefined
              ? parsed.data.categoryId
              : existing.categoryId,
          notes:
            parsed.data.notes !== undefined
              ? parsed.data.notes
              : existing.notes,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(transactions.id, request.params.id))
        .run();

      const updated = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, request.params.id))
        .all();

      return { transaction: enrichTransactions(db, updated)[0] };
    }
  );

  app.patch<{ Params: { id: string }; Body: { status?: 'paid' | 'pending' } }>(
    '/api/transactions/:id/status',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, request.params.id))
        .get();
      if (existing && (existing.type === "debt_payment" || isObligationMovement(db, existing.id))) {
        return reply.code(409).send({ error: "Gerencie esse pagamento em Dívidas e compromissos." });
      }
      if (!existing) {
        return reply.code(404).send({ error: 'Lançamento não encontrado.' });
      }

      const statusParsed = z
        .object({
          status: z.enum(['paid', 'pending']).optional(),
        })
        .safeParse(request.body ?? {});
      if (!statusParsed.success) {
        return reply.code(400).send({
          error:
            statusParsed.error.issues[0]?.message || 'Status inválido.',
        });
      }

      const nextStatus: 'paid' | 'pending' =
        statusParsed.data.status ??
        (existing.status === 'paid' ? 'pending' : 'paid');

      db.update(transactions)
        .set({
          status: nextStatus,
          paidAt: nextStatus === 'paid' ? getTodayISO() : null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(transactions.id, request.params.id))
        .run();

      const updated = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, request.params.id))
        .all();

      return { transaction: enrichTransactions(db, updated)[0] };
    }
  );

  app.delete<{ Params: { id: string }; Querystring: { scope?: string } }>(
    '/api/transactions/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, request.params.id))
        .get();
      if (
        existing &&
        (existing.type === 'debt_payment' ||
          hasAnyObligationPaymentLink(db, [existing.id]))
      ) {
        return reply
          .code(409)
          .send({ error: 'Gerencie esse pagamento em Dívidas e compromissos.' });
      }
      if (!existing) {
        return reply.code(404).send({ error: 'Lançamento não encontrado.' });
      }

      if (request.query.scope === 'group' && existing.installmentGroupId) {
        const groupRows = db
          .select({ id: transactions.id, type: transactions.type })
          .from(transactions)
          .where(eq(transactions.installmentGroupId, existing.installmentGroupId))
          .all();
        if (
          groupRows.some((r) => r.type === 'debt_payment') ||
          hasAnyObligationPaymentLink(
            db,
            groupRows.map((r) => r.id)
          )
        ) {
          return reply.code(409).send({
            error: 'Gerencie esse pagamento em Dívidas e compromissos.',
          });
        }
        db.delete(transactions)
          .where(eq(transactions.installmentGroupId, existing.installmentGroupId))
          .run();
      } else {
        db.transaction((tx) => {
          if (existing.recurringRuleId && existing.recurrencePeriod) {
            recordRecurringSkip(tx as unknown as AppDatabase, {
              recurringRuleId: existing.recurringRuleId,
              recurrencePeriod: existing.recurrencePeriod,
              competenceMonth: existing.competenceMonth,
            });
          }
          tx.delete(transactions)
            .where(eq(transactions.id, request.params.id))
            .run();
        });
      }

      return { ok: true };
    }
  );
}
