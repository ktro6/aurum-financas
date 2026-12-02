import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { count, eq, or } from 'drizzle-orm';
import { createAccountSchema, updateAccountSchema } from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { accounts, transactions } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  computeTotalBalanceCents,
  listAccountsWithBalances,
} from '../services/balance.service.js';

export function registerAccountRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{ Querystring: { includeArchived?: string } }>(
    '/api/accounts',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const includeArchived = request.query.includeArchived === 'true';
      const items = listAccountsWithBalances(db, { includeArchived });
      const totalBalanceCents = computeTotalBalanceCents(items);

      return { accounts: items, totalBalanceCents };
    }
  );

  app.post('/api/accounts', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    const defaultFreeBalance =
      parsed.data.type === 'checking' || parsed.data.type === 'cash';

    db.insert(accounts)
      .values({
        id,
        userId: user.id,
        name: parsed.data.name,
        type: parsed.data.type,
        institution: parsed.data.institution || null,
        initialBalanceCents: parsed.data.initialBalanceCents,
        color: parsed.data.color,
        icon: parsed.data.icon,
        includeInTotal: parsed.data.includeInTotal,
        includeInFreeBalance:
          parsed.data.includeInFreeBalance ?? defaultFreeBalance,
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = listAccountsWithBalances(db, { includeArchived: true }).find(
      (a) => a.id === id
    );
    return reply.code(201).send({ account: created });
  });

  app.put<{ Params: { id: string } }>(
    '/api/accounts/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(accounts)
        .where(eq(accounts.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Conta não encontrada.' });
      }

      const parsed = updateAccountSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      db.update(accounts)
        .set({
          ...parsed.data,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(accounts.id, request.params.id))
        .run();

      const updated = listAccountsWithBalances(db, {
        includeArchived: true,
      }).find((a) => a.id === request.params.id);
      return { account: updated };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/accounts/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(accounts)
        .where(eq(accounts.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Conta não encontrada.' });
      }

      const linked = db
        .select({ total: count() })
        .from(transactions)
        .where(
          or(
            eq(transactions.accountId, request.params.id),
            eq(transactions.destinationAccountId, request.params.id)
          )
        )
        .get();

      if (linked && linked.total > 0) {
        return reply.code(409).send({
          error:
            'Esta conta possui lançamentos vinculados e não pode ser excluída fisicamente. Arquive a conta (archived = true) para preservar o histórico.',
          code: 'ACCOUNT_HAS_TRANSACTIONS',
          linkedTransactionsCount: linked.total,
        });
      }

      db.delete(accounts).where(eq(accounts.id, request.params.id)).run();
      return { ok: true };
    }
  );
}
