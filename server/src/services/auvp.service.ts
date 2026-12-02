import { and, eq, gte, inArray, lt, lte } from 'drizzle-orm';
import { addMonthsYM, getCurrentYearMonth } from '@shared/formatters.js';
import {
  AUVP_BUCKETS,
  DEFAULT_AUVP_BUCKET_PERCENTS,
  type AuvpBucketKey,
  type AuvpBucketProgress,
  type AuvpBudgetConfig,
  type AuvpBudgetSummary,
  type AuvpIncomeSource,
  type EmergencyFundConfig,
  type EmergencyFundStatus,
} from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  appSettings,
  categories,
  goalContributions,
  goals,
  recurringRules,
  recurringSkips,
  transactions,
} from '../db/schema.js';
import { listAccountsWithBalances } from './balance.service.js';
import { getRuleOccurrencesForMonth } from './recurring.service.js';

export const AUVP_BUDGET_CONFIG_KEY = 'auvp_budget_config';
export const EMERGENCY_FUND_CONFIG_KEY = 'emergency_fund_config';

export const DEFAULT_AUVP_BUDGET_CONFIG: AuvpBudgetConfig = {
  monthlyIncomeOverrideCents: null,
  buckets: { ...DEFAULT_AUVP_BUCKET_PERCENTS },
};

export const DEFAULT_EMERGENCY_FUND_CONFIG: EmergencyFundConfig = {
  targetMonths: 6,
  costBasis: 'all',
  lookbackMonths: 3,
  manualMonthlyCostCents: null,
  accountIds: [],
  goalIds: [],
};

function readSettingJson<T>(db: AppDatabase, key: string): Partial<T> | null {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

function writeSettingJson(db: AppDatabase, key: string, value: unknown): void {
  const now = new Date().toISOString();
  const serialized = JSON.stringify(value);
  db.insert(appSettings)
    .values({ key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: serialized, updatedAt: now },
    })
    .run();
}

export function getAuvpBudgetConfig(db: AppDatabase): AuvpBudgetConfig {
  const stored = readSettingJson<AuvpBudgetConfig>(db, AUVP_BUDGET_CONFIG_KEY);
  return {
    monthlyIncomeOverrideCents:
      typeof stored?.monthlyIncomeOverrideCents === 'number' &&
      stored.monthlyIncomeOverrideCents > 0
        ? stored.monthlyIncomeOverrideCents
        : null,
    buckets: {
      ...DEFAULT_AUVP_BUCKET_PERCENTS,
      ...(stored?.buckets || {}),
    },
  };
}

export function saveAuvpBudgetConfig(
  db: AppDatabase,
  input: {
    monthlyIncomeOverrideCents?: number | null;
    buckets: Record<AuvpBucketKey, number>;
  }
): AuvpBudgetConfig {
  const normalized: AuvpBudgetConfig = {
    monthlyIncomeOverrideCents:
      input.monthlyIncomeOverrideCents && input.monthlyIncomeOverrideCents > 0
        ? input.monthlyIncomeOverrideCents
        : null,
    buckets: {
      fixed_costs: input.buckets.fixed_costs,
      financial_freedom: input.buckets.financial_freedom,
      goals: input.buckets.goals,
      comfort: input.buckets.comfort,
      pleasures: input.buckets.pleasures,
      knowledge: input.buckets.knowledge,
    },
  };
  writeSettingJson(db, AUVP_BUDGET_CONFIG_KEY, normalized);
  return normalized;
}

export function getEmergencyFundConfig(db: AppDatabase): EmergencyFundConfig {
  const stored = readSettingJson<EmergencyFundConfig>(
    db,
    EMERGENCY_FUND_CONFIG_KEY
  );
  return {
    targetMonths:
      typeof stored?.targetMonths === 'number' && stored.targetMonths >= 1
        ? Math.min(36, Math.round(stored.targetMonths))
        : DEFAULT_EMERGENCY_FUND_CONFIG.targetMonths,
    costBasis:
      stored?.costBasis === 'fixed_costs' || stored?.costBasis === 'all'
        ? stored.costBasis
        : DEFAULT_EMERGENCY_FUND_CONFIG.costBasis,
    lookbackMonths:
      typeof stored?.lookbackMonths === 'number' && stored.lookbackMonths >= 1
        ? Math.min(12, Math.round(stored.lookbackMonths))
        : DEFAULT_EMERGENCY_FUND_CONFIG.lookbackMonths,
    manualMonthlyCostCents:
      typeof stored?.manualMonthlyCostCents === 'number' &&
      stored.manualMonthlyCostCents > 0
        ? stored.manualMonthlyCostCents
        : null,
    accountIds: Array.isArray(stored?.accountIds)
      ? stored.accountIds.filter((id): id is string => typeof id === 'string')
      : [],
    goalIds: Array.isArray(stored?.goalIds)
      ? stored.goalIds.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

export function saveEmergencyFundConfig(
  db: AppDatabase,
  input: {
    targetMonths: number;
    costBasis: 'all' | 'fixed_costs';
    lookbackMonths: number;
    manualMonthlyCostCents?: number | null;
    accountIds: string[];
    goalIds: string[];
  }
): EmergencyFundConfig {
  const normalized: EmergencyFundConfig = {
    targetMonths: input.targetMonths,
    costBasis: input.costBasis,
    lookbackMonths: input.lookbackMonths,
    manualMonthlyCostCents:
      input.manualMonthlyCostCents && input.manualMonthlyCostCents > 0
        ? input.manualMonthlyCostCents
        : null,
    accountIds: Array.from(new Set(input.accountIds)),
    goalIds: Array.from(new Set(input.goalIds)),
  };
  writeSettingJson(db, EMERGENCY_FUND_CONFIG_KEY, normalized);
  return normalized;
}

/**
 * Classifica saúde do balde AUVP:
 * - Baldes de gasto (teto): <=75% healthy, <=95% warning, <=100% critical, >100% exceeded.
 * - Baldes de construção (Liberdade Financeira / Metas — "pague-se primeiro"):
 *   >=100% healthy (meta batida), >=60% warning, <60% critical.
 */
export function classifyAuvpBucketHealth(
  kind: 'expense' | 'saving',
  percentOfTarget: number
): 'healthy' | 'warning' | 'critical' | 'exceeded' {
  if (kind === 'saving') {
    if (percentOfTarget >= 100) return 'healthy';
    if (percentOfTarget >= 60) return 'warning';
    return 'critical';
  }
  if (percentOfTarget > 100) return 'exceeded';
  if (percentOfTarget > 95) return 'critical';
  if (percentOfTarget > 75) return 'warning';
  return 'healthy';
}

export function resolveCategoryAuvpBucket(
  categoryId: string | null,
  catMap: Map<string, { parentId: string | null; auvpBucket: AuvpBucketKey | null }>
): AuvpBucketKey | null {
  if (!categoryId) return null;
  const cat = catMap.get(categoryId);
  if (!cat) return null;
  if (cat.auvpBucket) return cat.auvpBucket;
  if (cat.parentId) {
    return catMap.get(cat.parentId)?.auvpBucket ?? null;
  }
  return null;
}

/**
 * Regra pura de renda-base inteligente dos 6 Baldes:
 * 1. Override manual (se configurado).
 * 2. MAX(receita realizada do mês, receitas recorrentes previstas do mês).
 *    - Evita queda brusca dos tetos quando cai um PIX pequeno antes do salário.
 * 3. Fallback para a receita total do último mês fechado com receita.
 */
export function resolveAuvpIncomeBase(params: {
  month: string;
  overrideCents: number | null;
  realizedMonthIncomeCents: number;
  projectedRecurringIncomeCents: number;
  previousMonthIncomeCents: number;
  previousMonthYM: string | null;
}): {
  incomeBaseCents: number;
  incomeSource: AuvpIncomeSource;
  incomeReferenceMonth: string | null;
} {
  if (params.overrideCents && params.overrideCents > 0) {
    return {
      incomeBaseCents: params.overrideCents,
      incomeSource: 'override',
      incomeReferenceMonth: null,
    };
  }

  const realized = Math.max(0, params.realizedMonthIncomeCents);
  const projected = Math.max(0, params.projectedRecurringIncomeCents);
  const bestCurrent = Math.max(realized, projected);

  if (bestCurrent > 0) {
    if (realized >= projected) {
      return {
        incomeBaseCents: realized,
        incomeSource: 'actual',
        incomeReferenceMonth: params.month,
      };
    }
    return {
      incomeBaseCents: projected,
      incomeSource: 'projected',
      incomeReferenceMonth: params.month,
    };
  }

  if (params.previousMonthIncomeCents > 0) {
    return {
      incomeBaseCents: params.previousMonthIncomeCents,
      incomeSource: 'previous_month',
      incomeReferenceMonth: params.previousMonthYM,
    };
  }

  return {
    incomeBaseCents: 0,
    incomeSource: 'none',
    incomeReferenceMonth: null,
  };
}

export function buildAuvpBudgetSummary(
  db: AppDatabase,
  month = getCurrentYearMonth()
): AuvpBudgetSummary {
  const config = getAuvpBudgetConfig(db);
  const allCategories = db.select().from(categories).all();
  const catMap = new Map(
    allCategories.map((c) => [
      c.id,
      { parentId: c.parentId, auvpBucket: c.auvpBucket ?? null },
    ])
  );
  const allAccounts = db.select().from(accounts).all();
  const accMap = new Map(allAccounts.map((a) => [a.id, a]));

  const monthTx = db
    .select()
    .from(transactions)
    .where(eq(transactions.competenceMonth, month))
    .all();

  const monthGoalContribs = db
    .select()
    .from(goalContributions)
    .where(
      and(
        gte(goalContributions.date, `${month}-01`),
        lte(goalContributions.date, `${month}-31`)
      )
    )
    .all();

  // Evita dupla contagem quando um aporte em meta também gerou uma transferência entre contas
  const goalContribTxIds = new Set(
    monthGoalContribs
      .map((c) => c.transactionId)
      .filter((id): id is string => Boolean(id))
  );

  let monthIncomeCents = 0;
  let unclassifiedCents = 0;
  let unclassifiedCount = 0;
  let netInvestmentTransfers = 0;

  const expenseByBucket: Record<AuvpBucketKey, number> = {
    fixed_costs: 0,
    financial_freedom: 0,
    goals: 0,
    comfort: 0,
    pleasures: 0,
    knowledge: 0,
  };

  for (const tx of monthTx) {
    if (tx.type === 'income') {
      if (tx.status === 'paid') {
        monthIncomeCents += tx.amountCents;
      }
    } else if (tx.type === 'expense') {
      const bucket = resolveCategoryAuvpBucket(tx.categoryId, catMap);
      if (bucket) {
        expenseByBucket[bucket] += tx.amountCents;
      } else {
        unclassifiedCents += tx.amountCents;
        unclassifiedCount += 1;
      }
    } else if (tx.type === 'transfer') {
      if (goalContribTxIds.has(tx.id)) continue;
      const orig = tx.accountId ? accMap.get(tx.accountId) : null;
      const dest = tx.destinationAccountId
        ? accMap.get(tx.destinationAccountId)
        : null;
      if (dest?.type === 'investment' && orig?.type !== 'investment') {
        netInvestmentTransfers += tx.amountCents;
      } else if (orig?.type === 'investment' && dest?.type !== 'investment') {
        netInvestmentTransfers -= tx.amountCents;
      }
    }
  }

  let netGoalContribs = 0;
  for (const c of monthGoalContribs) {
    netGoalContribs += c.type === 'deposit' ? c.amountCents : -c.amountCents;
  }

  const investmentTransfersCents = Math.max(0, netInvestmentTransfers);
  const goalContributionsCents = Math.max(0, netGoalContribs);

  // Receitas recorrentes previstas do mês (respeitando ocorrências puladas e valores ajustados)
  const activeIncomeRules = db
    .select()
    .from(recurringRules)
    .where(
      and(eq(recurringRules.active, true), eq(recurringRules.type, 'income'))
    )
    .all();

  const skippedRecurringKeys = new Set(
    db
      .select({
        recurringRuleId: recurringSkips.recurringRuleId,
        recurrencePeriod: recurringSkips.recurrencePeriod,
      })
      .from(recurringSkips)
      .all()
      .map((s) => `${s.recurringRuleId}::${s.recurrencePeriod}`)
  );

  const monthIncomeByRecKey = new Map<string, number>();
  for (const tx of monthTx) {
    if (tx.type === 'income' && tx.recurringRuleId && tx.recurrencePeriod) {
      monthIncomeByRecKey.set(
        `${tx.recurringRuleId}::${tx.recurrencePeriod}`,
        tx.amountCents
      );
    }
  }

  let projectedRecurringIncomeCents = 0;
  for (const rule of activeIncomeRules) {
    const occs = getRuleOccurrencesForMonth(rule, month);
    for (const occ of occs) {
      const occKey = `${rule.id}::${occ.period}`;
      if (skippedRecurringKeys.has(occKey)) continue;
      projectedRecurringIncomeCents +=
        monthIncomeByRecKey.get(occKey) ?? rule.amountCents;
    }
  }

  // Fallback: receita total do último mês fechado com receita realizada
  const pastIncomeRows = db
    .select({
      competenceMonth: transactions.competenceMonth,
      amountCents: transactions.amountCents,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.type, 'income'),
        eq(transactions.status, 'paid'),
        lt(transactions.competenceMonth, month)
      )
    )
    .all();

  const pastIncomeByMonth = new Map<string, number>();
  for (const row of pastIncomeRows) {
    pastIncomeByMonth.set(
      row.competenceMonth,
      (pastIncomeByMonth.get(row.competenceMonth) || 0) + row.amountCents
    );
  }
  const latestClosedIncome = Array.from(pastIncomeByMonth.entries())
    .filter(([, total]) => total > 0)
    .sort((a, b) => (a[0] > b[0] ? -1 : 1))[0];
  const previousMonthYM = latestClosedIncome?.[0] ?? null;
  const previousMonthIncomeCents = latestClosedIncome?.[1] ?? 0;

  const { incomeBaseCents, incomeSource, incomeReferenceMonth } =
    resolveAuvpIncomeBase({
      month,
      overrideCents: config.monthlyIncomeOverrideCents,
      realizedMonthIncomeCents: monthIncomeCents,
      projectedRecurringIncomeCents,
      previousMonthIncomeCents,
      previousMonthYM,
    });

  const buckets: AuvpBucketProgress[] = AUVP_BUCKETS.map((meta) => {
    const targetPercent = config.buckets[meta.key];
    const targetCents = Math.round((incomeBaseCents * targetPercent) / 100);
    const expensesCents = expenseByBucket[meta.key];
    const automaticCents =
      meta.key === 'financial_freedom'
        ? investmentTransfersCents
        : meta.key === 'goals'
          ? goalContributionsCents
          : 0;
    const actualCents = expensesCents + automaticCents;
    const differenceCents = targetCents - actualCents;
    const percentOfTarget =
      targetCents > 0
        ? Math.round((actualCents / targetCents) * 1000) / 10
        : actualCents > 0
          ? 100
          : 0;
    const percentOfIncome =
      incomeBaseCents > 0
        ? Math.round((actualCents / incomeBaseCents) * 1000) / 10
        : 0;

    return {
      key: meta.key,
      label: meta.label,
      shortLabel: meta.shortLabel,
      description: meta.description,
      kind: meta.kind,
      color: meta.color,
      targetPercent,
      targetCents,
      actualCents,
      differenceCents,
      percentOfTarget,
      percentOfIncome,
      health: classifyAuvpBucketHealth(meta.kind, percentOfTarget),
      expensesCents,
      automaticCents,
    };
  });

  const totalAllocatedCents =
    buckets.reduce((sum, b) => sum + b.actualCents, 0) + unclassifiedCents;
  const totalTargetCents = incomeBaseCents;
  const overallPercentUsed =
    incomeBaseCents > 0
      ? Math.round((totalAllocatedCents / incomeBaseCents) * 1000) / 10
      : 0;

  return {
    month,
    config,
    monthIncomeCents,
    projectedRecurringIncomeCents,
    previousMonthIncomeCents,
    incomeReferenceMonth,
    incomeBaseCents,
    incomeSource,
    buckets,
    totalAllocatedCents,
    totalTargetCents,
    overallPercentUsed,
    unclassifiedCents,
    unclassifiedCount,
    investmentTransfersCents,
    goalContributionsCents,
  };
}

export function buildEmergencyFundStatus(
  db: AppDatabase,
  referenceMonth = getCurrentYearMonth()
): EmergencyFundStatus {
  const config = getEmergencyFundConfig(db);

  // 1. Soma do saldo atual nas fontes configuradas (sem dupla contagem conta <-> meta vinculada)
  const activeAccounts = listAccountsWithBalances(db, { includeArchived: false });
  const accById = new Map(activeAccounts.map((a) => [a.id, a]));
  const selectedAccountSet = new Set(config.accountIds);

  const sources: EmergencyFundStatus['sources'] = [];
  for (const accId of config.accountIds) {
    const acc = accById.get(accId);
    if (!acc) continue;
    sources.push({
      kind: 'account',
      id: acc.id,
      name: acc.name,
      balanceCents: Math.max(0, acc.currentBalanceCents),
    });
  }

  if (config.goalIds.length > 0) {
    const allGoals = db.select().from(goals).all();
    const goalById = new Map(
      allGoals.filter((g) => g.status !== 'archived').map((g) => [g.id, g])
    );
    const allContribs = db.select().from(goalContributions).all();
    const savedByGoal = new Map<string, number>();
    for (const c of allContribs) {
      const prev = savedByGoal.get(c.goalId) || 0;
      savedByGoal.set(
        c.goalId,
        prev + (c.type === 'deposit' ? c.amountCents : -c.amountCents)
      );
    }

    for (const goalId of config.goalIds) {
      const goal = goalById.get(goalId);
      if (!goal) continue;
      if (goal.linkedAccountId && selectedAccountSet.has(goal.linkedAccountId)) {
        // A conta vinculada já está contabilizada integralmente
        continue;
      }
      sources.push({
        kind: 'goal',
        id: goal.id,
        name: goal.name,
        balanceCents: Math.max(0, savedByGoal.get(goal.id) || 0),
      });
    }
  }

  const currentReserveCents = sources.reduce(
    (sum, s) => sum + s.balanceCents,
    0
  );
  const isConfigured = sources.length > 0;

  // 2. Custo de vida mensal base (manual ou média real dos meses com despesas na janela)
  let monthlyCostCents = 0;
  let monthlyCostSource: EmergencyFundStatus['monthlyCostSource'] = 'none';
  let monthsAnalyzed = 0;

  if (config.manualMonthlyCostCents && config.manualMonthlyCostCents > 0) {
    monthlyCostCents = config.manualMonthlyCostCents;
    monthlyCostSource = 'manual';
  } else {
    const windowMonths = Array.from({ length: config.lookbackMonths }, (_, i) =>
      addMonthsYM(referenceMonth, -(config.lookbackMonths - 1 - i))
    );

    const windowExpenses = db
      .select({
        competenceMonth: transactions.competenceMonth,
        amountCents: transactions.amountCents,
        categoryId: transactions.categoryId,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'expense'),
          inArray(transactions.competenceMonth, windowMonths)
        )
      )
      .all();

    let catMap: Map<
      string,
      { parentId: string | null; auvpBucket: AuvpBucketKey | null }
    > | null = null;
    if (config.costBasis === 'fixed_costs') {
      const allCats = db.select().from(categories).all();
      catMap = new Map(
        allCats.map((c) => [
          c.id,
          { parentId: c.parentId, auvpBucket: c.auvpBucket ?? null },
        ])
      );
    }

    const totalByMonth = new Map<string, number>();
    for (const tx of windowExpenses) {
      if (
        config.costBasis === 'fixed_costs' &&
        catMap &&
        resolveCategoryAuvpBucket(tx.categoryId, catMap) !== 'fixed_costs'
      ) {
        continue;
      }
      totalByMonth.set(
        tx.competenceMonth,
        (totalByMonth.get(tx.competenceMonth) || 0) + tx.amountCents
      );
    }

    const activeMonths = Array.from(totalByMonth.entries()).filter(
      ([, total]) => total > 0
    );

    if (activeMonths.length > 0) {
      const totalSum = activeMonths.reduce((sum, [, v]) => sum + v, 0);
      monthlyCostCents = Math.round(totalSum / activeMonths.length);
      monthsAnalyzed = activeMonths.length;
      monthlyCostSource =
        activeMonths.length === 1 && activeMonths[0][0] === referenceMonth
          ? 'current_month'
          : 'average';
    }
  }

  // 3. Termômetro: meses cobertos, alvo e status
  const targetReserveCents = monthlyCostCents * config.targetMonths;
  const monthsCovered =
    monthlyCostCents > 0
      ? Math.round((currentReserveCents / monthlyCostCents) * 10) / 10
      : 0;
  const percentComplete =
    targetReserveCents > 0
      ? Math.round((currentReserveCents / targetReserveCents) * 1000) / 10
      : 0;
  const missingCents = Math.max(0, targetReserveCents - currentReserveCents);

  let status: EmergencyFundStatus['status'];
  if (!isConfigured || monthlyCostCents === 0) {
    status = 'unconfigured';
  } else if (currentReserveCents >= targetReserveCents) {
    status = 'complete';
  } else if (percentComplete >= 75) {
    status = 'almost';
  } else if (percentComplete >= 35) {
    status = 'building';
  } else {
    status = 'critical';
  }

  return {
    month: referenceMonth,
    config,
    isConfigured,
    currentReserveCents,
    monthlyCostCents,
    monthlyCostSource,
    monthsAnalyzed,
    targetReserveCents,
    monthsCovered,
    percentComplete,
    missingCents,
    status,
    sources,
  };
}
