import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { MCP_SCOPES, MCP_SCOPE_META, type McpScope } from '@shared/mcp.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import {
  resolveSessionUser,
  setSessionCookie,
  shouldUseSecureCookie,
} from '../middleware/auth.js';
import {
  createSession,
  needsInitialSetup,
  verifyCredentials,
} from '../services/auth.service.js';
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
} from '../services/rate-limit.service.js';
import {
  createAuthorizationCode,
  createConsentCsrfToken,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  OAuthError,
  registerOAuthClient,
  revokeOAuthRawToken,
  validateAuthorizeRequest,
  verifyConsentCsrfToken,
} from './oauth.service.js';
import {
  isHostAllowed,
  parseStrictScopes,
  recordMcpAudit,
  resolveBearerPrincipal,
  resolveCorsOrigin,
  resolvePublicOrigin,
  SlidingWindowRateLimiter,
} from './security.js';
import { createAurumMcpServer } from './server.js';

const OAUTH_CSRF_COOKIE = 'aurum_oauth_csrf';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applyMcpCorsHeaders(
  request: FastifyRequest,
  reply: FastifyReply,
  config: AppConfig,
  methods: string
): void {
  const allowedOrigin = resolveCorsOrigin(request, config);
  if (allowedOrigin) {
    reply.header('Access-Control-Allow-Origin', allowedOrigin);
    reply.header('Vary', 'Origin');
    reply.header('Access-Control-Allow-Methods', methods);
    reply.header(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id'
    );
    reply.header(
      'Access-Control-Expose-Headers',
      'WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id'
    );
    reply.header('Access-Control-Max-Age', '600');
  }
}

function buildWwwAuthenticateHeader(origin: string, scope = 'mcp:read'): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="${scope}"`;
}

function extractBearerToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (typeof auth !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) return null;
  return match[1].trim() || null;
}

function extractBasicClientCredentials(request: FastifyRequest): {
  clientId?: string;
  clientSecret?: string;
} {
  const auth = request.headers.authorization;
  if (typeof auth !== 'string') return {};
  const match = /^Basic\s+(.+)$/i.exec(auth.trim());
  if (!match) return {};
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep < 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return {};
  }
}

function renderOAuthConsentHtml(params: {
  clientName: string;
  redirectUri: string;
  clientId: string;
  codeChallenge: string;
  state: string | null;
  resource: string | null;
  requestedScopes: McpScope[];
  csrfToken: string;
  loggedInUser: { name: string; email: string } | null;
  errorMessage?: string;
}): string {
  const redirectHost = (() => {
    try {
      return new URL(params.redirectUri).origin;
    } catch {
      return params.redirectUri;
    }
  })();

  const scopeCheckboxes = params.requestedScopes.map((scope) => {
    const meta = MCP_SCOPE_META[scope];
    const checked = 'checked';
    const riskColor =
      meta.risk === 'high'
        ? '#f87171'
        : meta.risk === 'medium'
          ? '#fbbf24'
          : '#34d399';
    const riskLabel =
      meta.risk === 'high'
        ? 'Alto risco'
        : meta.risk === 'medium'
          ? 'Alteração'
          : 'Somente leitura';
    return `
      <label class="scope-card">
        <input type="checkbox" name="approved_scopes" value="${escapeHtml(scope)}" ${checked} />
        <div class="scope-body">
          <div class="scope-head">
            <span class="scope-name">${escapeHtml(meta.label)}</span>
            <span class="scope-code">${escapeHtml(scope)}</span>
            <span class="scope-badge" style="color:${riskColor};border-color:${riskColor}44">${escapeHtml(riskLabel)}</span>
          </div>
          <p class="scope-desc">${escapeHtml(meta.description)}</p>
        </div>
      </label>`;
  }).join('\n');

  const authBlock = params.loggedInUser
    ? `
      <div class="user-box">
        <span class="user-label">Conectado como</span>
        <strong>${escapeHtml(params.loggedInUser.name)}</strong>
        <span class="user-email">${escapeHtml(params.loggedInUser.email)}</span>
      </div>`
    : `
      <div class="login-box">
        <p class="section-title">Entre com sua conta Aurum Finanças</p>
        <div class="field">
          <label for="email">E-mail</label>
          <input id="email" name="email" type="email" required autocomplete="username" placeholder="voce@exemplo.com" />
        </div>
        <div class="field">
          <label for="password">Senha</label>
          <input id="password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••" />
        </div>
      </div>`;

  const errorBanner = params.errorMessage
    ? `<div class="error-banner" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Autorizar Agente MCP — Aurum Finanças</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      padding: 20px; background: #09090b; color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      width: 100%; max-width: 480px; background: #141417; border: 1px solid #27272a;
      border-radius: 16px; padding: 28px; box-shadow: 0 24px 48px rgba(0,0,0,.5);
    }
    .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; }
    .dot { width: 12px; height: 12px; border-radius: 999px; background: #ddb15b; box-shadow: 0 0 12px #ddb15b88; }
    .brand span { font-weight: 700; letter-spacing: .02em; color: #ddb15b; font-size: 14px; text-transform: uppercase; }
    h1 { margin: 0 0 8px; font-size: 21px; line-height: 1.3; }
    .subtitle { margin: 0 0 18px; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
    .client-pill {
      display: inline-block; background: #1f1f24; border: 1px solid #3f3f46; color: #f4f4f5;
      border-radius: 8px; padding: 2px 8px; font-weight: 600;
    }
    .redirect-note { font-size: 12px; color: #71717a; margin: -10px 0 18px; word-break: break-all; }
    .error-banner {
      background: #450a0a; border: 1px solid #991b1b; color: #fecaca;
      border-radius: 10px; padding: 10px 12px; font-size: 13px; margin-bottom: 16px;
    }
    .user-box {
      background: #18181b; border: 1px solid #27272a; border-radius: 10px;
      padding: 12px 14px; margin-bottom: 18px; display: flex; flex-direction: column; gap: 2px;
    }
    .user-label { font-size: 11px; text-transform: uppercase; color: #71717a; letter-spacing: .04em; }
    .user-email { font-size: 13px; color: #a1a1aa; }
    .login-box { margin-bottom: 18px; }
    .section-title { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #a1a1aa; margin: 0 0 10px; font-weight: 600; }
    .field { margin-bottom: 12px; }
    .field label { display: block; font-size: 13px; color: #d4d4d8; margin-bottom: 6px; }
    .field input {
      width: 100%; background: #09090b; border: 1px solid #3f3f46; border-radius: 8px;
      color: #f4f4f5; padding: 10px 12px; font-size: 14px;
    }
    .field input:focus { outline: none; border-color: #ddb15b; }
    .scopes { display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px; }
    .scope-card {
      display: flex; align-items: flex-start; gap: 10px; padding: 12px;
      background: #18181b; border: 1px solid #27272a; border-radius: 10px; cursor: pointer;
    }
    .scope-card input { margin-top: 3px; accent-color: #ddb15b; }
    .scope-body { flex: 1; }
    .scope-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
    .scope-name { font-weight: 600; font-size: 14px; }
    .scope-code { font-family: ui-monospace, monospace; font-size: 11px; color: #a1a1aa; background: #27272a; padding: 1px 6px; border-radius: 4px; }
    .scope-badge { font-size: 11px; border: 1px solid; padding: 1px 6px; border-radius: 999px; }
    .scope-desc { margin: 0; font-size: 12px; color: #a1a1aa; line-height: 1.45; }
    .actions { display: flex; gap: 10px; }
    button {
      flex: 1; padding: 11px 16px; border-radius: 10px; font-size: 14px; font-weight: 600;
      cursor: pointer; border: 1px solid transparent;
    }
    .btn-primary { background: #ddb15b; color: #09090b; }
    .btn-primary:hover { background: #e8c274; }
    .btn-secondary { background: transparent; border-color: #3f3f46; color: #d4d4d8; }
    .btn-secondary:hover { background: #1f1f24; }
    .foot { margin-top: 16px; font-size: 11px; color: #71717a; text-align: center; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand"><div class="dot"></div><span>Aurum Finanças · MCP OAuth 2.1</span></div>
    <h1>Autorizar acesso de agente</h1>
    <p class="subtitle">
      O cliente <span class="client-pill">${escapeHtml(params.clientName)}</span> solicita conexão ao seu servidor MCP do Aurum Finanças.
    </p>
    <p class="redirect-note">Redirecionamento verificado: ${escapeHtml(redirectHost)}</p>
    ${errorBanner}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="csrf_token" value="${escapeHtml(params.csrfToken)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="response_type" value="code" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="S256" />
      <input type="hidden" name="scope" value="${escapeHtml(params.requestedScopes.join(' '))}" />
      ${params.state ? `<input type="hidden" name="state" value="${escapeHtml(params.state)}" />` : ''}
      ${params.resource ? `<input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />` : ''}
      ${authBlock}
      <p class="section-title">Permissões concedidas (você pode restringir)</p>
      <div class="scopes">${scopeCheckboxes}</div>
      <div class="actions">
        <button type="submit" name="decision" value="deny" class="btn-secondary" formnovalidate>Recusar</button>
        <button type="submit" name="decision" value="approve" class="btn-primary">Autorizar acesso</button>
      </div>
    </form>
    <p class="foot">Você pode revogar este acesso a qualquer momento em Ferramentas → MCP &amp; Agentes. Senhas, backups SQLite e usuários nunca são expostos via MCP.</p>
  </main>
</body>
</html>`;
}

function renderOAuthErrorHtml(title: string, message: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — Aurum Finanças</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; background: #09090b; color: #f4f4f5; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .card { max-width: 440px; width: 100%; background: #141417; border: 1px solid #7f1d1d; border-radius: 14px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 18px; color: #fca5a5; }
    p { margin: 0; font-size: 14px; color: #d4d4d8; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
}

function buildRedirectWithParams(
  redirectUri: string,
  params: Record<string, string | null | undefined>
): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

export function registerMcpHttpRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  config: AppConfig,
  options?: { loginRateLimiter?: LoginRateLimiter }
): void {
  const mcpEnabled = config.mcpEnabled ?? true;
  const oauthEnabled = config.mcpOauthEnabled ?? true;
  const loginRateLimiter = options?.loginRateLimiter ?? createLoginRateLimiter();

  const mcpRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 120,
  });
  const oauthRegisterLimiter = new SlidingWindowRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 15,
  });
  const oauthTokenLimiter = new SlidingWindowRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 40,
  });
  const oauthRevokeLimiter = new SlidingWindowRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 60,
  });

  // =========================================================================
  // OAuth 2.1 Discovery Metadata (RFC 9728 & RFC 8414)
  // =========================================================================

  const handleProtectedResourceMetadata = async (
    request: FastifyRequest,
    reply: FastifyReply
  ) => {
    if (!mcpEnabled) {
      return reply.code(404).send({ error: 'MCP desabilitado nesta instância.' });
    }
    if (!isHostAllowed(request, config)) {
      return reply.code(403).send({ error: 'Host não permitido pela política MCP.' });
    }
    applyMcpCorsHeaders(request, reply, config, 'GET, OPTIONS');
    const origin = resolvePublicOrigin(request, config);
    return reply
      .header('Cache-Control', 'no-store')
      .send({
        resource: `${origin}/mcp`,
        authorization_servers: oauthEnabled ? [origin] : [],
        scopes_supported: [...MCP_SCOPES],
        bearer_methods_supported: ['header'],
        resource_name: 'Aurum Finanças MCP',
      });
  };

  app.get('/.well-known/oauth-protected-resource', handleProtectedResourceMetadata);
  app.get('/.well-known/oauth-protected-resource/mcp', handleProtectedResourceMetadata);
  app.options('/.well-known/oauth-protected-resource', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'GET, OPTIONS');
    return reply.code(204).send();
  });
  app.options('/.well-known/oauth-protected-resource/mcp', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'GET, OPTIONS');
    return reply.code(204).send();
  });

  app.get('/.well-known/oauth-authorization-server', async (request, reply) => {
    if (!mcpEnabled || !oauthEnabled) {
      return reply.code(404).send({ error: 'OAuth MCP desabilitado nesta instância.' });
    }
    if (!isHostAllowed(request, config)) {
      return reply.code(403).send({ error: 'Host não permitido pela política MCP.' });
    }
    applyMcpCorsHeaders(request, reply, config, 'GET, OPTIONS');
    const origin = resolvePublicOrigin(request, config);
    return reply
      .header('Cache-Control', 'no-store')
      .send({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
          'client_secret_basic',
        ],
        scopes_supported: [...MCP_SCOPES],
      });
  });

  app.options('/.well-known/oauth-authorization-server', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'GET, OPTIONS');
    return reply.code(204).send();
  });

  // =========================================================================
  // OAuth 2.1 Endpoints (encapsulados com parser x-www-form-urlencoded)
  // =========================================================================

  void app.register(async function oauthScope(oauthApp) {
    oauthApp.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        try {
          const params = new URLSearchParams(String(body));
          const result: Record<string, string | string[]> = {};
          for (const key of params.keys()) {
            const values = params.getAll(key);
            result[key] = values.length > 1 ? values : values[0];
          }
          done(null, result);
        } catch (err) {
          done(err as Error);
        }
      }
    );

    oauthApp.options('/oauth/register', async (request, reply) => {
      applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');
      return reply.code(204).send();
    });

    oauthApp.options('/oauth/token', async (request, reply) => {
      applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');
      return reply.code(204).send();
    });

    oauthApp.options('/oauth/revoke', async (request, reply) => {
      applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');
      return reply.code(204).send();
    });

    // RFC 7591 Dynamic Client Registration
    oauthApp.post(
      '/oauth/register',
      { bodyLimit: 16 * 1024 },
      async (request, reply) => {
        if (!mcpEnabled || !oauthEnabled) {
          return reply.code(404).send({
            error: 'server_error',
            error_description: 'OAuth MCP desabilitado nesta instância.',
          });
        }
        if (!isHostAllowed(request, config)) {
          return reply.code(403).send({
            error: 'invalid_request',
            error_description: 'Host não permitido pela política MCP.',
          });
        }
        applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');

        const limit = oauthRegisterLimiter.consume(request.ip);
        if (!limit.allowed) {
          return reply
            .code(429)
            .header('Retry-After', String(limit.retryAfterSeconds))
            .send({
              error: 'slow_down',
              error_description: 'Muitos registros de cliente OAuth. Tente novamente mais tarde.',
            });
        }

        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, unknown>)
            : {};

        try {
          const created = registerOAuthClient(db, config.appSecret, body, request.ip);
          return reply
            .code(201)
            .header('Cache-Control', 'no-store')
            .send(created);
        } catch (err) {
          if (err instanceof OAuthError) {
            return reply.code(err.statusCode).send({
              error: err.code,
              error_description: err.message,
            });
          }
          return reply.code(400).send({
            error: 'invalid_client_metadata',
            error_description: 'Metadados de cliente inválidos.',
          });
        }
      }
    );

    // OAuth 2.1 Authorization Endpoint (GET consent screen)
    oauthApp.get<{
      Querystring: {
        client_id?: string;
        redirect_uri?: string;
        response_type?: string;
        code_challenge?: string;
        code_challenge_method?: string;
        scope?: string;
        state?: string;
        resource?: string;
      };
    }>('/oauth/authorize', async (request, reply) => {
      if (!mcpEnabled || !oauthEnabled) {
        return reply
          .code(404)
          .type('text/html; charset=utf-8')
          .send(renderOAuthErrorHtml('OAuth desabilitado', 'OAuth MCP não está habilitado nesta instância.'));
      }
      if (needsInitialSetup(db)) {
        return reply
          .code(409)
          .type('text/html; charset=utf-8')
          .send(
            renderOAuthErrorHtml(
              'Setup pendente',
              'Conclua o cadastro inicial do administrador no Aurum Finanças antes de conectar agentes.'
            )
          );
      }

      try {
        if (!isHostAllowed(request, config)) {
          return reply
            .code(403)
            .type('text/html; charset=utf-8')
            .send(renderOAuthErrorHtml('Host não permitido', 'Host não permitido pela política MCP.'));
        }
        const origin = resolvePublicOrigin(request, config);
        const validated = validateAuthorizeRequest(db, request.query, {
          expectedResource: `${origin}/mcp`,
        });
        const sessionUser = resolveSessionUser(request, db, config);
        const csrfNonce = crypto.randomBytes(24).toString('base64url');
        const csrfToken = createConsentCsrfToken(
          config.appSecret,
          csrfNonce,
          validated.client.clientId
        );

        reply.setCookie(OAUTH_CSRF_COOKIE, csrfNonce, {
          httpOnly: true,
          sameSite: 'lax',
          secure: shouldUseSecureCookie(request, config),
          path: '/oauth/authorize',
          maxAge: 15 * 60,
        });

        const html = renderOAuthConsentHtml({
          clientName: validated.client.clientName,
          redirectUri: validated.redirectUri,
          clientId: validated.client.clientId,
          codeChallenge: validated.codeChallenge,
          state: validated.state,
          resource: validated.resource,
          requestedScopes: validated.scopes,
          csrfToken,
          loggedInUser: sessionUser
            ? { name: sessionUser.name, email: sessionUser.email }
            : null,
        });

        return reply
          .code(200)
          .header('Cache-Control', 'no-store')
          .header(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
          )
          .type('text/html; charset=utf-8')
          .send(html);
      } catch (err) {
        const message =
          err instanceof OAuthError ? err.message : 'Parâmetros de autorização inválidos.';
        return reply
          .code(400)
          .header('Cache-Control', 'no-store')
          .type('text/html; charset=utf-8')
          .send(renderOAuthErrorHtml('Solicitação OAuth inválida', message));
      }
    });

    // OAuth 2.1 Authorization Endpoint (POST approval / login)
    oauthApp.post(
      '/oauth/authorize',
      { bodyLimit: 16 * 1024 },
      async (request, reply) => {
        if (!mcpEnabled || !oauthEnabled) {
          return reply
            .code(404)
            .type('text/html; charset=utf-8')
            .send(renderOAuthErrorHtml('OAuth desabilitado', 'OAuth MCP desabilitado.'));
        }

        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, string | string[] | undefined>)
            : {};

        const str = (k: string): string | undefined => {
          const v = body[k];
          return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
        };

        if (!isHostAllowed(request, config)) {
          return reply
            .code(403)
            .type('text/html; charset=utf-8')
            .send(renderOAuthErrorHtml('Host não permitido', 'Host não permitido pela política MCP.'));
        }
        const origin = resolvePublicOrigin(request, config);
        let validated;
        try {
          validated = validateAuthorizeRequest(db, {
            client_id: str('client_id'),
            redirect_uri: str('redirect_uri'),
            response_type: str('response_type'),
            code_challenge: str('code_challenge'),
            code_challenge_method: str('code_challenge_method'),
            scope: str('scope'),
            state: str('state'),
            resource: str('resource'),
          }, {
            expectedResource: `${origin}/mcp`,
          });
        } catch (err) {
          const message =
            err instanceof OAuthError ? err.message : 'Parâmetros OAuth inválidos.';
          return reply
            .code(400)
            .type('text/html; charset=utf-8')
            .send(renderOAuthErrorHtml('Solicitação OAuth inválida', message));
        }

        const cookieNonce = request.cookies?.[OAUTH_CSRF_COOKIE];
        const csrfToken = str('csrf_token');
        if (
          !verifyConsentCsrfToken(
            config.appSecret,
            csrfToken,
            cookieNonce,
            validated.client.clientId
          )
        ) {
          return reply
            .code(403)
            .type('text/html; charset=utf-8')
            .send(
              renderOAuthErrorHtml(
                'Sessão de autorização expirada',
                'Recarregue a solicitação a partir do seu agente para autorizar novamente.'
              )
            );
        }

        const decision = str('decision');
        if (decision !== 'approve') {
          reply.clearCookie(OAUTH_CSRF_COOKIE, { path: '/oauth/authorize' });
          const denyUrl = buildRedirectWithParams(validated.redirectUri, {
            error: 'access_denied',
            error_description: 'Usuário recusou a autorização.',
            state: validated.state,
          });
          return reply.redirect(denyUrl);
        }

        let user = resolveSessionUser(request, db, config);
        if (!user) {
          const email = (str('email') || '').trim();
          const password = str('password') || '';

          const renderLoginError = (errorMessage: string, statusCode = 401) => {
            const nextNonce = crypto.randomBytes(24).toString('base64url');
            const nextCsrf = createConsentCsrfToken(
              config.appSecret,
              nextNonce,
              validated.client.clientId
            );
            reply.setCookie(OAUTH_CSRF_COOKIE, nextNonce, {
              httpOnly: true,
              sameSite: 'lax',
              secure: shouldUseSecureCookie(request, config),
              path: '/oauth/authorize',
              maxAge: 15 * 60,
            });
            return reply
              .code(statusCode)
              .header('Cache-Control', 'no-store')
              .header(
                'Content-Security-Policy',
                "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
              )
              .type('text/html; charset=utf-8')
              .send(
                renderOAuthConsentHtml({
                  clientName: validated.client.clientName,
                  redirectUri: validated.redirectUri,
                  clientId: validated.client.clientId,
                  codeChallenge: validated.codeChallenge,
                  state: validated.state,
                  resource: validated.resource,
                  requestedScopes: validated.scopes,
                  csrfToken: nextCsrf,
                  loggedInUser: null,
                  errorMessage,
                })
              );
          };

          if (!email || !password || password.length > 128) {
            return renderLoginError('Informe e-mail e senha válidos.', 400);
          }

          const reservation = loginRateLimiter.reserve(request.ip, email);
          if (!reservation.allowed) {
            return renderLoginError(
              `Muitas tentativas de login. Aguarde ${reservation.retryAfterSeconds}s e tente novamente.`,
              429
            );
          }

          let verified;
          try {
            verified = await verifyCredentials(db, email, password);
          } finally {
            reservation.release();
          }
          if (!verified) {
            loginRateLimiter.recordFailure(request.ip, email);
            return renderLoginError('E-mail ou senha incorretos.', 401);
          }

          loginRateLimiter.reset(request.ip, email);
          user = verified;

          const { rawToken, expiresAt } = createSession(db, {
            userId: user.id,
            appSecret: config.appSecret,
            ttlDays: config.sessionTtlDays,
            userAgent: request.headers['user-agent'],
            ipAddress: request.ip,
          });
          setSessionCookie(reply, request, config, rawToken, expiresAt);
        }

        const rawApproved = body.approved_scopes;
        const approvedList = Array.isArray(rawApproved)
          ? rawApproved
          : typeof rawApproved === 'string'
            ? [rawApproved]
            : [];
        const allowedScopeSet = new Set(validated.scopes);
        const approvedScopes = parseStrictScopes(approvedList).filter((s) =>
          allowedScopeSet.has(s)
        );
        if (approvedScopes.length === 0) {
          const nextNonce = crypto.randomBytes(24).toString('base64url');
          const nextCsrf = createConsentCsrfToken(
            config.appSecret,
            nextNonce,
            validated.client.clientId
          );
          reply.setCookie(OAUTH_CSRF_COOKIE, nextNonce, {
            httpOnly: true,
            sameSite: 'lax',
            secure: shouldUseSecureCookie(request, config),
            path: '/oauth/authorize',
            maxAge: 15 * 60,
          });
          return reply
            .code(400)
            .header('Cache-Control', 'no-store')
            .header(
              'Content-Security-Policy',
              "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
            )
            .type('text/html; charset=utf-8')
            .send(
              renderOAuthConsentHtml({
                clientName: validated.client.clientName,
                redirectUri: validated.redirectUri,
                clientId: validated.client.clientId,
                codeChallenge: validated.codeChallenge,
                state: validated.state,
                resource: validated.resource,
                requestedScopes: validated.scopes,
                csrfToken: nextCsrf,
                loggedInUser: { name: user.name, email: user.email },
                errorMessage: 'Selecione pelo menos uma permissão ou clique em Recusar.',
              })
            );
        }

        const code = createAuthorizationCode(db, config.appSecret, {
          clientId: validated.client.clientId,
          userId: user.id,
          redirectUri: validated.redirectUri,
          codeChallenge: validated.codeChallenge,
          scopes: approvedScopes,
          resource: validated.resource,
        });

        recordMcpAudit(db, {
          userId: user.id,
          oauthClientId: validated.client.clientId,
          actorLabel: `OAuth: ${validated.client.clientName}`,
          transport: 'http',
          method: 'oauth/authorize',
          status: 'ok',
          summary: `Autorizado com escopos: ${approvedScopes.join(', ')}`,
          ipAddress: request.ip,
        });

        reply.clearCookie(OAUTH_CSRF_COOKIE, { path: '/oauth/authorize' });
        const callbackUrl = buildRedirectWithParams(validated.redirectUri, {
          code,
          state: validated.state,
        });
        return reply.redirect(callbackUrl);
      }
    );

    // OAuth 2.1 Token Endpoint
    oauthApp.post(
      '/oauth/token',
      { bodyLimit: 16 * 1024 },
      async (request, reply) => {
        if (!mcpEnabled || !oauthEnabled) {
          return reply.code(404).send({
            error: 'server_error',
            error_description: 'OAuth MCP desabilitado nesta instância.',
          });
        }
        if (!isHostAllowed(request, config)) {
          return reply.code(403).send({
            error: 'invalid_request',
            error_description: 'Host não permitido pela política MCP.',
          });
        }
        applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');

        const limit = oauthTokenLimiter.consume(request.ip);
        if (!limit.allowed) {
          return reply
            .code(429)
            .header('Retry-After', String(limit.retryAfterSeconds))
            .send({
              error: 'slow_down',
              error_description: 'Muitas requisições ao endpoint de token.',
            });
        }

        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, string | string[] | undefined>)
            : {};
        const str = (k: string): string | undefined => {
          const v = body[k];
          return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
        };

        const basic = extractBasicClientCredentials(request);
        const clientId = basic.clientId || str('client_id') || '';
        const clientSecret = basic.clientSecret || str('client_secret');
        const grantType = str('grant_type');

        try {
          if (grantType === 'authorization_code') {
            const code = str('code') || '';
            const redirectUri = str('redirect_uri') || '';
            const codeVerifier = str('code_verifier') || '';
            const resource = str('resource');

            if (!code || !redirectUri || !codeVerifier || !clientId) {
              throw new OAuthError(
                'invalid_request',
                'Parâmetros obrigatórios ausentes (client_id, code, redirect_uri, code_verifier).'
              );
            }

            const origin = resolvePublicOrigin(request, config);
            const tokenResponse = exchangeAuthorizationCode(db, config.appSecret, {
              code,
              clientId,
              clientSecret,
              redirectUri,
              codeVerifier,
              resource,
              expectedResource: `${origin}/mcp`,
            });

            return reply
              .code(200)
              .header('Cache-Control', 'no-store')
              .header('Pragma', 'no-cache')
              .send(tokenResponse);
          }

          if (grantType === 'refresh_token') {
            const refreshToken = str('refresh_token') || '';
            const scope = str('scope');
            const resource = str('resource');

            if (!refreshToken || !clientId) {
              throw new OAuthError(
                'invalid_request',
                'Parâmetros obrigatórios ausentes (client_id, refresh_token).'
              );
            }

            const tokenResponse = exchangeRefreshToken(db, config.appSecret, {
              refreshToken,
              clientId,
              clientSecret,
              scope,
              resource,
            });

            return reply
              .code(200)
              .header('Cache-Control', 'no-store')
              .header('Pragma', 'no-cache')
              .send(tokenResponse);
          }

          throw new OAuthError(
            'unsupported_grant_type',
            'grant_type suportados: authorization_code, refresh_token.'
          );
        } catch (err) {
          if (err instanceof OAuthError) {
            return reply
              .code(err.statusCode)
              .header('Cache-Control', 'no-store')
              .send({
                error: err.code,
                error_description: err.message,
              });
          }
          return reply.code(400).send({
            error: 'invalid_request',
            error_description: 'Erro ao processar troca de token.',
          });
        }
      }
    );

    // RFC 7009 Token Revocation Endpoint
    oauthApp.post(
      '/oauth/revoke',
      { bodyLimit: 8 * 1024 },
      async (request, reply) => {
        if (!mcpEnabled || !oauthEnabled) {
          return reply.code(404).send({ error: 'OAuth MCP desabilitado.' });
        }
        if (!isHostAllowed(request, config)) {
          return reply.code(403).send({ error: 'Host não permitido pela política MCP.' });
        }
        applyMcpCorsHeaders(request, reply, config, 'POST, OPTIONS');

        const limit = oauthRevokeLimiter.consume(request.ip);
        if (!limit.allowed) {
          return reply
            .code(429)
            .header('Retry-After', String(limit.retryAfterSeconds))
            .send({
              error: 'slow_down',
              error_description: 'Muitas requisições ao endpoint de revogação.',
            });
        }

        const body =
          request.body && typeof request.body === 'object'
            ? (request.body as Record<string, string | string[] | undefined>)
            : {};
        const str = (k: string): string | undefined => {
          const v = body[k];
          return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
        };
        const raw = str('token');
        const basic = extractBasicClientCredentials(request);
        const clientId = basic.clientId || str('client_id') || undefined;
        const clientSecret = basic.clientSecret || str('client_secret');
        if (raw) {
          revokeOAuthRawToken(db, config.appSecret, raw, {
            clientId,
            clientSecret,
          });
        }
        return reply.code(200).header('Cache-Control', 'no-store').send({ ok: true });
      }
    );
  });

  // =========================================================================
  // MCP Streamable HTTP Transport (/mcp) — Stateless JSON-RPC over HTTP
  // =========================================================================

  app.options('/mcp', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'POST, DELETE, OPTIONS');
    return reply.code(204).send();
  });

  app.get('/mcp', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'POST, DELETE, OPTIONS');
    if (!mcpEnabled) {
      return reply.code(404).send({ error: 'Servidor MCP desabilitado nesta instância.' });
    }
    return reply
      .code(405)
      .header('Allow', 'POST, DELETE, OPTIONS')
      .header('Cache-Control', 'no-store')
      .send({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message:
            'Este servidor MCP opera em modo Streamable HTTP stateless. Use POST /mcp para requisições JSON-RPC.',
        },
        id: null,
      });
  });

  app.delete('/mcp', async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'POST, DELETE, OPTIONS');
    if (!mcpEnabled) {
      return reply.code(404).send({ error: 'Servidor MCP desabilitado nesta instância.' });
    }
    return reply.code(204).header('Cache-Control', 'no-store').send();
  });

  app.post('/mcp', { bodyLimit: 512 * 1024 }, async (request, reply) => {
    applyMcpCorsHeaders(request, reply, config, 'POST, DELETE, OPTIONS');
    reply.header('Cache-Control', 'no-store');

    if (!mcpEnabled) {
      return reply.code(404).send({ error: 'Servidor MCP desabilitado nesta instância.' });
    }

    if (!isHostAllowed(request, config)) {
      return reply.code(403).send({ error: 'Host não permitido pela política MCP.' });
    }

    const origin = resolvePublicOrigin(request, config);
    const ipRate = mcpRateLimiter.consume(`ip:${request.ip}`);
    if (!ipRate.allowed) {
      return reply
        .code(429)
        .header('Retry-After', String(ipRate.retryAfterSeconds))
        .send({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Limite de requisições MCP excedido. Tente novamente em instantes.',
          },
          id: null,
        });
    }

    const rawBearer = extractBearerToken(request);
    if (!rawBearer) {
      return reply
        .code(401)
        .header('WWW-Authenticate', buildWwwAuthenticateHeader(origin))
        .send({
          error: 'Autenticação Bearer obrigatória para acessar o servidor MCP.',
        });
    }

    const principal = resolveBearerPrincipal(db, config.appSecret, rawBearer, {
      ipAddress: request.ip,
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : undefined,
      expectedResource: `${origin}/mcp`,
      allowOauth: oauthEnabled,
    });

    if (!principal) {
      recordMcpAudit(db, {
        actorLabel: 'Bearer inválido',
        transport: 'http',
        method: 'auth',
        status: 'denied',
        summary: 'Token MCP inválido, expirado ou revogado',
        ipAddress: request.ip,
      });
      return reply
        .code(401)
        .header('WWW-Authenticate', buildWwwAuthenticateHeader(origin))
        .send({
          error: 'Token Bearer inválido, expirado ou revogado.',
        });
    }

    const tokenRateKey = principal.tokenId
      ? `tok:${principal.tokenId}`
      : `usr:${principal.user.id}`;
    const batchCost = Array.isArray(request.body)
      ? Math.max(1, Math.min(100, request.body.length))
      : 1;
    const tokenRate = mcpRateLimiter.consume(tokenRateKey, batchCost);
    if (!tokenRate.allowed) {
      return reply
        .code(429)
        .header('Retry-After', String(tokenRate.retryAfterSeconds))
        .send({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Limite de requisições MCP excedido. Tente novamente em instantes.',
          },
          id: null,
        });
    }

    const mcpServer = createAurumMcpServer(db, principal, {
      transport: 'http',
      ipAddress: request.ip,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    try {
      await mcpServer.connect(transport);

      const webHeaders = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) webHeaders.append(key, item);
        } else {
          webHeaders.set(key, value);
        }
      }

      // Compatibilidade com clientes HTTP MCP que enviam apenas Accept: application/json ou */*
      const accept = (webHeaders.get('accept') || '').toLowerCase();
      if (
        !accept ||
        accept.includes('*/*') ||
        (accept.includes('application/json') && !accept.includes('text/event-stream'))
      ) {
        webHeaders.set('accept', 'application/json, text/event-stream');
      }

      const webRequest = new Request(`${origin}/mcp`, {
        method: 'POST',
        headers: webHeaders,
        body:
          typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body ?? {}),
      });

      const webResponse = await transport.handleRequest(webRequest, {
        parsedBody: request.body,
        authInfo: {
          token: rawBearer,
          clientId: principal.oauthClientId || principal.tokenId || principal.user.id,
          scopes: Array.from(principal.scopes),
        },
      });

      reply.code(webResponse.status);
      webResponse.headers.forEach((val, key) => {
        if (key.toLowerCase() === 'transfer-encoding') return;
        reply.header(key, val);
      });

      const textBody = await webResponse.text();
      return reply.send(textBody);
    } finally {
      await transport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    }
  });
}
