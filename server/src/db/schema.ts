import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

// 1. Usuários
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'member'] }).notNull().default('admin'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 2. Sessões HttpOnly
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_sessions_user').on(t.userId)]
);

// 3. Configurações da instância
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 4. Contas
export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type', {
      enum: ['checking', 'cash', 'savings', 'investment'],
    }).notNull(),
    institution: text('institution'),
    initialBalanceCents: integer('initial_balance_cents').notNull().default(0),
    color: text('color').notNull().default('#DDB15B'),
    icon: text('icon').notNull().default('wallet'),
    includeInTotal: integer('include_in_total', { mode: 'boolean' })
      .notNull()
      .default(true),
    includeInFreeBalance: integer('include_in_free_balance', { mode: 'boolean' })
      .notNull()
      .default(true),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_accounts_user').on(t.userId)]
);

// 5. Cartões de Crédito
export const creditCards = sqliteTable(
  'credit_cards',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    brand: text('brand', {
      enum: ['visa', 'mastercard', 'elo', 'amex', 'other'],
    })
      .notNull()
      .default('other'),
    lastFour: text('last_four'),
    limitCents: integer('limit_cents').notNull(),
    closingDay: integer('closing_day').notNull(),
    dueDay: integer('due_day').notNull(),
    defaultPaymentAccountId: text('default_payment_account_id').references(
      () => accounts.id,
      { onDelete: 'set null' }
    ),
    color: text('color').notNull().default('#DDB15B'),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_credit_cards_user').on(t.userId)]
);

// 6. Categorias e Subcategorias
export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references(
      (): AnySQLiteColumn => categories.id,
      { onDelete: 'set null' }
    ),
    name: text('name').notNull(),
    type: text('type', { enum: ['income', 'expense'] }).notNull(),
    color: text('color').notNull(),
    icon: text('icon').notNull(),
    auvpBucket: text('auvp_bucket', {
      enum: [
        'fixed_costs',
        'financial_freedom',
        'goals',
        'comfort',
        'pleasures',
        'knowledge',
      ],
    }),
    isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_categories_user_type').on(t.userId, t.type),
    index('idx_categories_parent').on(t.parentId),
  ]
);

// 7. Regras de Recorrência
export const recurringRules = sqliteTable(
  'recurring_rules',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    type: text('type', { enum: ['income', 'expense'] }).notNull(),
    amountCents: integer('amount_cents').notNull(),
    frequency: text('frequency', {
      enum: ['weekly', 'monthly', 'yearly'],
    }).notNull(),
    dayOfMonth: integer('day_of_month'),
    monthOfYear: integer('month_of_year'),
    dayOfWeek: integer('day_of_week'),
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
    accountId: text('account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    creditCardId: text('credit_card_id').references(() => creditCards.id, {
      onDelete: 'set null',
    }),
    categoryId: text('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_recurring_active').on(t.active)]
);

// 7b. Ocorrências recorrentes excluídas/puladas pelo usuário (tombstones)
export const recurringSkips = sqliteTable(
  'recurring_skips',
  {
    id: text('id').primaryKey(),
    recurringRuleId: text('recurring_rule_id')
      .notNull()
      .references(() => recurringRules.id, { onDelete: 'cascade' }),
    recurrencePeriod: text('recurrence_period').notNull(),
    competenceMonth: text('competence_month').notNull(),
    skippedAt: text('skipped_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_recurring_skip_rule_period').on(
      t.recurringRuleId,
      t.recurrencePeriod
    ),
    index('idx_recurring_skip_month').on(t.competenceMonth),
  ]
);

// 8. Lotes de Importação
export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  format: text('format', { enum: ['csv', 'ofx'] }).notNull(),
  targetAccountId: text('target_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  targetCreditCardId: text('target_credit_card_id').references(
    () => creditCards.id,
    { onDelete: 'set null' }
  ),
  totalRows: integer('total_rows').notNull(),
  importedRows: integer('imported_rows').notNull(),
  skippedDuplicates: integer('skipped_duplicates').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

// 9. Transações e Lançamentos
export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type', {
      enum: ['income', 'expense', 'transfer', 'card_payment', 'debt_payment'],
    }).notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    competenceMonth: text('competence_month').notNull(),
    billingMonth: text('billing_month'),
    status: text('status', { enum: ['paid', 'pending'] })
      .notNull()
      .default('paid'),
    paidAt: text('paid_at'),
    accountId: text('account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    destinationAccountId: text('destination_account_id').references(
      () => accounts.id,
      { onDelete: 'set null' }
    ),
    creditCardId: text('credit_card_id').references(() => creditCards.id, {
      onDelete: 'set null',
    }),
    categoryId: text('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    installmentGroupId: text('installment_group_id'),
    installmentNumber: integer('installment_number'),
    installmentTotal: integer('installment_total'),
    recurringRuleId: text('recurring_rule_id').references(
      () => recurringRules.id,
      { onDelete: 'set null' }
    ),
    recurrencePeriod: text('recurrence_period'),
    importBatchId: text('import_batch_id').references(() => importBatches.id, {
      onDelete: 'set null',
    }),
    importHash: text('import_hash'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_tx_competence_type').on(t.competenceMonth, t.type),
    index('idx_tx_account_date').on(t.accountId, t.date),
    index('idx_tx_dest_account').on(t.destinationAccountId, t.date),
    index('idx_tx_card_billing').on(t.creditCardId, t.billingMonth),
    index('idx_tx_installment_group').on(t.installmentGroupId),
    index('idx_tx_category_month').on(t.categoryId, t.competenceMonth),
    index('idx_tx_import_hash').on(t.importHash),
    uniqueIndex('uq_tx_recurring_period')
      .on(t.recurringRuleId, t.recurrencePeriod)
      .where(
        sql`${t.recurringRuleId} IS NOT NULL AND ${t.recurrencePeriod} IS NOT NULL`
      ),
  ]
);

// 10. Orçamento Mensal
export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    month: text('month').notNull(),
    limitCents: integer('limit_cents').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_budgets_category_month').on(t.categoryId, t.month),
    index('idx_budgets_month').on(t.month),
  ]
);

// 11. Metas / Caixinhas
export const goals = sqliteTable('goals', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  targetAmountCents: integer('target_amount_cents').notNull(),
  targetDate: text('target_date'),
  linkedAccountId: text('linked_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  color: text('color').notNull().default('#DDB15B'),
  icon: text('icon').notNull().default('target'),
  status: text('status', { enum: ['active', 'completed', 'archived'] })
    .notNull()
    .default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 12. Histórico de Aportes e Resgates das Metas
export const goalContributions = sqliteTable(
  'goal_contributions',
  {
    id: text('id').primaryKey(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    type: text('type', { enum: ['deposit', 'withdraw'] })
      .notNull()
      .default('deposit'),
    amountCents: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    accountId: text('account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    transactionId: text('transaction_id').references(() => transactions.id, {
      onDelete: 'set null',
    }),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_goal_contrib_goal_date').on(t.goalId, t.date)]
);

export const obligations = sqliteTable('obligations', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  description: text('description').notNull(),
  creditor: text('creditor').notNull(),
  source: text('source').notNull(),
  purchaseDate: text('purchase_date').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [index('idx_obligations_user').on(t.userId)]);

export const obligationInstallments = sqliteTable('obligation_installments', {
  obligationId: text('obligation_id').notNull().references(() => obligations.id),
  number: integer('number').notNull(),
  amountCents: integer('amount_cents').notNull(),
  dueDate: text('due_date').notNull(),
  competenceMonth: text('competence_month').notNull(),
  historicalPaid: integer('historical_paid', { mode: 'boolean' }).notNull(),
}, (t) => [uniqueIndex('uq_obligation_installment').on(t.obligationId, t.number)]);

export const obligationPayments = sqliteTable('obligation_payments', {
  id: text('id').primaryKey(),
  obligationId: text('obligation_id').notNull().references(() => obligations.id),
  requestKey: text('request_key').notNull(),
  requestPayload: text('request_payload').notNull(),
  paidDate: text('paid_date').notNull(),
  amountCents: integer('amount_cents').notNull(),
  transactionId: text('transaction_id').references(() => transactions.id),
  origin: text('origin', { enum: ['new', 'existing', 'historical'] }).notNull(),
  reversedAt: text('reversed_at'),
}, (t) => [uniqueIndex('uq_obligation_payment_request').on(t.obligationId, t.requestKey)]);

export const obligationAllocations = sqliteTable('obligation_allocations', {
  paymentId: text('payment_id').notNull().references(() => obligationPayments.id),
  installmentNumber: integer('installment_number').notNull(),
  amountCents: integer('amount_cents').notNull(),
}, (t) => [uniqueIndex('uq_obligation_allocation').on(t.paymentId, t.installmentNumber)]);

// 13. MCP Personal Access Tokens (Bearer)
export const mcpTokens = sqliteTable(
  'mcp_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    scopes: text('scopes').notNull(),
    expiresAt: text('expires_at'),
    lastUsedAt: text('last_used_at'),
    lastUsedIp: text('last_used_ip'),
    lastUsedAgent: text('last_used_agent'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_mcp_tokens_user').on(t.userId)]
);

// 14. MCP OAuth 2.1 Clients (Dynamic Client Registration RFC 7591)
export const mcpOauthClients = sqliteTable('mcp_oauth_clients', {
  clientId: text('client_id').primaryKey(),
  clientSecretHash: text('client_secret_hash'),
  clientName: text('client_name').notNull(),
  redirectUris: text('redirect_uris').notNull(),
  grantTypes: text('grant_types').notNull(),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method')
    .notNull()
    .default('none'),
  scope: text('scope').notNull(),
  createdByIp: text('created_by_ip'),
  createdAt: text('created_at').notNull(),
});

// 15. MCP OAuth 2.1 Authorization Codes (PKCE S256, single-use)
export const mcpOauthCodes = sqliteTable(
  'mcp_oauth_codes',
  {
    codeHash: text('code_hash').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
    scopes: text('scopes').notNull(),
    resource: text('resource'),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_mcp_oauth_codes_expires').on(t.expiresAt)]
);

// 16. MCP OAuth 2.1 Issued Access & Refresh Tokens (hashed, rotating)
export const mcpOauthTokens = sqliteTable(
  'mcp_oauth_tokens',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessTokenHash: text('access_token_hash').notNull().unique(),
    refreshTokenHash: text('refresh_token_hash').unique(),
    scopes: text('scopes').notNull(),
    resource: text('resource'),
    accessExpiresAt: text('access_expires_at').notNull(),
    refreshExpiresAt: text('refresh_expires_at'),
    lastUsedAt: text('last_used_at'),
    lastUsedIp: text('last_used_ip'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_mcp_oauth_tokens_user').on(t.userId),
    index('idx_mcp_oauth_tokens_client').on(t.clientId),
  ]
);

// 17. MCP Audit Logs
export const mcpAuditLogs = sqliteTable(
  'mcp_audit_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    tokenId: text('token_id'),
    oauthClientId: text('oauth_client_id'),
    actorLabel: text('actor_label').notNull(),
    transport: text('transport', { enum: ['http', 'stdio'] }).notNull(),
    method: text('method').notNull(),
    toolName: text('tool_name'),
    status: text('status', { enum: ['ok', 'denied', 'error'] }).notNull(),
    summary: text('summary'),
    ipAddress: text('ip_address'),
    durationMs: integer('duration_ms').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_mcp_audit_created').on(t.createdAt),
    index('idx_mcp_audit_user').on(t.userId),
  ]
);
