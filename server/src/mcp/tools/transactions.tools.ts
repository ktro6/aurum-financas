import crypto from 'node:crypto';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  formatBRL,
  getCurrentYearMonth,
  getTodayISO,
} from '@shared/formatters.js';
import {
  createTransactionSchema,
  updateTransactionSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../../db/index.js';
import {
  accounts,
  categories,
  creditCards,
  transactions,
} from '../../db/schema.js';
import {
  hasAnyObligationPaymentLink,
  isObligationMovement,
} from '../../routes/obligations.routes.js';
import { enrichTransactions } from '../../routes/transactions.routes.js';
import { resolveUpdatedTransactionBilling } from '../../services/card.service.js';
import { buildInstallmentTransactions } from '../../services/installment.service.js';
import { recordRecurringSkip } from '../../services/recurring.service.js';
import {
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  ToolUserError,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
  yearMonthField,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerTransactionTools(
  ctx: McpToolRegistrationContext
): void {
  const { db, principal, defineScopedTool } = ctx;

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
          .describe(
            'Mês de competência AAAA-MM ou "all" para todos os meses (padrão: mês atual).'
          ),
        type: z
          .enum(['income', 'expense', 'transfer', 'card_payment', 'debt_payment'])
          .optional(),
        status: z.enum(['paid', 'pending']).optional(),
        accountId: z.string().optional(),
        creditCardId: z.string().optional(),
        categoryId: z.string().optional(),
        search: z
          .string()
          .max(120)
          .optional()
          .describe('Busca textual em descrição, categoria, conta ou cartão.'),
        onlyInstallments: z.boolean().optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Limite por página (padrão: 50, máx: 200).'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Deslocamento de paginação (padrão: 0).'),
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
      if (!row || (row.type === 'debt_payment' && row.status !== 'paid')) {
        throw new ToolUserError('Lançamento não encontrado.');
      }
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
        amountCents: z
          .number()
          .int()
          .positive()
          .describe('Valor em centavos (ex: 5000 = R$ 50,00).'),
        amountMode: z
          .enum(['total', 'per_installment'])
          .optional()
          .describe(
            'Quando parcelado: "total" divide o valor entre parcelas; "per_installment" usa o valor em cada parcela (padrão: total).'
          ),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe('Data AAAA-MM-DD.'),
        status: z.enum(['paid', 'pending']).optional().describe('Padrão: paid.'),
        accountId: z
          .string()
          .nullable()
          .optional()
          .describe('ID da conta (obrigatório se não for cartão).'),
        destinationAccountId: z
          .string()
          .nullable()
          .optional()
          .describe('ID da conta destino (obrigatório em transfer).'),
        creditCardId: z
          .string()
          .nullable()
          .optional()
          .describe('ID do cartão de crédito.'),
        categoryId: z
          .string()
          .nullable()
          .optional()
          .describe('ID da categoria.'),
        installments: z
          .number()
          .int()
          .min(1)
          .max(120)
          .optional()
          .describe('Número de parcelas (padrão: 1).'),
        billingMonthOverride: yearMonthField
          .nullable()
          .optional()
          .describe('Forçar mês de fatura AAAA-MM.'),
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
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
      }

      const data = parsed.data;
      const now = new Date().toISOString();

      if (data.type === 'transfer') {
        if (!data.accountId || !data.destinationAccountId) {
          throw new ToolUserError(
            'Selecione accountId (origem) e destinationAccountId (destino).'
          );
        }
        if (data.accountId === data.destinationAccountId) {
          throw new ToolUserError(
            'A conta de origem e destino devem ser diferentes.'
          );
        }
        const srcAcc = db
          .select()
          .from(accounts)
          .where(eq(accounts.id, data.accountId))
          .get();
        const dstAcc = db
          .select()
          .from(accounts)
          .where(eq(accounts.id, data.destinationAccountId))
          .get();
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

        const created = db
          .select()
          .from(transactions)
          .where(eq(transactions.id, id))
          .all();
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
        const acc = db
          .select()
          .from(accounts)
          .where(eq(accounts.id, data.accountId))
          .get();
        if (!acc) throw new ToolUserError('Conta bancária não encontrada.');
      }

      if (data.categoryId) {
        const cat = db
          .select()
          .from(categories)
          .where(eq(categories.id, data.categoryId))
          .get();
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
        .map((r) =>
          db.select().from(transactions).where(eq(transactions.id, r.id)).get()
        )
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
      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, id))
        .get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (
        existing.type === 'debt_payment' ||
        isObligationMovement(db, existing.id)
      ) {
        throw new ToolUserError(
          'Este lançamento está vinculado a um compromisso/dívida e deve ser gerenciado pelas ferramentas de obrigações.'
        );
      }

      const parsed = updateTransactionSchema.safeParse(patch);
      if (!parsed.success) {
        throw new ToolUserError(
          parsed.error.issues[0]?.message || 'Dados inválidos.'
        );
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
      const nextDestinationAccountId =
        parsed.data.destinationAccountId !== undefined
          ? parsed.data.destinationAccountId
          : existing.destinationAccountId;

      if (existing.type === 'transfer') {
        if (!resolved.nextAccountId || !nextDestinationAccountId) {
          throw new ToolUserError(
            'Transferências exigem conta de origem e conta de destino.'
          );
        }
        if (resolved.nextAccountId === nextDestinationAccountId) {
          throw new ToolUserError(
            'A conta de origem e destino devem ser diferentes.'
          );
        }
      } else if (!resolved.nextAccountId && !resolved.nextCardId) {
        throw new ToolUserError(
          'O lançamento deve permanecer vinculado a uma conta ou a um cartão de crédito.'
        );
      }

      db.update(transactions)
        .set({
          description: parsed.data.description ?? existing.description,
          amountCents: parsed.data.amountCents ?? existing.amountCents,
          date: resolved.nextDate,
          competenceMonth: resolved.nextCompetenceMonth,
          billingMonth: resolved.nextBillingMonth,
          status: nextStatus,
          paidAt:
            nextStatus === 'paid' ? existing.paidAt || resolved.nextDate : null,
          accountId: resolved.nextAccountId,
          destinationAccountId: nextDestinationAccountId,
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

      const updated = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, id))
        .all();
      return { transaction: enrichTransactions(db, updated)[0] };
    }
  );

  defineScopedTool(
    'set_transaction_status',
    'mcp:write',
    {
      title: 'Marcar Lançamento como Pago/Pendente',
      description:
        'Altera o status de pagamento (paid ou pending) de um lançamento.',
      inputSchema: {
        id: z.string().min(1),
        status: z.enum(['paid', 'pending']),
      },
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (
        existing.type === 'debt_payment' ||
        isObligationMovement(db, existing.id)
      ) {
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

      const updated = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, args.id))
        .all();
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
        confirm: z
          .literal(true)
          .describe('Confirmação explícita obrigatória (true).'),
      },
      annotations: DELETE_ANNOTATIONS,
    },
    (args) => {
      const existing = db
        .select()
        .from(transactions)
        .where(eq(transactions.id, args.id))
        .get();
      if (!existing) throw new ToolUserError('Lançamento não encontrado.');
      if (
        existing.type === 'debt_payment' ||
        hasAnyObligationPaymentLink(db, [existing.id])
      ) {
        throw new ToolUserError(
          'Este pagamento está vinculado a um compromisso. Use reverse_obligation_payment.'
        );
      }

      if (args.scope === 'group' && existing.installmentGroupId) {
        const groupRows = db
          .select({ id: transactions.id, type: transactions.type })
          .from(transactions)
          .where(eq(transactions.installmentGroupId, existing.installmentGroupId))
          .all();
        if (
          groupRows.some((r) => r.type === 'debt_payment') ||
          hasAnyObligationPaymentLink(
            db,
            groupRows.map((r) => r.id)
          )
        ) {
          throw new ToolUserError(
            'Este pagamento está vinculado a um compromisso. Use reverse_obligation_payment.'
          );
        }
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
}
