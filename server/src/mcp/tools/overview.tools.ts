import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  formatBRL,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters.js';
import { categories, transactions } from '../../db/schema.js';
import { buildTransactionSuggestions } from '../../routes/transactions.routes.js';
import { buildDashboardData } from '../../services/dashboard.service.js';
import { computeSpendingAnalytics } from '../domain.js';
import {
  READ_ANNOTATIONS,
  ToolUserError,
  yearMonthField,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerOverviewTools(ctx: McpToolRegistrationContext): void {
  const { db, defineScopedTool } = ctx;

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
          .describe(
            'Filtrar vencimentos até N dias à frente (padrão: todos os retornados pelo painel).'
          ),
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
}
