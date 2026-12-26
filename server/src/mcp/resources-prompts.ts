import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getCurrentYearMonth } from '@shared/formatters.js';
import { categories } from '../db/schema.js';
import { buildEmergencyFundStatus } from '../services/auvp.service.js';
import {
  computeTotalBalanceCents,
  listAccountsWithBalances,
} from '../services/balance.service.js';
import { listCardsWithSummary } from '../services/card.service.js';
import { buildDashboardData } from '../services/dashboard.service.js';
import { STRICT_YEAR_MONTH_RE } from '../services/recurring.service.js';
import {
  buildGoalsWithProgressList,
  listObligationViewsForUser,
} from './domain.js';
import { hasScope, recordMcpAudit } from './security.js';
import type { McpToolRegistrationContext } from './tools/shared.js';

export function registerMcpResourcesAndPrompts(
  ctx: McpToolRegistrationContext
): void {
  const { server, db, principal, execCtx } = ctx;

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
        if (execCtx.revalidatePrincipal && !execCtx.revalidatePrincipal()) {
          recordMcpAudit(db, {
            userId: principal.user.id,
            tokenId: principal.tokenId,
            oauthClientId: principal.oauthClientId,
            actorLabel: principal.actorLabel,
            transport: execCtx.transport,
            method: 'resources/read',
            toolName: uri,
            status: 'denied',
            summary: 'Credencial revogada, expirada ou desabilitada',
            ipAddress: execCtx.ipAddress,
            durationMs: Date.now() - startedAt,
          });
          throw new Error('Credencial MCP inválida, expirada ou revogada.');
        }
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
    () =>
      listCardsWithSummary(db, getCurrentYearMonth(), {
        includeArchived: false,
      })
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
      description:
        'Audita todas as faturas de cartão do mês, vencimentos e impacto no fluxo de caixa.',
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
}
