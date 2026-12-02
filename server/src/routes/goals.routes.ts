import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  createGoalContributionSchema,
  createGoalSchema,
  updateEmergencyFundConfigSchema,
  updateGoalSchema,
} from '@shared/schemas.js';
import type { GoalContributionItem, GoalWithProgress } from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  goalContributions,
  goals,
  transactions,
} from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import {
  buildEmergencyFundStatus,
  saveEmergencyFundConfig,
} from '../services/auvp.service.js';

function buildGoalsWithProgress(db: AppDatabase): GoalWithProgress[] {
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

export function registerGoalRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get('/api/goals', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    return { goals: buildGoalsWithProgress(db) };
  });

  app.post('/api/goals', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createGoalSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.insert(goals)
      .values({
        id,
        userId: user.id,
        name: parsed.data.name,
        description: parsed.data.description || null,
        targetAmountCents: parsed.data.targetAmountCents,
        targetDate: parsed.data.targetDate || null,
        linkedAccountId: parsed.data.linkedAccountId || null,
        color: parsed.data.color,
        icon: parsed.data.icon,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = buildGoalsWithProgress(db).find((g) => g.id === id);
    return reply.code(201).send({ goal: created });
  });

  app.put<{ Params: { id: string } }>(
    '/api/goals/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(goals)
        .where(eq(goals.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Meta não encontrada.' });
      }

      const parsed = updateGoalSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      db.update(goals)
        .set({
          ...parsed.data,
          targetDate:
            parsed.data.targetDate !== undefined
              ? parsed.data.targetDate || null
              : existing.targetDate,
          linkedAccountId:
            parsed.data.linkedAccountId !== undefined
              ? parsed.data.linkedAccountId || null
              : existing.linkedAccountId,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(goals.id, request.params.id))
        .run();

      const updated = buildGoalsWithProgress(db).find(
        (g) => g.id === request.params.id
      );
      return { goal: updated };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/goals/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      db.delete(goals).where(eq(goals.id, request.params.id)).run();
      return { ok: true };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/goals/:id/contributions',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const rows = db
        .select()
        .from(goalContributions)
        .where(eq(goalContributions.goalId, request.params.id))
        .orderBy(desc(goalContributions.date), desc(goalContributions.createdAt))
        .all();

      const accMap = new Map(
        db.select().from(accounts).all().map((a) => [a.id, a])
      );
      const contributions: GoalContributionItem[] = rows.map((r) => ({
        ...r,
        accountName: r.accountId ? (accMap.get(r.accountId)?.name ?? null) : null,
      }));

      return { contributions };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/goals/:id/contributions',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const goal = db
        .select()
        .from(goals)
        .where(eq(goals.id, request.params.id))
        .get();
      if (!goal) {
        return reply.code(404).send({ error: 'Meta não encontrada.' });
      }

      const parsed = createGoalContributionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      const now = new Date().toISOString();
      let linkedTxId: string | null = null;

      if (parsed.data.createTransaction) {
        if (!goal.linkedAccountId) {
          return reply.code(400).send({
            error:
              'Vincule uma conta à meta antes de registrar transferências automáticas.',
          });
        }
        if (!parsed.data.accountId) {
          return reply.code(400).send({
            error:
              parsed.data.type === 'deposit'
                ? 'Selecione a conta de origem para registrar a transferência.'
                : 'Selecione a conta de destino para registrar a transferência.',
          });
        }
        if (goal.linkedAccountId === parsed.data.accountId) {
          return reply.code(400).send({
            error:
              'A conta selecionada deve ser diferente da conta vinculada à meta.',
          });
        }
      }

      db.transaction((tx) => {
        if (
          parsed.data.createTransaction &&
          parsed.data.accountId &&
          goal.linkedAccountId &&
          goal.linkedAccountId !== parsed.data.accountId
        ) {
          linkedTxId = crypto.randomUUID();
          tx.insert(transactions)
            .values({
              id: linkedTxId,
              userId: user.id,
              type: 'transfer',
              description:
                parsed.data.type === 'deposit'
                  ? `Aporte Meta: ${goal.name}`
                  : `Resgate Meta: ${goal.name}`,
              amountCents: parsed.data.amountCents,
              date: parsed.data.date,
              competenceMonth: parsed.data.date.slice(0, 7),
              status: 'paid',
              paidAt: parsed.data.date,
              accountId:
                parsed.data.type === 'deposit'
                  ? parsed.data.accountId
                  : goal.linkedAccountId,
              destinationAccountId:
                parsed.data.type === 'deposit'
                  ? goal.linkedAccountId
                  : parsed.data.accountId,
              notes: parsed.data.notes || null,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        }

        tx.insert(goalContributions)
          .values({
            id: crypto.randomUUID(),
            goalId: goal.id,
            type: parsed.data.type,
            amountCents: parsed.data.amountCents,
            date: parsed.data.date,
            accountId: parsed.data.accountId || null,
            transactionId: linkedTxId,
            notes: parsed.data.notes || null,
            createdAt: now,
          })
          .run();
      });

      // Atualiza status da meta automaticamente se atingiu o alvo
      const updatedGoal = buildGoalsWithProgress(db).find(
        (g) => g.id === goal.id
      );
      if (updatedGoal) {
        const nextStatus =
          updatedGoal.savedAmountCents >= updatedGoal.targetAmountCents
            ? 'completed'
            : 'active';
        if (nextStatus !== goal.status && goal.status !== 'archived') {
          db.update(goals)
            .set({ status: nextStatus, updatedAt: now })
            .where(eq(goals.id, goal.id))
            .run();
          updatedGoal.status = nextStatus;
        }
      }

      return reply.code(201).send({ goal: updatedGoal });
    }
  );

  app.delete<{ Params: { id: string; contribId: string } }>(
    '/api/goals/:id/contributions/:contribId',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existingContrib = db
        .select()
        .from(goalContributions)
        .where(eq(goalContributions.id, request.params.contribId))
        .get();

      db.transaction((tx) => {
        tx.delete(goalContributions)
          .where(eq(goalContributions.id, request.params.contribId))
          .run();
        if (existingContrib?.transactionId) {
          tx.delete(transactions)
            .where(eq(transactions.id, existingContrib.transactionId))
            .run();
        }
      });
      return { ok: true };
    }
  );

  // Termômetro de Reserva de Emergência (meses de custo de vida)
  app.get<{ Querystring: { month?: string } }>(
    '/api/emergency-fund',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const month = request.query.month || getCurrentYearMonth();
      return buildEmergencyFundStatus(db, month);
    }
  );

  app.put<{ Querystring: { month?: string } }>(
    '/api/emergency-fund/config',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = updateEmergencyFundConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      saveEmergencyFundConfig(db, parsed.data);
      const month = request.query.month || getCurrentYearMonth();
      return buildEmergencyFundStatus(db, month);
    }
  );
}
