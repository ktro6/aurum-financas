import { describe, expect, it } from 'vitest';
import {
  computeAccountBalanceCents,
  type BalanceTxProjection,
} from '../src/services/balance.service.js';

describe('balance.service - cálculo de saldo em centavos', () => {
  it('calcula saldo atual somando receitas pagas e subtraindo despesas pagas, ignorando pendentes', () => {
    const txs: BalanceTxProjection[] = [
      {
        type: 'income',
        amountCents: 500000, // R$ 5.000,00
        status: 'paid',
        accountId: 'acc-1',
        destinationAccountId: null,
        creditCardId: null,
      },
      {
        type: 'expense',
        amountCents: 125050, // R$ 1.250,50
        status: 'paid',
        accountId: 'acc-1',
        destinationAccountId: null,
        creditCardId: null,
      },
      {
        type: 'expense',
        amountCents: 30000, // pendente (não deve entrar no saldo atual)
        status: 'pending',
        accountId: 'acc-1',
        destinationAccountId: null,
        creditCardId: null,
      },
    ];

    // Saldo inicial R$ 1.000,00 + 5.000,00 - 1.250,50 = R$ 4.749,50 (474950)
    expect(computeAccountBalanceCents('acc-1', 100000, txs)).toBe(474950);
    // Saldo projetado inclui os R$ 300,00 pendentes = R$ 4.449,50 (444950)
    expect(
      computeAccountBalanceCents('acc-1', 100000, txs, { includePending: true })
    ).toBe(444950);
  });

  it('movimenta transferências entre contas preservando o patrimônio consolidado', () => {
    const txs: BalanceTxProjection[] = [
      {
        type: 'transfer',
        amountCents: 150000, // R$ 1.500,00 de acc-1 para acc-2
        status: 'paid',
        accountId: 'acc-1',
        destinationAccountId: 'acc-2',
        creditCardId: null,
      },
    ];

    const saldoAcc1 = computeAccountBalanceCents('acc-1', 300000, txs);
    const saldoAcc2 = computeAccountBalanceCents('acc-2', 50000, txs);

    expect(saldoAcc1).toBe(150000);
    expect(saldoAcc2).toBe(200000);
    expect(saldoAcc1 + saldoAcc2).toBe(350000);
  });

  it('não debita compras no cartão da conta corrente, mas debita pagamento de fatura (card_payment)', () => {
    const txs: BalanceTxProjection[] = [
      {
        type: 'expense',
        amountCents: 80000,
        status: 'paid',
        accountId: null,
        destinationAccountId: null,
        creditCardId: 'card-1',
      },
      {
        type: 'card_payment',
        amountCents: 80000,
        status: 'paid',
        accountId: 'acc-1',
        destinationAccountId: null,
        creditCardId: 'card-1',
      },
    ];

    expect(computeAccountBalanceCents('acc-1', 200000, txs)).toBe(120000);
  });
});
