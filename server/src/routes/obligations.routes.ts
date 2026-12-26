import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getTodayISO } from '@shared/formatters.js';
import { buildObligationSchedule, obligationPaymentSchema, obligationSchema } from '@shared/obligations.js';
import type { AppDatabase } from '../db/index.js';
import { accounts, obligations, obligationInstallments, obligationPayments, obligationAllocations, transactions } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

const active = isNull(obligationPayments.reversedAt);

function view(db: AppDatabase, row: typeof obligations.$inferSelect) {
  const amounts = db.select().from(obligationAllocations)
    .innerJoin(obligationPayments, eq(obligationPayments.id, obligationAllocations.paymentId))
    .where(and(eq(obligationPayments.obligationId, row.id), active)).all();
  const installments = db.select().from(obligationInstallments)
    .where(eq(obligationInstallments.obligationId, row.id)).orderBy(obligationInstallments.number).all()
    .map((item) => ({
      ...item,
      openCents: item.historicalPaid ? 0 : item.amountCents - amounts.reduce((sum, entry) =>
        sum + (entry.obligation_allocations.installmentNumber === item.number ? entry.obligation_allocations.amountCents : 0), 0),
    }));
  const payments = db.select({ id: obligationPayments.id, paidDate: obligationPayments.paidDate, amountCents: obligationPayments.amountCents, origin: obligationPayments.origin, reversedAt: obligationPayments.reversedAt }).from(obligationPayments).where(eq(obligationPayments.obligationId, row.id)).all();
  return { ...row, installments, payments, openCents: installments.reduce((sum, item) => sum + item.openCents, 0) };
}

export function isObligationMovement(db: AppDatabase, id: string) {
  return Boolean(db.select().from(obligationPayments).where(and(eq(obligationPayments.transactionId, id), active)).get());
}

export function hasAnyObligationPaymentLink(db: AppDatabase, ids: string[]): boolean {
  if (ids.length === 0) return false;
  for (let i = 0; i < ids.length; i += 200) {
    const slice = ids.slice(i, i + 200);
    if (
      db
        .select({ id: obligationPayments.id })
        .from(obligationPayments)
        .where(inArray(obligationPayments.transactionId, slice))
        .limit(1)
        .get()
    ) {
      return true;
    }
  }
  return false;
}

class InvalidPayment extends Error {}

export function registerObligationRoutes(app: FastifyInstance, db: AppDatabase) {
  app.get('/api/obligations', (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return db.select().from(obligations).where(eq(obligations.userId, user.id)).all().map((row) => view(db, row));
  });

  app.post('/api/obligations', (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    const parsed = obligationSchema.safeParse(request.body);
    if (!parsed.success || parsed.data.purchaseDate > getTodayISO()) {
      return reply.code(400).send({ error: 'Confira os dados e a data da compra.' });
    }
    const { id, description, creditor, source, purchaseDate } = parsed.data;
    const schedule = buildObligationSchedule(parsed.data);
    const result = db.transaction((tx) => {
      if (tx.select().from(obligations).where(eq(obligations.id, id)).get()) return null;
      const row = { id, userId: user.id, description, creditor, source, purchaseDate, createdAt: new Date().toISOString() };
      tx.insert(obligations).values(row).run();
      tx.insert(obligationInstallments).values(schedule.map((entry) => ({ ...entry, obligationId: id }))).run();
      return view(tx, row);
    }, { behavior: 'immediate' });
    if (!result) return reply.code(409).send({ error: 'Compromisso já registrado. Atualize a lista.' });
    return result;
  });

  app.post<{ Params: { id: string } }>('/api/obligations/:id/payments', (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    const parsed = obligationPaymentSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Confira os dados do pagamento.' });
    const input = parsed.data;
    const payload = JSON.stringify(input);
    try {
      return db.transaction((tx) => {
        const row = tx.select().from(obligations).where(and(
          eq(obligations.id, request.params.id), eq(obligations.userId, user.id),
        )).get();
        if (!row) throw new InvalidPayment('Compromisso não encontrado.');
        const previous = tx.select().from(obligationPayments).where(and(
          eq(obligationPayments.obligationId, row.id), eq(obligationPayments.requestKey, input.requestKey),
        )).get();
        if (previous) {
          if (previous.requestPayload !== payload) throw new InvalidPayment('Operação já usada com outros dados.');
          return view(tx, row);
        }
        if (input.paidDate < row.purchaseDate || input.paidDate > getTodayISO()) {
          throw new InvalidPayment('Escolha uma data de pagamento entre a compra e hoje.');
        }
        const current = view(tx, row);
        for (const item of input.allocations) {
          const installment = current.installments.find((entry) => entry.number === item.number);
          if (!installment || item.amountCents > installment.openCents) {
            throw new InvalidPayment('O valor excede o saldo em aberto da parcela.');
          }
        }
        const amountCents = input.allocations.reduce((sum, item) => sum + item.amountCents, 0);
        const now = new Date().toISOString();
        let transactionId: string | null = null;
        if (input.source.kind === 'existing') {
          transactionId = input.source.transactionId;
          const movement = tx.select().from(transactions).where(eq(transactions.id, transactionId)).get();
          if (!movement || movement.userId !== user.id || movement.type !== 'expense' ||
            movement.status !== 'paid' || !movement.accountId || movement.creditCardId ||
            movement.amountCents !== amountCents || (movement.paidAt ?? movement.date) !== input.paidDate ||
            isObligationMovement(tx, transactionId)) {
            throw new InvalidPayment('Selecione uma saída paga, ainda sem vínculo, com a mesma data e valor.');
          }
        } else if (input.source.kind === 'new') {
          const account = tx.select().from(accounts).where(eq(accounts.id, input.source.accountId)).get();
          if (!account || account.archived) throw new InvalidPayment('Selecione uma conta ativa.');
          transactionId = crypto.randomUUID();
          tx.insert(transactions).values({
            id: transactionId, userId: user.id, type: 'debt_payment',
            description: 'Pagamento · ' + row.description, amountCents,
            date: input.paidDate, paidAt: input.paidDate, status: 'paid',
            competenceMonth: input.paidDate.slice(0, 7), accountId: account.id,
            createdAt: now, updatedAt: now,
          }).run();
        }
        const id = crypto.randomUUID();
        tx.insert(obligationPayments).values({
          id, obligationId: row.id, requestKey: input.requestKey, requestPayload: payload,
          paidDate: input.paidDate, amountCents, transactionId, origin: input.source.kind,
        }).run();
        tx.insert(obligationAllocations).values(input.allocations.map((item) => ({
          paymentId: id, installmentNumber: item.number, amountCents: item.amountCents,
        }))).run();
        return view(tx, row);
      }, { behavior: 'immediate' });
    } catch (error) {
      if (error instanceof InvalidPayment) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Params: { id: string; paymentId: string } }>(
    '/api/obligations/:id/payments/:paymentId/reverse', (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;
      const result = db.transaction((tx) => {
        const row = tx.select().from(obligations).where(and(
          eq(obligations.id, request.params.id), eq(obligations.userId, user.id),
        )).get();
        if (!row) return null;
        const payment = tx.select().from(obligationPayments).where(and(
          eq(obligationPayments.id, request.params.paymentId), eq(obligationPayments.obligationId, row.id),
        )).get();
        if (!payment) return null;
        if (!payment.reversedAt) {
          const now = new Date().toISOString();
          tx.update(obligationPayments).set({ reversedAt: now }).where(eq(obligationPayments.id, payment.id)).run();
          if (payment.origin === 'new' && payment.transactionId) {
            tx.update(transactions).set({ status: 'pending', paidAt: null, updatedAt: now })
              .where(eq(transactions.id, payment.transactionId)).run();
          }
        }
        return view(tx, row);
      }, { behavior: 'immediate' });
      if (!result) return reply.code(404).send({ error: 'Pagamento não encontrado.' });
      return result;
    },
  );

  app.delete<{ Params: { id: string } }>('/api/obligations/:id', (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    try {
      const deleted = db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(obligations)
            .where(
              and(
                eq(obligations.id, request.params.id),
                eq(obligations.userId, user.id)
              )
            )
            .get();
          if (!row) return false;

          const activePayment = tx
            .select({ id: obligationPayments.id })
            .from(obligationPayments)
            .where(and(eq(obligationPayments.obligationId, row.id), active))
            .limit(1)
            .get();
          if (activePayment) {
            throw new InvalidPayment(
              'Estorne os pagamentos ativos antes de excluir este compromisso.'
            );
          }

          const allPayments = tx
            .select({ id: obligationPayments.id })
            .from(obligationPayments)
            .where(eq(obligationPayments.obligationId, row.id))
            .all();
          const paymentIds = allPayments.map((p) => p.id);
          if (paymentIds.length > 0) {
            tx.delete(obligationAllocations)
              .where(inArray(obligationAllocations.paymentId, paymentIds))
              .run();
            tx.delete(obligationPayments)
              .where(eq(obligationPayments.obligationId, row.id))
              .run();
          }
          tx.delete(obligationInstallments)
            .where(eq(obligationInstallments.obligationId, row.id))
            .run();
          tx.delete(obligations).where(eq(obligations.id, row.id)).run();
          return true;
        },
        { behavior: 'immediate' }
      );

      if (!deleted) {
        return reply.code(404).send({ error: 'Compromisso não encontrado.' });
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof InvalidPayment) {
        return reply.code(409).send({ error: error.message });
      }
      throw error;
    }
  });
}
