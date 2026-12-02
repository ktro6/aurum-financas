import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  copyBudgetsSchema,
  updateAuvpBudgetConfigSchema,
  upsertBudgetSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { budgets } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  buildAuvpBudgetSummary,
  saveAuvpBudgetConfig,
} from '../services/auvp.service.js';
import { listBudgetsWithProgress } from '../services/budget.service.js';

export function registerBudgetRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{ Querystring: { month?: string } }>(
    '/api/budgets',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      const result = listBudgetsWithProgress(db, month);
      return { month, ...result };
    }
  );

  app.post('/api/budgets', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = upsertBudgetSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const now = new Date().toISOString();
    const existing = db
      .select()
      .from(budgets)
      .where(
        and(
          eq(budgets.categoryId, parsed.data.categoryId),
          eq(budgets.month, parsed.data.month)
        )
      )
      .get();

    if (existing) {
      db.update(budgets)
        .set({ limitCents: parsed.data.limitCents, updatedAt: now })
        .where(eq(budgets.id, existing.id))
        .run();
    } else {
      db.insert(budgets)
        .values({
          id: crypto.randomUUID(),
          userId: user.id,
          categoryId: parsed.data.categoryId,
          month: parsed.data.month,
          limitCents: parsed.data.limitCents,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    return reply
      .code(201)
      .send(listBudgetsWithProgress(db, parsed.data.month));
  });

  app.post('/api/budgets/copy', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = copyBudgetsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const source = db
      .select()
      .from(budgets)
      .where(eq(budgets.month, parsed.data.fromMonth))
      .all();

    const now = new Date().toISOString();
    let copied = 0;

    for (const item of source) {
      const exists = db
        .select()
        .from(budgets)
        .where(
          and(
            eq(budgets.categoryId, item.categoryId),
            eq(budgets.month, parsed.data.toMonth)
          )
        )
        .get();
      if (exists) continue;

      db.insert(budgets)
        .values({
          id: crypto.randomUUID(),
          userId: user.id,
          categoryId: item.categoryId,
          month: parsed.data.toMonth,
          limitCents: item.limitCents,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      copied++;
    }

    return {
      copied,
      ...listBudgetsWithProgress(db, parsed.data.toMonth),
    };
  });

  app.delete<{ Params: { id: string } }>(
    '/api/budgets/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      db.delete(budgets).where(eq(budgets.id, request.params.id)).run();
      return { ok: true };
    }
  );

  // Orçamento AUVP (6 baldes % da renda)
  app.get<{ Querystring: { month?: string } }>(
    '/api/budgets/auvp',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      return buildAuvpBudgetSummary(db, month);
    }
  );

  app.put<{ Querystring: { month?: string } }>(
    '/api/budgets/auvp/config',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = updateAuvpBudgetConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      saveAuvpBudgetConfig(db, parsed.data);
      const month = request.query.month || getCurrentYearMonth();
      return buildAuvpBudgetSummary(db, month);
    }
  );
}
