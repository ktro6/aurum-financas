import { describe, expect, it } from 'vitest';
import {
  buildInstallmentTransactions,
  splitInstallmentAmounts,
} from '../src/services/installment.service.js';

describe('installment.service - geração de parcelas sem perda de centavos', () => {
  it('divide valores indivisíveis sem perder nem gerar centavos extras', () => {
    expect(splitInstallmentAmounts(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitInstallmentAmounts(10001, 3)).toEqual([3334, 3334, 3333]);
    expect(splitInstallmentAmounts(60000, 6)).toEqual([
      10000, 10000, 10000, 10000, 10000, 10000,
    ]);

    const parts = splitInstallmentAmounts(19999, 7);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(19999);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  });

  it('gera 6 parcelas no cartão com mesmo installmentGroupId e faturas mensais sequenciais', () => {
    const rows = buildInstallmentTransactions({
      userId: 'u1',
      type: 'expense',
      description: 'Notebook',
      amountCents: 60000, // R$ 600,00 total
      amountMode: 'total',
      date: '2026-11-10', // fecha dia 25, vence dia 05 -> 1ª parcela em 2026-12
      status: 'paid',
      accountId: null,
      creditCard: { id: 'card-1', closingDay: 25, dueDay: 5 },
      categoryId: 'cat-1',
      installments: 6,
    });

    expect(rows).toHaveLength(6);
    const groupId = rows[0].installmentGroupId;
    expect(groupId).toBeTruthy();

    expect(rows.every((r) => r.installmentGroupId === groupId)).toBe(true);
    expect(rows.map((r) => r.installmentNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.every((r) => r.installmentTotal === 6)).toBe(true);
    expect(rows.map((r) => r.amountCents)).toEqual([
      10000, 10000, 10000, 10000, 10000, 10000,
    ]);
    expect(rows.map((r) => r.billingMonth)).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-04',
      '2027-05',
    ]);
    expect(rows.every((r) => r.date === '2026-11-10')).toBe(true);
  });

  it('suporta modo per_installment (ex: 6x de R$ 100,00) e parcelas em conta corrente', () => {
    const rows = buildInstallmentTransactions({
      userId: 'u1',
      type: 'expense',
      description: 'Curso',
      amountCents: 10000, // R$ 100,00 por parcela
      amountMode: 'per_installment',
      date: '2026-01-31',
      status: 'paid',
      accountId: 'acc-1',
      creditCard: null,
      categoryId: null,
      installments: 3,
    });

    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.amountCents)).toEqual([10000, 10000, 10000]);
    expect(rows.map((r) => r.date)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
    expect(rows.map((r) => r.status)).toEqual(['paid', 'pending', 'pending']);
  });
});
