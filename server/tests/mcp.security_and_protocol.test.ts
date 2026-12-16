import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : String(setCookie ?? '');
  return raw.split(';')[0];
}

async function createTestApp(overrides: Partial<AppConfig> = {}) {
  return buildApp(
    {
      port: 0,
      host: '127.0.0.1',
      databasePath: ':memory:',
      appSecret: 'test-mcp-security-secret-at-least-32-chars-987654321',
      cookieSecure: 'false',
      sessionTtlDays: 7,
      nodeEnv: 'test',
      mcpEnabled: true,
      mcpOauthEnabled: true,
      mcpPublicUrl: 'https://financas.exemplo.com',
      ...overrides,
    },
    { serveStatic: false, logger: false }
  );
}

async function setupAdmin(app: Awaited<ReturnType<typeof createTestApp>>['app']) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: {
      name: 'Paulo Admin',
      email: 'admin@aurum.test',
      password: 'SuperPassword123!',
    },
  });
  expect(res.statusCode).toBe(201);
  return {
    cookie: extractCookie(res.headers['set-cookie']),
    user: res.json().user,
  };
}

function mcpRpc(
  app: Awaited<ReturnType<typeof createTestApp>>['app'],
  token: string,
  method: string,
  params?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
) {
  return app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...extraHeaders,
    },
    payload: {
      jsonrpc: '2.0',
      id: crypto.randomUUID(),
      method,
      ...(params !== undefined ? { params } : {}),
    },
  });
}

function parseToolPayload(rpcResponseBody: {
  result?: { isError?: boolean; content?: Array<{ type: string; text?: string }> };
}) {
  const text = rpcResponseBody.result?.content?.[0]?.text ?? '{}';
  return {
    isError: Boolean(rpcResponseBody.result?.isError),
    data: JSON.parse(text),
  };
}

function makePkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier, 'ascii')
    .digest('base64url');
  return { verifier, challenge };
}

describe('MCP Server — Protocol, Scopes, OAuth 2.1 + PKCE, and Security Hardening', () => {
  it('1. serves RFC 9728 / RFC 8414 discovery metadata and challenges unauthenticated /mcp with WWW-Authenticate', async () => {
    const { app } = await createTestApp();
    try {
      const unauth = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      });
      expect(unauth.statusCode).toBe(401);
      expect(unauth.headers['www-authenticate']).toContain(
        'resource_metadata="https://financas.exemplo.com/.well-known/oauth-protected-resource"'
      );
      expect(unauth.headers['cache-control']).toBe('no-store');

      const prm = await app.inject({
        method: 'GET',
        url: '/.well-known/oauth-protected-resource',
      });
      expect(prm.statusCode).toBe(200);
      expect(prm.json()).toMatchObject({
        resource: 'https://financas.exemplo.com/mcp',
        authorization_servers: ['https://financas.exemplo.com'],
        scopes_supported: ['mcp:read', 'mcp:write', 'mcp:delete'],
        bearer_methods_supported: ['header'],
      });

      const asm = await app.inject({
        method: 'GET',
        url: '/.well-known/oauth-authorization-server',
      });
      expect(asm.statusCode).toBe(200);
      expect(asm.json()).toMatchObject({
        issuer: 'https://financas.exemplo.com',
        authorization_endpoint: 'https://financas.exemplo.com/oauth/authorize',
        token_endpoint: 'https://financas.exemplo.com/oauth/token',
        registration_endpoint: 'https://financas.exemplo.com/oauth/register',
        revocation_endpoint: 'https://financas.exemplo.com/oauth/revoke',
        code_challenge_methods_supported: ['S256'],
      });

      // Stateless GET returns 405; DELETE returns 204
      const getMcp = await app.inject({ method: 'GET', url: '/mcp' });
      expect(getMcp.statusCode).toBe(405);
      expect(getMcp.headers.allow).toContain('POST');

      const delMcp = await app.inject({ method: 'DELETE', url: '/mcp' });
      expect(delMcp.statusCode).toBe(204);
    } finally {
      await app.close();
    }
  });

  it('2. enforces least-privilege scopes on tools/list and tool execution, plus confirm=true on deletes', async () => {
    const { app } = await createTestApp();
    try {
      const { cookie } = await setupAdmin(app);

      // Token somente leitura
      const readTokRes = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: { name: 'Agente Leitura', scopes: ['mcp:read'], expiresInDays: 30 },
      });
      expect(readTokRes.statusCode).toBe(201);
      const readToken: string = readTokRes.json().rawToken;
      expect(readToken.startsWith('aurum_mcp_')).toBe(true);

      // Initialize works (even with Accept: application/json only)
      const initRes = await mcpRpc(
        app,
        readToken,
        'initialize',
        {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'Meta Muse Test', version: '1.0.0' },
        },
        { accept: 'application/json' }
      );
      expect(initRes.statusCode).toBe(200);
      expect(initRes.json().result.serverInfo.name).toBe('aurum-financas');

      // tools/list com mcp:read NÃO expõe nenhuma ferramenta de escrita ou exclusão
      const readToolsRes = await mcpRpc(app, readToken, 'tools/list');
      expect(readToolsRes.statusCode).toBe(200);
      const readTools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> =
        readToolsRes.json().result.tools;
      const readNames = readTools.map((t) => t.name);
      expect(readNames).toContain('get_financial_overview');
      expect(readNames).toContain('list_accounts');
      expect(readNames).toContain('list_transactions');
      expect(readNames).toContain('get_auvp_budget');
      expect(readNames).toContain('list_obligations');
      expect(readNames).not.toContain('create_transaction');
      expect(readNames).not.toContain('delete_transaction');
      expect(readTools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);

      // Tentativa direta de chamar create_transaction com token somente leitura falha
      const blockedWrite = await mcpRpc(app, readToken, 'tools/call', {
        name: 'create_transaction',
        arguments: {
          type: 'expense',
          description: 'Teste proibido',
          amountCents: 1000,
          date: '2026-12-10',
        },
      });
      expect(blockedWrite.statusCode).toBe(200);
      const blockedJson = blockedWrite.json();
      expect(blockedJson.error || blockedJson.result?.isError).toBeTruthy();

      // Token read + write + delete
      const fullTokRes = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: {
          name: 'Muse Full',
          scopes: ['mcp:read', 'mcp:write', 'mcp:delete'],
        },
      });
      const fullToken: string = fullTokRes.json().rawToken;
      const fullTokenId: string = fullTokRes.json().token.id;

      // Cria conta via MCP
      const accCall = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'create_account',
        arguments: {
          name: 'Nubank Principal',
          type: 'checking',
          initialBalanceCents: 350000,
        },
      });
      const accParsed = parseToolPayload(accCall.json());
      expect(accParsed.isError).toBe(false);
      const accountId: string = accParsed.data.account.id;
      expect(accParsed.data.account.currentBalanceCents).toBe(350000);

      // Cria cartão via MCP
      const cardCall = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'create_credit_card',
        arguments: {
          name: 'Black MCP',
          brand: 'mastercard',
          limitCents: 1000000,
          closingDay: 15,
          dueDay: 22,
          defaultPaymentAccountId: accountId,
        },
      });
      const cardParsed = parseToolPayload(cardCall.json());
      expect(cardParsed.isError).toBe(false);
      const cardId: string = cardParsed.data.card.id;

      // Cria despesa parcelada 3x no cartão
      const txCall = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'create_transaction',
        arguments: {
          type: 'expense',
          description: 'Notebook Estudo',
          amountCents: 300000,
          amountMode: 'total',
          date: '2026-12-10',
          creditCardId: cardId,
          installments: 3,
        },
      });
      const txParsed = parseToolPayload(txCall.json());
      expect(txParsed.isError).toBe(false);
      expect(txParsed.data.createdCount).toBe(3);
      const firstTxId: string = txParsed.data.transactions[0].id;

      // Verifica overview + analytics + resources + prompts
      const overviewCall = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'get_financial_overview',
        arguments: { month: '2026-12' },
      });
      const overviewParsed = parseToolPayload(overviewCall.json());
      expect(overviewParsed.isError).toBe(false);
      expect(overviewParsed.data.summary.totalBalanceCents).toBe(350000);

      const analyticsCall = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'get_spending_analytics',
        arguments: { fromMonth: '2026-12', toMonth: '2026-12' },
      });
      expect(parseToolPayload(analyticsCall.json()).data.summary.totalExpenseCents).toBe(
        100000
      );

      const resList = await mcpRpc(app, fullToken, 'resources/list');
      expect(resList.json().result.resources.length).toBeGreaterThanOrEqual(6);

      const resRead = await mcpRpc(app, fullToken, 'resources/read', {
        uri: 'aurum://accounts',
      });
      const accountsResJson = JSON.parse(resRead.json().result.contents[0].text);
      expect(accountsResJson.totalBalanceCents).toBe(350000);

      const promptsList = await mcpRpc(app, fullToken, 'prompts/list');
      expect(
        promptsList.json().result.prompts.map((p: { name: string }) => p.name)
      ).toContain('monthly_financial_review');

      // Delete sem confirm=true deve falhar na validação do schema
      const delNoConfirm = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'delete_transaction',
        arguments: { id: firstTxId, scope: 'group' },
      });
      expect(delNoConfirm.json().result?.isError).toBe(true);

      // Delete com confirm=true exclui todo o grupo de 3 parcelas
      const delOk = await mcpRpc(app, fullToken, 'tools/call', {
        name: 'delete_transaction',
        arguments: { id: firstTxId, scope: 'group', confirm: true },
      });
      const delOkParsed = parseToolPayload(delOk.json());
      expect(delOkParsed.isError).toBe(false);
      expect(delOkParsed.data.deletedCount).toBe(3);

      // Revogação imediata do token bloqueia chamadas seguintes
      const revokeRes = await app.inject({
        method: 'DELETE',
        url: `/api/mcp/tokens/${fullTokenId}`,
        headers: { cookie },
      });
      expect(revokeRes.statusCode).toBe(200);

      const afterRevoke = await mcpRpc(app, fullToken, 'tools/list');
      expect(afterRevoke.statusCode).toBe(401);

      // Auditoria registrou as chamadas e a tentativa negada
      const auditRes = await app.inject({
        method: 'GET',
        url: '/api/mcp/audit?limit=50',
        headers: { cookie },
      });
      expect(auditRes.statusCode).toBe(200);
      const logs: Array<{ toolName: string | null; status: string; method: string }> =
        auditRes.json().logs;
      expect(logs.some((l) => l.toolName === 'create_transaction' && l.status === 'ok')).toBe(
        true
      );
      expect(logs.some((l) => l.method === 'auth' && l.status === 'denied')).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('3. completes full OAuth 2.1 + PKCE flow (Meta Muse style) with scope downgrade, rotation, replay defense & revocation', async () => {
    const { app } = await createTestApp();
    try {
      const { cookie } = await setupAdmin(app);

      // Rejeita redirect_uri insegura (HTTP não-loopback e javascript:)
      const badReg = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'Evil Client',
          redirect_uris: ['http://evil.example.com/callback'],
        },
      });
      expect(badReg.statusCode).toBe(400);

      const jsReg = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'XSS Client',
          redirect_uris: ['javascript:alert(1)'],
        },
      });
      expect(jsReg.statusCode).toBe(400);

      // Registro dinâmico válido (Meta Muse HTTPS callback)
      const regRes = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'Meta Muse Assistant',
          redirect_uris: ['https://muse.meta.ai/oauth/callback'],
          token_endpoint_auth_method: 'none',
        },
      });
      expect(regRes.statusCode).toBe(201);
      const clientId: string = regRes.json().client_id;

      const { verifier, challenge } = makePkcePair();
      const authorizeQuery = new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'https://muse.meta.ai/oauth/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'mcp:read mcp:write mcp:delete',
        state: 'muse-state-123',
        resource: 'https://financas.exemplo.com/mcp',
      });

      // GET /oauth/authorize exibe tela de consentimento segura (sem form-action 'self' bloqueando redirect)
      const consentPage = await app.inject({
        method: 'GET',
        url: `/oauth/authorize?${authorizeQuery.toString()}`,
        headers: { cookie },
      });
      expect(consentPage.statusCode).toBe(200);
      expect(consentPage.body).toContain('Meta Muse Assistant');
      expect(consentPage.headers['content-security-policy']).not.toContain(
        "form-action 'self'"
      );

      const csrfMatch = /name="csrf_token"\s+value="([^"]+)"/.exec(consentPage.body);
      expect(csrfMatch).not.toBeNull();
      const csrfToken = csrfMatch![1];
      const oauthCsrfCookie = extractCookie(consentPage.headers['set-cookie']);

      // POST /oauth/authorize sem CSRF válido -> 403
      const badCsrf = await app.inject({
        method: 'POST',
        url: '/oauth/authorize',
        headers: {
          cookie: `${cookie}; ${oauthCsrfCookie}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          csrf_token: 'invalid.token',
          client_id: clientId,
          redirect_uri: 'https://muse.meta.ai/oauth/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:read mcp:write',
          decision: 'approve',
          approved_scopes: 'mcp:read',
        }).toString(),
      });
      expect(badCsrf.statusCode).toBe(403);

      // Usuário aprova APENAS mcp:read (downgrade de escopo!)
      const approveRes = await app.inject({
        method: 'POST',
        url: '/oauth/authorize',
        headers: {
          cookie: `${cookie}; ${oauthCsrfCookie}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          csrf_token: csrfToken,
          client_id: clientId,
          redirect_uri: 'https://muse.meta.ai/oauth/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:read mcp:write mcp:delete',
          state: 'muse-state-123',
          resource: 'https://financas.exemplo.com/mcp',
          decision: 'approve',
          approved_scopes: 'mcp:read',
        }).toString(),
      });
      expect(approveRes.statusCode).toBe(302);
      const locationUrl = new URL(String(approveRes.headers.location));
      expect(locationUrl.origin).toBe('https://muse.meta.ai');
      expect(locationUrl.searchParams.get('state')).toBe('muse-state-123');
      const authCode = locationUrl.searchParams.get('code')!;
      expect(authCode.startsWith('aurum_code_')).toBe(true);

      // Troca de código com PKCE verifier errado falha
      const badVerifier = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code: authCode,
          redirect_uri: 'https://muse.meta.ai/oauth/callback',
          code_verifier: 'wrong-verifier-with-enough-length-12345678901234567890',
        }).toString(),
      });
      expect(badVerifier.statusCode).toBe(400);

      // Troca de código com PKCE verifier válido funciona e respeita downgrade mcp:read
      const tokenRes = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code: authCode,
          redirect_uri: 'https://muse.meta.ai/oauth/callback',
          code_verifier: verifier,
          resource: 'https://financas.exemplo.com/mcp',
        }).toString(),
      });
      expect(tokenRes.statusCode).toBe(200);
      const tokens1 = tokenRes.json();
      expect(tokens1.access_token.startsWith('aurum_oa_')).toBe(true);
      expect(tokens1.refresh_token.startsWith('aurum_or_')).toBe(true);
      expect(tokens1.scope).toBe('mcp:read');

      // Usa access_token OAuth no /mcp -> funciona somente com leitura
      const mcpCheck = await mcpRpc(app, tokens1.access_token, 'tools/list');
      expect(mcpCheck.statusCode).toBe(200);
      const toolNames = mcpCheck.json().result.tools.map((t: { name: string }) => t.name);
      expect(toolNames).toContain('get_financial_overview');
      expect(toolNames).not.toContain('create_transaction');

      // Tentativa de escalar escopo durante refresh -> rejeitada
      const escalateRes = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: tokens1.refresh_token,
          scope: 'mcp:read mcp:write',
        }).toString(),
      });
      expect(escalateRes.statusCode).toBe(400);
      expect(escalateRes.json().error).toBe('invalid_scope');

      // Refresh legítimo rotaciona tokens
      const refreshRes = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: tokens1.refresh_token,
        }).toString(),
      });
      expect(refreshRes.statusCode).toBe(200);
      const tokens2 = refreshRes.json();
      expect(tokens2.access_token).not.toBe(tokens1.access_token);
      expect(tokens2.refresh_token).not.toBe(tokens1.refresh_token);

      // Token antigo foi revogado na rotação
      const oldTokCheck = await mcpRpc(app, tokens1.access_token, 'tools/list');
      expect(oldTokCheck.statusCode).toBe(401);

      // Reutilização do refresh_token antigo (ataque de replay) revoga inclusive o novo token!
      const replayRefresh = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: tokens1.refresh_token,
        }).toString(),
      });
      expect(replayRefresh.statusCode).toBe(400);

      const newTokAfterReplay = await mcpRpc(app, tokens2.access_token, 'tools/list');
      expect(newTokAfterReplay.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('4. respects MCP_ENABLED=false kill switch and MCP_ALLOWED_HOSTS DNS rebinding protection', async () => {
    const disabled = await createTestApp({ mcpEnabled: false });
    try {
      const r1 = await disabled.app.inject({ method: 'POST', url: '/mcp', payload: {} });
      expect(r1.statusCode).toBe(404);
      const r2 = await disabled.app.inject({
        method: 'GET',
        url: '/.well-known/oauth-protected-resource',
      });
      expect(r2.statusCode).toBe(404);
    } finally {
      await disabled.app.close();
    }

    const restricted = await createTestApp({
      mcpAllowedHosts: ['financas.exemplo.com'],
    });
    try {
      const { cookie } = await setupAdmin(restricted.app);
      const tokRes = await restricted.app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: { name: 'Host Test', scopes: ['mcp:read'] },
      });
      const rawToken = tokRes.json().rawToken;

      const badHost = await mcpRpc(restricted.app, rawToken, 'tools/list', undefined, {
        host: 'attacker.evil.com',
      });
      expect(badHost.statusCode).toBe(403);

      const okHost = await mcpRpc(restricted.app, rawToken, 'tools/list', undefined, {
        host: 'financas.exemplo.com',
      });
      expect(okHost.statusCode).toBe(200);
    } finally {
      await restricted.app.close();
    }
  });

  it('5. protects obligation movements from direct delete_transaction and supports full obligation MCP lifecycle', async () => {
    const { app } = await createTestApp();
    try {
      const { cookie } = await setupAdmin(app);
      const tokRes = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: {
          name: 'Obligations Agent',
          scopes: ['mcp:read', 'mcp:write', 'mcp:delete'],
        },
      });
      const token: string = tokRes.json().rawToken;

      const accRes = await mcpRpc(app, token, 'tools/call', {
        name: 'create_account',
        arguments: { name: 'Conta Principal', type: 'checking', initialBalanceCents: 100000 },
      });
      const accountId = parseToolPayload(accRes.json()).data.account.id;

      const obRes = await mcpRpc(app, token, 'tools/call', {
        name: 'create_obligation',
        arguments: {
          description: 'Notebook Irmão',
          creditor: 'Lucas',
          source: 'Cartão Lucas',
          purchaseDate: '2026-01-10',
          firstDueDate: '2026-02-10',
          totalCents: 60000,
          count: 3,
          historicalCount: 1,
        },
      });
      const obParsed = parseToolPayload(obRes.json());
      expect(obParsed.isError).toBe(false);
      expect(obParsed.data.obligation.openCents).toBe(40000);
      const obligationId = obParsed.data.obligation.id;

      const payRes = await mcpRpc(app, token, 'tools/call', {
        name: 'pay_obligation',
        arguments: {
          obligationId,
          paidDate: '2026-03-10',
          source: { kind: 'new', accountId },
          allocations: [{ number: 2, amountCents: 20000 }],
        },
      });
      const payParsed = parseToolPayload(payRes.json());
      expect(payParsed.isError).toBe(false);
      expect(payParsed.data.obligation.openCents).toBe(20000);
      const paymentId = payParsed.data.obligation.payments[0].id;

      // Localiza o lançamento debt_payment criado e garante que delete_transaction o bloqueia
      const txList = await mcpRpc(app, token, 'tools/call', {
        name: 'list_transactions',
        arguments: { month: '2026-03', type: 'debt_payment' },
      });
      const debtTxId = parseToolPayload(txList.json()).data.transactions[0].id;

      const blockedDel = await mcpRpc(app, token, 'tools/call', {
        name: 'delete_transaction',
        arguments: { id: debtTxId, confirm: true },
      });
      expect(parseToolPayload(blockedDel.json()).isError).toBe(true);

      // Estorno oficial via reverse_obligation_payment reabre a parcela
      const revRes = await mcpRpc(app, token, 'tools/call', {
        name: 'reverse_obligation_payment',
        arguments: { obligationId, paymentId, confirm: true },
      });
      const revParsed = parseToolPayload(revRes.json());
      expect(revParsed.isError).toBe(false);
      expect(revParsed.data.obligation.openCents).toBe(40000);
    } finally {
      await app.close();
    }
  });

  it('6. supports inline OAuth login (no prior cookie), enforces auth_code replay revocation, RFC 7009 revoke, and revoke-all kill switch', async () => {
    const { app } = await createTestApp();
    try {
      const { cookie } = await setupAdmin(app);

      const regRes = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'Meta Muse Mobile',
          redirect_uris: ['https://muse.meta.ai/callback'],
        },
      });
      expect(regRes.statusCode).toBe(201);
      const clientId: string = regRes.json().client_id;

      const { verifier, challenge } = makePkcePair();
      const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'https://muse.meta.ai/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        scope: 'mcp:read mcp:write',
        state: 's-inline',
      });

      // Sem cookie de sessão -> exibe formulário de login + consentimento
      const getConsent = await app.inject({
        method: 'GET',
        url: `/oauth/authorize?${query.toString()}`,
      });
      expect(getConsent.statusCode).toBe(200);
      expect(getConsent.body).toContain('name="password"');
      const csrfToken = /name="csrf_token"\s+value="([^"]+)"/.exec(getConsent.body)![1];
      const csrfCookie = extractCookie(getConsent.headers['set-cookie']);

      // Senha incorreta -> 401 e não emite código
      const wrongLogin = await app.inject({
        method: 'POST',
        url: '/oauth/authorize',
        headers: {
          cookie: csrfCookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          csrf_token: csrfToken,
          client_id: clientId,
          redirect_uri: 'https://muse.meta.ai/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:read mcp:write',
          state: 's-inline',
          email: 'admin@aurum.test',
          password: 'WrongPassword!',
          decision: 'approve',
          approved_scopes: 'mcp:read',
        }).toString(),
      });
      expect(wrongLogin.statusCode).toBe(401);
      const nextCsrf = /name="csrf_token"\s+value="([^"]+)"/.exec(wrongLogin.body)![1];
      const nextCsrfCookie = extractCookie(wrongLogin.headers['set-cookie']);

      // Login válido -> emite código
      const okLogin = await app.inject({
        method: 'POST',
        url: '/oauth/authorize',
        headers: {
          cookie: nextCsrfCookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          csrf_token: nextCsrf,
          client_id: clientId,
          redirect_uri: 'https://muse.meta.ai/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          scope: 'mcp:read mcp:write',
          state: 's-inline',
          email: 'admin@aurum.test',
          password: 'SuperPassword123!',
          decision: 'approve',
          approved_scopes: 'mcp:read',
        }).toString(),
      });
      expect(okLogin.statusCode).toBe(302);
      const code = new URL(String(okLogin.headers.location)).searchParams.get('code')!;

      const tokRes = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code,
          redirect_uri: 'https://muse.meta.ai/callback',
          code_verifier: verifier,
        }).toString(),
      });
      expect(tokRes.statusCode).toBe(200);
      const accessToken: string = tokRes.json().access_token;

      // Replay do mesmo authorization_code revoga automaticamente o access_token emitido!
      const replayCode = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code,
          redirect_uri: 'https://muse.meta.ai/callback',
          code_verifier: verifier,
        }).toString(),
      });
      expect(replayCode.statusCode).toBe(400);

      const afterCodeReplay = await mcpRpc(app, accessToken, 'tools/list');
      expect(afterCodeReplay.statusCode).toBe(401);

      // Cria 2 PATs e testa kill switch /api/mcp/tokens/revoke-all
      const p1 = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: { name: 'P1', scopes: ['mcp:read'] },
      });
      const p2 = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens',
        headers: { cookie },
        payload: { name: 'P2', scopes: ['mcp:read'] },
      });
      const revokeAll = await app.inject({
        method: 'POST',
        url: '/api/mcp/tokens/revoke-all',
        headers: { cookie },
      });
      expect(revokeAll.statusCode).toBe(200);
      expect(revokeAll.json().revokedTokens).toBe(2);

      expect((await mcpRpc(app, p1.json().rawToken, 'tools/list')).statusCode).toBe(401);
      expect((await mcpRpc(app, p2.json().rawToken, 'tools/list')).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
