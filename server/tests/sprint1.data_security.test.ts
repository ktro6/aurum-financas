import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { isWeakOrPlaceholderSecret, loadConfig } from '../src/config.js';
import {
  accounts,
  budgets,
  categories,
  creditCards,
  goalContributions,
  goals,
  importBatches,
  recurringRules,
  recurringSkips,
  transactions,
} from '../src/db/schema.js';
import { createLoginRateLimiter } from '../src/services/rate-limit.service.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : String(setCookie ?? '');
  return raw.split(';')[0];
}

async function createApp(options?: {
  trustProxy?: boolean | string;
  loginRateLimiter?: ReturnType<typeof createLoginRateLimiter>;
}) {
  return buildApp(
    {
      port: 0,
      host: '127.0.0.1',
      databasePath: ':memory:',
      appSecret: 'test-sprint1-secret-key-32-chars-minimum-1234',
      cookieSecure: 'false',
      trustProxy: options?.trustProxy ?? false,
      sessionTtlDays: 7,
      nodeEnv: 'test',
    },
    {
      serveStatic: false,
      logger: false,
      loginRateLimiter: options?.loginRateLimiter,
    }
  );
}

describe('Sprint 1 (Dados & Segurança)', () => {
  it('reassigns all shared household records to admin when deleting a family member', async () => {
    const { app, dbCtx } = await createApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Principal',
          email: 'admin@familia.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const adminId = setupRes.json().user.id as string;
      const adminCookie = extractCookie(setupRes.headers['set-cookie']);

      const memberCreateRes = await app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { cookie: adminCookie },
        payload: {
          name: 'Cônjuge',
          email: 'membro@familia.test',
          password: 'MemberPassword123!',
          role: 'member',
        },
      });
      expect(memberCreateRes.statusCode).toBe(201);
      const memberId = memberCreateRes.json().user.id as string;

      const memberLoginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'membro@familia.test',
          password: 'MemberPassword123!',
        },
      });
      expect(memberLoginRes.statusCode).toBe(200);
      const memberCookie = extractCookie(memberLoginRes.headers['set-cookie']);

      // Membro cria registros em todas as entidades vinculadas a userId
      const accRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: memberCookie },
        payload: {
          name: 'Conta Conjunta',
          type: 'checking',
          initialBalanceCents: 250000,
        },
      });
      expect(accRes.statusCode).toBe(201);
      const accountId = accRes.json().account.id as string;

      const cardRes = await app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie: memberCookie },
        payload: {
          name: 'Cartão Família',
          brand: 'visa',
          lastFour: '4321',
          limitCents: 800000,
          closingDay: 10,
          dueDay: 17,
          defaultPaymentAccountId: accountId,
        },
      });
      expect(cardRes.statusCode).toBe(201);
      const cardId = cardRes.json().card.id as string;

      const catRes = await app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: { cookie: memberCookie },
        payload: {
          name: 'Mercado Família',
          type: 'expense',
          icon: 'shopping-bag',
          color: '#DDB15B',
        },
      });
      expect(catRes.statusCode).toBe(201);
      const categoryId = catRes.json().category.id as string;

      const ruleRes = await app.inject({
        method: 'POST',
        url: '/api/recurring',
        headers: { cookie: memberCookie },
        payload: {
          description: 'Internet Casa',
          type: 'expense',
          amountCents: 12000,
          frequency: 'monthly',
          dayOfMonth: 5,
          startDate: '2026-11-01',
          accountId,
          categoryId,
          active: true,
        },
      });
      expect(ruleRes.statusCode).toBe(201);

      const txRes = await app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: memberCookie },
        payload: {
          type: 'expense',
          description: 'Compras do mês',
          amountCents: 45000,
          date: '2026-11-12',
          status: 'paid',
          accountId,
          categoryId,
        },
      });
      expect(txRes.statusCode).toBe(201);

      const budgetRes = await app.inject({
        method: 'POST',
        url: '/api/budgets',
        headers: { cookie: memberCookie },
        payload: {
          categoryId,
          month: '2026-11',
          limitCents: 150000,
        },
      });
      expect(budgetRes.statusCode).toBe(201);

      const goalRes = await app.inject({
        method: 'POST',
        url: '/api/goals',
        headers: { cookie: memberCookie },
        payload: {
          name: 'Reserva Casa',
          targetAmountCents: 1000000,
          linkedAccountId: accountId,
        },
      });
      expect(goalRes.statusCode).toBe(201);
      const goalId = goalRes.json().goal.id as string;

      const contribRes = await app.inject({
        method: 'POST',
        url: `/api/goals/${goalId}/contributions`,
        headers: { cookie: memberCookie },
        payload: {
          type: 'deposit',
          amountCents: 50000,
          date: '2026-11-12',
          accountId,
        },
      });
      expect(contribRes.statusCode).toBe(201);

      const importRes = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie: memberCookie },
        payload: {
          filename: 'extrato.csv',
          format: 'csv',
          targetAccountId: accountId,
          rows: [
            {
              date: '2026-11-13',
              description: 'Padaria Bairro',
              amountCents: 2500,
              type: 'expense',
              categoryId,
              importHash: 'hash-cascade-0001',
              selected: true,
            },
          ],
        },
      });
      expect(importRes.statusCode).toBe(201);

      // Admin remove o membro familiar
      const deleteUserRes = await app.inject({
        method: 'DELETE',
        url: `/api/auth/users/${memberId}`,
        headers: { cookie: adminCookie },
      });
      expect(deleteUserRes.statusCode).toBe(200);

      // Sessão do membro removido é imediatamente invalidada
      const memberMeRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: memberCookie },
      });
      expect(memberMeRes.statusCode).toBe(401);

      // Todos os dados financeiros compartilhados permanecem preservados e reatribuídos ao admin
      const dbAccounts = dbCtx.db.select().from(accounts).all();
      const dbCards = dbCtx.db.select().from(creditCards).all();
      const dbCats = dbCtx.db.select().from(categories).all();
      const dbRules = dbCtx.db.select().from(recurringRules).all();
      const dbTx = dbCtx.db.select().from(transactions).all();
      const dbBudgets = dbCtx.db.select().from(budgets).all();
      const dbGoals = dbCtx.db.select().from(goals).all();
      const dbContribs = dbCtx.db.select().from(goalContributions).all();
      const dbBatches = dbCtx.db.select().from(importBatches).all();

      expect(dbAccounts.some((a) => a.id === accountId && a.userId === adminId)).toBe(true);
      expect(dbCards.some((c) => c.id === cardId && c.userId === adminId)).toBe(true);
      expect(dbCats.some((c) => c.id === categoryId && c.userId === adminId)).toBe(true);
      expect(dbRules).toHaveLength(1);
      expect(dbRules[0].userId).toBe(adminId);
      expect(dbTx.length).toBeGreaterThanOrEqual(2);
      expect(dbTx.every((t) => t.userId === adminId)).toBe(true);
      expect(dbBudgets).toHaveLength(1);
      expect(dbBudgets[0].userId).toBe(adminId);
      expect(dbGoals).toHaveLength(1);
      expect(dbGoals[0].userId).toBe(adminId);
      expect(dbContribs).toHaveLength(1);
      expect(dbBatches).toHaveLength(1);
      expect(dbBatches[0].userId).toBe(adminId);
    } finally {
      await app.close();
    }
  }, 15_000);

  it('enforces default LoginRateLimiter caps per (ip, email) and per ip without cross-key collisions', () => {
    let nowMs = 1_700_000_000_000;
    const limiter = createLoginRateLimiter({ now: () => nowMs });

    // 5 falhas permitidas para mesmo IP+email; 6ª bloqueada
    for (let i = 0; i < 5; i++) {
      expect(limiter.check('192.0.2.1', 'user@a.test').allowed).toBe(true);
      limiter.recordFailure('192.0.2.1', 'User@A.test ');
    }
    const blockedEmail = limiter.check('192.0.2.1', 'user@a.test');
    expect(blockedEmail.allowed).toBe(false);
    if (!blockedEmail.allowed) {
      expect(blockedEmail.retryAfterSeconds).toBe(900);
    }

    // Outro email no mesmo IP continua livre até o limite global por IP (20)
    for (let i = 0; i < 15; i++) {
      expect(limiter.check('192.0.2.1', `other${i}@a.test`).allowed).toBe(true);
      limiter.recordFailure('192.0.2.1', `other${i}@a.test`);
    }
    const blockedIp = limiter.check('192.0.2.1', 'fresh@a.test');
    expect(blockedIp.allowed).toBe(false);

    // Após 15 minutos, janela expira totalmente
    nowMs += 15 * 60 * 1000 + 1;
    expect(limiter.check('192.0.2.1', 'user@a.test').allowed).toBe(true);
  });

  it('enforces login rate limiting with Retry-After and resets counter on valid login or window expiry', async () => {
    let nowMs = 1_700_000_000_000;
    const limiter = createLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIpEmail: 2,
      maxAttemptsPerIp: 5,
      now: () => nowMs,
    });

    const { app } = await createApp({
      trustProxy: '127.0.0.1',
      loginRateLimiter: limiter,
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@ratelimit.test',
          password: 'CorrectPassword123!',
        },
      });

      // 1 falha + 1 sucesso devem zerar o contador de (ip, email)
      const preFail = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          email: 'admin@ratelimit.test',
          password: 'WrongPassword!',
        },
      });
      expect(preFail.statusCode).toBe(401);

      const okBeforeLimit = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          email: 'admin@ratelimit.test',
          password: 'CorrectPassword123!',
        },
      });
      expect(okBeforeLimit.statusCode).toBe(200);

      // Agora 2 falhas consecutivas disparam bloqueio 429 na 3ª tentativa (mesmo com senha correta)
      for (let i = 0; i < 2; i++) {
        const failRes = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          headers: { 'x-forwarded-for': '203.0.113.10' },
          payload: {
            email: 'admin@ratelimit.test',
            password: 'WrongPassword!',
          },
        });
        expect(failRes.statusCode).toBe(401);
      }

      const blockedRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          email: 'admin@ratelimit.test',
          password: 'CorrectPassword123!',
        },
      });
      expect(blockedRes.statusCode).toBe(429);
      expect(Number(blockedRes.headers['retry-after'])).toBeGreaterThan(0);

      // Outro IP confiável continua podendo autenticar normalmente
      const otherIpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.99' },
        payload: {
          email: 'admin@ratelimit.test',
          password: 'CorrectPassword123!',
        },
      });
      expect(otherIpRes.statusCode).toBe(200);

      // Após expirar a janela, o IP bloqueado volta a conseguir autenticar
      nowMs += 61_000;
      const afterWindowRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          email: 'admin@ratelimit.test',
          password: 'CorrectPassword123!',
        },
      });
      expect(afterWindowRes.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  }, 15_000);

  it('restores JSON backup atomically across instances while restricting access to admin and preserving users/sessions', async () => {
    const sourceCtx = await createApp();
    const targetCtx = await createApp();

    try {
      // Instância origem cria cenário financeiro completo
      const srcSetup = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Origem',
          email: 'origem@aurum.test',
          password: 'SourcePassword123!',
        },
      });
      const srcCookie = extractCookie(srcSetup.headers['set-cookie']);

      const accRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: srcCookie },
        payload: {
          name: 'NuConta Origem',
          type: 'checking',
          initialBalanceCents: 300000,
        },
      });
      const srcAccId = accRes.json().account.id as string;

      const cardRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/cards',
        headers: { cookie: srcCookie },
        payload: {
          name: 'Cartão Origem',
          brand: 'mastercard',
          limitCents: 500000,
          closingDay: 15,
          dueDay: 22,
          defaultPaymentAccountId: srcAccId,
        },
      });
      const srcCardId = cardRes.json().card.id as string;

      const parentCatRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: { cookie: srcCookie },
        payload: {
          name: 'Projeto Especial',
          type: 'expense',
          icon: 'sparkles',
          color: '#DDB15B',
        },
      });
      const parentCatId = parentCatRes.json().category.id as string;

      const childCatRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: { cookie: srcCookie },
        payload: {
          name: 'Equipamentos',
          type: 'expense',
          parentId: parentCatId,
          icon: 'laptop',
          color: '#DDB15B',
        },
      });
      const childCatId = childCatRes.json().category.id as string;

      const txRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/transactions',
        headers: { cookie: srcCookie },
        payload: {
          type: 'expense',
          description: 'Notebook Origem',
          amountCents: 100000,
          date: '2026-11-10',
          status: 'paid',
          accountId: srcAccId,
          categoryId: childCatId,
        },
      });
      expect(txRes.statusCode).toBe(201);

      const ruleRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/recurring',
        headers: { cookie: srcCookie },
        payload: {
          description: 'Assinatura Origem',
          type: 'expense',
          amountCents: 5000,
          frequency: 'monthly',
          dayOfMonth: 10,
          startDate: '2026-11-01',
          creditCardId: srcCardId,
          categoryId: childCatId,
        },
      });
      const srcRuleId = ruleRes.json().rule.id as string;
      const srcRuleTxId = ruleRes.json().materialized?.[0]?.id as string | undefined;
      if (srcRuleTxId) {
        await sourceCtx.app.inject({
          method: 'DELETE',
          url: `/api/transactions/${srcRuleTxId}`,
          headers: { cookie: srcCookie },
        });
      }

      const goalRes = await sourceCtx.app.inject({
        method: 'POST',
        url: '/api/goals',
        headers: { cookie: srcCookie },
        payload: {
          name: 'Viagem Origem',
          targetAmountCents: 400000,
          linkedAccountId: srcAccId,
        },
      });
      const srcGoalId = goalRes.json().goal.id as string;
      await sourceCtx.app.inject({
        method: 'POST',
        url: `/api/goals/${srcGoalId}/contributions`,
        headers: { cookie: srcCookie },
        payload: {
          type: 'deposit',
          amountCents: 80000,
          date: '2026-11-11',
          accountId: srcAccId,
        },
      });

      await sourceCtx.app.inject({
        method: 'PUT',
        url: '/api/budgets/auvp/config',
        headers: { cookie: srcCookie },
        payload: {
          monthlyIncomeOverrideCents: 900000,
          buckets: {
            fixed_costs: 35,
            financial_freedom: 25,
            goals: 15,
            comfort: 10,
            pleasures: 10,
            knowledge: 5,
          },
        },
      });

      const backupRes = await sourceCtx.app.inject({
        method: 'GET',
        url: '/api/data/backup/json',
        headers: { cookie: srcCookie },
      });
      expect(backupRes.statusCode).toBe(200);
      const backupPayload = backupRes.json();
      expect(backupPayload.data.recurringSkips.length).toBeGreaterThanOrEqual(
        srcRuleTxId ? 1 : 0
      );

      // Instância destino com outro usuário admin, membro e dados prévios
      const tgtSetup = await targetCtx.app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin Destino',
          email: 'destino@aurum.test',
          password: 'TargetPassword123!',
        },
      });
      const tgtAdminId = tgtSetup.json().user.id as string;
      const tgtAdminCookie = extractCookie(tgtSetup.headers['set-cookie']);

      await targetCtx.app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { cookie: tgtAdminCookie },
        payload: {
          name: 'Membro Destino',
          email: 'member@destino.test',
          password: 'MemberPassword123!',
          role: 'member',
        },
      });
      const memberLogin = await targetCtx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'member@destino.test',
          password: 'MemberPassword123!',
        },
      });
      const tgtMemberCookie = extractCookie(memberLogin.headers['set-cookie']);

      await targetCtx.app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie: tgtAdminCookie },
        payload: {
          name: 'Conta Prévia Destino',
          type: 'cash',
          initialBalanceCents: 10000,
        },
      });

      // Membro comum NÃO pode restaurar backup
      const memberRestoreRes = await targetCtx.app.inject({
        method: 'POST',
        url: '/api/data/restore/json',
        headers: { cookie: tgtMemberCookie },
        payload: backupPayload,
      });
      expect(memberRestoreRes.statusCode).toBe(403);

      // Payload corrompido (FK inexistente ou ícone protótipo) é rejeitado com 400 sem alterar dados prévios
      const badBackup = structuredClone(backupPayload);
      badBackup.data.budgets.push({
        id: 'bad-budget-1',
        categoryId: 'nonexistent-category',
        month: '2026-11',
        limitCents: 1000,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      });
      const badRestoreRes = await targetCtx.app.inject({
        method: 'POST',
        url: '/api/data/restore/json',
        headers: { cookie: tgtAdminCookie },
        payload: badBackup,
      });
      expect(badRestoreRes.statusCode).toBe(400);

      const preRestoreAccounts = await targetCtx.app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie: tgtAdminCookie },
      });
      expect(preRestoreAccounts.json().accounts).toHaveLength(1);
      expect(preRestoreAccounts.json().accounts[0].name).toBe('Conta Prévia Destino');

      // Restauração válida pelo Admin Destino
      const restoreRes = await targetCtx.app.inject({
        method: 'POST',
        url: '/api/data/restore/json',
        headers: { cookie: tgtAdminCookie },
        payload: backupPayload,
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(restoreRes.json().ok).toBe(true);
      expect(restoreRes.json().restored.accounts).toBe(1);
      expect(restoreRes.json().restored.creditCards).toBe(1);

      // Dados e saldos restaurados corretamente e userId remapeado para o admin de destino
      const postAccountsRes = await targetCtx.app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie: tgtAdminCookie },
      });
      expect(postAccountsRes.json().accounts).toHaveLength(1);
      expect(postAccountsRes.json().accounts[0].name).toBe('NuConta Origem');
      expect(postAccountsRes.json().accounts[0].currentBalanceCents).toBe(200000);
      expect(postAccountsRes.json().accounts[0].userId).toBe(tgtAdminId);

      // Sessão e usuários da instância destino permanecem intactos
      const tgtUsersRes = await targetCtx.app.inject({
        method: 'GET',
        url: '/api/auth/users',
        headers: { cookie: tgtAdminCookie },
      });
      expect(tgtUsersRes.statusCode).toBe(200);
      expect(tgtUsersRes.json().users).toHaveLength(2);

      // Tombstones e configs AUVP restaurados
      const restoredSkips = targetCtx.dbCtx.db.select().from(recurringSkips).all();
      expect(restoredSkips.every((s) => s.recurringRuleId === srcRuleId)).toBe(true);

      const auvpRes = await targetCtx.app.inject({
        method: 'GET',
        url: '/api/budgets/auvp?month=2026-11',
        headers: { cookie: tgtAdminCookie },
      });
      expect(auvpRes.statusCode).toBe(200);
      expect(auvpRes.json().config.monthlyIncomeOverrideCents).toBe(900000);
    } finally {
      await sourceCtx.app.close();
      await targetCtx.app.close();
    }
  }, 15_000);

  it('rejects weak or placeholder APP_SECRET in production and removes insecure Compose fallback', () => {
    expect(isWeakOrPlaceholderSecret(undefined)).toBe(true);
    expect(isWeakOrPlaceholderSecret('short-secret')).toBe(true);
    expect(
      isWeakOrPlaceholderSecret(
        'troque-por-um-segredo-aleatorio-forte-com-32-ou-mais-caracteres'
      )
    ).toBe(true);
    expect(isWeakOrPlaceholderSecret('a'.repeat(64))).toBe(true);
    expect(
      isWeakOrPlaceholderSecret(
        'f9a2c4e810b37d56a192e048c73f1289b5a6c7d8e9f0123456789abcdef01234'
      )
    ).toBe(false);

    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.APP_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.APP_SECRET =
        'troque-por-um-segredo-aleatorio-forte-com-32-ou-mais-caracteres';
      expect(() => loadConfig()).toThrow(/APP_SECRET/);

      delete process.env.APP_SECRET;
      expect(() => loadConfig()).toThrow(/APP_SECRET/);

      process.env.APP_SECRET =
        'f9a2c4e810b37d56a192e048c73f1289b5a6c7d8e9f0123456789abcdef01234';
      const cfg = loadConfig();
      expect(cfg.appSecret).toBe(process.env.APP_SECRET);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSecret === undefined) delete process.env.APP_SECRET;
      else process.env.APP_SECRET = prevSecret;
    }

    const composeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'docker-compose.yml'),
      'utf8'
    );
    expect(composeSrc).not.toContain('troque-por-um-segredo');
    expect(composeSrc).toContain('${APP_SECRET:?');
  });

  it('sets HTTP security headers and blocks cross-site mutating /api requests globally', async () => {
    const { app } = await createApp();
    try {
      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/health',
      });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
      expect(healthRes.headers['x-frame-options']).toBe('DENY');
      expect(healthRes.headers['referrer-policy']).toBe(
        'strict-origin-when-cross-origin'
      );
      expect(healthRes.headers['cross-origin-opener-policy']).toBe(
        'same-origin'
      );
      expect(healthRes.headers['cache-control']).toBe('no-store');
      expect(String(healthRes.headers['content-security-policy'])).toContain(
        "frame-ancestors 'none'"
      );

      // Setup inicial com same-origin funciona normalmente
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: { 'sec-fetch-site': 'same-origin' },
        payload: {
          name: 'Admin',
          email: 'admin@headers.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      // Mutações cross-site em qualquer endpoint /api são bloqueadas com 403
      const crossSiteAccount = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
        payload: {
          name: 'Conta Cross Site',
          type: 'checking',
          initialBalanceCents: 1000,
        },
      });
      expect(crossSiteAccount.statusCode).toBe(403);

      const crossSiteRestore = await app.inject({
        method: 'POST',
        url: '/api/data/restore/json',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
        payload: {},
      });
      expect(crossSiteRestore.statusCode).toBe(403);

      // GET cross-site continua permitido para navegação/links
      const crossSiteGet = await app.inject({
        method: 'GET',
        url: '/api/accounts',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
      });
      expect(crossSiteGet.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
