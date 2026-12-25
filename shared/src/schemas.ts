import { z } from 'zod';

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (esperado AAAA-MM-DD)');

const yearMonthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'Mês inválido (esperado AAAA-MM)');

export const ALLOWED_ICON_NAMES = [
  'wallet',
  'landmark',
  'piggy-bank',
  'trending-up',
  'credit-card',
  'utensils',
  'home',
  'car',
  'heart-pulse',
  'gamepad-2',
  'repeat',
  'graduation-cap',
  'shopping-bag',
  'tag',
  'briefcase',
  'laptop',
  'rotate-ccw',
  'plus-circle',
  'target',
  'shield',
  'plane',
  'sparkles',
] as const;

export const iconNameSchema = z.enum(ALLOWED_ICON_NAMES);

export const setupSchema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome').max(100),
  email: z.string().trim().toLowerCase().max(254).email('E-mail inválido'),
  password: z
    .string()
    .min(6, 'A senha deve ter pelo menos 6 caracteres')
    .max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email('E-mail inválido'),
  password: z.string().min(1, 'Informe sua senha').max(128, 'Senha muito longa'),
});

export const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(100),
  email: z.string().trim().toLowerCase().max(254).email('E-mail inválido'),
  password: z.string().min(6, 'Mínimo de 6 caracteres').max(128),
  role: z.enum(['admin', 'member']).default('member'),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1, 'Informe a senha atual')
    .max(128, 'Senha muito longa'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres').max(128),
});

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'Nome da conta é obrigatório').max(80),
  type: z.enum(['checking', 'cash', 'savings', 'investment']),
  institution: z.string().trim().max(80).nullable().optional(),
  initialBalanceCents: z.number().int().default(0),
  color: z.string().trim().min(4).max(20).default('#DDB15B'),
  icon: iconNameSchema.default('wallet'),
  includeInTotal: z.boolean().default(true),
  includeInFreeBalance: z.boolean().optional(),
});

export const updateAccountSchema = createAccountSchema.partial().extend({
  archived: z.boolean().optional(),
});

export const createCreditCardSchema = z.object({
  name: z.string().trim().min(1, 'Nome do cartão é obrigatório').max(80),
  brand: z.enum(['visa', 'mastercard', 'elo', 'amex', 'other']).default('other'),
  lastFour: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Informe os 4 últimos dígitos')
    .nullable()
    .optional()
    .or(z.literal('')),
  limitCents: z.number().int().positive('Limite deve ser maior que zero'),
  closingDay: z.number().int().min(1).max(31),
  dueDay: z.number().int().min(1).max(31),
  defaultPaymentAccountId: z.string().nullable().optional(),
  color: z.string().trim().min(4).max(20).default('#DDB15B'),
});

export const updateCreditCardSchema = createCreditCardSchema.partial().extend({
  archived: z.boolean().optional(),
});

export const payInvoiceSchema = z.object({
  billingMonth: yearMonthSchema,
  accountId: z.string().min(1, 'Selecione a conta de pagamento'),
  amountCents: z.number().int().positive('Valor deve ser positivo'),
  date: isoDateSchema,
  notes: z.string().max(300).nullable().optional(),
});

export const auvpBucketSchema = z.enum([
  'fixed_costs',
  'financial_freedom',
  'goals',
  'comfort',
  'pleasures',
  'knowledge',
]);

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Nome da categoria é obrigatório').max(60),
  type: z.enum(['income', 'expense']),
  parentId: z.string().nullable().optional(),
  color: z.string().trim().min(4).max(20).default('#DDB15B'),
  icon: iconNameSchema.default('tag'),
  auvpBucket: auvpBucketSchema.nullable().optional(),
});

export const updateCategorySchema = createCategorySchema.partial().extend({
  archived: z.boolean().optional(),
});

export const createTransactionSchema = z.object({
  type: z.enum(['income', 'expense', 'transfer']),
  description: z.string().trim().min(1, 'Descrição é obrigatória').max(140),
  amountCents: z.number().int().positive('Valor deve ser maior que zero'),
  date: isoDateSchema,
  status: z.enum(['paid', 'pending']).default('paid'),
  accountId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  creditCardId: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  installments: z.number().int().min(1).max(120).default(1),
  billingMonthOverride: yearMonthSchema.nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const updateTransactionSchema = z.object({
  description: z.string().trim().min(1).max(140).optional(),
  amountCents: z.number().int().positive().optional(),
  date: isoDateSchema.optional(),
  status: z.enum(['paid', 'pending']).optional(),
  accountId: z.string().nullable().optional(),
  destinationAccountId: z.string().nullable().optional(),
  creditCardId: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  billingMonth: yearMonthSchema.nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const createRecurringRuleSchema = z.object({
  description: z.string().trim().min(1, 'Descrição é obrigatória').max(140),
  type: z.enum(['income', 'expense']),
  amountCents: z.number().int().positive('Valor deve ser maior que zero'),
  frequency: z.enum(['weekly', 'monthly', 'yearly']),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  startDate: isoDateSchema,
  endDate: isoDateSchema.nullable().optional(),
  accountId: z.string().nullable().optional(),
  creditCardId: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  active: z.boolean().default(true),
  notes: z.string().max(500).nullable().optional(),
});

export const updateRecurringRuleSchema = createRecurringRuleSchema.partial();

export const upsertBudgetSchema = z.object({
  categoryId: z.string().min(1),
  month: yearMonthSchema,
  limitCents: z.number().int().positive('Limite deve ser maior que zero'),
});

export const copyBudgetsSchema = z.object({
  fromMonth: yearMonthSchema,
  toMonth: yearMonthSchema,
});

const bucketPercentSchema = z.number().min(0).max(100);

export const updateAuvpBudgetConfigSchema = z
  .object({
    monthlyIncomeOverrideCents: z
      .number()
      .int()
      .positive('Renda-base deve ser maior que zero')
      .nullable()
      .optional(),
    buckets: z.object({
      fixed_costs: bucketPercentSchema,
      financial_freedom: bucketPercentSchema,
      goals: bucketPercentSchema,
      comfort: bucketPercentSchema,
      pleasures: bucketPercentSchema,
      knowledge: bucketPercentSchema,
    }),
  })
  .refine(
    (data) => {
      const sum =
        data.buckets.fixed_costs +
        data.buckets.financial_freedom +
        data.buckets.goals +
        data.buckets.comfort +
        data.buckets.pleasures +
        data.buckets.knowledge;
      return Math.abs(sum - 100) < 0.01;
    },
    { message: 'A soma dos 6 baldes deve ser exatamente 100%.' }
  );

export const updateEmergencyFundConfigSchema = z.object({
  targetMonths: z
    .number()
    .int()
    .min(1, 'Informe pelo menos 1 mês')
    .max(36, 'Máximo de 36 meses'),
  costBasis: z.enum(['all', 'fixed_costs']),
  lookbackMonths: z.number().int().min(1).max(12),
  manualMonthlyCostCents: z
    .number()
    .int()
    .positive('Custo mensal manual deve ser maior que zero')
    .nullable()
    .optional(),
  accountIds: z.array(z.string().min(1)).default([]),
  goalIds: z.array(z.string().min(1)).default([]),
});

export const createGoalSchema = z.object({
  name: z.string().trim().min(1, 'Nome da meta é obrigatório').max(80),
  description: z.string().max(300).nullable().optional(),
  targetAmountCents: z.number().int().positive('Valor alvo deve ser maior que zero'),
  targetDate: isoDateSchema.nullable().optional(),
  linkedAccountId: z.string().nullable().optional(),
  color: z.string().trim().min(4).max(20).default('#DDB15B'),
  icon: iconNameSchema.default('target'),
});

export const updateGoalSchema = createGoalSchema.partial().extend({
  status: z.enum(['active', 'completed', 'archived']).optional(),
});

export const createGoalContributionSchema = z.object({
  type: z.enum(['deposit', 'withdraw']).default('deposit'),
  amountCents: z.number().int().positive('Valor deve ser maior que zero'),
  date: isoDateSchema,
  accountId: z.string().nullable().optional(),
  createTransaction: z.boolean().default(false),
  notes: z.string().max(300).nullable().optional(),
});

export const commitImportSchema = z.object({
  filename: z.string().min(1).max(200),
  format: z.enum(['csv', 'ofx']),
  targetAccountId: z.string().nullable().optional(),
  targetCreditCardId: z.string().nullable().optional(),
  skipDuplicates: z.boolean().default(true),
  rows: z
    .array(
      z.object({
        date: isoDateSchema,
        description: z.string().trim().min(1).max(200),
        amountCents: z.number().int().positive(),
        type: z.enum(['income', 'expense']),
        categoryId: z.string().nullable().optional(),
        importHash: z.string().min(8).max(128),
        selected: z.boolean().default(true),
      })
    )
    .min(1, 'Nenhuma transação selecionada')
    .max(2000, 'Limite máximo de 2.000 lançamentos por importação'),
});

const backupIdSchema = z.string().trim().min(1).max(128);
const backupTimestampSchema = z.string().trim().min(1).max(64);
const backupColorSchema = z.string().trim().min(4).max(20);

export const jsonBackupRestoreSchema = z.object({
  app: z.literal('aurum-financas', {
    errorMap: () => ({ message: 'Arquivo não é um backup do Aurum Finanças.' }),
  }),
  version: z.literal(1, {
    errorMap: () => ({ message: 'Versão de backup não suportada (esperado versão 1).' }),
  }),
  exportedAt: backupTimestampSchema.optional(),
  data: z.object({
    accounts: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          name: z.string().trim().min(1).max(80),
          type: z.enum(['checking', 'cash', 'savings', 'investment']),
          institution: z.string().max(80).nullable().optional(),
          initialBalanceCents: z
            .number()
            .int()
            .min(-100_000_000_000)
            .max(100_000_000_000),
          color: backupColorSchema,
          icon: iconNameSchema,
          includeInTotal: z.boolean(),
          includeInFreeBalance: z.boolean(),
          archived: z.boolean(),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(500),
    creditCards: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          name: z.string().trim().min(1).max(80),
          brand: z.enum(['visa', 'mastercard', 'elo', 'amex', 'other']),
          lastFour: z
            .string()
            .regex(/^\d{4}$/)
            .nullable()
            .optional()
            .or(z.literal(''))
            .transform((v) => (v ? v : null)),
          limitCents: z.number().int().positive(),
          closingDay: z.number().int().min(1).max(31),
          dueDay: z.number().int().min(1).max(31),
          defaultPaymentAccountId: backupIdSchema.nullable().optional(),
          color: backupColorSchema,
          archived: z.boolean(),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(200),
    categories: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          parentId: backupIdSchema.nullable().optional(),
          name: z.string().trim().min(1).max(60),
          type: z.enum(['income', 'expense']),
          color: backupColorSchema,
          icon: iconNameSchema,
          auvpBucket: auvpBucketSchema.nullable().optional(),
          isSystem: z.boolean(),
          archived: z.boolean(),
          createdAt: backupTimestampSchema,
        })
      )
      .max(1000),
    recurringRules: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          description: z.string().trim().min(1).max(140),
          type: z.enum(['income', 'expense']),
          amountCents: z.number().int().positive(),
          frequency: z.enum(['weekly', 'monthly', 'yearly']),
          dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
          monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
          dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
          startDate: isoDateSchema,
          endDate: isoDateSchema.nullable().optional(),
          accountId: backupIdSchema.nullable().optional(),
          creditCardId: backupIdSchema.nullable().optional(),
          categoryId: backupIdSchema.nullable().optional(),
          active: z.boolean(),
          notes: z.string().max(500).nullable().optional(),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(1000),
    recurringSkips: z
      .array(
        z.object({
          id: backupIdSchema,
          recurringRuleId: backupIdSchema,
          recurrencePeriod: z.string().trim().min(1).max(32),
          competenceMonth: yearMonthSchema,
          skippedAt: backupTimestampSchema,
        })
      )
      .max(10_000)
      .optional()
      .default([]),
    importBatches: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          filename: z.string().trim().min(1).max(200),
          format: z.enum(['csv', 'ofx']),
          targetAccountId: backupIdSchema.nullable().optional(),
          targetCreditCardId: backupIdSchema.nullable().optional(),
          totalRows: z.number().int().min(0),
          importedRows: z.number().int().min(0),
          skippedDuplicates: z.number().int().min(0),
          createdAt: backupTimestampSchema,
        })
      )
      .max(2000),
    transactions: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          type: z.enum(['income', 'expense', 'transfer', 'card_payment', 'debt_payment']),
          description: z.string().trim().min(1).max(200),
          amountCents: z.number().int().positive(),
          date: isoDateSchema,
          competenceMonth: yearMonthSchema,
          billingMonth: yearMonthSchema.nullable().optional(),
          status: z.enum(['paid', 'pending']),
          paidAt: z.string().max(64).nullable().optional(),
          accountId: backupIdSchema.nullable().optional(),
          destinationAccountId: backupIdSchema.nullable().optional(),
          creditCardId: backupIdSchema.nullable().optional(),
          categoryId: backupIdSchema.nullable().optional(),
          installmentGroupId: backupIdSchema.nullable().optional(),
          installmentNumber: z.number().int().min(1).max(120).nullable().optional(),
          installmentTotal: z.number().int().min(1).max(120).nullable().optional(),
          recurringRuleId: backupIdSchema.nullable().optional(),
          recurrencePeriod: z.string().max(32).nullable().optional(),
          importBatchId: backupIdSchema.nullable().optional(),
          importHash: z.string().max(128).nullable().optional(),
          notes: z.string().max(500).nullable().optional(),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(100_000),
    budgets: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          categoryId: backupIdSchema,
          month: yearMonthSchema,
          limitCents: z.number().int().positive(),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(10_000),
    goals: z
      .array(
        z.object({
          id: backupIdSchema,
          userId: backupIdSchema.optional(),
          name: z.string().trim().min(1).max(80),
          description: z.string().max(300).nullable().optional(),
          targetAmountCents: z.number().int().positive(),
          targetDate: isoDateSchema.nullable().optional(),
          linkedAccountId: backupIdSchema.nullable().optional(),
          color: backupColorSchema,
          icon: iconNameSchema,
          status: z.enum(['active', 'completed', 'archived']),
          createdAt: backupTimestampSchema,
          updatedAt: backupTimestampSchema,
        })
      )
      .max(500),
    goalContributions: z
      .array(
        z.object({
          id: backupIdSchema,
          goalId: backupIdSchema,
          type: z.enum(['deposit', 'withdraw']),
          amountCents: z.number().int().positive(),
          date: isoDateSchema,
          accountId: backupIdSchema.nullable().optional(),
          transactionId: backupIdSchema.nullable().optional(),
          notes: z.string().max(300).nullable().optional(),
          createdAt: backupTimestampSchema,
        })
      )
      .max(20_000),
    appSettings: z
      .array(
        z.object({
          key: z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/),
          value: z.string().max(100_000),
          updatedAt: backupTimestampSchema,
        })
      )
      .max(100)
      .optional()
      .default([]),
  }),
});

export type JsonBackupRestorePayload = z.infer<typeof jsonBackupRestoreSchema>;

export const updateDueAlertsConfigSchema = z.object({
  enabled: z.boolean().optional(),
  daysAhead: z.number().int().min(1).max(30).optional(),
  includeInvoiceClosing: z.boolean().optional(),
  includeInvoiceDue: z.boolean().optional(),
  includeFixedExpenses: z.boolean().optional(),
  includeObligations: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  checkIntervalMinutes: z.number().int().min(15).max(1440).optional(),
  telegram: z
    .object({
      enabled: z.boolean(),
      chatId: z.string().trim().max(100).default(''),
      botToken: z.string().trim().max(200).optional(),
      clearBotToken: z.boolean().optional(),
    })
    .optional(),
  discord: z
    .object({
      enabled: z.boolean(),
      webhookUrl: z.string().trim().max(500).optional(),
      clearWebhookUrl: z.boolean().optional(),
    })
    .optional(),
  webhook: z
    .object({
      enabled: z.boolean(),
      url: z.string().trim().max(500).default(''),
      secret: z.string().trim().max(200).optional(),
      clearSecret: z.boolean().optional(),
    })
    .optional(),
});

export const testDueAlertChannelSchema = z.object({
  channel: z.enum(['telegram', 'discord', 'webhook']),
});

export const dispatchDueAlertsSchema = z.object({
  force: z.boolean().optional().default(false),
});

export const updateAutoBackupConfigSchema = z.object({
  enabled: z.boolean().optional(),
  intervalHours: z.number().int().min(6).max(168).optional(),
  retentionCount: z.number().int().min(1).max(90).optional(),
  staleWarningDays: z.number().int().min(1).max(90).optional(),
});

export const resetFinancialDataSchema = z.object({
  password: z.string().min(1, 'Informe sua senha de administrador').max(128),
  confirmation: z.literal('LIMPAR DADOS', {
    errorMap: () => ({
      message: 'Digite exatamente LIMPAR DADOS para confirmar.',
    }),
  }),
});
