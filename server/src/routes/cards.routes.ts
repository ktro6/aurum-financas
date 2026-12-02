import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { count, eq } from 'drizzle-orm';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  createCreditCardSchema,
  payInvoiceSchema,
  updateCreditCardSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { creditCards, transactions } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  getInvoiceDetail,
  listAllInvoicesForMonth,
  listCardsWithSummary,
  payCardInvoice,
} from '../services/card.service.js';

export function registerCardRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{ Querystring: { month?: string; includeArchived?: string } }>(
    '/api/cards',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      const includeArchived = request.query.includeArchived === 'true';
      const cards = listCardsWithSummary(db, month, { includeArchived });
      const totalOpenInvoicesCents = cards
        .filter((c) => !c.archived)
        .reduce((sum, c) => sum + c.currentInvoiceOpenCents, 0);

      return { cards, month, totalOpenInvoicesCents };
    }
  );

  app.post('/api/cards', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createCreditCardSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    db.insert(creditCards)
      .values({
        id,
        userId: user.id,
        name: parsed.data.name,
        brand: parsed.data.brand,
        lastFour: parsed.data.lastFour || null,
        limitCents: parsed.data.limitCents,
        closingDay: parsed.data.closingDay,
        dueDay: parsed.data.dueDay,
        defaultPaymentAccountId: parsed.data.defaultPaymentAccountId || null,
        color: parsed.data.color,
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = listCardsWithSummary(db, getCurrentYearMonth(), {
      includeArchived: true,
    }).find((c) => c.id === id);

    return reply.code(201).send({ card: created });
  });

  app.put<{ Params: { id: string } }>(
    '/api/cards/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Cartão não encontrado.' });
      }

      const parsed = updateCreditCardSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      db.update(creditCards)
        .set({
          ...parsed.data,
          lastFour:
            parsed.data.lastFour !== undefined
              ? parsed.data.lastFour || null
              : existing.lastFour,
          defaultPaymentAccountId:
            parsed.data.defaultPaymentAccountId !== undefined
              ? parsed.data.defaultPaymentAccountId || null
              : existing.defaultPaymentAccountId,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(creditCards.id, request.params.id))
        .run();

      const updated = listCardsWithSummary(db, getCurrentYearMonth(), {
        includeArchived: true,
      }).find((c) => c.id === request.params.id);

      return { card: updated };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/cards/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Cartão não encontrado.' });
      }

      const linked = db
        .select({ total: count() })
        .from(transactions)
        .where(eq(transactions.creditCardId, request.params.id))
        .get();

      if (linked && linked.total > 0) {
        return reply.code(409).send({
          error:
            'Este cartão possui compras ou faturas vinculadas e não pode ser excluído fisicamente. Arquive o cartão (archived = true) para preservar o histórico.',
          code: 'CARD_HAS_TRANSACTIONS',
          linkedTransactionsCount: linked.total,
        });
      }

      db.delete(creditCards).where(eq(creditCards.id, request.params.id)).run();
      return { ok: true };
    }
  );

  app.get<{ Querystring: { month?: string } }>(
    '/api/invoices',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      const invoices = listAllInvoicesForMonth(db, month);
      return { month, invoices };
    }
  );

  app.get<{ Params: { id: string }; Querystring: { month?: string } }>(
    '/api/cards/:id/invoice',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      const detail = getInvoiceDetail(db, request.params.id, month);
      if (!detail) {
        return reply.code(404).send({ error: 'Cartão não encontrado.' });
      }
      return detail;
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/cards/:id/pay-invoice',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = payInvoiceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      try {
        const paymentTx = payCardInvoice(
          db,
          user.id,
          request.params.id,
          parsed.data
        );
        return reply.code(201).send({ transaction: paymentTx });
      } catch (err) {
        return reply.code(400).send({
          error:
            err instanceof Error ? err.message : 'Erro ao registrar pagamento',
        });
      }
    }
  );
}
