import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppResult } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import {
  appSettings,
  mcpAuditLogs,
} from '../src/db/schema.js';
import {
  DUE_ALERTS_CONFIG_KEY,
  saveDueAlertsConfig,
  sendTestDueAlert,
  validateGenericWebhookUrl,
  type FetchLike,
} from '../src/services/alerts.service.js';
import { isBlockedWebhookIp } from '../src/services/alerts/config.js';
import {
  AUTO_BACKUP_CONFIG_KEY,
  AUTO_BACKUP_STATE_KEY,
} from '../src/services/auto-backup.service.js';
import { exportJsonBackup } from '../src/services/backup.service.js';
import { recordMcpAudit } from '../src/mcp/security.js';
import { eq } from 'drizzle-orm';

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  return list.map((c) => String(c).split(';')[0]).join('; ');
}

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    databasePath: ':memory:',
    appSecret: 'test-cf-audit-secret-0123456789abcdef0123456789abcdef',
    cookieSecure: 'false',
    trustProxy: false,
    sessionTtlDays: 7,
    nodeEnv: 'test',
    mcpEnabled: true,
    mcpOauthEnabled: true,
    mcpPublicUrl: 'https://financas.exemplo.com',
    ...overrides,
  };
}

describe('Cloudflare security audit regressions', () => {
  const built: BuildAppResult[] = [];

  afterEach(async () => {
    while (built.length > 0) {
      const ctx = built.pop();
      if (ctx) await ctx.app.close();
    }
  });

  async function setupAdmin(ctx: BuildAppResult) {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin',
        email: 'admin@aurum.test',
        password: 'AdminPassword123!',
      },
    });
    expect(res.statusCode).toBe(201);
    return {
      cookie: cookieFrom(res),
      user: res.json().user as { id: string; role: string },
    };
  }

  async function createMember(ctx: BuildAppResult, adminCookie: string) {
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/users',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Membro',
        email: 'member@aurum.test',
        password: 'MemberPassword123!',
        role: 'member',
      },
    });
    expect(created.statusCode).toBe(201);
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'member@aurum.test',
        password: 'MemberPassword123!',
      },
    });
    expect(login.statusCode).toBe(200);
    return cookieFrom(login);
  }

  it('1. rate-limits unauthenticated POST /mcp by IP even with unique Bearer prefixes and preserves legitimate audit logs', async () => {
    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { user } = await setupAdmin(ctx);

    // Seed a legitimate MCP audit entry
    recordMcpAudit(ctx.dbCtx.db, {
      userId: user.id,
      actorLabel: 'Token: Legítimo',
      transport: 'http',
      method: 'tools/call',
      toolName: 'list_accounts',
      status: 'ok',
      summary: 'Execução legítima',
      ipAddress: '127.0.0.1',
    });

    // Flood auth/denied audit rows beyond MAX_AUDIT_ROWS (1000)
    for (let i = 0; i < 200; i++) {
      recordMcpAudit(ctx.dbCtx.db, {
        actorLabel: 'Bearer inválido',
        transport: 'http',
        method: 'auth',
        status: 'denied',
        summary: `Tentativa ${i}`,
        ipAddress: '198.51.100.1',
      });
    }

    const legitRows = ctx.dbCtx.db
      .select()
      .from(mcpAuditLogs)
      .where(eq(mcpAuditLogs.toolName, 'list_accounts'))
      .all();
    expect(legitRows).toHaveLength(1);

    const authDeniedRows = ctx.dbCtx.db
      .select()
      .from(mcpAuditLogs)
      .where(eq(mcpAuditLogs.method, 'auth'))
      .all();
    expect(authDeniedRows.length).toBeLessThanOrEqual(150);

    // Unique 20-char Bearer prefixes must still share the IP rate-limit bucket (120/min)
    let hit429 = false;
    for (let i = 0; i < 125; i++) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer prefix_${String(i).padStart(16, '0')}_invalid`,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: i, method: 'initialize', params: {} },
      });
      if (res.statusCode === 429) {
        hit429 = true;
        break;
      }
      expect(res.statusCode).toBe(401);
    }
    expect(hit429).toBe(true);
  });

  it('2. revokes active MCP PATs immediately when user changes password', async () => {
    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { cookie } = await setupAdmin(ctx);

    const patRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/mcp/tokens',
      headers: { cookie },
      payload: { name: 'PAT Ativo', scopes: ['mcp:read'] },
    });
    expect(patRes.statusCode).toBe(201);
    const rawToken = patRes.json().rawToken as string;

    const beforeRes = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${rawToken}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(beforeRes.statusCode).toBe(200);

    const pwdRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/auth/password',
      headers: { cookie },
      payload: {
        currentPassword: 'AdminPassword123!',
        newPassword: 'NewAdminPassword456!',
      },
    });
    expect(pwdRes.statusCode).toBe(200);

    const afterRes = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${rawToken}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    });
    expect(afterRes.statusCode).toBe(401);
  });

  it('3. enforces Host allowlist across discovery/oauth/mcp and validates RFC 8707 resource + non-empty OAuth scopes', async () => {
    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { cookie } = await setupAdmin(ctx);

    // Spoofed Host header rejected on discovery, oauth, and mcp
    for (const req of [
      { method: 'GET' as const, url: '/.well-known/oauth-protected-resource' },
      { method: 'GET' as const, url: '/.well-known/oauth-authorization-server' },
      { method: 'POST' as const, url: '/oauth/register' },
      { method: 'POST' as const, url: '/oauth/token' },
      { method: 'POST' as const, url: '/mcp' },
    ]) {
      const res = await ctx.app.inject({
        ...req,
        headers: { host: 'evil.attacker.example' },
      });
      expect(res.statusCode).toBe(403);
    }

    // Register client
    const reg = await ctx.app.inject({
      method: 'POST',
      url: '/oauth/register',
      payload: {
        client_name: 'Teste Escopo',
        redirect_uris: ['https://client.exemplo.com/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(reg.statusCode).toBe(201);
    const clientId = reg.json().client_id as string;
    const challenge = crypto.createHash('sha256').update('v'.repeat(48)).digest('base64url');

    // Mismatched RFC 8707 resource rejected
    const badResource = await ctx.app.inject({
      method: 'GET',
      url: `/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('https://client.exemplo.com/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&resource=${encodeURIComponent('https://other-service.example/mcp')}`,
      headers: { cookie },
    });
    expect(badResource.statusCode).toBe(400);
    expect(badResource.body).toContain('resource');

    // Valid authorize screen -> extract CSRF -> submit with NO approved_scopes
    const authGet = await ctx.app.inject({
      method: 'GET',
      url: `/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('https://client.exemplo.com/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&scope=mcp:read`,
      headers: { cookie },
    });
    expect(authGet.statusCode).toBe(200);
    const csrfMatch = /name="csrf_token"\s+value="([^"]+)"/.exec(authGet.body);
    expect(csrfMatch).not.toBeNull();
    const csrfCookie = cookieFrom(authGet);

    const emptyScopesPost = await ctx.app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: {
        cookie: `${cookie}; ${csrfCookie}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: new URLSearchParams({
        csrf_token: csrfMatch![1],
        client_id: clientId,
        redirect_uri: 'https://client.exemplo.com/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'mcp:read',
        decision: 'approve',
      }).toString(),
    });
    expect(emptyScopesPost.statusCode).toBe(400);
    expect(emptyScopesPost.headers.location).toBeUndefined();
    expect(emptyScopesPost.body).toContain('Selecione pelo menos uma permissão');
  });

  it('4. blocks IPv4-mapped IPv6/metadata SSRF variants, disables redirects, and masks alerts config for member', async () => {
    for (const bad of [
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://[::ffff:169.254.170.2]/v2/credentials',
      'http://[0:0:0:0:0:ffff:169.254.169.254]/',
      'http://[fd00:0ec2::254]/latest/meta-data/',
      'http://[fe80::1]/',
      'http://0.0.0.0/',
      'http://[::]/',
    ]) {
      expect(() => validateGenericWebhookUrl(bad)).toThrow();
    }
    expect(isBlockedWebhookIp('::ffff:a9fe:a9fe')).toBe(true);
    expect(isBlockedWebhookIp('::ffff:127.0.0.1')).toBe(false);

    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { cookie: adminCookie } = await setupAdmin(ctx);
    const memberCookie = await createMember(ctx, adminCookie);

    saveDueAlertsConfig(ctx.dbCtx.db, {
      telegram: { enabled: true, chatId: '-100999888777', botToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
      webhook: {
        enabled: true,
        url: 'https://hooks.exemplo.com/secret-path-token',
        secret: 'hmac-secret-123',
      },
    });

    // Member receives masked webhook URL and empty chatId
    const memberCfg = await ctx.app.inject({
      method: 'GET',
      url: '/api/alerts/config',
      headers: { cookie: memberCookie },
    });
    expect(memberCfg.statusCode).toBe(200);
    expect(memberCfg.json().config.telegram.chatId).toBe('');
    expect(memberCfg.json().config.webhook.url).not.toContain('secret-path-token');

    // Admin still receives full values
    const adminCfg = await ctx.app.inject({
      method: 'GET',
      url: '/api/alerts/config',
      headers: { cookie: adminCookie },
    });
    expect(adminCfg.json().config.telegram.chatId).toBe('-100999888777');
    expect(adminCfg.json().config.webhook.url).toBe('https://hooks.exemplo.com/secret-path-token');

    // Dispatcher uses redirect: 'manual' and rejects 307 redirect responses
    let seenRedirect: RequestRedirect | undefined;
    const redirectFetch: FetchLike = async (_input, init) => {
      seenRedirect = init?.redirect;
      return new Response(null, {
        status: 307,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      });
    };
    const delivery = await sendTestDueAlert(ctx.dbCtx.db, 'webhook', {
      fetchImpl: redirectFetch,
    });
    expect(seenRedirect).toBe('manual');
    expect(delivery.status).toBe('failed');
    expect(delivery.error).toContain('redirecionamento bloqueado');
  });

  it('5. preserves redacted app_settings on JSON restore, neutralizes CSV formula injection, and guards member backup state', async () => {
    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { cookie: adminCookie } = await setupAdmin(ctx);
    const memberCookie = await createMember(ctx, adminCookie);

    // Configure alerts + auto-backup state
    saveDueAlertsConfig(ctx.dbCtx.db, {
      webhook: { enabled: true, url: 'https://hooks.exemplo.com/real', secret: 'my-secret' },
    });
    const nowIso = new Date().toISOString();
    ctx.dbCtx.db
      .insert(appSettings)
      .values({
        key: AUTO_BACKUP_CONFIG_KEY,
        value: JSON.stringify({ enabled: true, intervalHours: 12, keepCount: 5 }),
        updatedAt: nowIso,
      })
      .run();

    // Member JSON download does NOT mutate auto_backup_state
    const memberJson = await ctx.app.inject({
      method: 'GET',
      url: '/api/data/backup/json',
      headers: { cookie: memberCookie },
    });
    expect(memberJson.statusCode).toBe(200);
    const stateAfterMember = ctx.dbCtx.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, AUTO_BACKUP_STATE_KEY))
      .get();
    expect(stateAfterMember).toBeUndefined();

    // Export backup, inject malicious redacted key, restore -> real redacted keys remain intact
    const exported = exportJsonBackup(ctx.dbCtx.db);
    exported.data.appSettings.push({
      key: DUE_ALERTS_CONFIG_KEY,
      value: JSON.stringify({ hacked: true }),
      updatedAt: nowIso,
    });

    const restoreRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/data/restore/json',
      headers: { cookie: adminCookie },
      payload: exported,
    });
    expect(restoreRes.statusCode).toBe(200);

    const preservedAlerts = ctx.dbCtx.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, DUE_ALERTS_CONFIG_KEY))
      .get();
    expect(JSON.parse(preservedAlerts!.value).webhook.url).toBe('https://hooks.exemplo.com/real');
    expect(JSON.parse(preservedAlerts!.value).hacked).toBeUndefined();

    // CSV formula injection neutralization
    const accRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/accounts',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Conta CSV',
        type: 'checking',
        initialBalanceCents: 0,
        color: '#DDB15B',
        icon: 'wallet',
      },
    });
    const accId = accRes.json().account.id as string;

    const txRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/transactions',
      headers: { cookie: adminCookie },
      payload: {
        type: 'expense',
        description: '=CMD|" /C calc"!A0',
        amountCents: 1500,
        date: '2026-12-10',
        status: 'paid',
        accountId: accId,
        notes: 'linha1\rlinha2',
      },
    });
    expect(txRes.statusCode).toBe(201);

    const csvRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/data/export/csv?month=2026-12',
      headers: { cookie: adminCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain("'=CMD|");
    expect(csvRes.body).toContain('"linha1\rlinha2"');
    expect(csvRes.body).toContain(';-15,00;');
  });

  it('6. validates category parentId on PUT, rejects nonexistent import targets (404), and blocks obligation-linked rollback (409)', async () => {
    const ctx = await buildApp(makeConfig(), { serveStatic: false, logger: false });
    built.push(ctx);
    const { cookie } = await setupAdmin(ctx);

    // Category parent validation
    const catA = await ctx.app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: { name: 'Pai', type: 'expense', color: '#DDB15B', icon: 'tag' },
    });
    const catAId = catA.json().category.id as string;

    const catChild = await ctx.app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: {
        name: 'Filha',
        type: 'expense',
        parentId: catAId,
        color: '#DDB15B',
        icon: 'tag',
      },
    });
    expect(catChild.statusCode).toBe(201);

    const catB = await ctx.app.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { cookie },
      payload: { name: 'Outra', type: 'expense', color: '#DDB15B', icon: 'tag' },
    });
    const catBId = catB.json().category.id as string;

    const selfParent = await ctx.app.inject({
      method: 'PUT',
      url: `/api/categories/${catBId}`,
      headers: { cookie },
      payload: { parentId: catBId },
    });
    expect(selfParent.statusCode).toBe(400);

    const missingParent = await ctx.app.inject({
      method: 'PUT',
      url: `/api/categories/${catBId}`,
      headers: { cookie },
      payload: { parentId: crypto.randomUUID() },
    });
    expect(missingParent.statusCode).toBe(404);

    const parentWithChildren = await ctx.app.inject({
      method: 'PUT',
      url: `/api/categories/${catAId}`,
      headers: { cookie },
      payload: { parentId: catBId },
    });
    expect(parentWithChildren.statusCode).toBe(400);

    // Import commit rejects nonexistent creditCardId with 404
    const badImport = await ctx.app.inject({
      method: 'POST',
      url: '/api/data/import/commit',
      headers: { cookie },
      payload: {
        filename: 'extrato.csv',
        format: 'csv',
        targetCreditCardId: crypto.randomUUID(),
        skipDuplicates: true,
        rows: [
          {
            date: '2026-12-10',
            description: 'Compra teste',
            amountCents: 1000,
            type: 'expense',
            importHash: 'hash-missing-card-1',
            selected: true,
          },
        ],
      },
    });
    expect(badImport.statusCode).toBe(404);

    // Rollback of batch containing obligation-linked transaction returns 409 (not 500)
    const accRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/accounts',
      headers: { cookie },
      payload: {
        name: 'Conta Obrig',
        type: 'checking',
        initialBalanceCents: 50000,
        color: '#DDB15B',
        icon: 'wallet',
      },
    });
    const accId = accRes.json().account.id as string;

    const commitRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/data/import/commit',
      headers: { cookie },
      payload: {
        filename: 'extrato.csv',
        format: 'csv',
        targetAccountId: accId,
        skipDuplicates: true,
        rows: [
          {
            date: '2026-12-10',
            description: 'Parcela quitada',
            amountCents: 2000,
            type: 'expense',
            importHash: 'hash-oblig-link-1',
            selected: true,
          },
        ],
      },
    });
    expect(commitRes.statusCode).toBe(201);
    const batchId = commitRes.json().batchId as string;

    const txList = await ctx.app.inject({
      method: 'GET',
      url: '/api/transactions?month=2026-12',
      headers: { cookie },
    });
    const importedTxId = txList.json().transactions[0].id as string;

    const obligId = crypto.randomUUID();
    const obligRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/obligations',
      headers: { cookie },
      payload: {
        id: obligId,
        description: 'Dívida teste',
        creditor: 'Credor',
        source: 'Cartão de terceiro',
        purchaseDate: '2026-12-01',
        firstDueDate: '2026-12-10',
        count: 1,
        historicalCount: 0,
        totalCents: 2000,
      },
    });
    expect(obligRes.statusCode, obligRes.body).toBe(200);

    const payRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/obligations/${obligId}/payments`,
      headers: { cookie },
      payload: {
        requestKey: crypto.randomUUID(),
        paidDate: '2026-12-10',
        allocations: [{ number: 1, amountCents: 2000 }],
        source: { kind: 'existing', transactionId: importedTxId },
      },
    });
    expect(payRes.statusCode, payRes.body).toBe(200);

    const rollbackRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/data/imports/${batchId}`,
      headers: { cookie },
    });
    expect(rollbackRes.statusCode).toBe(409);
  });
});
