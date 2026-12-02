import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  createRecurringRuleSchema,
  updateRecurringRuleSchema,
} from '@shared/schemas.js';
import type { RecurringRuleItem } from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  recurringRules,
} from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  materializeForNewRecurringRule,
  materializeRecurringForMonth,
  RecurringValidationError,
} from '../services/recurring.service.js';

export function registerRecurringRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get('/api/recurring', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const rules = db
      .select()
      .from(recurringRules)
      .orderBy(desc(recurringRules.createdAt))
      .all();

    const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));
    const cardMap = new Map(
      db.select().from(creditCards).all().map((c) => [c.id, c])
    );
    const catMap = new Map(
      db.select().from(categories).all().map((c) => [c.id, c])
    );

    const enriched: RecurringRuleItem[] = rules.map((r) => {
      const acc = r.accountId ? accMap.get(r.accountId) : null;
      const card = r.creditCardId ? cardMap.get(r.creditCardId) : null;
      const cat = r.categoryId ? catMap.get(r.categoryId) : null;
      return {
        ...r,
        accountName: acc?.name ?? null,
        creditCardName: card?.name ?? null,
        categoryName: cat?.name ?? null,
        categoryColor: cat?.color ?? null,
      };
    });

    return { rules: enriched };
  });

  app.post('/api/recurring', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createRecurringRuleSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const d = parsed.data;
    if (!d.accountId && !d.creditCardId) {
      return reply
        .code(400)
        .send({ error: 'Selecione uma conta ou um cartão de crédito.' });
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    db.insert(recurringRules)
      .values({
        id,
        userId: user.id,
        description: d.description,
        type: d.type,
        amountCents: d.amountCents,
        frequency: d.frequency,
        dayOfMonth: d.dayOfMonth ?? Number(d.startDate.slice(8, 10)),
        monthOfYear:
          d.frequency === 'yearly'
            ? (d.monthOfYear ?? Number(d.startDate.slice(5, 7)))
            : null,
        dayOfWeek:
          d.frequency === 'weekly'
            ? (d.dayOfWeek ??
              new Date(`${d.startDate}T12:00:00Z`).getUTCDay())
            : null,
        startDate: d.startDate,
        endDate: d.endDate || null,
        accountId: d.creditCardId ? null : d.accountId || null,
        creditCardId: d.creditCardId || null,
        categoryId: d.categoryId || null,
        active: d.active,
        notes: d.notes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = db
      .select()
      .from(recurringRules)
      .where(eq(recurringRules.id, id))
      .get();

    if (created && created.active) {
      materializeForNewRecurringRule(db, user.id, created);
    }

    return reply.code(201).send({ rule: created });
  });

  app.put<{ Params: { id: string } }>(
    '/api/recurring/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Recorrência não encontrada.' });
      }

      const parsed = updateRecurringRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      db.update(recurringRules)
        .set({
          ...parsed.data,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(recurringRules.id, request.params.id))
        .run();

      const updated = db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, request.params.id))
        .get();
      return { rule: updated };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/recurring/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      db.delete(recurringRules)
        .where(eq(recurringRules.id, request.params.id))
        .run();
      return { ok: true };
    }
  );

  app.post<{ Body: { month?: string } }>(
    '/api/recurring/materialize',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const fetchSite = request.headers['sec-fetch-site'];
      if (typeof fetchSite === 'string' && fetchSite === 'cross-site') {
        return reply.code(403).send({ error: 'Requisição cross-site não permitida.' });
      }

      const rawMonth = request.body?.month;
      if (rawMonth !== undefined && typeof rawMonth !== 'string') {
        return reply
          .code(400)
          .send({ error: 'Mês inválido (esperado AAAA-MM).' });
      }
      const targetMonth = rawMonth || getCurrentYearMonth();
      try {
        const result = materializeRecurringForMonth(db, user.id, targetMonth);
        return { month: targetMonth, ...result };
      } catch (err) {
        if (err instanceof RecurringValidationError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    }
  );
}
