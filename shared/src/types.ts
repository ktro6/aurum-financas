export type UserRole = 'admin' | 'member';
export type AccountType = 'checking' | 'cash' | 'savings' | 'investment';
export type CardBrand = 'visa' | 'mastercard' | 'elo' | 'amex' | 'other';
export type CategoryType = 'income' | 'expense';
export type AuvpBucketKey =
  | 'fixed_costs'
  | 'financial_freedom'
  | 'goals'
  | 'comfort'
  | 'pleasures'
  | 'knowledge';
export type EmergencyCostBasis = 'all' | 'fixed_costs';
export type TransactionType = 'income' | 'expense' | 'transfer' | 'card_payment' | 'debt_payment';
export type TransactionStatus = 'paid' | 'pending';
export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly';
export type GoalStatus = 'active' | 'completed' | 'archived';
export type GoalContributionType = 'deposit' | 'withdraw';
export type ImportFormat = 'csv' | 'ofx';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Conta Corrente',
  cash: 'Carteira / Dinheiro',
  savings: 'Poupança',
  investment: 'Investimentos',
};

export const CARD_BRAND_LABELS: Record<CardBrand, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  elo: 'Elo',
  amex: 'American Express',
  other: 'Outra',
};

export const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  weekly: 'Semanal',
  monthly: 'Mensal',
  yearly: 'Anual',
};

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  debt_payment: "Pagamento de compromisso",
  income: 'Receita',
  expense: 'Despesa',
  transfer: 'Transferência',
  card_payment: 'Pagamento de Fatura',
};

export interface AuvpBucketMeta {
  key: AuvpBucketKey;
  label: string;
  shortLabel: string;
  description: string;
  defaultPercent: number;
  kind: 'expense' | 'saving';
  color: string;
}

export const AUVP_BUCKETS: AuvpBucketMeta[] = [
  {
    key: 'fixed_costs',
    label: 'Custos Fixos',
    shortLabel: 'Fixos',
    description: 'Moradia, contas essenciais, supermercado, transporte e saúde.',
    defaultPercent: 30,
    kind: 'expense',
    color: '#3B82F6',
  },
  {
    key: 'financial_freedom',
    label: 'Liberdade Financeira',
    shortLabel: 'Liberdade',
    description: 'Pague-se primeiro: aportes em investimentos para construir patrimônio.',
    defaultPercent: 25,
    kind: 'saving',
    color: '#52C785',
  },
  {
    key: 'goals',
    label: 'Metas',
    shortLabel: 'Metas',
    description: 'Objetivos planejados de curto e médio prazo (viagens, caixinhas).',
    defaultPercent: 20,
    kind: 'saving',
    color: '#DDB15B',
  },
  {
    key: 'comfort',
    label: 'Conforto',
    shortLabel: 'Conforto',
    description: 'Upgrades de padrão, assinaturas e compras não essenciais.',
    defaultPercent: 10,
    kind: 'expense',
    color: '#8B5CF6',
  },
  {
    key: 'pleasures',
    label: 'Prazeres',
    shortLabel: 'Prazeres',
    description: 'Restaurantes, lazer, barzinho e prazeres imediatos.',
    defaultPercent: 10,
    kind: 'expense',
    color: '#EC4899',
  },
  {
    key: 'knowledge',
    label: 'Conhecimento',
    shortLabel: 'Conhecimento',
    description: 'Cursos, livros, mentorias e desenvolvimento pessoal.',
    defaultPercent: 5,
    kind: 'expense',
    color: '#06B6D4',
  },
];

export const AUVP_BUCKET_LABELS: Record<AuvpBucketKey, string> = {
  fixed_costs: 'Custos Fixos',
  financial_freedom: 'Liberdade Financeira',
  goals: 'Metas',
  comfort: 'Conforto',
  pleasures: 'Prazeres',
  knowledge: 'Conhecimento',
};

export const DEFAULT_AUVP_BUCKET_PERCENTS: Record<AuvpBucketKey, number> = {
  fixed_costs: 30,
  financial_freedom: 25,
  goals: 20,
  comfort: 10,
  pleasures: 10,
  knowledge: 5,
};

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

export interface AccountWithBalance {
  id: string;
  userId: string;
  name: string;
  type: AccountType;
  institution: string | null;
  initialBalanceCents: number;
  currentBalanceCents: number;
  projectedBalanceCents: number;
  color: string;
  icon: string;
  includeInTotal: boolean;
  includeInFreeBalance: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreditCardWithSummary {
  id: string;
  userId: string;
  name: string;
  brand: CardBrand;
  lastFour: string | null;
  limitCents: number;
  closingDay: number;
  dueDay: number;
  defaultPaymentAccountId: string | null;
  color: string;
  archived: boolean;
  usedLimitCents: number;
  availableLimitCents: number;
  currentInvoiceMonth: string;
  currentInvoiceTotalCents: number;
  currentInvoicePaidCents: number;
  currentInvoiceOpenCents: number;
  /** Ciclo operacional atual: última fatura fechada */
  closedInvoiceMonth: string;
  closedInvoiceDueDate: string;
  closedInvoiceTotalCents: number;
  closedInvoiceOpenCents: number;
  /** Ciclo operacional atual: fatura aberta acumulando compras feitas hoje */
  openInvoiceMonth: string;
  openInvoiceClosingDate: string;
  openInvoiceDueDate: string;
  openInvoiceTotalCents: number;
  openInvoiceOpenCents: number;
  /** Próxima fatura a pagar: fechada (se houver saldo em aberto) ou aberta */
  nextInvoiceMonth: string;
  createdAt: string;
  updatedAt: string;
}

export interface CardInvoiceSummary {
  cardId: string;
  cardName: string;
  cardColor: string;
  billingMonth: string;
  closingDate: string;
  dueDate: string;
  expensesCents: number;
  refundsCents: number;
  totalCents: number;
  paidCents: number;
  openCents: number;
  status: 'open' | 'partial' | 'paid' | 'empty';
}

export interface CategoryItem {
  id: string;
  userId: string;
  parentId: string | null;
  name: string;
  type: CategoryType;
  color: string;
  icon: string;
  auvpBucket: AuvpBucketKey | null;
  isSystem: boolean;
  archived: boolean;
  createdAt: string;
}

export interface TransactionItem {
  id: string;
  userId: string;
  type: TransactionType;
  description: string;
  amountCents: number;
  date: string;
  competenceMonth: string;
  billingMonth: string | null;
  status: TransactionStatus;
  paidAt: string | null;
  accountId: string | null;
  destinationAccountId: string | null;
  creditCardId: string | null;
  categoryId: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
  recurringRuleId: string | null;
  recurrencePeriod: string | null;
  importBatchId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  // Enriched fields
  accountName?: string | null;
  destinationAccountName?: string | null;
  creditCardName?: string | null;
  categoryName?: string | null;
  categoryColor?: string | null;
  categoryIcon?: string | null;
  parentCategoryName?: string | null;
}

export interface RecurringRuleItem {
  id: string;
  userId: string;
  description: string;
  type: 'income' | 'expense';
  amountCents: number;
  frequency: RecurringFrequency;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  dayOfWeek: number | null;
  startDate: string;
  endDate: string | null;
  accountId: string | null;
  creditCardId: string | null;
  categoryId: string | null;
  active: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  accountName?: string | null;
  creditCardName?: string | null;
  categoryName?: string | null;
  categoryColor?: string | null;
}

export interface BudgetProgressItem {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  categoryIcon: string;
  parentId: string | null;
  month: string;
  limitCents: number;
  spentCents: number;
  remainingCents: number;
  percentUsed: number;
  health: 'healthy' | 'warning' | 'critical' | 'exceeded';
}

export interface AuvpBudgetConfig {
  monthlyIncomeOverrideCents: number | null;
  buckets: Record<AuvpBucketKey, number>;
}

export interface AuvpBucketProgress {
  key: AuvpBucketKey;
  label: string;
  shortLabel: string;
  description: string;
  kind: 'expense' | 'saving';
  color: string;
  targetPercent: number;
  targetCents: number;
  actualCents: number;
  differenceCents: number;
  percentOfTarget: number;
  percentOfIncome: number;
  health: 'healthy' | 'warning' | 'critical' | 'exceeded';
  /** Parcela vinda de despesas categorizadas neste balde */
  expensesCents: number;
  /** Parcela automática vinda de transferências para investimento (Liberdade) ou aportes em caixinhas (Metas) */
  automaticCents: number;
}

export type AuvpIncomeSource =
  | 'actual'
  | 'projected'
  | 'previous_month'
  | 'override'
  | 'none';

export interface AuvpBudgetSummary {
  month: string;
  config: AuvpBudgetConfig;
  monthIncomeCents: number;
  projectedRecurringIncomeCents: number;
  previousMonthIncomeCents: number;
  incomeReferenceMonth: string | null;
  incomeBaseCents: number;
  incomeSource: AuvpIncomeSource;
  buckets: AuvpBucketProgress[];
  totalAllocatedCents: number;
  totalTargetCents: number;
  overallPercentUsed: number;
  unclassifiedCents: number;
  unclassifiedCount: number;
  investmentTransfersCents: number;
  goalContributionsCents: number;
}

export interface EmergencyFundConfig {
  targetMonths: number;
  costBasis: EmergencyCostBasis;
  lookbackMonths: number;
  manualMonthlyCostCents: number | null;
  accountIds: string[];
  goalIds: string[];
}

export interface EmergencyFundStatus {
  month: string;
  config: EmergencyFundConfig;
  isConfigured: boolean;
  currentReserveCents: number;
  monthlyCostCents: number;
  monthlyCostSource: 'manual' | 'average' | 'current_month' | 'none';
  monthsAnalyzed: number;
  targetReserveCents: number;
  monthsCovered: number;
  percentComplete: number;
  missingCents: number;
  status: 'unconfigured' | 'critical' | 'building' | 'almost' | 'complete';
  sources: Array<{
    kind: 'account' | 'goal';
    id: string;
    name: string;
    balanceCents: number;
  }>;
}

export interface GoalWithProgress {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  targetAmountCents: number;
  savedAmountCents: number;
  remainingCents: number;
  percentComplete: number;
  targetDate: string | null;
  linkedAccountId: string | null;
  linkedAccountName?: string | null;
  color: string;
  icon: string;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
  contributionsCount: number;
}

export interface GoalContributionItem {
  id: string;
  goalId: string;
  type: GoalContributionType;
  amountCents: number;
  date: string;
  accountId: string | null;
  accountName?: string | null;
  transactionId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface TransactionDescriptionSuggestion {
  description: string;
  type: 'income' | 'expense';
  categoryId: string | null;
  count: number;
  lastDate: string;
}

export interface FreeNowSummary {
  freeNowCents: number;
  liquidBalanceCents: number;
  liquidAccountsCount: number;
  overdueInvoicesOpenCents: number;
  closedInvoicesOpenCents: number;
  openInvoicesOpenCents: number;
  currentCycleInvoicesCents: number;
  pendingAccountExpensesCents: number;
  pendingAccountExpensesCount: number;
  referenceMonth: string;
}

export interface DueSoonItem {
  id: string;
  kind: 'invoice' | 'expense';
  title: string;
  subtitle: string;
  dueDate: string;
  daysUntilDue: number;
  isOverdue: boolean;
  amountCents: number;
  cardId?: string;
  cardName?: string;
  cardColor?: string;
  billingMonth?: string;
  defaultPaymentAccountId?: string | null;
  transactionId?: string;
  accountName?: string | null;
  categoryName?: string | null;
  categoryColor?: string | null;
}

export interface DashboardData {
  month: string;
  freeNow: FreeNowSummary;
  dueSoon: DueSoonItem[];
  summary: {
    totalBalanceCents: number;
    monthIncomeCents: number;
    monthExpenseCents: number;
    monthBalanceCents: number;
    openInvoicesTotalCents: number;
    pendingIncomeCents: number;
    pendingExpenseCents: number;
  };
  expensesByCategory: Array<{
    categoryId: string | null;
    categoryName: string;
    color: string;
    totalCents: number;
    percent: number;
  }>;
  evolutionLast6Months: Array<{
    month: string;
    label: string;
    incomeCents: number;
    expenseCents: number;
    balanceCents: number;
  }>;
  upcomingInvoices: Array<{
    month: string;
    label: string;
    totalCents: number;
    byCard: Array<{
      cardId: string;
      cardName: string;
      color: string;
      committedCents: number;
      projectedRecurringCents: number;
      totalCents: number;
    }>;
  }>;
  recentTransactions: TransactionItem[];
  budgetHighlights: BudgetProgressItem[];
  auvpBudget: AuvpBudgetSummary;
  emergencyFund: EmergencyFundStatus;
}

export type DueAlertKind =
  | 'invoice_closing'
  | 'invoice_due'
  | 'fixed_expense'
  | 'obligation';

export type DueAlertChannel = 'telegram' | 'discord' | 'webhook';

export interface DueAlertItem {
  id: string;
  kind: DueAlertKind;
  title: string;
  subtitle: string;
  eventDate: string;
  daysUntil: number;
  isOverdue: boolean;
  amountCents: number;
  actionPath: string;
}

export interface DueAlertsConfigView {
  enabled: boolean;
  daysAhead: number;
  includeInvoiceClosing: boolean;
  includeInvoiceDue: boolean;
  includeFixedExpenses: boolean;
  includeObligations: boolean;
  inAppEnabled: boolean;
  checkIntervalMinutes: number;
  telegram: {
    enabled: boolean;
    chatId: string;
    hasBotToken: boolean;
  };
  discord: {
    enabled: boolean;
    hasWebhookUrl: boolean;
    webhookHint: string | null;
  };
  webhook: {
    enabled: boolean;
    url: string;
    hasSecret: boolean;
  };
}

export interface DueAlertsDeliveryLogEntry {
  id: string;
  channel: DueAlertChannel;
  status: 'sent' | 'failed';
  itemCount: number;
  isTest: boolean;
  error: string | null;
  sentAt: string;
}

export interface DueAlertsActiveResponse {
  generatedAt: string;
  daysAhead: number;
  inAppEnabled: boolean;
  items: DueAlertItem[];
  counts: {
    total: number;
    overdue: number;
    invoiceClosing: number;
    invoiceDue: number;
    fixedExpense: number;
    obligation: number;
  };
  lastAutoCheckAt: string | null;
  recentDeliveries: DueAlertsDeliveryLogEntry[];
}

export interface SystemVersionInfo {
  name: string;
  version: string;
  commit: string;
  shortCommit: string;
  branch: string;
  builtAt: string | null;
  startedAt: string;
  uptimeSeconds: number;
  nodeVersion: string;
  environment: string;
}

export interface AutoBackupConfig {
  enabled: boolean;
  intervalHours: number;
  retentionCount: number;
  staleWarningDays: number;
}

export interface AutoBackupSnapshotInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AutoBackupStatusResponse {
  config: AutoBackupConfig;
  supported: boolean;
  backupDir: string | null;
  lastBackupAt: string | null;
  lastBackupSource: 'auto' | 'manual_db' | 'manual_json' | null;
  lastBackupFilename: string | null;
  lastBackupSizeBytes: number | null;
  lastError: string | null;
  lastErrorAt: string | null;
  daysSinceLastBackup: number | null;
  isStale: boolean;
  snapshots: AutoBackupSnapshotInfo[];
}

export interface ResetFinancialDataResponse {
  ok: boolean;
  safetySnapshot: AutoBackupSnapshotInfo | null;
  removed: {
    accounts: number;
    creditCards: number;
    transactions: number;
    obligations: number;
    budgets: number;
    goals: number;
    recurringRules: number;
  };
  categoriesSeeded: number;
}
