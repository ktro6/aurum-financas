import { describe, expect, it } from 'vitest';
import {
  buildDueSoonItems,
  computeFreeNowSummary,
  type FreeNowAccountInput,
  type FreeNowCardInput,
  type FreeNowTxInput,
} from '../src/services/dashboard.service.js';

describe('dashboard.service - Livre agora e Vence em breve', () => {
  it('calcula Livre agora sem dupla contagem, excluindo reservas/investimentos, parcelas futuras e card_payment pendente', () => {
    const accounts: FreeNowAccountInput[] = [
      {
        id: 'acc-checking',
        type: 'checking',
        currentBalanceCents: 500000, // R$ 5.000,00 (líquida)
        includeInTotal: true,
        includeInFreeBalance: true,
        archived: false,
      },
      {
        id: 'acc-cash',
        type: 'cash',
        currentBalanceCents: 50000, // R$ 500,00 (líquida)
        includeInTotal: true,
        includeInFreeBalance: true,
        archived: false,
      },
      {
        id: 'acc-savings',
        type: 'savings',
        currentBalanceCents: 2000000, // R$ 20.000,00 (reserva — NÃO entra)
        includeInTotal: true,
        includeInFreeBalance: false,
        archived: false,
      },
      {
        id: 'acc-invest',
        type: 'investment',
        currentBalanceCents: 5000000, // R$ 50.000,00 (investimento — NÃO entra)
        includeInTotal: true,
        includeInFreeBalance: false,
        archived: false,
      },
      {
        id: 'acc-emergency-checking',
        type: 'checking',
        currentBalanceCents: 1000000, // R$ 10.000,00 (vinculada à Reserva de Emergência — NÃO entra)
        includeInTotal: true,
        includeInFreeBalance: true,
        archived: false,
      },
      {
        id: 'acc-excluded-total',
        type: 'checking',
        currentBalanceCents: 700000, // R$ 7.000,00 (excluída do total — NÃO entra)
        includeInTotal: false,
        includeInFreeBalance: true,
        archived: false,
      },
    ];

    // Cartão fecha dia 25, vence dia 05.
    // Em 2026-11-29: fatura fechada atual = 2026-12 (vence 05/12); fatura aberta = 2027-01 (vence 05/01).
    const cards: FreeNowCardInput[] = [
      { id: 'card-1', closingDay: 25, dueDay: 5, archived: false },
    ];

    const transactions: FreeNowTxInput[] = [
      // Fatura atrasada de 2 meses atrás (2026-10, venceu 05/10): R$ 350,00 em aberto -> ENTRA!
      {
        type: 'expense',
        amountCents: 35000,
        status: 'paid',
        competenceMonth: '2026-10',
        billingMonth: '2026-10',
        creditCardId: 'card-1',
      },
      // Fatura fechada 2026-12: R$ 1.200,00
      {
        type: 'expense',
        amountCents: 120000,
        status: 'paid',
        competenceMonth: '2026-12',
        billingMonth: '2026-12',
        creditCardId: 'card-1',
      },
      // card_payment pendente para 2026-12: NÃO deve ser contado como despesa pendente nem abater a fatura ainda não paga
      {
        type: 'card_payment',
        amountCents: 120000,
        status: 'pending',
        competenceMonth: '2026-12',
        billingMonth: '2026-12',
        creditCardId: 'card-1',
      },
      // Fatura aberta 2027-01: R$ 400,00 (compra) + R$ 100,00 (assinatura pendente no cartão -> entra só pela fatura, sem duplicar!)
      {
        type: 'expense',
        amountCents: 40000,
        status: 'paid',
        competenceMonth: '2027-01',
        billingMonth: '2027-01',
        creditCardId: 'card-1',
      },
      {
        type: 'expense',
        amountCents: 10000,
        status: 'pending',
        competenceMonth: '2027-01',
        billingMonth: '2027-01',
        creditCardId: 'card-1',
      },
      // Parcelas futuras (2027-02 e 2027-03): NÃO devem entrar em Livre agora
      {
        type: 'expense',
        amountCents: 30000,
        status: 'paid',
        competenceMonth: '2027-02',
        billingMonth: '2027-02',
        creditCardId: 'card-1',
      },
      {
        type: 'expense',
        amountCents: 30000,
        status: 'paid',
        competenceMonth: '2027-03',
        billingMonth: '2027-03',
        creditCardId: 'card-1',
      },
      // Despesa de conta corrente pendente do mês atual (2026-11): R$ 800,00 -> ENTRA uma única vez
      {
        type: 'expense',
        amountCents: 80000,
        status: 'pending',
        competenceMonth: '2026-11',
        billingMonth: null,
        creditCardId: null,
      },
      // Despesa de conta corrente já paga no mês atual: já refletida no saldo da conta -> NÃO entra de novo
      {
        type: 'expense',
        amountCents: 25000,
        status: 'paid',
        competenceMonth: '2026-11',
        billingMonth: null,
        creditCardId: null,
      },
      // Despesa de conta corrente pendente de mês futuro (2026-12): NÃO entra no mês atual
      {
        type: 'expense',
        amountCents: 60000,
        status: 'pending',
        competenceMonth: '2026-12',
        billingMonth: null,
        creditCardId: null,
      },
    ];

    const result = computeFreeNowSummary({
      accounts,
      cards,
      transactions,
      emergencyAccountIds: ['acc-emergency-checking'],
      referenceDateISO: '2026-11-29',
    });

    expect(result.liquidAccountsCount).toBe(2);
    expect(result.liquidBalanceCents).toBe(550000); // 5.000 + 500
    expect(result.overdueInvoicesOpenCents).toBe(35000); // 350 atrasada (2026-10)
    expect(result.closedInvoicesOpenCents).toBe(155000); // 350 atrasada + 1.200 fechada atual (card_payment pending não abate)
    expect(result.openInvoicesOpenCents).toBe(50000); // 400 + 100 aberta (parcelas futuras fora)
    expect(result.currentCycleInvoicesCents).toBe(205000);
    expect(result.pendingAccountExpensesCents).toBe(80000); // apenas despesa de conta pendente do mês
    expect(result.pendingAccountExpensesCount).toBe(1);
    expect(result.freeNowCents).toBe(265000); // 5.500 - 2.050 - 800 = R$ 2.650,00 exatos
  });

  it('quando a fatura fechada é paga (card_payment paid), o saldo da conta já reduzido não sofre dupla contagem', () => {
    const accounts: FreeNowAccountInput[] = [
      {
        id: 'acc-1',
        type: 'checking',
        currentBalanceCents: 380000, // 5.000 - 1.200 já debitado pelo pagamento pago
        includeInTotal: true,
        includeInFreeBalance: true,
        archived: false,
      },
    ];
    const cards: FreeNowCardInput[] = [
      { id: 'card-1', closingDay: 25, dueDay: 5, archived: false },
    ];
    const transactions: FreeNowTxInput[] = [
      {
        type: 'expense',
        amountCents: 120000,
        status: 'paid',
        competenceMonth: '2026-12',
        billingMonth: '2026-12',
        creditCardId: 'card-1',
      },
      {
        type: 'card_payment',
        amountCents: 120000,
        status: 'paid',
        competenceMonth: '2026-12',
        billingMonth: '2026-12',
        creditCardId: 'card-1',
      },
    ];

    const result = computeFreeNowSummary({
      accounts,
      cards,
      transactions,
      referenceDateISO: '2026-11-29',
    });

    expect(result.closedInvoicesOpenCents).toBe(0);
    expect(result.freeNowCents).toBe(380000);
  });

  it('retorna vencimentos de faturas e despesas pendentes de conta dos próximos 7 dias ordenados por data', () => {
    const items = buildDueSoonItems({
      cards: [
        {
          id: 'card-1',
          name: 'Nubank',
          color: '#8B5CF6',
          closingDay: 25,
          dueDay: 5,
          defaultPaymentAccountId: 'acc-1',
          archived: false,
        },
      ],
      transactions: [
        // Fatura atrasada 2026-10 venceu 2026-10-05 -> ENTRA no topo sinalizada como atrasada!
        {
          id: 't-card-overdue',
          type: 'expense',
          description: 'Farmácia atrasada',
          amountCents: 35000,
          date: '2026-09-10',
          status: 'paid',
          accountId: null,
          creditCardId: 'card-1',
          billingMonth: '2026-10',
          categoryId: null,
        },
        // Fatura fechada 2026-12 vence 2026-12-05 (6 dias após 2026-11-29) -> ENTRA
        {
          id: 't-card-1',
          type: 'expense',
          description: 'Mercado',
          amountCents: 90000,
          date: '2026-11-20',
          status: 'paid',
          accountId: null,
          creditCardId: 'card-1',
          billingMonth: '2026-12',
          categoryId: null,
        },
        // Despesa conta pendente vence hoje (2026-11-29) -> 1º da lista
        {
          id: 't-aluguel',
          type: 'expense',
          description: 'Aluguel',
          amountCents: 200000,
          date: '2026-11-29',
          status: 'pending',
          accountId: 'acc-1',
          creditCardId: null,
          billingMonth: null,
          categoryId: null,
        },
        // Despesa conta pendente vence em 3 dias (2026-12-02) -> 2º da lista
        {
          id: 't-internet',
          type: 'expense',
          description: 'Internet',
          amountCents: 12000,
          date: '2026-12-02',
          status: 'pending',
          accountId: 'acc-1',
          creditCardId: null,
          billingMonth: null,
          categoryId: null,
        },
        // Despesa conta pendente vence em 8 dias (2026-12-07) -> FORA da janela de 7 dias
        {
          id: 't-fora',
          type: 'expense',
          description: 'Condomínio distante',
          amountCents: 50000,
          date: '2026-12-07',
          status: 'pending',
          accountId: 'acc-1',
          creditCardId: null,
          billingMonth: null,
          categoryId: null,
        },
        // Despesa conta já paga vencendo amanhã -> NÃO entra
        {
          id: 't-paga',
          type: 'expense',
          description: 'Conta já paga',
          amountCents: 15000,
          date: '2026-11-30',
          status: 'paid',
          accountId: 'acc-1',
          creditCardId: null,
          billingMonth: null,
          categoryId: null,
        },
      ],
      accountNames: new Map([['acc-1', 'Conta Corrente']]),
      categoryMap: new Map(),
      referenceDateISO: '2026-11-29',
      windowDays: 7,
    });

    expect(
      items.map((i) => ({
        kind: i.kind,
        title: i.title,
        dueDate: i.dueDate,
        isOverdue: i.isOverdue,
        daysUntilDue: i.daysUntilDue,
        amountCents: i.amountCents,
      }))
    ).toEqual([
      {
        kind: 'invoice',
        title: 'Fatura Nubank',
        dueDate: '2026-10-05',
        isOverdue: true,
        daysUntilDue: -55,
        amountCents: 35000,
      },
      {
        kind: 'expense',
        title: 'Aluguel',
        dueDate: '2026-11-29',
        isOverdue: false,
        daysUntilDue: 0,
        amountCents: 200000,
      },
      {
        kind: 'expense',
        title: 'Internet',
        dueDate: '2026-12-02',
        isOverdue: false,
        daysUntilDue: 3,
        amountCents: 12000,
      },
      {
        kind: 'invoice',
        title: 'Fatura Nubank',
        dueDate: '2026-12-05',
        isOverdue: false,
        daysUntilDue: 6,
        amountCents: 90000,
      },
    ]);
  });
});
