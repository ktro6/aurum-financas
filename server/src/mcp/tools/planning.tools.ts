import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getCurrentYearMonth } from '@shared/formatters.js';
import {
  auvpBucketSchema,
  copyBudgetsSchema,
  createCategorySchema,
  iconNameSchema,
  updateAuvpBudgetConfigSchema,
  updateCategorySchema,
  updateEmergencyFundConfigSchema,
  upsertBudgetSchema,
} from '@shared/schemas.js';
import { budgets, categories } from '../../db/schema.js';
import {
  buildAuvpBudgetSummary,
  buildEmergencyFundStatus,
  saveAuvpBudgetConfig,
  saveEmergencyFundConfig,
} from '../../services/auvp.service.js';
import { listBudgetsWithProgress } from '../../services/budget.service.js';
import {
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  ToolUserError,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
  yearMonthField,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerPlanningTools(ctx: McpToolRegistrationContext): void {
  const { db, principal, defineScopedTool } = ctx;

  // =========================================================================
  // CATEGORIAS
  // =========================================================================

  defineScopedTool(
    'list_categories',
    'mcp:read',
    {
      title: 'Listar Categorias',
      description:
        'Lista categorias e subcategorias de receitas e despesas com seus baldes AUVP.',
      inputSchema: {
        type: z.enum(['income', 'expense']).optional(),
        includeArchived: z.boolean().optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      let rows = db.select().from(categories).orderBy(asc(categories.name)).all();
      if (args.type) rows = rows.filter((c) => c.type === args.type);
      if (!args.includeArchived) rows = rows.filter((c) => !c.archived);
      return { categories: rows };
    }
  );

  defineScopedTool(
    'create_category',
    'mcp:write',
    {
      title: 'Criar Categoria',
      description:
        'Cria uma categoria ou subcategoria (1 nível) com mapeamento opcional de balde AUVP.',
      inputSchema: {
        name: z.string().trim().min(1).max(60),
        type: z.enum(['income', 'expense']),
        parentId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        icon: iconNameSchema.optional(),
        auvpBucket: auvpBucketSchema.nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createCategorySchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      if (parsed.data.parentId) {
        const parent = db
          .select()
          .from(categories)
          .where(eq(categories.id, parsed.data.parentId))
          .get();
        if (!parent) throw new ToolUserError('Categoria pai não encontrada.');
        if (parent.parentId) {
          throw new ToolUserError(
            'Subcategorias suportam apenas 1 nível de hierarquia.'
          );
        }
        if (parent.type !== parsed.data.type) {
          throw new ToolUserError(
            'A subcategoria deve ter o mesmo tipo da categoria pai.'
          );
        }
      }

      const id = crypto.randomUUID();
      db.insert(categories)
        .values({
          id,
          userId: principal.user.id,
          parentId: parsed.data.parentId || null,
          name: parsed.data.name,
          type: parsed.data.type,
          color: parsed.data.color,
          icon: parsed.data.icon,
          auvpBucket:
            parsed.data.type === 'expense'
              ? (parsed.data.auvpBucket ?? null)
              : null,
          isSystem: false,
          archived: false,
          createdAt: new Date().toISOString(),
        })
        .run();

      const created = db
        .select()
        .from(categories)
        .where(eq(categories.id, id))
        .get();
      return { category: created };
    }
  );

  defineScopedTool(
    'update_category',
    'mcp:write',
    {
      title: 'Atualizar Categoria',
      description:
        'Atualiza nome, cor, ícone, balde AUVP ou status de arquivamento de uma categoria.',
      inputSchema: {
        id: z.string().min(1),
        name: z.string().trim().min(1).max(60).optional(),
        parentId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        icon: iconNameSchema.optional(),
        auvpBucket: auvpBucketSchema.nullable().optional(),
        archived: z.boolean().optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db
        .select()
        .from(categories)
        .where(eq(categories.id, id))
        .get();
      if (!existing) throw new ToolUserError('Categoria não encontrada.');

      const parsed = updateCategorySchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }

      db.update(categories)
        .set({
          ...parsed.data,
          parentId:
            parsed.data.parentId !== undefined
              ? parsed.data.parentId || null
              : existing.parentId,
          auvpBucket:
            existing.type === 'income'
              ? null
              : parsed.data.auvpBucket !== undefined
                ? parsed.data.auvpBucket
                : existing.auvpBucket,
        })
        .where(eq(categories.id, id))
        .run();

      const updated = db
        .select()
        .from(categories)
        .where(eq(categories.id, id))
        .get();
      return { category: updated };
    }
  );

  defineScopedTool(
    'delete_category',
    'mcp:delete',
    {
      title: 'Excluir Categoria',
      description:
        'Remove uma categoria (lançamentos existentes ficarão sem categoria). Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(categories)
        .where(eq(categories.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Categoria não encontrada.');
      db.delete(categories).where(eq(categories.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // ORÇAMENTOS, AUVP (6 BALDES) & RESERVA DE EMERGÊNCIA
  // =========================================================================

  defineScopedTool(
    'get_budgets',
    'mcp:read',
    {
      title: 'Consultar Orçamentos do Mês',
      description:
        'Lista os limites mensais por categoria e o progresso de gastos no mês.',
      inputSchema: {
        month: yearMonthField.optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month || getCurrentYearMonth();
      return { month, ...listBudgetsWithProgress(db, month) };
    }
  );

  defineScopedTool(
    'upsert_budget',
    'mcp:write',
    {
      title: 'Definir Orçamento de Categoria',
      description:
        'Cria ou atualiza o limite mensal (em centavos) para uma categoria.',
      inputSchema: {
        categoryId: z.string().min(1),
        month: yearMonthField,
        limitCents: z.number().int().positive(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const parsed = upsertBudgetSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      const cat = db
        .select()
        .from(categories)
        .where(eq(categories.id, parsed.data.categoryId))
        .get();
      if (!cat) throw new ToolUserError('Categoria não encontrada.');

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
            userId: principal.user.id,
            categoryId: parsed.data.categoryId,
            month: parsed.data.month,
            limitCents: parsed.data.limitCents,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      return {
        month: parsed.data.month,
        ...listBudgetsWithProgress(db, parsed.data.month),
      };
    }
  );

  defineScopedTool(
    'copy_budgets',
    'mcp:write',
    {
      title: 'Copiar Orçamentos entre Meses',
      description:
        'Copia os limites de orçamento de um mês de origem para um mês de destino (sem sobrescrever existentes).',
      inputSchema: {
        fromMonth: yearMonthField,
        toMonth: yearMonthField,
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const parsed = copyBudgetsSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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
            userId: principal.user.id,
            categoryId: item.categoryId,
            month: parsed.data.toMonth,
            limitCents: item.limitCents,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        copied += 1;
      }
      return { copied, ...listBudgetsWithProgress(db, parsed.data.toMonth) };
    }
  );

  defineScopedTool(
    'delete_budget',
    'mcp:delete',
    {
      title: 'Excluir Orçamento',
      description:
        'Remove um limite de orçamento de categoria. Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(budgets)
        .where(eq(budgets.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Orçamento não encontrado.');
      db.delete(budgets).where(eq(budgets.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  defineScopedTool(
    'get_auvp_budget',
    'mcp:read',
    {
      title: 'Orçamento AUVP (6 Baldes)',
      description:
        'Retorna o progresso detalhado dos 6 baldes AUVP (Custos Fixos, Liberdade Financeira, Metas, Conforto, Prazeres, Conhecimento) para um mês.',
      inputSchema: {
        month: yearMonthField.optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => buildAuvpBudgetSummary(db, args.month || getCurrentYearMonth())
  );

  defineScopedTool(
    'update_auvp_config',
    'mcp:write',
    {
      title: 'Configurar Orçamento AUVP',
      description:
        'Atualiza os percentuais dos 6 baldes AUVP (a soma deve ser exatamente 100%) e/ou renda-base manual.',
      inputSchema: {
        monthlyIncomeOverrideCents: z
          .number()
          .int()
          .positive()
          .nullable()
          .optional(),
        buckets: z.object({
          fixed_costs: z.number().min(0).max(100),
          financial_freedom: z.number().min(0).max(100),
          goals: z.number().min(0).max(100),
          comfort: z.number().min(0).max(100),
          pleasures: z.number().min(0).max(100),
          knowledge: z.number().min(0).max(100),
        }),
        month: yearMonthField.optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { month, ...configBody } = args;
      const parsed = updateAuvpBudgetConfigSchema.safeParse(configBody);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      saveAuvpBudgetConfig(db, parsed.data);
      return buildAuvpBudgetSummary(db, month || getCurrentYearMonth());
    }
  );

  defineScopedTool(
    'get_emergency_fund',
    'mcp:read',
    {
      title: 'Termômetro de Reserva de Emergência',
      description:
        'Consulta o status da reserva de emergência: saldo atual reservado, custo mensal médio, meses cobertos e quanto falta.',
      inputSchema: {
        month: yearMonthField.optional(),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => buildEmergencyFundStatus(db, args.month || getCurrentYearMonth())
  );

  defineScopedTool(
    'update_emergency_fund_config',
    'mcp:write',
    {
      title: 'Configurar Reserva de Emergência',
      description:
        'Atualiza a meta de meses, base de custo e contas/metas que compõem a reserva de emergência.',
      inputSchema: {
        targetMonths: z.number().int().min(1).max(36),
        costBasis: z.enum(['all', 'fixed_costs']),
        lookbackMonths: z.number().int().min(1).max(12),
        manualMonthlyCostCents: z
          .number()
          .int()
          .positive()
          .nullable()
          .optional(),
        accountIds: z.array(z.string().min(1)).optional(),
        goalIds: z.array(z.string().min(1)).optional(),
        month: yearMonthField.optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { month, ...cfgBody } = args;
      const parsed = updateEmergencyFundConfigSchema.safeParse(cfgBody);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      saveEmergencyFundConfig(db, parsed.data);
      return buildEmergencyFundStatus(db, month || getCurrentYearMonth());
    }
  );
}
