import crypto from 'node:crypto';
import { addMonthsISO, addMonthsYM } from '@shared/formatters.js';
import { calculateBillingMonth } from './card.service.js';

/**
 * Divide um valor inteiro em centavos em N parcelas sem perder nem criar centavos.
 * Ex: splitInstallmentAmounts(10000, 3) => [3334, 3333, 3333] (soma exata = 10000).
 */
export function splitInstallmentAmounts(
  totalCents: number,
  installments: number
): number[] {
  if (!Number.isInteger(totalCents) || totalCents <= 0) {
    throw new Error('Valor total em centavos deve ser inteiro positivo.');
  }
  if (!Number.isInteger(installments) || installments < 1) {
    throw new Error('Número de parcelas deve ser inteiro >= 1.');
  }
  if (installments === 1) {
    return [totalCents];
  }

  const base = Math.floor(totalCents / installments);
  const remainder = totalCents % installments;

  return Array.from({ length: installments }, (_, idx) =>
    idx < remainder ? base + 1 : base
  );
}

export interface BuildInstallmentsInput {
  userId: string;
  type: 'income' | 'expense';
  description: string;
  amountCents: number;
  amountMode?: 'total' | 'per_installment';
  date: string; // YYYY-MM-DD
  status: 'paid' | 'pending';
  accountId: string | null;
  creditCard?: {
    id: string;
    closingDay: number;
    dueDay: number;
  } | null;
  billingMonthOverride?: string | null;
  categoryId: string | null;
  installments: number;
  notes?: string | null;
}

export interface BuiltTransactionRow {
  id: string;
  userId: string;
  type: 'income' | 'expense';
  description: string;
  amountCents: number;
  date: string;
  competenceMonth: string;
  billingMonth: string | null;
  status: 'paid' | 'pending';
  paidAt: string | null;
  accountId: string | null;
  destinationAccountId: null;
  creditCardId: string | null;
  categoryId: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Gera os registros de lançamento (à vista ou parcelados) com installmentGroupId
 * e cálculo automático da fatura mensal quando vinculados a cartão de crédito.
 */
export function buildInstallmentTransactions(
  input: BuildInstallmentsInput
): BuiltTransactionRow[] {
  const now = new Date().toISOString();
  const count = Math.max(1, input.installments);
  const amounts =
    input.amountMode === 'per_installment'
      ? Array.from({ length: count }, () => input.amountCents)
      : splitInstallmentAmounts(input.amountCents, count);

  const groupId = count > 1 ? crypto.randomUUID() : null;
  const firstBillingMonth = input.creditCard
    ? input.billingMonthOverride ||
      calculateBillingMonth(
        input.date,
        input.creditCard.closingDay,
        input.creditCard.dueDay
      )
    : null;

  return amounts.map((parcelCents, idx) => {
    const num = idx + 1;

    if (input.creditCard && firstBillingMonth) {
      const billingMonth = addMonthsYM(firstBillingMonth, idx);
      return {
        id: crypto.randomUUID(),
        userId: input.userId,
        type: input.type,
        description: input.description,
        amountCents: parcelCents,
        date: input.date,
        competenceMonth: billingMonth,
        billingMonth,
        status: 'paid',
        paidAt: input.date,
        accountId: null,
        destinationAccountId: null,
        creditCardId: input.creditCard.id,
        categoryId: input.categoryId,
        installmentGroupId: groupId,
        installmentNumber: count > 1 ? num : null,
        installmentTotal: count > 1 ? count : null,
        notes: input.notes ?? null,
        createdAt: now,
        updatedAt: now,
      };
    }

    const txDate = idx === 0 ? input.date : addMonthsISO(input.date, idx);
    const txStatus: 'paid' | 'pending' = idx === 0 ? input.status : 'pending';

    return {
      id: crypto.randomUUID(),
      userId: input.userId,
      type: input.type,
      description: input.description,
      amountCents: parcelCents,
      date: txDate,
      competenceMonth: txDate.slice(0, 7),
      billingMonth: null,
      status: txStatus,
      paidAt: txStatus === 'paid' ? txDate : null,
      accountId: input.accountId,
      destinationAccountId: null,
      creditCardId: null,
      categoryId: input.categoryId,
      installmentGroupId: groupId,
      installmentNumber: count > 1 ? num : null,
      installmentTotal: count > 1 ? count : null,
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    };
  });
}
