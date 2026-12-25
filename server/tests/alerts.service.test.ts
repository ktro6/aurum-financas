import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppResult } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import {
  collectDueAlerts,
  dispatchDueAlerts,
  DUE_ALERTS_CONFIG_KEY,
  saveDueAlertsConfig,
  type FetchLike,
} from '../src/services/alerts.service.js';
import {
  accounts,
  creditCards,
  obligationInstallments,
  obligations,
  recurringRules,
  transactions,
} from '../src/db/schema.js';
import { exportJsonBackup } from '../src/services/backup.service.js';

function makeConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    databasePath: ':memory:',
    appSecret: 'test-alerts-secret-0123456789abcdef0123456789abcdef',
    cookieSecure: 'false',
    trustProxy: false,
    sessionTtlDays: 7,
    nodeEnv: 'test',
  };
}

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  return list.map((c) => String(c).split(';')[0]).join('; ');
}

describe('Proactive due alerts (internal + Telegram / Discord / Webhook)', () => {
  const built: BuildAppResult[] = [];

  afterEach(async () => {
    while (built.length > 0) {
      const ctx = built.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('collects closing invoices, due invoices, fixed expenses (pending + recurring), and obligations', async () => {
    const res = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(res);

    const setup = await res.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin',
        email: 'admin@aurum.local',
        password: 'Password123!',
      },
    });
    expect(setup.statusCode).toBe(201);
    const userId = setup.json().user.id as string;
    const now = '2026-05-10T10:00:00.000Z';

    const accountId = crypto.randomUUID();
    res.dbCtx.db
      .insert(accounts)
      .values({
        id: accountId,
        userId,
        name: 'Conta Corrente',
        type: 'checking',
        initialBalanceCents: 100000,
        color: '#DDB15B',
        icon: 'wallet',
        includeInTotal: true,
        includeInFreeBalance: true,
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Cartão que fecha dia 12 (2 dias a partir de 2026-05-10) e vence dia 15
    const cardId = crypto.randomUUID();
    res.dbCtx.db
      .insert(creditCards)
      .values({
        id: cardId,
        userId,
        name: 'Nubank',
        brand: 'mastercard',
        limitCents: 500000,
        closingDay: 12,
        dueDay: 15,
        defaultPaymentAccountId: accountId,
        color: '#8B5CF6',
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Compra na fatura aberta de 2026-05 (fecha em 2026-05-12, vence em 2026-05-15)
    res.dbCtx.db
      .insert(transactions)
      .values({
        id: crypto.randomUUID(),
        userId,
        type: 'expense',
        description: 'Supermercado Cartão',
        amountCents: 45000,
        date: '2026-05-05',
        competenceMonth: '2026-05',
        billingMonth: '2026-05',
        status: 'paid',
        paidAt: '2026-05-05',
        creditCardId: cardId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Despesa fixa pendente vencendo amanhã (2026-05-11)
    res.dbCtx.db
      .insert(transactions)
      .values({
        id: crypto.randomUUID(),
        userId,
        type: 'expense',
        description: 'Aluguel',
        amountCents: 180000,
        date: '2026-05-11',
        competenceMonth: '2026-05',
        status: 'pending',
        accountId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Recorrência ativa de conta ainda não materializada vencendo dia 13
    res.dbCtx.db
      .insert(recurringRules)
      .values({
        id: crypto.randomUUID(),
        userId,
        description: 'Internet Fibra',
        type: 'expense',
        amountCents: 12000,
        frequency: 'monthly',
        dayOfMonth: 13,
        startDate: '2026-01-01',
        accountId,
        active: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Obrigação com parcela vencendo em 2026-05-12
    const obligationId = crypto.randomUUID();
    res.dbCtx.db
      .insert(obligations)
      .values({
        id: obligationId,
        userId,
        description: 'Celular Irmão',
        creditor: 'Lucas',
        source: 'Cartão do Lucas',
        purchaseDate: '2026-04-12',
        createdAt: now,
      })
      .run();
    res.dbCtx.db
      .insert(obligationInstallments)
      .values({
        obligationId,
        number: 1,
        amountCents: 25000,
        dueDate: '2026-05-12',
        competenceMonth: '2026-05',
        historicalPaid: false,
      })
      .run();

    saveDueAlertsConfig(res.dbCtx.db, { daysAhead: 5 });
    const items = collectDueAlerts(res.dbCtx.db, {
      referenceDateISO: '2026-05-10',
    });

    const kinds = new Set(items.map((i) => i.kind));
    expect(kinds.has('invoice_closing')).toBe(true);
    expect(kinds.has('invoice_due')).toBe(true);
    expect(kinds.has('fixed_expense')).toBe(true);
    expect(kinds.has('obligation')).toBe(true);
    expect(items.some((i) => i.title === 'Aluguel')).toBe(true);
    expect(items.some((i) => i.title === 'Internet Fibra')).toBe(true);
    expect(items.some((i) => i.title === 'Celular Irmão')).toBe(true);
  });

  it('dispatches to Telegram, Discord, and HMAC-signed Webhook with daily deduplication', async () => {
    const calls: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];
    const fakeFetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) || {},
        body: String(init?.body || ''),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await buildApp(makeConfig(), {
      serveStatic: false,
      logger: false,
      alertsFetch: fakeFetch,
    });
    built.push(res);

    const setup = await res.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin',
        email: 'admin@aurum.local',
        password: 'Password123!',
      },
    });
    const adminCookie = cookieFrom(setup);
    const userId = setup.json().user.id as string;

    // Cria despesa pendente vencendo hoje
    const today = '2026-05-10';
    res.dbCtx.db
      .insert(transactions)
      .values({
        id: crypto.randomUUID(),
        userId,
        type: 'expense',
        description: 'Energia Elétrica',
        amountCents: 21000,
        date: today,
        competenceMonth: '2026-05',
        status: 'pending',
        createdAt: `${today}T08:00:00.000Z`,
        updatedAt: `${today}T08:00:00.000Z`,
      })
      .run();

    // Configura todos os 3 canais via API
    const saveRes = await res.app.inject({
      method: 'PUT',
      url: '/api/alerts/config',
      headers: { cookie: adminCookie },
      payload: {
        enabled: true,
        daysAhead: 3,
        telegram: {
          enabled: true,
          botToken: '123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOO',
          chatId: '-100123456789',
        },
        discord: {
          enabled: true,
          webhookUrl: 'https://discord.com/api/webhooks/123456789/secret-token-xyz',
        },
        webhook: {
          enabled: true,
          url: 'https://hooks.example.com/aurum',
          secret: 'super-hmac-secret',
        },
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const savedView = saveRes.json().config;
    expect(savedView.telegram.hasBotToken).toBe(true);
    expect(savedView.discord.hasWebhookUrl).toBe(true);
    expect(savedView.webhook.hasSecret).toBe(true);
    // Garante que nenhum segredo bruto é devolvido
    expect(JSON.stringify(savedView)).not.toContain('AABBCCDDEEFF');
    expect(JSON.stringify(savedView)).not.toContain('secret-token-xyz');
    expect(JSON.stringify(savedView)).not.toContain('super-hmac-secret');

    // Garante que backup JSON omite due_alerts_config (segredos protegidos)
    const backup = exportJsonBackup(res.dbCtx.db);
    expect(
      backup.data.appSettings.some((s) => s.key === DUE_ALERTS_CONFIG_KEY)
    ).toBe(false);

    // 1º disparo envia para os 3 canais
    const first = await dispatchDueAlerts(res.dbCtx.db, {
      referenceDateISO: today,
      fetchImpl: fakeFetch,
    });
    expect(first.dispatchedCount).toBe(1);
    expect(first.deliveries).toHaveLength(3);
    expect(first.deliveries.every((d) => d.status === 'sent')).toBe(true);
    expect(calls).toHaveLength(3);

    // Verifica endpoint Telegram
    expect(calls[0].url).toBe(
      'https://api.telegram.org/bot123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOO/sendMessage'
    );
    expect(JSON.parse(calls[0].body).chat_id).toBe('-100123456789');
    expect(JSON.parse(calls[0].body).text).toContain('Energia Elétrica');

    // Verifica Discord
    expect(calls[1].url).toContain('https://discord.com/api/webhooks/');
    expect(JSON.parse(calls[1].body).content).toContain('Energia Elétrica');

    // Verifica assinatura HMAC do Webhook genérico
    const expectedSig = crypto
      .createHmac('sha256', 'super-hmac-secret')
      .update(calls[2].body)
      .digest('hex');
    expect(calls[2].headers['X-Aurum-Signature']).toBe(`sha256=${expectedSig}`);
    expect(calls[2].headers['X-Aurum-Event']).toBe('due_alerts.summary');

    // 2º disparo no mesmo dia (sem force) não reenvia item já notificado (anti-spam)
    const second = await dispatchDueAlerts(res.dbCtx.db, {
      referenceDateISO: today,
      fetchImpl: fakeFetch,
    });
    expect(second.dispatchedCount).toBe(0);
    expect(calls).toHaveLength(3);

    // Endpoint de teste funciona via API
    const testRes = await res.app.inject({
      method: 'POST',
      url: '/api/alerts/test',
      headers: { cookie: adminCookie },
      payload: { channel: 'webhook' },
    });
    expect(testRes.statusCode).toBe(200);
    expect(calls).toHaveLength(4);
    expect(calls[3].headers['X-Aurum-Event']).toBe('due_alerts.test');
  });

  it('blocks SSRF metadata webhook URLs and restricts config changes to admins', async () => {
    const res = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(res);

    const setup = await res.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin',
        email: 'admin@aurum.local',
        password: 'Password123!',
      },
    });
    const adminCookie = cookieFrom(setup);

    // Rejeita metadata SSRF no webhook genérico
    const ssrfRes = await res.app.inject({
      method: 'PUT',
      url: '/api/alerts/config',
      headers: { cookie: adminCookie },
      payload: {
        webhook: {
          enabled: true,
          url: 'http://169.254.169.254/latest/meta-data/',
        },
      },
    });
    expect(ssrfRes.statusCode).toBe(400);

    // Rejeita URL não oficial do Discord
    const badDiscord = await res.app.inject({
      method: 'PUT',
      url: '/api/alerts/config',
      headers: { cookie: adminCookie },
      payload: {
        discord: {
          enabled: true,
          webhookUrl: 'https://evil.example.com/api/webhooks/123/abc',
        },
      },
    });
    expect(badDiscord.statusCode).toBe(400);

    // Cria usuário member e valida autorização
    const createMember = await res.app.inject({
      method: 'POST',
      url: '/api/auth/users',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Membro',
        email: 'member@aurum.local',
        password: 'MemberPass123!',
        role: 'member',
      },
    });
    expect(createMember.statusCode).toBe(201);

    const memberLogin = await res.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'member@aurum.local',
        password: 'MemberPass123!',
      },
    });
    const memberCookie = cookieFrom(memberLogin);

    // Membro pode consultar alertas ativos internos
    const activeRes = await res.app.inject({
      method: 'GET',
      url: '/api/alerts/active',
      headers: { cookie: memberCookie },
    });
    expect(activeRes.statusCode).toBe(200);

    // Membro NÃO pode alterar configuração de canais externos
    const forbiddenPut = await res.app.inject({
      method: 'PUT',
      url: '/api/alerts/config',
      headers: { cookie: memberCookie },
      payload: { daysAhead: 7 },
    });
    expect(forbiddenPut.statusCode).toBe(403);
  });
});
