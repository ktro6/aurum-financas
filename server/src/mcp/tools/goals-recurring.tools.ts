import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { formatBRL, getCurrentYearMonth } from '@shared/formatters.js';
import {
  createGoalContributionSchema,
  createGoalSchema,
  createRecurringRuleSchema,
  iconNameSchema,
  updateGoalSchema,
  updateRecurringRuleSchema,
} from '@shared/schemas.js';
import {
  accounts,
  categories,
  creditCards,
  goalContributions,
  goals,
  recurringRules,
  transactions,
} from '../../db/schema.js';
import {
  materializeForNewRecurringRule,
  materializeRecurringForMonth,
} from '../../services/recurring.service.js';
import { buildGoalsWithProgressList } from '../domain.js';
import {
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  ToolUserError,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
  yearMonthField,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerGoalsAndRecurringTools(
  ctx: McpToolRegistrationContext
): void {
  const { db, principal, defineScopedTool } = ctx;

  // =========================================================================
  // METAS / CAIXINHAS
  // =========================================================================

  defineScopedTool(
    'list_goals',
    'mcp:read',
    {
      title: 'Listar Metas e Caixinhas',
      description:
        'Lista todas as metas financeiras com valor acumulado, restante e percentual concluído.',
      annotations: READ_ANNOTATIONS,
    },
    () => {
      const items = buildGoalsWithProgressList(db);
      return {
        goals: items.map((g) => ({
          ...g,
          targetAmountFormatted: formatBRL(g.targetAmountCents),
          savedAmountFormatted: formatBRL(g.savedAmountCents),
          remainingFormatted: formatBRL(g.remainingCents),
        })),
      };
    }
  );

  defineScopedTool(
    'list_goal_contributions',
    'mcp:read',
    {
      title: 'Listar Aportes e Resgates de uma Meta',
      description:
        'Consulta o histórico de aportes e resgates de uma meta específica.',
      inputSchema: {
        goalId: z.string().min(1),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const goal = db
        .select()
        .from(goals)
        .where(eq(goals.id, args.goalId))
        .get();
      if (!goal) throw new ToolUserError('Meta não encontrada.');

      const rows = db
        .select()
        .from(goalContributions)
        .where(eq(goalContributions.goalId, args.goalId))
        .orderBy(desc(goalContributions.date), desc(goalContributions.createdAt))
        .all();
      const accMap = new Map(
        db
          .select()
          .from(accounts)
          .all()
          .map((a) => [a.id, a])
      );
      return {
        goalId: args.goalId,
        goalName: goal.name,
        contributions: rows.map((r) => ({
          ...r,
          amountFormatted: formatBRL(r.amountCents),
          accountName: r.accountId
            ? (accMap.get(r.accountId)?.name ?? null)
            : null,
        })),
      };
    }
  );

  defineScopedTool(
    'create_goal',
    'mcp:write',
    {
      title: 'Criar Meta',
      description: 'Cria uma nova meta/caixinha financeira.',
      inputSchema: {
        name: z.string().trim().min(1).max(80),
        description: z.string().max(300).nullable().optional(),
        targetAmountCents: z.number().int().positive(),
        targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        linkedAccountId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        icon: iconNameSchema.optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createGoalSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      db.insert(goals)
        .values({
          id,
          userId: principal.user.id,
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

      const created = buildGoalsWithProgressList(db).find((g) => g.id === id);
      return { goal: created };
    }
  );

  defineScopedTool(
    'update_goal',
    'mcp:write',
    {
      title: 'Atualizar Meta',
      description:
        'Atualiza atributos ou status (active, completed, archived) de uma meta.',
      inputSchema: {
        id: z.string().min(1),
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(300).nullable().optional(),
        targetAmountCents: z.number().int().positive().optional(),
        targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        linkedAccountId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        icon: iconNameSchema.optional(),
        status: z.enum(['active', 'completed', 'archived']).optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db.select().from(goals).where(eq(goals.id, id)).get();
      if (!existing) throw new ToolUserError('Meta não encontrada.');

      const parsed = updateGoalSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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
        .where(eq(goals.id, id))
        .run();

      const updated = buildGoalsWithProgressList(db).find((g) => g.id === id);
      return { goal: updated };
    }
  );

  defineScopedTool(
    'add_goal_contribution',
    'mcp:write',
    {
      title: 'Registrar Aporte ou Resgate em Meta',
      description:
        'Registra um aporte (deposit) ou resgate (withdraw) em uma meta, opcionalmente gerando transferência automática entre contas.',
      inputSchema: {
        goalId: z.string().min(1),
        type: z.enum(['deposit', 'withdraw']).optional(),
        amountCents: z.number().int().positive(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        accountId: z.string().nullable().optional(),
        createTransaction: z.boolean().optional(),
        notes: z.string().max(300).nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const { goalId, ...body } = args;
      const goal = db.select().from(goals).where(eq(goals.id, goalId)).get();
      if (!goal) throw new ToolUserError('Meta não encontrada.');

      const parsed = createGoalContributionSchema.safeParse(body);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }

      if (parsed.data.createTransaction) {
        if (!goal.linkedAccountId) {
          throw new ToolUserError(
            'Vincule uma conta à meta antes de registrar transferências automáticas.'
          );
        }
        if (!parsed.data.accountId) {
          throw new ToolUserError(
            'Informe accountId para registrar a transferência automática.'
          );
        }
        if (goal.linkedAccountId === parsed.data.accountId) {
          throw new ToolUserError(
            'A conta informada deve ser diferente da conta vinculada à meta.'
          );
        }
      }

      const now = new Date().toISOString();
      let linkedTxId: string | null = null;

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
              userId: principal.user.id,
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

      const updatedGoal = buildGoalsWithProgressList(db).find(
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
      return { goal: updatedGoal };
    }
  );

  defineScopedTool(
    'delete_goal',
    'mcp:delete',
    {
      title: 'Excluir Meta',
      description:
        'Remove uma meta e seu histórico de aportes. Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(goals)
        .where(eq(goals.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Meta não encontrada.');
      db.delete(goals).where(eq(goals.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // RECORRÊNCIAS
  // =========================================================================

  defineScopedTool(
    'list_recurring_rules',
    'mcp:read',
    {
      title: 'Listar Regras Recorrentes',
      description:
        'Lista todas as receitas e despesas recorrentes (semanais, mensais e anuais).',
      annotations: READ_ANNOTATIONS,
    },
    () => {
      const rules = db
        .select()
        .from(recurringRules)
        .orderBy(desc(recurringRules.createdAt))
        .all();
      const accMap = new Map(
        db
          .select()
          .from(accounts)
          .all()
          .map((a) => [a.id, a])
      );
      const cardMap = new Map(
        db
          .select()
          .from(creditCards)
          .all()
          .map((c) => [c.id, c])
      );
      const catMap = new Map(
        db
          .select()
          .from(categories)
          .all()
          .map((c) => [c.id, c])
      );

      return {
        rules: rules.map((r) => ({
          ...r,
          amountFormatted: formatBRL(r.amountCents),
          accountName: r.accountId
            ? (accMap.get(r.accountId)?.name ?? null)
            : null,
          creditCardName: r.creditCardId
            ? (cardMap.get(r.creditCardId)?.name ?? null)
            : null,
          categoryName: r.categoryId
            ? (catMap.get(r.categoryId)?.name ?? null)
            : null,
        })),
      };
    }
  );

  defineScopedTool(
    'create_recurring_rule',
    'mcp:write',
    {
      title: 'Criar Regra Recorrente',
      description:
        'Cria uma receita ou despesa recorrente e materializa o ciclo atual se ativa.',
      inputSchema: {
        description: z.string().trim().min(1).max(140),
        type: z.enum(['income', 'expense']),
        amountCents: z.number().int().positive(),
        frequency: z.enum(['weekly', 'monthly', 'yearly']),
        dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
        monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
        dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        accountId: z.string().nullable().optional(),
        creditCardId: z.string().nullable().optional(),
        categoryId: z.string().nullable().optional(),
        active: z.boolean().optional(),
        notes: z.string().max(500).nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createRecurringRuleSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      const d = parsed.data;
      if (!d.accountId && !d.creditCardId) {
        throw new ToolUserError(
          'Selecione uma conta (accountId) ou cartão (creditCardId).'
        );
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      db.insert(recurringRules)
        .values({
          id,
          userId: principal.user.id,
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
              ? (d.dayOfWeek ?? new Date(`${d.startDate}T12:00:00Z`).getUTCDay())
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
        materializeForNewRecurringRule(db, principal.user.id, created);
      }
      return { rule: created };
    }
  );

  defineScopedTool(
    'update_recurring_rule',
    'mcp:write',
    {
      title: 'Atualizar Regra Recorrente',
      description: 'Edita ou pausa/reativa uma regra de recorrência.',
      inputSchema: {
        id: z.string().min(1),
        description: z.string().trim().min(1).max(140).optional(),
        type: z.enum(['income', 'expense']).optional(),
        amountCents: z.number().int().positive().optional(),
        frequency: z.enum(['weekly', 'monthly', 'yearly']).optional(),
        dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
        monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
        dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        accountId: z.string().nullable().optional(),
        creditCardId: z.string().nullable().optional(),
        categoryId: z.string().nullable().optional(),
        active: z.boolean().optional(),
        notes: z.string().max(500).nullable().optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, id))
        .get();
      if (!existing) throw new ToolUserError('Recorrência não encontrada.');

      const parsed = updateRecurringRuleSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }

      db.update(recurringRules)
        .set({ ...parsed.data, updatedAt: new Date().toISOString() })
        .where(eq(recurringRules.id, id))
        .run();

      const updated = db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, id))
        .get();
      return { rule: updated };
    }
  );

  defineScopedTool(
    'materialize_recurring',
    'mcp:write',
    {
      title: 'Materializar Recorrências do Mês',
      description:
        'Gera os lançamentos pendentes das regras recorrentes ativas para um mês específico (idempotente; respeita exclusões/tombstones).',
      inputSchema: {
        month: yearMonthField
          .optional()
          .describe('Mês AAAA-MM (padrão: mês atual).'),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const targetMonth = args.month || getCurrentYearMonth();
      const result = materializeRecurringForMonth(
        db,
        principal.user.id,
        targetMonth
      );
      return { month: targetMonth, ...result };
    }
  );

  defineScopedTool(
    'delete_recurring_rule',
    'mcp:delete',
    {
      title: 'Excluir Regra Recorrente',
      description:
        'Remove uma regra recorrente (lançamentos já materializados são mantidos). Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Recorrência não encontrada.');
      db.delete(recurringRules).where(eq(recurringRules.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );
}
