import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  classifyAuvpBucketHealth,
  resolveAuvpIncomeBase,
  resolveCategoryAuvpBucket,
} from '../src/services/auvp.service.js';

describe('regras puras do Orçamento AUVP', () => {
  it('classifica saúde diferente para baldes de gasto (teto) vs construção (pague-se primeiro)', () => {
    // Gasto: menor é melhor
    expect(classifyAuvpBucketHealth('expense', 50)).toBe('healthy');
    expect(classifyAuvpBucketHealth('expense', 85)).toBe('warning');
    expect(classifyAuvpBucketHealth('expense', 98)).toBe('critical');
    expect(classifyAuvpBucketHealth('expense', 105)).toBe('exceeded');

    // Construção (Liberdade Financeira / Metas): atingir 100%+ é meta batida
    expect(classifyAuvpBucketHealth('saving', 100)).toBe('healthy');
    expect(classifyAuvpBucketHealth('saving', 120)).toBe('healthy');
    expect(classifyAuvpBucketHealth('saving', 75)).toBe('warning');
    expect(classifyAuvpBucketHealth('saving', 30)).toBe('critical');
  });

  it('herda balde da categoria pai quando subcategoria não define override', () => {
    const map = new Map([
      ['p-alim', { parentId: null, auvpBucket: 'fixed_costs' as const }],
      ['c-super', { parentId: 'p-alim', auvpBucket: null }],
      ['c-rest', { parentId: 'p-alim', auvpBucket: 'pleasures' as const }],
    ]);

    expect(resolveCategoryAuvpBucket('c-super', map)).toBe('fixed_costs');
    expect(resolveCategoryAuvpBucket('c-rest', map)).toBe('pleasures');
    expect(resolveCategoryAuvpBucket(null, map)).toBeNull();
  });

  it('resolve renda-base inteligente: dia 1 (previsão/mês anterior), dia 2 com PIX pequeno de R$ 30 e após salário cair', () => {
    // 1. Dia 1 sem receita e sem recorrência -> fallback para último mês fechado com receita
    expect(
      resolveAuvpIncomeBase({
        month: '2026-11',
        overrideCents: null,
        realizedMonthIncomeCents: 0,
        projectedRecurringIncomeCents: 0,
        previousMonthIncomeCents: 480000,
        previousMonthYM: '2026-10',
      })
    ).toEqual({
      incomeBaseCents: 480000,
      incomeSource: 'previous_month',
      incomeReferenceMonth: '2026-10',
    });

    // 2. Dia 1 sem receita, mas com salário recorrente previsto de R$ 5.000 -> usa previsto
    expect(
      resolveAuvpIncomeBase({
        month: '2026-11',
        overrideCents: null,
        realizedMonthIncomeCents: 0,
        projectedRecurringIncomeCents: 500000,
        previousMonthIncomeCents: 480000,
        previousMonthYM: '2026-10',
      })
    ).toEqual({
      incomeBaseCents: 500000,
      incomeSource: 'projected',
      incomeReferenceMonth: '2026-11',
    });

    // 3. Dia 2 com PIX pequeno de R$ 30 antes do salário de R$ 5.000 -> NÃO despenca para R$ 30!
    expect(
      resolveAuvpIncomeBase({
        month: '2026-11',
        overrideCents: null,
        realizedMonthIncomeCents: 3000,
        projectedRecurringIncomeCents: 500000,
        previousMonthIncomeCents: 480000,
        previousMonthYM: '2026-10',
      })
    ).toEqual({
      incomeBaseCents: 500000,
      incomeSource: 'projected',
      incomeReferenceMonth: '2026-11',
    });

    // 4. Após salário cair + PIX (R$ 5.030 > R$ 5.000 previsto) -> usa realizado
    expect(
      resolveAuvpIncomeBase({
        month: '2026-11',
        overrideCents: null,
        realizedMonthIncomeCents: 503000,
        projectedRecurringIncomeCents: 500000,
        previousMonthIncomeCents: 480000,
        previousMonthYM: '2026-10',
      })
    ).toEqual({
      incomeBaseCents: 503000,
      incomeSource: 'actual',
      incomeReferenceMonth: '2026-11',
    });
  });
});

describe('API Orçamento AUVP (6 baldes) e Termômetro de Reserva de Emergência', () => {
  it('calcula os 6 baldes AUVP sem dupla contagem e acompanha o termômetro de reserva em meses', async () => {
    const { app } = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-secret-auvp-budget-emergency-fund-1234',
        cookieSecure: 'false',
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );

    try {
      // 1. Setup admin
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Aluno AUVP',
          email: 'aluno@auvp.local',
          password: 'senha-segura-123',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const setCookie = setupRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie[0].split(';')[0]
        : String(setCookie).split(';')[0];

      // 2. Categorias seed já possuem mapeamento AUVP
      const catsRes = await app.inject({
        method: 'GET',
        url: '/api/categories',
        headers: { cookie },
      });
      const cats = catsRes.json().categories as Array<{
        id: string;
        name: string;
        parentId: string | null;
        auvpBucket: string | null;
      }>;

      const supermercado = cats.find((c) => c.name === 'Supermercado')!;
      const restaurantes = cats.find((c) => c.name === 'Restaurantes')!;
      const delivery = cats.find((c) => c.name === 'Delivery')!;
      const cursos = cats.find((c) => c.name === 'Cursos')!;
      const outras = cats.find((c) => c.name === 'Outras Despesas')!;
      const salario = cats.find((c) => c.name === 'Salário')!;

      expect(supermercado.auvpBucket).toBeNull(); // herda fixed_costs de Alimentação
      expect(restaurantes.auvpBucket).toBe('pleasures');
      expect(delivery.auvpBucket).toBe('comfort');

      // 3. Criar contas: Conta Corrente, Poupança (Reserva) e Corretora (Investimentos)
      const checkingId = (
        await app.inject({
          method: 'POST',
          url: '/api/accounts',
          headers: { cookie },
          payload: {
            name: 'Conta Corrente',
            type: 'checking',
            initialBalanceCents: 1000000, // R$ 10.000
          },
        })
      ).json().account.id;

      const reserveAccId = (
        await app.inject({
          method: 'POST',
          url: '/api/accounts',
          headers: { cookie },
          payload: {
            name: 'Tesouro Selic',
            type: 'savings',
            initialBalanceCents: 900000, // R$ 9.000
          },
        })
      ).json().account.id;

      const investAccId = (
        await app.inject({
          method: 'POST',
          url: '/api/accounts',
          headers: { cookie },
          payload: {
            name: 'Corretora BTG',
            type: 'investment',
            initialBalanceCents: 500000,
          },
        })
      ).json().account.id;

      // 4. Criar meta vinculada à conta de investimento para testar ausência de dupla contagem
      const tripGoalId = (
        await app.inject({
          method: 'POST',
          url: '/api/goals',
          headers: { cookie },
          payload: {
            name: 'Viagem Europa',
            targetAmountCents: 1500000,
            linkedAccountId: investAccId,
          },
        })
      ).json().goal.id;

      // 5. Lançamentos do mês 2026-11 (exemplo clássico do Módulo 2: Renda R$ 5.000)
      const postTx = (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/api/transactions',
          headers: { cookie },
          payload,
        });

      // Receita: R$ 5.000,00
      await postTx({
        type: 'income',
        description: 'Salário Novembro',
        amountCents: 500000,
        date: '2026-11-05',
        accountId: checkingId,
        categoryId: salario.id,
      });

      // Custos Fixos (herdado via Supermercado): R$ 1.500,00 (30% de 5.000 = 100% da meta)
      await postTx({
        type: 'expense',
        description: 'Supermercado mensal',
        amountCents: 150000,
        date: '2026-11-08',
        accountId: checkingId,
        categoryId: supermercado.id,
      });

      // Prazeres (Restaurantes): R$ 500,00 (10%)
      await postTx({
        type: 'expense',
        description: 'Jantar com amigos',
        amountCents: 50000,
        date: '2026-11-12',
        accountId: checkingId,
        categoryId: restaurantes.id,
      });

      // Conforto (Delivery): R$ 300,00 (6% da renda, 60% da meta de 10%)
      await postTx({
        type: 'expense',
        description: 'iFood',
        amountCents: 30000,
        date: '2026-11-15',
        accountId: checkingId,
        categoryId: delivery.id,
      });

      // Conhecimento (herdado de Educação via Cursos): R$ 250,00 (5%)
      await postTx({
        type: 'expense',
        description: 'Livros de finanças',
        amountCents: 25000,
        date: '2026-11-16',
        accountId: checkingId,
        categoryId: cursos.id,
      });

      // Transferência p/ Corretora (Liberdade Financeira): R$ 1.250,00 (25%)
      await postTx({
        type: 'transfer',
        description: 'Aporte mensal',
        amountCents: 125000,
        date: '2026-11-06',
        accountId: checkingId,
        destinationAccountId: investAccId,
      });

      // Aporte em Meta COM transferência automática para conta de investimento: R$ 1.000,00 (20%)
      // Deve contar APENAS em Metas e NÃO duplicar em Liberdade Financeira!
      const contribRes = await app.inject({
        method: 'POST',
        url: `/api/goals/${tripGoalId}/contributions`,
        headers: { cookie },
        payload: {
          type: 'deposit',
          amountCents: 100000,
          date: '2026-11-07',
          accountId: checkingId,
          createTransaction: true,
        },
      });
      expect(contribRes.statusCode).toBe(201);

      // 6. Validar resumo AUVP (idêntico ao exemplo da p. 7 do Módulo 2: 4.800 / 5.000 = 96%)
      const auvpRes = await app.inject({
        method: 'GET',
        url: '/api/budgets/auvp?month=2026-11',
        headers: { cookie },
      });
      expect(auvpRes.statusCode).toBe(200);
      const auvp = auvpRes.json();

      expect(auvp.incomeBaseCents).toBe(500000);
      expect(auvp.incomeSource).toBe('actual');
      expect(auvp.totalAllocatedCents).toBe(480000);
      expect(auvp.overallPercentUsed).toBe(96);
      expect(auvp.unclassifiedCents).toBe(0);

      const byKey = Object.fromEntries(
        auvp.buckets.map((b: { key: string }) => [b.key, b])
      );
      expect(byKey.fixed_costs.actualCents).toBe(150000);
      expect(byKey.fixed_costs.percentOfTarget).toBe(100);
      expect(byKey.financial_freedom.actualCents).toBe(125000); // sem duplicar o aporte da meta!
      expect(byKey.financial_freedom.health).toBe('healthy');
      expect(byKey.goals.actualCents).toBe(100000);
      expect(byKey.goals.health).toBe('healthy');
      expect(byKey.comfort.actualCents).toBe(30000);
      expect(byKey.comfort.percentOfTarget).toBe(60);
      expect(byKey.pleasures.actualCents).toBe(50000);
      expect(byKey.knowledge.actualCents).toBe(25000);

      // 7. Rejeitar soma != 100% na configuração AUVP e aceitar soma == 100% com renda manual
      const badCfg = await app.inject({
        method: 'PUT',
        url: '/api/budgets/auvp/config?month=2026-11',
        headers: { cookie },
        payload: {
          buckets: {
            fixed_costs: 40,
            financial_freedom: 25,
            goals: 20,
            comfort: 10,
            pleasures: 10,
            knowledge: 5,
          },
        },
      });
      expect(badCfg.statusCode).toBe(400);

      const okCfg = await app.inject({
        method: 'PUT',
        url: '/api/budgets/auvp/config?month=2026-11',
        headers: { cookie },
        payload: {
          monthlyIncomeOverrideCents: 1000000, // R$ 10.000
          buckets: {
            fixed_costs: 35,
            financial_freedom: 30,
            goals: 15,
            comfort: 10,
            pleasures: 5,
            knowledge: 5,
          },
        },
      });
      expect(okCfg.statusCode).toBe(200);
      expect(okCfg.json().incomeSource).toBe('override');
      expect(okCfg.json().incomeBaseCents).toBe(1000000);

      // 8. Classificar "Outras Despesas" via PUT /api/categories/:id
      const updCat = await app.inject({
        method: 'PUT',
        url: `/api/categories/${outras.id}`,
        headers: { cookie },
        payload: { auvpBucket: 'comfort' },
      });
      expect(updCat.statusCode).toBe(200);
      expect(updCat.json().category.auvpBucket).toBe('comfort');

      // 9. Termômetro de Reserva de Emergência
      // Despesas de 2026-11: total = 1.500 + 500 + 300 + 250 = 2.550; Custos Fixos = 1.500
      // Conta reserva (Tesouro Selic) = R$ 9.000 -> em Custos Fixos (R$ 1.500/mês) = exatamente 6,0 meses (100% complete!)
      const efFixedRes = await app.inject({
        method: 'PUT',
        url: '/api/emergency-fund/config?month=2026-11',
        headers: { cookie },
        payload: {
          targetMonths: 6,
          costBasis: 'fixed_costs',
          lookbackMonths: 3,
          manualMonthlyCostCents: null,
          accountIds: [reserveAccId],
          goalIds: [],
        },
      });
      expect(efFixedRes.statusCode).toBe(200);
      const efFixed = efFixedRes.json();
      expect(efFixed.isConfigured).toBe(true);
      expect(efFixed.monthlyCostCents).toBe(150000); // não diluiu por 3 meses vazios!
      expect(efFixed.monthsAnalyzed).toBe(1);
      expect(efFixed.currentReserveCents).toBe(900000);
      expect(efFixed.targetReserveCents).toBe(900000);
      expect(efFixed.monthsCovered).toBe(6);
      expect(efFixed.percentComplete).toBe(100);
      expect(efFixed.missingCents).toBe(0);
      expect(efFixed.status).toBe('complete');

      // Mudar base para despesas totais (R$ 2.550/mês) e testar deduplicação conta + meta vinculada
      const efGoalLinked = (
        await app.inject({
          method: 'POST',
          url: '/api/goals',
          headers: { cookie },
          payload: {
            name: 'Reserva Selic',
            targetAmountCents: 1500000,
            linkedAccountId: reserveAccId,
          },
        })
      ).json().goal.id;

      await app.inject({
        method: 'POST',
        url: `/api/goals/${efGoalLinked}/contributions`,
        headers: { cookie },
        payload: {
          type: 'deposit',
          amountCents: 900000,
          date: '2026-11-01',
          createTransaction: false,
        },
      });

      const efAllRes = await app.inject({
        method: 'PUT',
        url: '/api/emergency-fund/config?month=2026-11',
        headers: { cookie },
        payload: {
          targetMonths: 6,
          costBasis: 'all',
          lookbackMonths: 3,
          manualMonthlyCostCents: null,
          accountIds: [reserveAccId],
          goalIds: [efGoalLinked], // vinculada à reserveAccId -> NÃO deve somar em dobro!
        },
      });
      expect(efAllRes.statusCode).toBe(200);
      const efAll = efAllRes.json();
      expect(efAll.currentReserveCents).toBe(900000); // sem dupla contagem!
      expect(efAll.monthlyCostCents).toBe(255000);
      expect(efAll.monthsCovered).toBe(3.5);
      expect(efAll.status).toBe('building');

      // 10. Dashboard inclui auvpBudget e emergencyFund no payload
      const dashRes = await app.inject({
        method: 'GET',
        url: '/api/dashboard?month=2026-11',
        headers: { cookie },
      });
      expect(dashRes.statusCode).toBe(200);
      const dash = dashRes.json();
      expect(dash.auvpBudget.buckets).toHaveLength(6);
      expect(dash.emergencyFund.monthsCovered).toBe(3.5);
    } finally {
      await app.close();
    }
  });

  it('calcula renda-base dos 6 baldes via API: fallback mês anterior -> previsto com PIX R$ 30 -> realizado após salário', async () => {
    const { app } = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-secret-auvp-smart-income-1234',
        cookieSecure: 'false',
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );

    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Baldes',
          email: 'baldes@local.dev',
          password: 'senha-segura-123',
        },
      });
      const setCookie = setupRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie[0].split(';')[0]
        : String(setCookie).split(';')[0];

      const accId = (
        await app.inject({
          method: 'POST',
          url: '/api/accounts',
          headers: { cookie },
          payload: {
            name: 'Conta Corrente',
            type: 'checking',
            initialBalanceCents: 100000,
          },
        })
      ).json().account.id;

      // Mês fechado anterior (2026-10) teve receita de R$ 4.500
      await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie },
        payload: {
          type: 'income',
          description: 'Salário Outubro',
          amountCents: 450000,
          date: '2026-10-05',
          status: 'paid',
          accountId: accId,
        },
      });

      // 1. Dia 1 em 2026-11 sem receita nem recorrência -> fallback para 2026-10 (previous_month)
      const step1 = (
        await app.inject({
          method: 'GET',
          url: '/api/budgets/auvp?month=2026-11',
          headers: { cookie },
        })
      ).json();
      expect(step1.incomeBaseCents).toBe(450000);
      expect(step1.incomeSource).toBe('previous_month');
      expect(step1.incomeReferenceMonth).toBe('2026-10');

      // 2. Cadastra salário recorrente de R$ 5.000 (dia 5) + PIX pequeno de R$ 30 no dia 2
      await app.inject({
        method: 'POST',
        url: '/api/recurring',
        headers: { cookie },
        payload: {
          description: 'Salário Mensal',
          type: 'income',
          amountCents: 500000,
          frequency: 'monthly',
          dayOfMonth: 5,
          startDate: '2026-11-01',
          accountId: accId,
          active: true,
        },
      });

      await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie },
        payload: {
          type: 'income',
          description: 'PIX Reembolso Café',
          amountCents: 3000, // R$ 30,00
          date: '2026-11-02',
          status: 'paid',
          accountId: accId,
        },
      });

      const step2 = (
        await app.inject({
          method: 'GET',
          url: '/api/budgets/auvp?month=2026-11',
          headers: { cookie },
        })
      ).json();
      expect(step2.monthIncomeCents).toBe(3000);
      expect(step2.projectedRecurringIncomeCents).toBe(500000);
      expect(step2.incomeBaseCents).toBe(500000); // mantém R$ 5.000 e NÃO cai para R$ 30!
      expect(step2.incomeSource).toBe('projected');

      // 3. Salário cai (realizado = 5.030 > 5.000 previsto) -> muda para actual
      await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie },
        payload: { month: '2026-11' },
      });
      const novTxs = (
        await app.inject({
          method: 'GET',
          url: '/api/transactions?month=2026-11',
          headers: { cookie },
        })
      ).json().transactions as Array<{ id: string; description: string }>;
      const salaryTx = novTxs.find((t) => t.description === 'Salário Mensal')!;

      await app.inject({
        method: 'PATCH',
        url: `/api/transactions/${salaryTx.id}/status`,
        headers: { cookie },
        payload: { status: 'paid' },
      });

      const step3 = (
        await app.inject({
          method: 'GET',
          url: '/api/budgets/auvp?month=2026-11',
          headers: { cookie },
        })
      ).json();
      expect(step3.monthIncomeCents).toBe(503000);
      expect(step3.incomeBaseCents).toBe(503000);
      expect(step3.incomeSource).toBe('actual');
    } finally {
      await app.close();
    }
  });
});
