import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('recurring.service - automação, tombstone (apaga e não volta) e idempotência concorrente', () => {
  it('gera recorrência automaticamente, não recria após exclusão e não duplica em execuções simultâneas', async () => {
    const { app } = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-secret-recurring-tombstones-1234',
        cookieSecure: 'false',
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );

    try {
      // 1. Setup + conta corrente
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Recorrências',
          email: 'rec@local.dev',
          password: 'senha-segura-123',
        },
      });
      const setCookie = setupRes.headers['set-cookie'];
      const cookie = Array.isArray(setCookie)
        ? setCookie[0].split(';')[0]
        : String(setCookie).split(';')[0];

      const accRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie },
        payload: {
          name: 'Conta Corrente',
          type: 'checking',
          initialBalanceCents: 300000,
        },
      });
      const accId = accRes.json().account.id;

      // 2. Criar regra de recorrência mensal ativa (Aluguel dia 10)
      const createRuleRes = await app.inject({
        method: 'POST',
        url: '/api/recurring',
        headers: { cookie },
        payload: {
          description: 'Aluguel Mensal',
          type: 'expense',
          amountCents: 180000,
          frequency: 'monthly',
          dayOfMonth: 10,
          startDate: '2026-01-01',
          accountId: accId,
          active: true,
        },
      });
      expect(createRuleRes.statusCode).toBe(201);

      // 3. Execuções simultâneas (simula duas abas abertas / StrictMode) para 2026-10
      const [r1, r2, r3, r4] = await Promise.all([
        app.inject({
          method: 'GET',
          url: '/api/dashboard?month=2026-10',
          headers: { cookie },
        }),
        app.inject({
          method: 'GET',
          url: '/api/transactions?month=2026-10',
          headers: { cookie },
        }),
        app.inject({
          method: 'POST',
          url: '/api/recurring/materialize',
          headers: { cookie },
          payload: { month: '2026-10' },
        }),
        app.inject({
          method: 'POST',
          url: '/api/recurring/materialize',
          headers: { cookie },
          payload: { month: '2026-10' },
        }),
      ]);
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r3.statusCode).toBe(200);
      expect(r4.statusCode).toBe(200);

      const listBeforeDelete = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=2026-10',
        headers: { cookie },
      });
      const txsOct = listBeforeDelete.json().transactions as Array<{
        id: string;
        description: string;
      }>;
      expect(txsOct.filter((t) => t.description === 'Aluguel Mensal')).toHaveLength(1);

      // 4. Excluir a ocorrência gerada de 2026-10
      const generatedId = txsOct[0].id;
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/transactions/${generatedId}`,
        headers: { cookie },
      });
      expect(delRes.statusCode).toBe(200);

      // 5. Rodar geração novamente (manual + abertura de Dashboard + Extrato): NÃO pode recriar!
      const matAgain = await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie },
        payload: { month: '2026-10' },
      });
      expect(matAgain.statusCode).toBe(200);
      expect(matAgain.json().createdCount).toBe(0);

      await app.inject({
        method: 'GET',
        url: '/api/dashboard?month=2026-10',
        headers: { cookie },
      });

      const listAfterDelete = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=2026-10',
        headers: { cookie },
      });
      expect(listAfterDelete.json().transactions).toHaveLength(0);

      // 6. Em outro mês não deletado (2026-11), POST /api/recurring/materialize gera normalmente
      const matNov = await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie },
        payload: { month: '2026-11' },
      });
      expect(matNov.statusCode).toBe(200);
      expect(matNov.json().createdCount).toBe(1);

      const listNov = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=2026-11',
        headers: { cookie },
      });
      expect(
        (listNov.json().transactions as Array<{ description: string }>).filter(
          (t) => t.description === 'Aluguel Mensal'
        )
      ).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
