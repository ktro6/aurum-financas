import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  addMonthsYM,
  clampDayToMonth,
  daysInMonth,
  getCurrentYearMonth,
} from '@shared/formatters.js';
import type { AppDatabase } from '../db/index.js';
import {
  creditCards,
  recurringRules,
  recurringSkips,
  transactions,
} from '../db/schema.js';
import { calculateBillingMonth } from './card.service.js';

export interface RecurringOccurrence {
  ruleId: string;
  date: string;
  period: string;
  billingMonth: string | null;
  competenceMonth: string;
}

export const STRICT_YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export class RecurringValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecurringValidationError';
  }
}

export function assertValidMaterializeMonth(targetYM: string): string {
  const match = STRICT_YEAR_MONTH_RE.exec(targetYM);
  if (!match) {
    throw new RecurringValidationError('Mês inválido (esperado AAAA-MM).');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const [curY, curM] = getCurrentYearMonth().split('-').map(Number);
  const deltaMonths = (year - curY) * 12 + (month - curM);
  if (deltaMonths < -60 || deltaMonths > 12) {
    throw new RecurringValidationError(
      'Mês fora da janela permitida para materialização.'
    );
  }
  return `${match[1]}-${match[2]}`;
}

function getDateCandidatesInCalendarMonth(
  rule: typeof recurringRules.$inferSelect,
  calendarYM: string
): Array<{ date: string; period: string }> {
  const match = STRICT_YEAR_MONTH_RE.exec(calendarYM);
  if (!match) return [];
  const y = Number(match[1]);
  const m = Number(match[2]);
  const canonicalYM = `${match[1]}-${match[2]}`;
  const results: Array<{ date: string; period: string }> = [];

  if (rule.frequency === 'monthly') {
    const day = rule.dayOfMonth ?? Number(rule.startDate.slice(8, 10));
    const date = clampDayToMonth(y, m, day);
    results.push({ date, period: canonicalYM });
  } else if (rule.frequency === 'yearly') {
    const targetMonth = rule.monthOfYear ?? Number(rule.startDate.slice(5, 7));
    if (m === targetMonth) {
      const day = rule.dayOfMonth ?? Number(rule.startDate.slice(8, 10));
      const date = clampDayToMonth(y, m, day);
      results.push({ date, period: String(y) });
    }
  } else if (rule.frequency === 'weekly') {
    const targetDow =
      rule.dayOfWeek ?? new Date(`${rule.startDate}T12:00:00Z`).getUTCDay();
    const totalDays = daysInMonth(y, m);
    for (let d = 1; d <= totalDays; d++) {
      const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = new Date(`${iso}T12:00:00Z`).getUTCDay();
      if (dow === targetDow) {
        results.push({ date: iso, period: iso });
      }
    }
  }

  return results.filter((c) => {
    if (c.date < rule.startDate) return false;
    if (rule.endDate && c.date > rule.endDate) return false;
    return true;
  });
}

/**
 * Calcula as ocorrências de uma regra recorrente para um mês de competência/fatura ("YYYY-MM").
 */
export function getRuleOccurrencesForMonth(
  rule: typeof recurringRules.$inferSelect,
  targetYM: string,
  card?: { closingDay: number; dueDay: number } | null
): RecurringOccurrence[] {
  if (!rule.active) return [];

  if (card && rule.creditCardId) {
    // Uma compra no cartão que vence em targetYM pode ocorrer em targetYM-2, targetYM-1 ou targetYM
    const monthsToCheck = [
      addMonthsYM(targetYM, -2),
      addMonthsYM(targetYM, -1),
      targetYM,
    ];
    const seen = new Set<string>();
    const matches: RecurringOccurrence[] = [];

    for (const calYM of monthsToCheck) {
      for (const cand of getDateCandidatesInCalendarMonth(rule, calYM)) {
        const bMonth = calculateBillingMonth(
          cand.date,
          card.closingDay,
          card.dueDay
        );
        if (bMonth === targetYM && !seen.has(cand.period)) {
          seen.add(cand.period);
          matches.push({
            ruleId: rule.id,
            date: cand.date,
            period: cand.period,
            billingMonth: bMonth,
            competenceMonth: bMonth,
          });
        }
      }
    }
    return matches;
  }

  return getDateCandidatesInCalendarMonth(rule, targetYM).map((cand) => ({
    ruleId: rule.id,
    date: cand.date,
    period: cand.period,
    billingMonth: null,
    competenceMonth: targetYM,
  }));
}

/**
 * Registra um tombstone permanente para uma ocorrência recorrente excluída pelo usuário,
 * impedindo que a geração automática volte a recriá-la.
 */
export function recordRecurringSkip(
  db: AppDatabase,
  params: {
    recurringRuleId: string;
    recurrencePeriod: string;
    competenceMonth: string;
  }
): void {
  db.insert(recurringSkips)
    .values({
      id: crypto.randomUUID(),
      recurringRuleId: params.recurringRuleId,
      recurrencePeriod: params.recurrencePeriod,
      competenceMonth: params.competenceMonth,
      skippedAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .run();
}

/**
 * Gera lançamentos pendentes no banco de forma 100% idempotente e protegida contra
 * concorrência (via índice único + ON CONFLICT DO NOTHING) e contra recriação de
 * ocorrências deletadas pelo usuário (via tabela recurring_skips).
 */
export function materializeRecurringForMonth(
  db: AppDatabase,
  userId: string,
  targetYM: string
): { createdCount: number } {
  const canonicalYM = assertValidMaterializeMonth(targetYM);

  const activeRules = db
    .select()
    .from(recurringRules)
    .where(eq(recurringRules.active, true))
    .all();

  if (activeRules.length === 0) return { createdCount: 0 };

  const cards = db.select().from(creditCards).all();
  const cardMap = new Map(cards.map((c) => [c.id, c]));

  const existingTx = db
    .select({
      recurringRuleId: transactions.recurringRuleId,
      recurrencePeriod: transactions.recurrencePeriod,
    })
    .from(transactions)
    .all();

  const skippedRows = db
    .select({
      recurringRuleId: recurringSkips.recurringRuleId,
      recurrencePeriod: recurringSkips.recurrencePeriod,
    })
    .from(recurringSkips)
    .all();

  const blockedKeys = new Set<string>();
  for (const t of existingTx) {
    if (t.recurringRuleId && t.recurrencePeriod) {
      blockedKeys.add(`${t.recurringRuleId}::${t.recurrencePeriod}`);
    }
  }
  for (const s of skippedRows) {
    blockedKeys.add(`${s.recurringRuleId}::${s.recurrencePeriod}`);
  }

  const now = new Date().toISOString();
  let createdCount = 0;

  db.transaction((tx) => {
    for (const rule of activeRules) {
      const card = rule.creditCardId ? cardMap.get(rule.creditCardId) : null;
      const occurrences = getRuleOccurrencesForMonth(rule, canonicalYM, card);

      for (const occ of occurrences) {
        const key = `${rule.id}::${occ.period}`;
        if (blockedKeys.has(key)) continue;

        const result = tx
          .insert(transactions)
          .values({
            id: crypto.randomUUID(),
            userId,
            type: rule.type,
            description: rule.description,
            amountCents: rule.amountCents,
            date: occ.date,
            competenceMonth: occ.competenceMonth,
            billingMonth: occ.billingMonth,
            status: 'pending',
            paidAt: null,
            accountId: rule.creditCardId ? null : rule.accountId,
            destinationAccountId: null,
            creditCardId: rule.creditCardId,
            categoryId: rule.categoryId,
            recurringRuleId: rule.id,
            recurrencePeriod: occ.period,
            notes: rule.notes,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run();

        blockedKeys.add(key);
        if (result.changes > 0) {
          createdCount++;
        }
      }
    }
  });

  return { createdCount };
}

/**
 * Materializa imediatamente as ocorrências vigentes ao criar uma nova regra recorrente ativa.
 */
export function materializeForNewRecurringRule(
  db: AppDatabase,
  userId: string,
  rule: typeof recurringRules.$inferSelect,
  referenceYM = getCurrentYearMonth()
): { createdCount: number } {
  if (!rule.active) return { createdCount: 0 };

  let createdCount = materializeRecurringForMonth(
    db,
    userId,
    referenceYM
  ).createdCount;

  // Se for uma assinatura em cartão de crédito cuja cobrança deste mês entra na fatura seguinte,
  // garante materialização também no mês dessa fatura.
  if (rule.creditCardId) {
    const card = db
      .select()
      .from(creditCards)
      .where(eq(creditCards.id, rule.creditCardId))
      .get();
    if (card) {
      const nextMonth = addMonthsYM(referenceYM, 1);
      createdCount += materializeRecurringForMonth(
        db,
        userId,
        nextMonth
      ).createdCount;
    }
  }

  return { createdCount };
}
