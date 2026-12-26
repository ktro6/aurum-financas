import crypto from 'node:crypto';
import { count, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { formatBRL, getCurrentYearMonth } from '@shared/formatters.js';
import {
  createAccountSchema,
  createCreditCardSchema,
  iconNameSchema,
  payInvoiceSchema,
  updateAccountSchema,
  updateCreditCardSchema,
} from '@shared/schemas.js';
import { accounts, creditCards, transactions } from '../../db/schema.js';
import {
  computeTotalBalanceCents,
  listAccountsWithBalances,
} from '../../services/balance.service.js';
import {
  getInvoiceDetail,
  listAllInvoicesForMonth,
  listCardsWithSummary,
  payCardInvoice,
} from '../../services/card.service.js';
import {
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  ToolUserError,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
  yearMonthField,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerWalletTools(ctx: McpToolRegistrationContext): void {
  const { db, principal, defineScopedTool } = ctx;

  // =========================================================================
  // CONTAS BANCÁRIAS & CARTEIRAS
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
      description:
        'Cria uma nova conta bancária, carteira, poupança ou conta de investimento.',
      inputSchema: {
        name: z.string().trim().min(1).max(80).describe('Nome da conta.'),
        type: z
          .enum(['checking', 'cash', 'savings', 'investment'])
          .describe(
            'Tipo: checking (corrente), cash (dinheiro), savings (poupança), investment (investimentos).'
          ),
        institution: z
          .string()
          .trim()
          .max(80)
          .nullable()
          .optional()
          .describe('Banco ou corretora.'),
        initialBalanceCents: z
          .number()
          .int()
          .optional()
          .describe('Saldo inicial em centavos (padrão: 0).'),
        color: z
          .string()
          .trim()
          .min(4)
          .max(20)
          .optional()
          .describe('Cor hex (padrão: #DDB15B).'),
        icon: iconNameSchema
          .optional()
          .describe('Ícone permitido (padrão: wallet).'),
        includeInTotal: z
          .boolean()
          .optional()
          .describe('Somar no patrimônio total (padrão: true).'),
        includeInFreeBalance: z
          .boolean()
          .optional()
          .describe(
            'Considerar no Saldo Livre Agora (padrão: true para checking/cash).'
          ),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createAccountSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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

      const created = listAccountsWithBalances(db, {
        includeArchived: true,
      }).find((a) => a.id === id);
      return { account: created };
    }
  );

  defineScopedTool(
    'update_account',
    'mcp:write',
    {
      title: 'Atualizar Conta',
      description:
        'Atualiza atributos de uma conta existente ou a arquiva/desarquiva.',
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
      const existing = db
        .select()
        .from(accounts)
        .where(eq(accounts.id, id))
        .get();
      if (!existing) throw new ToolUserError('Conta não encontrada.');

      const parsed = updateAccountSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }

      db.update(accounts)
        .set({ ...parsed.data, updatedAt: new Date().toISOString() })
        .where(eq(accounts.id, id))
        .run();

      const updated = listAccountsWithBalances(db, {
        includeArchived: true,
      }).find((a) => a.id === id);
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
      const existing = db
        .select()
        .from(accounts)
        .where(eq(accounts.id, args.id))
        .get();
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
  // CARTÕES DE CRÉDITO & FATURAS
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
        includeArchived: z
          .boolean()
          .optional()
          .describe('Incluir cartões arquivados (padrão: false).'),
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
      description:
        'Lista o resumo de faturas de todos os cartões para um mês (AAAA-MM).',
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
        month: yearMonthField
          .optional()
          .describe('Mês da fatura AAAA-MM (padrão: mês atual).'),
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
      description:
        'Cadastra um novo cartão de crédito com limite e dias de fechamento/vencimento.',
      inputSchema: {
        name: z.string().trim().min(1).max(80),
        brand: z.enum(['visa', 'mastercard', 'elo', 'amex', 'other']).optional(),
        lastFour: z.string().regex(/^\d{4}$/).nullable().optional(),
        limitCents: z.number().int().positive().describe('Limite em centavos.'),
        closingDay: z
          .number()
          .int()
          .min(1)
          .max(31)
          .describe('Dia de fechamento da fatura.'),
        dueDay: z
          .number()
          .int()
          .min(1)
          .max(31)
          .describe('Dia de vencimento da fatura.'),
        defaultPaymentAccountId: z.string().nullable().optional(),
        color: z.string().trim().min(4).max(20).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const parsed = createCreditCardSchema.safeParse(args);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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
      description:
        'Atualiza limite, fechamento, vencimento, conta padrão ou arquiva um cartão.',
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
      const existing = db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, id))
        .get();
      if (!existing) throw new ToolUserError('Cartão não encontrado.');

      const parsed = updateCreditCardSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe('Data do pagamento (AAAA-MM-DD).'),
        notes: z.string().max(300).nullable().optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (args) => {
      const { cardId, ...body } = args;
      const parsed = payInvoiceSchema.safeParse(body);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }
      try {
        const paymentTx = payCardInvoice(
          db,
          principal.user.id,
          cardId,
          parsed.data
        );
        return { transaction: paymentTx };
      } catch (err) {
        throw new ToolUserError(
          err instanceof Error
            ? err.message
            : 'Erro ao registrar pagamento da fatura.'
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
        confirm: z
          .literal(true)
          .describe('Confirmação explícita obrigatória (true).'),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(creditCards)
        .where(eq(creditCards.id, args.id))
        .get();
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
}
