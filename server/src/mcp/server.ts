import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { and, asc, count, desc, eq, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  formatBRL,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters.js';
import type { McpScope } from '@shared/mcp.js';
import {
  buildObligationSchedule,
  obligationPaymentSchema,
  obligationSchema,
} from '@shared/obligations.js';
import {
  auvpBucketSchema,
  copyBudgetsSchema,
  createAccountSchema,
  createCategorySchema,
  createCreditCardSchema,
  createGoalContributionSchema,
  createGoalSchema,
  createRecurringRuleSchema,
  createTransactionSchema,
  iconNameSchema,
  payInvoiceSchema,
  updateAccountSchema,
  updateAuvpBudgetConfigSchema,
  updateCategorySchema,
  updateCreditCardSchema,
  updateEmergencyFundConfigSchema,
  updateGoalSchema,
  updateRecurringRuleSchema,
  updateTransactionSchema,
  upsertBudgetSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  budgets,
  categories,
  creditCards,
  goalContributions,
  goals,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  recurringRules,
  transactions,
} from '../db/schema.js';
import { isObligationMovement } from '../routes/obligations.routes.js';
import {
  buildTransactionSuggestions,
  enrichTransactions,
} from '../routes/transactions.routes.js';
import {
  buildAuvpBudgetSummary,
  buildEmergencyFundStatus,
  saveAuvpBudgetConfig,
  saveEmergencyFundConfig,
} from '../services/auvp.service.js';
import {
  computeTotalBalanceCents,
  listAccountsWithBalances,
} from '../services/balance.service.js';
import { listBudgetsWithProgress } from '../services/budget.service.js';
import {
  getInvoiceDetail,
  listAllInvoicesForMonth,
  listCardsWithSummary,
  payCardInvoice,
  resolveUpdatedTransactionBilling,
} from '../services/card.service.js';
import { buildDashboardData } from '../services/dashboard.service.js';
import { buildInstallmentTransactions } from '../services/installment.service.js';
import {
  materializeForNewRecurringRule,
  materializeRecurringForMonth,
  recordRecurringSkip,
  RecurringValidationError,
  STRICT_YEAR_MONTH_RE,
} from '../services/recurring.service.js';
import {
  buildGoalsWithProgressList,
  buildObligationView,
  computeSpendingAnalytics,
  listObligationViewsForUser,
} from './domain.js';
import {
  hasScope,
  recordMcpAudit,
  type McpPrincipal,
} from './security.js';

export interface McpExecutionContext {
  transport: 'http' | 'stdio';
  ipAddress?: string | null;
}

class ToolUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolUserError';
  }
}

const yearMonthField = z
  .string()
  .regex(STRICT_YEAR_MONTH_RE, 'Mês inválido (esperado AAAA-MM, ex: 2026-12)');

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const WRITE_IDEMPOTENT_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const DELETE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

function okResult(payload: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function errResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}

export function createAurumMcpServer(
  db: AppDatabase,
  principal: McpPrincipal,
  execCtx: McpExecutionContext
): McpServer {
  const server = new McpServer(
    {
      name: 'aurum-financas',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
      maxToolInputElements: 500,
      instructions:
        'Aurum Finanças MCP Server — gestão financeira pessoal e familiar em BRL. ' +
        'Todos os valores monetários em parâmetros de entrada são inteiros em CENTAVOS (ex.: R$ 150,00 = 15000). ' +
        'Datas usam formato ISO AAAA-MM-DD e meses usam AAAA-MM. ' +
        'Antes de criar lançamentos, consulte list_accounts, list_credit_cards e list_categories (ou get_transaction_suggestions) para escolher os IDs corretos. ' +
        'Operações destrutivas exigem escopo mcp:delete e confirm=true.',
    }
  );

  // Helper que aplica princípio do menor privilégio (oculta tools fora do escopo)
  // e garante auditoria + validação de escopo em profundidade na execução.
  function defineScopedTool<TShape extends z.ZodRawShape>(
    name: string,
    requiredScope: McpScope,
    meta: {
      title: string;
      description: string;
      inputSchema?: TShape;
      annotations: ToolAnnotations;
    },
    handler: (
      args: z.infer<z.ZodObject<TShape>>
    ) => unknown | Promise<unknown>
  ): void {
    if (!hasScope(principal, requiredScope)) {
      return;
    }

    const execute = async (rawArgs: unknown): Promise<CallToolResult> => {
      const startedAt = Date.now();
      if (!hasScope(principal, requiredScope)) {
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'denied',
          summary: `Escopo insuficiente (requer ${requiredScope})`,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return errResult(
          `Permissão negada: esta ferramenta exige o escopo '${requiredScope}'.`
        );
      }

      try {
        const result = await handler((rawArgs ?? {}) as z.infer<z.ZodObject<TShape>>);
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'ok',
          summary: `Executado com sucesso (${requiredScope})`,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return okResult(result);
      } catch (err) {
        const safeMessage =
          err instanceof ToolUserError || err instanceof RecurringValidationError
            ? err.message
            : err instanceof z.ZodError
              ? err.issues[0]?.message || 'Parâmetros inválidos.'
              : 'Erro interno ao executar a operação solicitada.';
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'error',
          summary: safeMessage,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return errResult(safeMessage);
      }
    };

    if (meta.inputSchema) {
      const schemaShape: z.ZodRawShape = meta.inputSchema;
      server.registerTool(
        name,
        {
          title: meta.title,
          description: meta.description,
          inputSchema: schemaShape,
          annotations: meta.annotations,
        },
        async (args) => execute(args)
      );
    } else {
      server.registerTool(
        name,
        {
          title: meta.title,
          description: meta.description,
          annotations: meta.annotations,
        },
        async () => execute({})
      );
    }
  }

  // =========================================================================
  // 1. VISÃO GERAL & ANÁLISES (mcp:read)
  // =========================================================================

  defineScopedTool(
    'get_financial_overview',
    'mcp:read',
    {
      title: 'Resumo Financeiro (Dashboard)',
      description:
        'Retorna o painel completo do mês: Saldo Livre Agora (freeNow), contas vencendo (dueSoon), resumo de receitas/despesas/faturas, gastos por categoria, evolução dos últimos 6 meses, próximas faturas, orçamento AUVP (6 baldes) e reserva de emergência.',
      inputSchema: {
        month: yearMonthField
          .optional()
          .describe('Mês de referência no formato AAAA-MM (padrão: mês atual).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month || getCurrentYearMonth();
      const data = buildDashboardData(db, month);
      return {
        ...data,
        formattedHighlights: {
          freeNow: formatBRL(data.freeNow.freeNowCents),
          totalBalance: formatBRL(data.summary.totalBalanceCents),
          monthIncome: formatBRL(data.summary.monthIncomeCents),
          monthExpense: formatBRL(data.summary.monthExpenseCents),
          monthBalance: formatBRL(data.summary.monthBalanceCents),
          openInvoicesTotal: formatBRL(data.summary.openInvoicesTotalCents),
        },
      };
    }
  );

  defineScopedTool(
    'get_due_soon',
    'mcp:read',
    {
      title: 'Contas e Faturas a Vencer',
      description:
        'Lista contas pendentes e faturas de cartão vencidas ou próximas do vencimento.',
      inputSchema: {
        daysAhead: z
          .number()
          .int()
          .min(1)
          .max(90)
          .optional()
          .describe('Filtrar vencimentos até N dias à frente (padrão: todos os retornados pelo painel).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const dash = buildDashboardData(db, getCurrentYearMonth());
      const items = args.daysAhead
        ? dash.dueSoon.filter((item) => item.daysUntilDue <= args.daysAhead!)
        : dash.dueSoon;
      const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
      return {
        referenceDate: getTodayISO(),
        count: items.length,
        totalCents,
        totalFormatted: formatBRL(totalCents),
        items: items.map((item) => ({
          ...item,
          amountFormatted: formatBRL(item.amountCents),
        })),
      };
    }
  );

  defineScopedTool(
    'get_spending_analytics',
    'mcp:read',
    {
      title: 'Análise de Gastos por Período',
      description:
        'Analisa receitas, despesas, taxa de poupança, gastos por categoria, por balde AUVP, por meio de pagamento e top maiores despesas em um intervalo de meses (AAAA-MM).',
      inputSchema: {
        fromMonth: yearMonthField
          .optional()
          .describe('Mês inicial AAAA-MM (padrão: mês atual).'),
        toMonth: yearMonthField
          .optional()
          .describe('Mês final AAAA-MM (padrão: mesmo que fromMonth).'),
        includePending: z
          .boolean()
          .optional()
          .describe('Incluir lançamentos pendentes no cálculo (padrão: true).'),
        topLimit: z
          .number()
          .int()
          .min(1)
          .max(30)
          .optional()
          .describe('Quantidade de maiores despesas retornadas (padrão: 10).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      try {
        return computeSpendingAnalytics(db, args);
      } catch (err) {
        throw new ToolUserError(
          err instanceof Error ? err.message : 'Erro ao calcular análise.'
        );
      }
    }
  );

  defineScopedTool(
    'get_transaction_suggestions',
    'mcp:read',
    {
      title: 'Sugestões de Descrição e Categoria',
      description:
        'Retorna descrições frequentes do histórico do usuário com a última categoria utilizada. Útil para categorizar novos lançamentos automaticamente seguindo o padrão do usuário.',
      inputSchema: {
        type: z
          .enum(['income', 'expense'])
          .optional()
          .describe('Filtrar sugestões por receita ou despesa.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Limite de sugestões (padrão: 40).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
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

      return {
        suggestions: buildTransactionSuggestions(rows, {
          type: args.type,
          activeCategoryIds: activeCatIds,
          limit: args.limit ?? 40,
        }),
      };
    }
  );

  // =========================================================================
  // 2. CONTAS BANCÁRIAS & CARTEIRAS
  // =========================================================================

  defineScopedTool(
    'list_accounts',
    'mcp:read',
    {
      title: 'Listar Contas',
      description:
        'Lista contas bancárias, carteiras, poupanças e investimentos com saldo atual, saldo projetado e patrimônio total.',
      inputSchema: {
        includeArchived: z
          .boolean()
          .optional()
          .describe('Incluir contas arquivadas (padrão: false).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const items = listAccountsWithBalances(db, {
        includeArchived: args.includeArchived ?? false,
      });
      const totalBalanceCents = computeTotalBalanceCents(items);
      return {
        totalBalanceCents,
        totalBalanceFormatted: formatBRL(totalBalanceCents),
        accounts: items.map((a) => ({
          ...a,
          currentBalanceFormatted: formatBRL(a.currentBalanceCents),
          projectedBalanceFormatted: formatBRL(a.projectedBalanceCents),
        })),
      };
    }
  );

  defineScopedTool(
    'create_account',
    'mcp:write',
    {
      title: 'Criar Conta',
      description: 'Cria uma nova conta bancária, carteira, poupança ou conta de investimento.',
      inputSchema: {
        name: z.string().trim().min(1).max(80).describe('Nome da conta.'),
        type: z
          .enum(['checking', 'cash', 'savings', 'investment'])
          .describe('Tipo: checking (corrente), cash (dinheiro), savings (poupança), investment (investimentos).'),
        institution: z.string().trim().max(80).nullable().optional().describe('Banco ou corretora.'),
        initialBalanceCents: z
          .number()
          .int()
          .optional()
          .describe('Saldo inicial em centavos (padrão: 0).'),
        color: z.string().trim().min(4).max(20).optional().describe('Cor hex (padrão: #DDB15B).'),
        icon: iconNameSchema.optional().describe('Ícone permitido (padrão: wallet).'),
        includeInTotal: z.boolean().optional().describe('Somar no patrimônio total (padrão: true).'),
        includeInFreeBalance: z
          .boolean()
          .optional()
          .describe('Considerar no Saldo Livre Agora (padrão: true para checking/cash).'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createAccountSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const defaultFree =
        parsed.data.type === 'checking' || parsed.data.type === 'cash';

      db.insert(accounts)
        .values({
          id,
          userId: principal.user.id,
          name: parsed.data.name,
          type: parsed.data.type,
          institution: parsed.data.institution || null,
          initialBalanceCents: parsed.data.initialBalanceCents,
          color: parsed.data.color,
          icon: parsed.data.icon,
          includeInTotal: parsed.data.includeInTotal,
          includeInFreeBalance: parsed.data.includeInFreeBalance ?? defaultFree,
          archived: false,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const created = listAccountsWithBalances(db, { includeArchived: true }).find(
        (a) => a.id === id
      );
      return { account: created };
    }
  );

  defineScopedTool(
    'update_account',
    'mcp:write',
    {
      title: 'Atualizar Conta',
      description: 'Atualiza atributos de uma conta existente ou a arquiva/desarquiva.',
      inputSchema: {
        id: z.string().min(1).describe('ID da conta.'),
        name: z.string().trim().min(1).max(80).optional(),
        type: z.enum(['checking', 'cash', 'savings', 'investment']).optional(),
        institution: z.string().trim().max(80).nullable().optional(),
        initialBalanceCents: z.number().int().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        icon: iconNameSchema.optional(),
        includeInTotal: z.boolean().optional(),
        includeInFreeBalance: z.boolean().optional(),
        archived: z.boolean().optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db.select().from(accounts).where(eq(accounts.id, id)).get();
      if (!existing) throw new ToolUserError('Conta não encontrada.');

      const parsed = updateAccountSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }

      db.update(accounts)
        .set({ ...parsed.data, updatedAt: new Date().toISOString() })
        .where(eq(accounts.id, id))
        .run();

      const updated = listAccountsWithBalances(db, { includeArchived: true }).find(
        (a) => a.id === id
      );
      return { account: updated };
    }
  );

  defineScopedTool(
    'delete_account',
    'mcp:delete',
    {
      title: 'Excluir Conta',
      description:
        'Exclui fisicamente uma conta sem lançamentos vinculados. Se houver lançamentos, use update_account com archived=true.',
      inputSchema: {
        id: z.string().min(1).describe('ID da conta.'),
        confirm: z
          .literal(true)
          .describe('Confirmação explícita obrigatória (true) para exclusão.'),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(accounts).where(eq(accounts.id, args.id)).get();
      if (!existing) throw new ToolUserError('Conta não encontrada.');

      const linked = db
        .select({ total: count() })
        .from(transactions)
        .where(
          or(
            eq(transactions.accountId, args.id),
            eq(transactions.destinationAccountId, args.id)
          )
        )
        .get();

      if (linked && linked.total > 0) {
        throw new ToolUserError(
          `Esta conta possui ${linked.total} lançamento(s) vinculado(s). Arquive a conta usando update_account(archived: true) para preservar o histórico.`
        );
      }

      db.delete(accounts).where(eq(accounts.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // 3. CARTÕES DE CRÉDITO & FATURAS
  // =========================================================================

  defineScopedTool(
    'list_credit_cards',
    'mcp:read',
    {
      title: 'Listar Cartões de Crédito',
      description:
        'Lista cartões de crédito com limite usado/disponível, fatura fechada, fatura aberta e próxima fatura a pagar.',
      inputSchema: {
        month: yearMonthField.optional().describe('Mês de referência AAAA-MM.'),
        includeArchived: z.boolean().optional().describe('Incluir cartões arquivados (padrão: false).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month || getCurrentYearMonth();
      const cards = listCardsWithSummary(db, month, {
        includeArchived: args.includeArchived ?? false,
      });
      const totalOpenInvoicesCents = cards
        .filter((c) => !c.archived)
        .reduce((sum, c) => sum + c.currentInvoiceOpenCents, 0);
      return {
        month,
        totalOpenInvoicesCents,
        totalOpenInvoicesFormatted: formatBRL(totalOpenInvoicesCents),
        cards: cards.map((c) => ({
          ...c,
          limitFormatted: formatBRL(c.limitCents),
          availableLimitFormatted: formatBRL(c.availableLimitCents),
          currentInvoiceOpenFormatted: formatBRL(c.currentInvoiceOpenCents),
        })),
      };
    }
  );

  defineScopedTool(
    'list_invoices',
    'mcp:read',
    {
      title: 'Listar Faturas do Mês',
      description: 'Lista o resumo de faturas de todos os cartões para um mês (AAAA-MM).',
      inputSchema: {
        month: yearMonthField.optional().describe('Mês de referência AAAA-MM.'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month || getCurrentYearMonth();
      const invoices = listAllInvoicesForMonth(db, month);
      return {
        month,
        invoices: invoices.map((inv) => ({
          ...inv,
          totalFormatted: formatBRL(inv.totalCents),
          paidFormatted: formatBRL(inv.paidCents),
          openFormatted: formatBRL(inv.openCents),
        })),
      };
    }
  );

  defineScopedTool(
    'get_card_invoice',
    'mcp:read',
    {
      title: 'Detalhar Fatura de Cartão',
      description:
        'Retorna todos os lançamentos, estornos, pagamentos e saldo em aberto da fatura de um cartão específico em um mês.',
      inputSchema: {
        cardId: z.string().min(1).describe('ID do cartão de crédito.'),
        month: yearMonthField.optional().describe('Mês da fatura AAAA-MM (padrão: mês atual).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month || getCurrentYearMonth();
      const detail = getInvoiceDetail(db, args.cardId, month);
      if (!detail) throw new ToolUserError('Cartão não encontrado.');
      return detail;
    }
  );

  defineScopedTool(
    'create_credit_card',
    'mcp:write',
    {
      title: 'Criar Cartão de Crédito',
      description: 'Cadastra um novo cartão de crédito com limite e dias de fechamento/vencimento.',
      inputSchema: {
        name: z.string().trim().min(1).max(80),
        brand: z.enum(['visa', 'mastercard', 'elo', 'amex', 'other']).optional(),
        lastFour: z.string().regex(/^\d{4}$/).nullable().optional(),
        limitCents: z.number().int().positive().describe('Limite em centavos.'),
        closingDay: z.number().int().min(1).max(31).describe('Dia de fechamento da fatura.'),
        dueDay: z.number().int().min(1).max(31).describe('Dia de vencimento da fatura.'),
        defaultPaymentAccountId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createCreditCardSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      db.insert(creditCards)
        .values({
          id,
          userId: principal.user.id,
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
      return { card: created };
    }
  );

  defineScopedTool(
    'update_credit_card',
    'mcp:write',
    {
      title: 'Atualizar Cartão de Crédito',
      description: 'Atualiza limite, fechamento, vencimento, conta padrão ou arquiva um cartão.',
      inputSchema: {
        id: z.string().min(1),
        name: z.string().trim().min(1).max(80).optional(),
        brand: z.enum(['visa', 'mastercard', 'elo', 'amex', 'other']).optional(),
        lastFour: z.string().regex(/^\d{4}$/).nullable().optional(),
        limitCents: z.number().int().positive().optional(),
        closingDay: z.number().int().min(1).max(31).optional(),
        dueDay: z.number().int().min(1).max(31).optional(),
        defaultPaymentAccountId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
        archived: z.boolean().optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db.select().from(creditCards).where(eq(creditCards.id, id)).get();
      if (!existing) throw new ToolUserError('Cartão não encontrado.');

      const parsed = updateCreditCardSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
        .where(eq(creditCards.id, id))
        .run();

      const updated = listCardsWithSummary(db, getCurrentYearMonth(), {
        includeArchived: true,
      }).find((c) => c.id === id);
      return { card: updated };
    }
  );

  defineScopedTool(
    'pay_card_invoice',
    'mcp:write',
    {
      title: 'Pagar Fatura de Cartão',
      description:
        'Registra o pagamento (total ou parcial) da fatura de um cartão de crédito debitando de uma conta bancária.',
      inputSchema: {
        cardId: z.string().min(1).describe('ID do cartão.'),
        billingMonth: yearMonthField.describe('Mês da fatura (AAAA-MM).'),
        accountId: z.string().min(1).describe('ID da conta que pagou a fatura.'),
        amountCents: z.number().int().positive().describe('Valor pago em centavos.'),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data do pagamento (AAAA-MM-DD).'),
        notes: z.string().max(300).nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const { cardId, ...body } = args;
      const parsed = payInvoiceSchema.safeParse(body);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      try {
        const paymentTx = payCardInvoice(db, principal.user.id, cardId, parsed.data);
        return { transaction: paymentTx };
      } catch (err) {
        throw new ToolUserError(
          err instanceof Error ? err.message : 'Erro ao registrar pagamento da fatura.'
        );
      }
    }
  );

  defineScopedTool(
    'delete_credit_card',
    'mcp:delete',
    {
      title: 'Excluir Cartão de Crédito',
      description:
        'Exclui fisicamente um cartão sem lançamentos vinculados. Caso tenha compras, use update_credit_card(archived: true).',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true).describe('Confirmação explícita obrigatória (true).'),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(creditCards).where(eq(creditCards.id, args.id)).get();
      if (!existing) throw new ToolUserError('Cartão não encontrado.');

      const linked = db
        .select({ total: count() })
        .from(transactions)
        .where(eq(transactions.creditCardId, args.id))
        .get();

      if (linked && linked.total > 0) {
        throw new ToolUserError(
          `Este cartão possui ${linked.total} lançamento(s) vinculado(s). Arquive-o com update_credit_card(archived: true).`
        );
      }

      db.delete(creditCards).where(eq(creditCards.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // 4. TRANSAÇÕES & LANÇAMENTOS
  // =========================================================================

  defineScopedTool(
    'list_transactions',
    'mcp:read',
    {
      title: 'Listar Lançamentos',
      description:
        'Busca e filtra receitas, despesas, transferências, pagamentos de fatura e quitações de compromissos com totais e paginação.',
      inputSchema: {
        month: z
          .union([z.literal('all'), yearMonthField])
          .optional()
          .describe('Mês de competência AAAA-MM ou "all" para todos os meses (padrão: mês atual).'),
        type: z
          .enum(['income', 'expense', 'transfer', 'card_payment', 'debt_payment'])
          .optional(),
        status: z.enum(['paid', 'pending']).optional(),
        accountId: z.string().optional(),
        creditCardId: z.string().optional(),
        categoryId: z.string().optional(),
        search: z.string().max(120).optional().describe('Busca textual em descrição, categoria, conta ou cartão.'),
        onlyInstallments: z.boolean().optional(),
        limit: z.number().int().min(1).max(200).optional().describe('Limite por página (padrão: 50, máx: 200).'),
        offset: z.number().int().min(0).optional().describe('Deslocamento de paginação (padrão: 0).'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const month = args.month ?? getCurrentYearMonth();
      const conditions: SQL[] = [];

      if (month !== 'all') {
        conditions.push(eq(transactions.competenceMonth, month));
      }
      if (args.type) {
        conditions.push(eq(transactions.type, args.type));
      }
      if (args.status) {
        conditions.push(eq(transactions.status, args.status));
      }
      if (args.accountId) {
        conditions.push(eq(transactions.accountId, args.accountId));
      }
      if (args.creditCardId) {
        conditions.push(eq(transactions.creditCardId, args.creditCardId));
      }
      if (args.categoryId) {
        conditions.push(eq(transactions.categoryId, args.categoryId));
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
        (tx) => tx.type !== 'debt_payment' || tx.status === 'paid'
      );

      if (args.onlyInstallments) {
        enriched = enriched.filter((t) => Boolean(t.installmentGroupId));
      }
      if (args.search?.trim()) {
        const needle = args.search.trim().toLowerCase();
        enriched = enriched.filter(
          (t) =>
            t.description.toLowerCase().includes(needle) ||
            (t.categoryName && t.categoryName.toLowerCase().includes(needle)) ||
            (t.accountName && t.accountName.toLowerCase().includes(needle)) ||
            (t.creditCardName && t.creditCardName.toLowerCase().includes(needle))
        );
      }

      let totalIncomeCents = 0;
      let totalExpenseCents = 0;
      for (const tx of enriched) {
        if (tx.type === 'income') totalIncomeCents += tx.amountCents;
        else if (tx.type === 'expense') totalExpenseCents += tx.amountCents;
      }

      const totalCount = enriched.length;
      const offset = args.offset ?? 0;
      const limit = args.limit ?? 50;
      const page = enriched.slice(offset, offset + limit).map((tx) => ({
        ...tx,
        amountFormatted: formatBRL(tx.amountCents),
      }));

      return {
        month,
        totalCount,
        returnedCount: page.length,
        offset,
        limit,
        hasMore: offset + page.length < totalCount,
        totals: {
          incomeCents: totalIncomeCents,
          incomeFormatted: formatBRL(totalIncomeCents),
          expenseCents: totalExpenseCents,
          expenseFormatted: formatBRL(totalExpenseCents),
          balanceCents: totalIncomeCents - totalExpenseCents,
          balanceFormatted: formatBRL(totalIncomeCents - totalExpenseCents),
        },
        transactions: page,
      };
    }
  );

  defineScopedTool(
    'get_transaction',
    'mcp:read',
    {
      title: 'Consultar Lançamento por ID',
      description: 'Obtém todos os detalhes de um lançamento específico.',
      inputSchema: {
        id: z.string().min(1).describe('ID do lançamento.'),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const row = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, args.id))
        .get();
      if (!row) throw new ToolUserError('Lançamento não encontrado.');
      const enriched = enrichTransactions(db, [row])[0];
      return {
        transaction: {
          ...enriched,
          amountFormatted: formatBRL(enriched.amountCents),
        },
      };
    }
  );

  defineScopedTool(
    'create_transaction',
    'mcp:write',
    {
      title: 'Criar Lançamento',
      description:
        'Cria uma receita, despesa (à vista ou parcelada até 120x em conta ou cartão de crédito) ou transferência entre contas. Valores em CENTAVOS.',
      inputSchema: {
        type: z.enum(['income', 'expense', 'transfer']),
        description: z.string().trim().min(1).max(140),
        amountCents: z.number().int().positive().describe('Valor em centavos (ex: 5000 = R$ 50,00).'),
        amountMode: z
          .enum(['total', 'per_installment'])
          .optional()
          .describe('Quando parcelado: "total" divide o valor entre parcelas; "per_installment" usa o valor em cada parcela (padrão: total).'),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data AAAA-MM-DD.'),
        status: z.enum(['paid', 'pending']).optional().describe('Padrão: paid.'),
        accountId: z.string().nullable().optional().describe('ID da conta (obrigatório se não for cartão).'),
        destinationAccountId: z.string().nullable().optional().describe('ID da conta destino (obrigatório em transfer).'),
        creditCardId: z.string().nullable().optional().describe('ID do cartão de crédito.'),
        categoryId: z.string().nullable().optional().describe('ID da categoria.'),
        installments: z.number().int().min(1).max(120).optional().describe('Número de parcelas (padrão: 1).'),
        billingMonthOverride: yearMonthField.nullable().optional().describe('Forçar mês de fatura AAAA-MM.'),
        notes: z.string().max(500).nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const schema = createTransactionSchema.extend({
        amountMode: z.enum(['total', 'per_installment']).default('total'),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }

      const data = parsed.data;
      const now = new Date().toISOString();

      if (data.type === 'transfer') {
        if (!data.accountId || !data.destinationAccountId) {
          throw new ToolUserError('Selecione accountId (origem) e destinationAccountId (destino).');
        }
        if (data.accountId === data.destinationAccountId) {
          throw new ToolUserError('A conta de origem e destino devem ser diferentes.');
        }
        const srcAcc = db.select().from(accounts).where(eq(accounts.id, data.accountId)).get();
        const dstAcc = db.select().from(accounts).where(eq(accounts.id, data.destinationAccountId)).get();
        if (!srcAcc || !dstAcc) {
          throw new ToolUserError('Conta de origem ou destino não encontrada.');
        }

        const id = crypto.randomUUID();
        db.insert(transactions)
          .values({
            id,
            userId: principal.user.id,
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

        const created = db.select().from(transactions).where(eq(transactions.id, id)).all();
        return { transactions: enrichTransactions(db, created) };
      }

      let card: typeof creditCards.$inferSelect | null = null;
      if (data.creditCardId) {
        const found = db
          .select()
          .from(creditCards)
          .where(eq(creditCards.id, data.creditCardId))
          .get();
        if (!found) throw new ToolUserError('Cartão de crédito não encontrado.');
        card = found;
      } else if (!data.accountId) {
        throw new ToolUserError('Informe accountId ou creditCardId.');
      } else {
        const acc = db.select().from(accounts).where(eq(accounts.id, data.accountId)).get();
        if (!acc) throw new ToolUserError('Conta bancária não encontrada.');
      }

      if (data.categoryId) {
        const cat = db.select().from(categories).where(eq(categories.id, data.categoryId)).get();
        if (!cat) throw new ToolUserError('Categoria não encontrada.');
      }

      const builtRows = buildInstallmentTransactions({
        userId: principal.user.id,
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
        .map((r) => db.select().from(transactions).where(eq(transactions.id, r.id)).get())
        .filter((r): r is typeof transactions.$inferSelect => Boolean(r));

      return {
        createdCount: createdRows.length,
        transactions: enrichTransactions(db, createdRows),
      };
    }
  );

  defineScopedTool(
    'update_transaction',
    'mcp:write',
    {
      title: 'Atualizar Lançamento',
      description:
        'Edita descrição, valor, data, status, conta, cartão, categoria, mês de fatura ou observações de um lançamento.',
      inputSchema: {
        id: z.string().min(1),
        description: z.string().trim().min(1).max(140).optional(),
        amountCents: z.number().int().positive().optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        status: z.enum(['paid', 'pending']).optional(),
        accountId: z.string().nullable().optional(),
        destinationAccountId: z.string().nullable().optional(),
        creditCardId: z.string().nullable().optional(),
        categoryId: z.string().nullable().optional(),
        billingMonth: yearMonthField.nullable().optional(),
        notes: z.string().max(500).nullable().optional(),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const { id, ...patch } = args;
      const existing = db.select().from(transactions).where(eq(transactions.id, id)).get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (existing.type === 'debt_payment' || isObligationMovement(db, existing.id)) {
        throw new ToolUserError(
          'Este lançamento está vinculado a um compromisso/dívida e deve ser gerenciado pelas ferramentas de obrigações.'
        );
      }

      const parsed = updateTransactionSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
        throw new ToolUserError(
          err instanceof Error ? err.message : 'Dados inválidos para edição.'
        );
      }

      const nextStatus = parsed.data.status ?? existing.status;

      db.update(transactions)
        .set({
          description: parsed.data.description ?? existing.description,
          amountCents: parsed.data.amountCents ?? existing.amountCents,
          date: resolved.nextDate,
          competenceMonth: resolved.nextCompetenceMonth,
          billingMonth: resolved.nextBillingMonth,
          status: nextStatus,
          paidAt: nextStatus === 'paid' ? existing.paidAt || resolved.nextDate : null,
          accountId: resolved.nextAccountId,
          destinationAccountId:
            parsed.data.destinationAccountId !== undefined
              ? parsed.data.destinationAccountId
              : existing.destinationAccountId,
          creditCardId: resolved.nextCardId,
          categoryId:
            parsed.data.categoryId !== undefined
              ? parsed.data.categoryId
              : existing.categoryId,
          notes:
            parsed.data.notes !== undefined ? parsed.data.notes : existing.notes,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(transactions.id, id))
        .run();

      const updated = db.select().from(transactions).where(eq(transactions.id, id)).all();
      return { transaction: enrichTransactions(db, updated)[0] };
    }
  );

  defineScopedTool(
    'set_transaction_status',
    'mcp:write',
    {
      title: 'Marcar Lançamento como Pago/Pendente',
      description: 'Altera o status de pagamento (paid ou pending) de um lançamento.',
      inputSchema: {
        id: z.string().min(1),
        status: z.enum(['paid', 'pending']),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(transactions).where(eq(transactions.id, args.id)).get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (existing.type === 'debt_payment' || isObligationMovement(db, existing.id)) {
        throw new ToolUserError(
          'Este pagamento está vinculado a um compromisso e deve ser gerenciado nas ferramentas de obrigações.'
        );
      }

      db.update(transactions)
        .set({
          status: args.status,
          paidAt: args.status === 'paid' ? getTodayISO() : null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(transactions.id, args.id))
        .run();

      const updated = db.select().from(transactions).where(eq(transactions.id, args.id)).all();
      return { transaction: enrichTransactions(db, updated)[0] };
    }
  );

  defineScopedTool(
    'delete_transaction',
    'mcp:delete',
    {
      title: 'Excluir Lançamento',
      description:
        'Exclui um lançamento único (criando tombstone se for recorrente) ou todo o grupo de parcelas (scope="group"). Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        scope: z.enum(['single', 'group']).optional().describe('Padrão: single.'),
        confirm: z.literal(true).describe('Confirmação explícita obrigatória (true).'),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(transactions).where(eq(transactions.id, args.id)).get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (existing.type === 'debt_payment' || isObligationMovement(db, existing.id)) {
        throw new ToolUserError(
          'Este pagamento está vinculado a um compromisso. Use reverse_obligation_payment.'
        );
      }

      if (args.scope === 'group' && existing.installmentGroupId) {
        const res = db
          .delete(transactions)
          .where(eq(transactions.installmentGroupId, existing.installmentGroupId))
          .run();
        return { ok: true, scope: 'group', deletedCount: res.changes };
      }

      db.transaction((tx) => {
        if (existing.recurringRuleId && existing.recurrencePeriod) {
          recordRecurringSkip(tx as unknown as AppDatabase, {
            recurringRuleId: existing.recurringRuleId,
            recurrencePeriod: existing.recurrencePeriod,
            competenceMonth: existing.competenceMonth,
          });
        }
        tx.delete(transactions).where(eq(transactions.id, args.id)).run();
      });

      return { ok: true, scope: 'single', deletedId: args.id };
    }
  );

  // =========================================================================
  // 5. CATEGORIAS
  // =========================================================================

  defineScopedTool(
    'list_categories',
    'mcp:read',
    {
      title: 'Listar Categorias',
      description: 'Lista categorias e subcategorias de receitas e despesas com seus baldes AUVP.',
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
      description: 'Cria uma categoria ou subcategoria (1 nível) com mapeamento opcional de balde AUVP.',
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      if (parsed.data.parentId) {
        const parent = db
          .select()
          .from(categories)
          .where(eq(categories.id, parsed.data.parentId))
          .get();
        if (!parent) throw new ToolUserError('Categoria pai não encontrada.');
        if (parent.parentId) {
          throw new ToolUserError('Subcategorias suportam apenas 1 nível de hierarquia.');
        }
        if (parent.type !== parsed.data.type) {
          throw new ToolUserError('A subcategoria deve ter o mesmo tipo da categoria pai.');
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
            parsed.data.type === 'expense' ? (parsed.data.auvpBucket ?? null) : null,
          isSystem: false,
          archived: false,
          createdAt: new Date().toISOString(),
        })
        .run();

      const created = db.select().from(categories).where(eq(categories.id, id)).get();
      return { category: created };
    }
  );

  defineScopedTool(
    'update_category',
    'mcp:write',
    {
      title: 'Atualizar Categoria',
      description: 'Atualiza nome, cor, ícone, balde AUVP ou status de arquivamento de uma categoria.',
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
      const existing = db.select().from(categories).where(eq(categories.id, id)).get();
      if (!existing) throw new ToolUserError('Categoria não encontrada.');

      const parsed = updateCategorySchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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

      const updated = db.select().from(categories).where(eq(categories.id, id)).get();
      return { category: updated };
    }
  );

  defineScopedTool(
    'delete_category',
    'mcp:delete',
    {
      title: 'Excluir Categoria',
      description: 'Remove uma categoria (lançamentos existentes ficarão sem categoria). Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(categories).where(eq(categories.id, args.id)).get();
      if (!existing) throw new ToolUserError('Categoria não encontrada.');
      db.delete(categories).where(eq(categories.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // 6. ORÇAMENTOS, AUVP (6 BALDES) & RESERVA DE EMERGÊNCIA
  // =========================================================================

  defineScopedTool(
    'get_budgets',
    'mcp:read',
    {
      title: 'Consultar Orçamentos do Mês',
      description: 'Lista os limites mensais por categoria e o progresso de gastos no mês.',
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
      description: 'Cria ou atualiza o limite mensal (em centavos) para uma categoria.',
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
      description: 'Copia os limites de orçamento de um mês de origem para um mês de destino (sem sobrescrever existentes).',
      inputSchema: {
        fromMonth: yearMonthField,
        toMonth: yearMonthField,
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const parsed = copyBudgetsSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
      description: 'Remove um limite de orçamento de categoria. Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(budgets).where(eq(budgets.id, args.id)).get();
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
      description: 'Atualiza os percentuais dos 6 baldes AUVP (a soma deve ser exatamente 100%) e/ou renda-base manual.',
      inputSchema: {
        monthlyIncomeOverrideCents: z.number().int().positive().nullable().optional(),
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
      description: 'Atualiza a meta de meses, base de custo e contas/metas que compõem a reserva de emergência.',
      inputSchema: {
        targetMonths: z.number().int().min(1).max(36),
        costBasis: z.enum(['all', 'fixed_costs']),
        lookbackMonths: z.number().int().min(1).max(12),
        manualMonthlyCostCents: z.number().int().positive().nullable().optional(),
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      saveEmergencyFundConfig(db, parsed.data);
      return buildEmergencyFundStatus(db, month || getCurrentYearMonth());
    }
  );

  // =========================================================================
  // 7. METAS / CAIXINHAS
  // =========================================================================

  defineScopedTool(
    'list_goals',
    'mcp:read',
    {
      title: 'Listar Metas e Caixinhas',
      description: 'Lista todas as metas financeiras com valor acumulado, restante e percentual concluído.',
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
      description: 'Consulta o histórico de aportes e resgates de uma meta específica.',
      inputSchema: {
        goalId: z.string().min(1),
      },
      annotations: READ_ANNOTATIONS,
    },
    (args) => {
      const goal = db.select().from(goals).where(eq(goals.id, args.goalId)).get();
      if (!goal) throw new ToolUserError('Meta não encontrada.');

      const rows = db
        .select()
        .from(goalContributions)
        .where(eq(goalContributions.goalId, args.goalId))
        .orderBy(desc(goalContributions.date), desc(goalContributions.createdAt))
        .all();
      const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));
      return {
        goalId: args.goalId,
        goalName: goal.name,
        contributions: rows.map((r) => ({
          ...r,
          amountFormatted: formatBRL(r.amountCents),
          accountName: r.accountId ? (accMap.get(r.accountId)?.name ?? null) : null,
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
      description: 'Atualiza atributos ou status (active, completed, archived) de uma meta.',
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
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

      const updatedGoal = buildGoalsWithProgressList(db).find((g) => g.id === goal.id);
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
      description: 'Remove uma meta e seu histórico de aportes. Requer confirm=true.',
      inputSchema: {
        id: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db.select().from(goals).where(eq(goals.id, args.id)).get();
      if (!existing) throw new ToolUserError('Meta não encontrada.');
      db.delete(goals).where(eq(goals.id, args.id)).run();
      return { ok: true, deletedId: args.id };
    }
  );

  // =========================================================================
  // 8. RECORRÊNCIAS
  // =========================================================================

  defineScopedTool(
    'list_recurring_rules',
    'mcp:read',
    {
      title: 'Listar Regras Recorrentes',
      description: 'Lista todas as receitas e despesas recorrentes (semanais, mensais e anuais).',
      annotations: READ_ANNOTATIONS,
    },
    () => {
      const rules = db
        .select()
        .from(recurringRules)
        .orderBy(desc(recurringRules.createdAt))
        .all();
      const accMap = new Map(db.select().from(accounts).all().map((a) => [a.id, a]));
      const cardMap = new Map(db.select().from(creditCards).all().map((c) => [c.id, c]));
      const catMap = new Map(db.select().from(categories).all().map((c) => [c.id, c]));

      return {
        rules: rules.map((r) => ({
          ...r,
          amountFormatted: formatBRL(r.amountCents),
          accountName: r.accountId ? (accMap.get(r.accountId)?.name ?? null) : null,
          creditCardName: r.creditCardId ? (cardMap.get(r.creditCardId)?.name ?? null) : null,
          categoryName: r.categoryId ? (catMap.get(r.categoryId)?.name ?? null) : null,
        })),
      };
    }
  );

  defineScopedTool(
    'create_recurring_rule',
    'mcp:write',
    {
      title: 'Criar Regra Recorrente',
      description: 'Cria uma receita ou despesa recorrente e materializa o ciclo atual se ativa.',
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
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }
      const d = parsed.data;
      if (!d.accountId && !d.creditCardId) {
        throw new ToolUserError('Selecione uma conta (accountId) ou cartão (creditCardId).');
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
      const existing = db.select().from(recurringRules).where(eq(recurringRules.id, id)).get();
      if (!existing) throw new ToolUserError('Recorrência não encontrada.');

      const parsed = updateRecurringRuleSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(parsed.error.issues[0]?.message || 'Dados inválidos.');
      }

      db.update(recurringRules)
        .set({ ...parsed.data, updatedAt: new Date().toISOString() })
        .where(eq(recurringRules.id, id))
        .run();

      const updated = db.select().from(recurringRules).where(eq(recurringRules.id, id)).get();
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
        month: yearMonthField.optional().describe('Mês AAAA-MM (padrão: mês atual).'),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const targetMonth = args.month || getCurrentYearMonth();
      const result = materializeRecurringForMonth(db, principal.user.id, targetMonth);
      return { month: targetMonth, ...result };
    }
  );

  defineScopedTool(
    'delete_recurring_rule',
    'mcp:delete',
    {
      title: 'Excluir Regra Recorrente',
      description: 'Remove uma regra recorrente (lançamentos já materializados são mantidos). Requer confirm=true.',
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

  // =========================================================================
  // 9. DÍVIDAS & COMPROMISSOS (OBLIGATIONS)
  // =========================================================================

  defineScopedTool(
    'list_obligations',
    'mcp:read',
    {
      title: 'Listar Dívidas e Compromissos',
      description:
        'Lista os compromissos/dívidas parceladas do usuário autenticado, incluindo parcelas, saldo em aberto e pagamentos.',
      annotations: READ_ANNOTATIONS,
    },
    () => {
      const items = listObligationViewsForUser(db, principal.user.id);
      const totalOpenCents = items.reduce((sum, o) => sum + o.openCents, 0);
      return {
        count: items.length,
        totalOpenCents,
        totalOpenFormatted: formatBRL(totalOpenCents),
        obligations: items.map((o) => ({
          ...o,
          openFormatted: formatBRL(o.openCents),
        })),
      };
    }
  );

  defineScopedTool(
    'create_obligation',
    'mcp:write',
    {
      title: 'Criar Dívida ou Compromisso',
      description:
        'Registra um compromisso/dívida parcelada (ex: empréstimo, carnê, compra parcelada fora do cartão) com suporte a parcelas históricas já pagas.',
      inputSchema: {
        id: z.string().uuid().optional().describe('UUID opcional para idempotência.'),
        description: z.string().trim().min(1).max(140),
        creditor: z.string().trim().min(1).max(100),
        source: z.string().trim().min(1).max(100),
        purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        totalCents: z.number().int().positive(),
        count: z.number().int().min(1).max(120),
        historicalCount: z.number().int().min(0).max(120).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const candidate = {
        ...args,
        id: args.id ?? crypto.randomUUID(),
        historicalCount: args.historicalCount ?? 0,
      };
      const parsed = obligationSchema.safeParse(candidate);
      if (!parsed.success || parsed.data.purchaseDate > getTodayISO()) {
        throw new ToolUserError(
          parsed.success
            ? 'A data da compra não pode ser futura.'
            : parsed.error.issues[0]?.message || 'Confira os dados do compromisso.'
        );
      }

      const { id, description, creditor, source, purchaseDate } = parsed.data;
      const schedule = buildObligationSchedule(parsed.data);
      const result = db.transaction(
        (tx) => {
          if (tx.select().from(obligations).where(eq(obligations.id, id)).get()) {
            return null;
          }
          const row = {
            id,
            userId: principal.user.id,
            description,
            creditor,
            source,
            purchaseDate,
            createdAt: new Date().toISOString(),
          };
          tx.insert(obligations).values(row).run();
          tx.insert(obligationInstallments)
            .values(schedule.map((entry) => ({ ...entry, obligationId: id })))
            .run();
          return buildObligationView(tx as unknown as AppDatabase, row);
        },
        { behavior: 'immediate' }
      );

      if (!result) {
        throw new ToolUserError('Compromisso com este ID já foi registrado.');
      }
      return { obligation: result };
    }
  );

  defineScopedTool(
    'pay_obligation',
    'mcp:write',
    {
      title: 'Quitar Parcelas de Compromisso',
      description:
        'Registra pagamento de uma ou mais parcelas de um compromisso via nova saída em conta (kind="new"), conciliação com saída existente (kind="existing") ou quitação histórica (kind="historical").',
      inputSchema: {
        obligationId: z.string().min(1),
        requestKey: z.string().uuid().optional().describe('Chave UUID de idempotência.'),
        paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        source: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('new'), accountId: z.string().min(1) }),
          z.object({ kind: z.literal('existing'), transactionId: z.string().min(1) }),
          z.object({ kind: z.literal('historical') }),
        ]),
        allocations: z
          .array(
            z.object({
              number: z.number().int().positive(),
              amountCents: z.number().int().positive(),
            })
          )
          .min(1)
          .max(120),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = obligationPaymentSchema.safeParse({
        requestKey: args.requestKey ?? crypto.randomUUID(),
        paidDate: args.paidDate,
        source: args.source,
        allocations: args.allocations,
      });
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Confira os dados do pagamento.'
        );
      }

      const input = parsed.data;
      const payload = JSON.stringify(input);

      const updated = db.transaction(
        (tx) => {
          const txDb = tx as unknown as AppDatabase;
          const row = tx
            .select()
            .from(obligations)
            .where(
              and(
                eq(obligations.id, args.obligationId),
                eq(obligations.userId, principal.user.id)
              )
            )
            .get();
          if (!row) throw new ToolUserError('Compromisso não encontrado.');

          const previous = tx
            .select()
            .from(obligationPayments)
            .where(
              and(
                eq(obligationPayments.obligationId, row.id),
                eq(obligationPayments.requestKey, input.requestKey)
              )
            )
            .get();
          if (previous) {
            if (previous.requestPayload !== payload) {
              throw new ToolUserError('requestKey já usada com outros dados.');
            }
            return buildObligationView(txDb, row);
          }

          if (input.paidDate < row.purchaseDate || input.paidDate > getTodayISO()) {
            throw new ToolUserError(
              'A data de pagamento deve estar entre a compra e hoje.'
            );
          }

          const current = buildObligationView(txDb, row);
          for (const item of input.allocations) {
            const inst = current.installments.find((e) => e.number === item.number);
            if (!inst || item.amountCents > inst.openCents) {
              throw new ToolUserError(
                `O valor excede o saldo em aberto da parcela ${item.number}.`
              );
            }
          }

          const amountCents = input.allocations.reduce(
            (sum, item) => sum + item.amountCents,
            0
          );
          const now = new Date().toISOString();
          let transactionId: string | null = null;

          if (input.source.kind === 'existing') {
            transactionId = input.source.transactionId;
            const movement = tx
              .select()
              .from(transactions)
              .where(eq(transactions.id, transactionId))
              .get();
            if (
              !movement ||
              movement.userId !== principal.user.id ||
              movement.type !== 'expense' ||
              movement.status !== 'paid' ||
              !movement.accountId ||
              movement.creditCardId ||
              movement.amountCents !== amountCents ||
              (movement.paidAt ?? movement.date) !== input.paidDate ||
              isObligationMovement(txDb, transactionId)
            ) {
              throw new ToolUserError(
                'Selecione uma saída paga, sem vínculo anterior, com a mesma data e valor.'
              );
            }
          } else if (input.source.kind === 'new') {
            const account = tx
              .select()
              .from(accounts)
              .where(eq(accounts.id, input.source.accountId))
              .get();
            if (!account || account.archived) {
              throw new ToolUserError('Selecione uma conta ativa.');
            }
            transactionId = crypto.randomUUID();
            tx.insert(transactions)
              .values({
                id: transactionId,
                userId: principal.user.id,
                type: 'debt_payment',
                description: `Pagamento · ${row.description}`,
                amountCents,
                date: input.paidDate,
                paidAt: input.paidDate,
                status: 'paid',
                competenceMonth: input.paidDate.slice(0, 7),
                accountId: account.id,
                createdAt: now,
                updatedAt: now,
              })
              .run();
          }

          const paymentId = crypto.randomUUID();
          tx.insert(obligationPayments)
            .values({
              id: paymentId,
              obligationId: row.id,
              requestKey: input.requestKey,
              requestPayload: payload,
              paidDate: input.paidDate,
              amountCents,
              transactionId,
              origin: input.source.kind,
            })
            .run();
          tx.insert(obligationAllocations)
            .values(
              input.allocations.map((item) => ({
                paymentId,
                installmentNumber: item.number,
                amountCents: item.amountCents,
              }))
            )
            .run();

          return buildObligationView(txDb, row);
        },
        { behavior: 'immediate' }
      );

      return { obligation: updated };
    }
  );

  defineScopedTool(
    'reverse_obligation_payment',
    'mcp:delete',
    {
      title: 'Estornar Pagamento de Compromisso',
      description:
        'Estorna um pagamento de compromisso e reabre o saldo das parcelas correspondentes. Requer confirm=true.',
      inputSchema: {
        obligationId: z.string().min(1),
        paymentId: z.string().min(1),
        confirm: z.literal(true),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const result = db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(obligations)
            .where(
              and(
                eq(obligations.id, args.obligationId),
                eq(obligations.userId, principal.user.id)
              )
            )
            .get();
          if (!row) return null;

          const payment = tx
            .select()
            .from(obligationPayments)
            .where(
              and(
                eq(obligationPayments.id, args.paymentId),
                eq(obligationPayments.obligationId, row.id)
              )
            )
            .get();
          if (!payment) return null;

          if (!payment.reversedAt) {
            const now = new Date().toISOString();
            tx.update(obligationPayments)
              .set({ reversedAt: now })
              .where(eq(obligationPayments.id, payment.id))
              .run();
            if (payment.origin === 'new' && payment.transactionId) {
              tx.update(transactions)
                .set({ status: 'pending', paidAt: null, updatedAt: now })
                .where(eq(transactions.id, payment.transactionId))
                .run();
            }
          }

          return buildObligationView(tx as unknown as AppDatabase, row);
        },
        { behavior: 'immediate' }
      );

      if (!result) throw new ToolUserError('Pagamento ou compromisso não encontrado.');
      return { obligation: result };
    }
  );

  // =========================================================================
  // RESOURCES (mcp:read)
  // =========================================================================

  function registerReadResource(
    name: string,
    uri: string,
    description: string,
    loader: () => unknown
  ): void {
    if (!hasScope(principal, 'mcp:read')) return;
    server.registerResource(
      name,
      uri,
      {
        title: name,
        description,
        mimeType: 'application/json',
      },
      async () => {
        const startedAt = Date.now();
        const data = loader();
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'resources/read',
          toolName: uri,
          status: 'ok',
          summary: `Leitura de recurso ${uri}`,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(data, null, 2),
            },
          ],
        };
      }
    );
  }

  registerReadResource(
    'overview_current',
    'aurum://overview/current',
    'Snapshot JSON do painel financeiro do mês atual (Saldo Livre Agora, resumo mensal, AUVP, reserva de emergência e vencimentos).',
    () => buildDashboardData(db, getCurrentYearMonth())
  );

  registerReadResource(
    'accounts_list',
    'aurum://accounts',
    'Lista de contas ativas e seus saldos atualizados.',
    () => {
      const items = listAccountsWithBalances(db, { includeArchived: false });
      return {
        totalBalanceCents: computeTotalBalanceCents(items),
        accounts: items,
      };
    }
  );

  registerReadResource(
    'credit_cards_list',
    'aurum://cards',
    'Lista de cartões de crédito ativos com limites e faturas do ciclo atual.',
    () => listCardsWithSummary(db, getCurrentYearMonth(), { includeArchived: false })
  );

  registerReadResource(
    'categories_catalog',
    'aurum://categories',
    'Catálogo de categorias ativas e seus baldes AUVP.',
    () =>
      db
        .select()
        .from(categories)
        .where(eq(categories.archived, false))
        .orderBy(asc(categories.name))
        .all()
  );

  registerReadResource(
    'goals_and_reserve',
    'aurum://goals',
    'Metas/caixinhas e termômetro da reserva de emergência.',
    () => ({
      goals: buildGoalsWithProgressList(db),
      emergencyFund: buildEmergencyFundStatus(db, getCurrentYearMonth()),
    })
  );

  registerReadResource(
    'obligations_open',
    'aurum://obligations',
    'Compromissos e dívidas parceladas do usuário autenticado.',
    () => listObligationViewsForUser(db, principal.user.id)
  );

  // =========================================================================
  // PROMPTS ESPECIALISTAS
  // =========================================================================

  server.registerPrompt(
    'monthly_financial_review',
    {
      title: 'Revisão Financeira Mensal',
      description:
        'Executa uma análise financeira completa do mês com foco em Saldo Livre Agora, baldes AUVP, faturas e recomendações práticas.',
      argsSchema: {
        month: z
          .string()
          .regex(STRICT_YEAR_MONTH_RE)
          .optional()
          .describe('Mês AAAA-MM (opcional, padrão mês atual).'),
      },
    },
    ({ month }) => {
      const target = month || getCurrentYearMonth();
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Faça uma revisão financeira completa do mês ${target} no Aurum Finanças. ` +
                `Chame get_financial_overview(month="${target}"), get_spending_analytics(fromMonth="${target}", toMonth="${target}") e list_obligations(). ` +
                `Apresente em português (valores em R$): ` +
                `1) Saúde imediata (Saldo Livre Agora vs faturas/contas vencendo); ` +
                `2) Balanço mensal e taxa de poupança; ` +
                `3) Desempenho nos 6 baldes AUVP e alertas de orçamento estourado; ` +
                `4) Reserva de emergência e compromissos em aberto; ` +
                `5) 3 ações objetivas para otimizar o mês.`,
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'smart_expense_capture',
    {
      title: 'Lançamento Inteligente de Despesa',
      description:
        'Fluxo seguro para registrar uma despesa ou compra parcelada identificando automaticamente a melhor categoria, conta ou cartão.',
      argsSchema: {
        description: z.string().min(1).describe('Descrição da compra ou despesa.'),
        amountBrl: z.string().optional().describe('Valor em reais (ex: 129,90).'),
        date: z.string().optional().describe('Data aproximada ou AAAA-MM-DD.'),
      },
    },
    ({ description, amountBrl, date }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              `Quero registrar o seguinte lançamento no Aurum Finanças: "${description}"` +
              (amountBrl ? `, valor R$ ${amountBrl}` : '') +
              (date ? `, data ${date}` : '') +
              `. Primeiro consulte list_accounts, list_credit_cards, list_categories(type="expense") e get_transaction_suggestions(type="expense"). ` +
              `Sugira a conta/cartão e categoria mais prováveis, confirme qualquer detalhe ambíguo (parcelas, cartão vs conta) e converta o valor corretamente para centavos inteiros antes de chamar create_transaction.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'invoice_audit',
    {
      title: 'Auditoria de Faturas de Cartão',
      description: 'Audita todas as faturas de cartão do mês, vencimentos e impacto no fluxo de caixa.',
      argsSchema: {
        month: z.string().regex(STRICT_YEAR_MONTH_RE).optional(),
      },
    },
    ({ month }) => {
      const target = month || getCurrentYearMonth();
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `Audite todas as faturas de cartão de crédito do mês ${target}. ` +
                `Use list_credit_cards(month="${target}"), list_invoices(month="${target}") e get_card_invoice para cada cartão com saldo. ` +
                `Verifique datas de fechamento/vencimento, compras parceladas recorrentes, possíveis duplicidades e se o Saldo Livre Agora cobre as faturas abertas.`,
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'debt_and_goals_plan',
    {
      title: 'Plano de Quitação de Compromissos e Metas',
      description:
        'Compara dívidas/compromissos em aberto com reserva de emergência e metas para propor priorização financeira.',
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              `Analise minhas dívidas/compromissos, metas e reserva de emergência no Aurum Finanças chamando list_obligations, list_goals, get_emergency_fund e get_financial_overview. ` +
              `Proponha um plano prático equilibrando quitação de compromissos, proteção da reserva de emergência e avanço nas caixinhas.`,
          },
        },
      ],
    })
  );

  return server;
}
