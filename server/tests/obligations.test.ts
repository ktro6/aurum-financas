import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';

it('registra obrigação histórica, quita uma vez e concilia saída existente', async () => {
  const { app } = await buildApp({
    port: 0, host: '127.0.0.1', databasePath: ':memory:',
    appSecret: 'test-secret-super-seguro-para-vitest-1234',
    cookieSecure: 'false', sessionTtlDays: 7, nodeEnv: 'test',
  }, { serveStatic: false, logger: false });

  try {
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: {
      name: 'Teste', email: 'compromissos@local.dev', password: 'senha-segura-123',
    } });
    expect(setup.statusCode).toBe(201);
    const cookie = [setup.headers['set-cookie']].flat()[0]?.split(';')[0] ?? '';
    const headers = { cookie };
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload, headers });
    const balance = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/accounts', headers });
      expect(response.statusCode).toBe(200);
      return response.json().accounts[0].currentBalanceCents;
    };
    const account = await post('/api/accounts', { name: 'Conta de teste', type: 'checking', initialBalanceCents: 200000 });
    expect(account.statusCode).toBe(201);
    const accountId = account.json().account.id;
    const id = randomUUID();
    const purchase = await post('/api/obligations', {
      id, description: 'Compra em cartão de terceiro', creditor: 'Ana', source: 'Cartão da Ana',
      purchaseDate: '2025-01-15', firstDueDate: '2025-02-15',
      count: 12, historicalCount: 2, totalCents: 120000,
    });
    expect(purchase.statusCode).toBe(200);
    expect(purchase.json().openCents).toBe(100000);
    expect(await balance()).toBe(200000);

    const path = '/api/obligations/' + id + '/payments';
    const payment = {
      requestKey: randomUUID(), paidDate: '2025-04-15',
      source: { kind: 'new', accountId },
      allocations: [{ number: 3, amountCents: 10000 }],
    };
    const responses = await Promise.all([post(path, payment), post(path, payment)]);
    for (const response of responses) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().openCents).toBe(90000);
    }
    expect(await balance()).toBe(190000);

    const movement = await post('/api/transactions', {
      type: 'expense', description: 'PIX Ana', accountId, date: '2025-05-15', amountCents: 5000,
    });
    expect(movement.statusCode).toBe(201);
    expect(await balance()).toBe(185000);
    const linked = await post(path, {
      requestKey: randomUUID(), paidDate: '2025-05-15',
      source: { kind: 'existing', transactionId: movement.json().transactions[0].id },
      allocations: [{ number: 4, amountCents: 5000 }],
    });
    expect(linked.statusCode, linked.body).toBe(200);
    expect(linked.json().openCents).toBe(85000);
    expect(await balance()).toBe(185000);
    const settlement = linked.json().payments.find((item: { amountCents: number }) => item.amountCents === 5000);
    const reverse = await post(path + '/' + settlement.id + '/reverse', {});
    expect(reverse.statusCode, reverse.body).toBe(200);
    expect(reverse.json().openCents).toBe(90000);
    expect(await balance()).toBe(185000);
    const createdPayment = reverse.json().payments.find((item: { amountCents: number }) => item.amountCents === 10000);
    const reverseCash = await post(path + '/' + createdPayment.id + '/reverse', {});
    expect(reverseCash.statusCode, reverseCash.body).toBe(200);
    expect(reverseCash.json().openCents).toBe(100000);
    expect(await balance()).toBe(195000);
    const historical = {
      requestKey: randomUUID(), paidDate: '2025-04-01',
      source: { kind: 'historical' },
      allocations: [3, 4, 5].map((number) => ({ number, amountCents: 10000 })),
    };
    const recorded = await post(path, historical);
    expect(recorded.statusCode, recorded.body).toBe(200);
    expect(recorded.json().openCents).toBe(70000);
    expect(await balance()).toBe(195000);
    expect((await post(path, historical)).json().openCents).toBe(70000);
    const historicPayment = recorded.json().payments.find((item: { origin: string }) => item.origin === 'historical');
    expect(historicPayment.amountCents).toBe(30000);
    const reopened = await post(path + '/' + historicPayment.id + '/reverse', {});
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json().openCents).toBe(100000);
    expect(await balance()).toBe(195000);
  } finally {
    await app.close();
  }
}, 25000);
