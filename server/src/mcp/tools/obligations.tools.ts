import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { formatBRL, getTodayISO } from '@shared/formatters.js';
import {
  buildObligationSchedule,
  obligationPaymentSchema,
  obligationSchema,
} from '@shared/obligations.js';
import type { AppDatabase } from '../../db/index.js';
import {
  accounts,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  transactions,
} from '../../db/schema.js';
import { isObligationMovement } from '../../routes/obligations.routes.js';
import {
  buildObligationView,
  listObligationViewsForUser,
} from '../domain.js';
import {
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  ToolUserError,
  WRITE_ANNOTATIONS,
  type McpToolRegistrationContext,
} from './shared.js';

export function registerObligationTools(
  ctx: McpToolRegistrationContext
): void {
  const { db, principal, defineScopedTool } = ctx;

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
        id: z
          .string()
          .uuid()
          .optional()
          .describe('UUID opcional para idempotência.'),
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
            : parsed.error.issues[0]?.message ||
                'Confira os dados do compromisso.'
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
        requestKey: z
          .string()
          .uuid()
          .optional()
          .describe('Chave UUID de idempotência.'),
        paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        source: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('new'), accountId: z.string().min(1) }),
          z.object({
            kind: z.literal('existing'),
            transactionId: z.string().min(1),
          }),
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
            const inst = current.installments.find(
              (e) => e.number === item.number
            );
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

      if (!result) {
        throw new ToolUserError('Pagamento ou compromisso não encontrado.');
      }
      return { obligation: result };
    }
  );
}
