import { describe, expect, it } from 'vitest';
import {
  formatInvoiceNotice,
  getCardCurrentCycles,
} from '@shared/card-cycle.js';
import {
  calculateBillingMonth,
  computeCardInvoiceTotals,
  computeCardUsedLimitCents,
  getInvoiceDates,
  resolveUpdatedTransactionBilling,
  type CardTxSlice,
} from '../src/services/card.service.js';

describe('card.service - fechamento e cálculo de fatura', () => {
  it('calcula corretamente fatura quando vencimento é no mês seguinte ao fechamento (fecha 25, vence 05)', () => {
    // Dia 10 < 25 -> fecha em nov/2026 -> vence em dez/2026
    expect(calculateBillingMonth('2026-11-10', 25, 5)).toBe('2026-12');
    // Dia 24 < 25 -> fecha em nov/2026 -> vence em dez/2026
    expect(calculateBillingMonth('2026-11-24', 25, 5)).toBe('2026-12');
    // Dia 25 >= 25 (dia do fechamento já vai para próxima fatura) -> fecha em dez/2026 -> vence em jan/2027
    expect(calculateBillingMonth('2026-11-25', 25, 5)).toBe('2027-01');
    // Virada de ano em dezembro
    expect(calculateBillingMonth('2026-12-26', 25, 5)).toBe('2027-02');
  });

  it('calcula corretamente fatura quando vencimento é no mesmo mês do fechamento (fecha 05, vence 15)', () => {
    // Dia 04 < 05 -> fecha em nov/2026 -> vence em nov/2026
    expect(calculateBillingMonth('2026-11-04', 5, 15)).toBe('2026-11');
    // Dia 05 >= 05 -> fecha em dez/2026 -> vence em dez/2026
    expect(calculateBillingMonth('2026-11-05', 5, 15)).toBe('2026-12');
    // Dezembro após fechamento vira para janeiro do próximo ano
    expect(calculateBillingMonth('2026-12-10', 5, 15)).toBe('2027-01');
  });

  it('ajusta fechamento dia 31 em fevereiro (ano comum e bissexto)', () => {
    // 2026 não é bissexto (fev tem 28 dias): dia 27 < 28 fecha em fev -> vence em mar
    expect(calculateBillingMonth('2026-02-27', 31, 10)).toBe('2026-03');
    // Dia 28 >= 28 fecha em mar -> vence em abr
    expect(calculateBillingMonth('2026-02-28', 31, 10)).toBe('2026-04');
    // 2028 é bissexto (fev tem 29 dias): dia 28 < 29 fecha em fev -> vence em mar
    expect(calculateBillingMonth('2028-02-28', 31, 10)).toBe('2028-03');
  });

  it('retorna datas de fechamento e vencimento ajustadas ao calendário', () => {
    expect(getInvoiceDates('2026-03', 31, 10)).toEqual({
      closingDate: '2026-02-28',
      dueDate: '2026-03-10',
    });
    expect(getInvoiceDates('2026-11', 5, 15)).toEqual({
      closingDate: '2026-11-05',
      dueDate: '2026-11-15',
    });
  });

  it('calcula total da fatura, estornos, pagamento parcial/total e limite utilizado', () => {
    const txList: CardTxSlice[] = [
      { type: 'expense', amountCents: 100000, creditCardId: 'c1', billingMonth: '2026-12' },
      { type: 'expense', amountCents: 25000, creditCardId: 'c1', billingMonth: '2026-12' },
      { type: 'income', amountCents: 5000, creditCardId: 'c1', billingMonth: '2026-12' }, // estorno
      { type: 'card_payment', amountCents: 40000, creditCardId: 'c1', billingMonth: '2026-12' },
      { type: 'expense', amountCents: 30000, creditCardId: 'c1', billingMonth: '2027-01' }, // parcela futura
    ];

    const invDez = computeCardInvoiceTotals('c1', '2026-12', txList);
    expect(invDez.expensesCents).toBe(125000);
    expect(invDez.refundsCents).toBe(5000);
    expect(invDez.totalCents).toBe(120000);
    expect(invDez.paidCents).toBe(40000);
    expect(invDez.openCents).toBe(80000);
    expect(invDez.status).toBe('partial');

    // Limite comprometido = 80.000 (dez em aberto) + 30.000 (jan futura) = 110.000
    expect(computeCardUsedLimitCents('c1', txList)).toBe(110000);
  });

  it('formata prévia amigável de fatura e identifica ciclos fechado vs aberto corretamente', () => {
    // Cartão fecha 25, vence 05: compra dia 29/11 entra na fatura Jan/27 (vence 05/01)
    const noticeAfterClosing = formatInvoiceNotice('2026-11-29', 25, 5);
    expect(noticeAfterClosing.billingMonth).toBe('2027-01');
    expect(noticeAfterClosing.label).toBe('Entra na fatura de Jan/27 (vence 05/01)');

    // Ciclos em 29/11/2026: aberta = 2027-01, fechada = 2026-12 (vence 05/12)
    const cycles = getCardCurrentCycles(25, 5, '2026-11-29');
    expect(cycles.openBillingMonth).toBe('2027-01');
    expect(cycles.closedBillingMonth).toBe('2026-12');
    expect(cycles.closedDueDate).toBe('2026-12-05');

    // Cartão fecha 05, vence 15: em 20/11/2026 aberta = 2026-12, fechada = 2026-11 (vence 15/11)
    const cyclesSameMonth = getCardCurrentCycles(5, 15, '2026-11-20');
    expect(cyclesSameMonth.openBillingMonth).toBe('2026-12');
    expect(cyclesSameMonth.closedBillingMonth).toBe('2026-11');
    expect(cyclesSameMonth.closedDueDate).toBe('2026-11-15');
  });

  it('recalcula billingMonth e competenceMonth ao trocar cartão ou data na edição e bloqueia troca em parcelados', () => {
    // 1. Troca de cartão: Cartão A (fecha 25, vence 05 -> 2026-12) para Cartão B (fecha 20, vence 28 -> 2026-11)
    const switchedCard = resolveUpdatedTransactionBilling({
      existing: {
        type: 'expense',
        date: '2026-11-15',
        creditCardId: 'card-a',
        accountId: null,
        billingMonth: '2026-12',
        installmentGroupId: null,
      },
      patch: { creditCardId: 'card-b' },
      targetCard: { id: 'card-b', closingDay: 20, dueDay: 28 },
    });
    expect(switchedCard.nextCardId).toBe('card-b');
    expect(switchedCard.nextBillingMonth).toBe('2026-11');
    expect(switchedCard.nextCompetenceMonth).toBe('2026-11');
    expect(switchedCard.nextAccountId).toBeNull();

    // 2. Alteração de data no mesmo cartão cruzando o dia de fechamento (dia 24 -> dia 26 em cartão fecha 25, vence 05)
    const shiftedDate = resolveUpdatedTransactionBilling({
      existing: {
        type: 'expense',
        date: '2026-11-24',
        creditCardId: 'card-a',
        accountId: null,
        billingMonth: '2026-12',
        installmentGroupId: null,
      },
      patch: { date: '2026-11-26' },
      targetCard: { id: 'card-a', closingDay: 25, dueDay: 5 },
    });
    expect(shiftedDate.nextBillingMonth).toBe('2027-01');
    expect(shiftedDate.nextCompetenceMonth).toBe('2027-01');

    // 3. Troca de cartão em compra parcelada deve ser bloqueada com erro claro
    expect(() =>
      resolveUpdatedTransactionBilling({
        existing: {
          type: 'expense',
          date: '2026-11-10',
          creditCardId: 'card-a',
          accountId: null,
          billingMonth: '2026-12',
          installmentGroupId: 'grp-1',
        },
        patch: { creditCardId: 'card-b' },
        targetCard: { id: 'card-b', closingDay: 20, dueDay: 28 },
      })
    ).toThrow(/parcelado/i);
  });
});
