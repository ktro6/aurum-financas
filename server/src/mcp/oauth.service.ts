import crypto from 'node:crypto';
import { and, count, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import {
  MCP_SCOPES,
  type McpOauthConnectionItem,
  type McpScope,
} from '@shared/mcp.js';
import type { AppDatabase } from '../db/index.js';
import {
  mcpOauthClients,
  mcpOauthCodes,
  mcpOauthTokens,
  users,
} from '../db/schema.js';
import {
  generateMcpRawToken,
  hashMcpSecret,
  isMatchingResourceUrl,
  OAUTH_ACCESS_PREFIX,
  OAUTH_REFRESH_PREFIX,
  parseScopesJson,
  parseScopeString,
  timingSafeStringEqual,
  validateOauthRedirectUri,
} from './security.js';

const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hora
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 dias
const CONSENT_CSRF_TTL_MS = 15 * 60 * 1000; // 15 minutos
const CODE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const MAX_OAUTH_CLIENTS = 1000;
const MAX_REDIRECT_URIS_SERIALIZED_BYTES = 8192;

export class OAuthError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'OAuthError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ParsedOAuthClient {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  scope: string;
  createdAt: string;
}

export function getOAuthClient(
  db: AppDatabase,
  clientId: string
): ParsedOAuthClient | null {
  if (!clientId || clientId.length > 128) return null;
  const row = db
    .select()
    .from(mcpOauthClients)
    .where(eq(mcpOauthClients.clientId, clientId))
    .get();
  if (!row) return null;

  let redirectUris: string[] = [];
  let grantTypes: string[] = ['authorization_code', 'refresh_token'];
  try {
    const parsedUris = JSON.parse(row.redirectUris);
    if (Array.isArray(parsedUris)) {
      redirectUris = parsedUris.filter((u): u is string => typeof u === 'string');
    }
  } catch {
    redirectUris = [];
  }
  try {
    const parsedGrants = JSON.parse(row.grantTypes);
    if (Array.isArray(parsedGrants)) {
      grantTypes = parsedGrants.filter((g): g is string => typeof g === 'string');
    }
  } catch {
    grantTypes = ['authorization_code', 'refresh_token'];
  }

  const authMethod =
    row.tokenEndpointAuthMethod === 'client_secret_post' ||
    row.tokenEndpointAuthMethod === 'client_secret_basic'
      ? row.tokenEndpointAuthMethod
      : 'none';

  return {
    clientId: row.clientId,
    clientSecretHash: row.clientSecretHash,
    clientName: row.clientName,
    redirectUris,
    grantTypes,
    tokenEndpointAuthMethod: authMethod,
    scope: row.scope,
    createdAt: row.createdAt,
  };
}

export function registerOAuthClient(
  db: AppDatabase,
  appSecret: string,
  input: {
    client_name?: unknown;
    redirect_uris?: unknown;
    grant_types?: unknown;
    response_types?: unknown;
    token_endpoint_auth_method?: unknown;
    scope?: unknown;
  },
  ipAddress?: string
): {
  client_id: string;
  client_secret?: string;
  client_id_issued_at: number;
  client_secret_expires_at?: number;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  scope: string;
} {
  if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0) {
    throw new OAuthError(
      'invalid_redirect_uri',
      'redirect_uris deve conter pelo menos uma URI válida.'
    );
  }
  if (input.redirect_uris.length > 10) {
    throw new OAuthError(
      'invalid_client_metadata',
      'Máximo de 10 redirect_uris por cliente.'
    );
  }

  const validatedUris: string[] = [];
  for (const raw of input.redirect_uris) {
    if (typeof raw !== 'string') {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uri deve ser string.');
    }
    const check = validateOauthRedirectUri(raw);
    if (!check.ok || !check.normalized) {
      throw new OAuthError(
        'invalid_redirect_uri',
        check.error || 'redirect_uri inválida.'
      );
    }
    if (!validatedUris.includes(check.normalized)) {
      validatedUris.push(check.normalized);
    }
  }
  const serializedUris = JSON.stringify(validatedUris);
  if (Buffer.byteLength(serializedUris, 'utf8') > MAX_REDIRECT_URIS_SERIALIZED_BYTES) {
    throw new OAuthError(
      'invalid_redirect_uri',
      'Tamanho total das redirect_uris excede o limite permitido.'
    );
  }

  const totalClients = db.select({ total: count() }).from(mcpOauthClients).get();
  if (totalClients && totalClients.total >= MAX_OAUTH_CLIENTS) {
    throw new OAuthError(
      'temporarily_unavailable',
      'Limite de clientes OAuth registrados atingido.',
      503
    );
  }

  const clientNameRaw =
    typeof input.client_name === 'string' && input.client_name.trim()
      ? input.client_name.trim().slice(0, 100)
      : 'Agente MCP';

  const requestedAuthMethod =
    typeof input.token_endpoint_auth_method === 'string'
      ? input.token_endpoint_auth_method
      : 'none';
  if (
    requestedAuthMethod !== 'none' &&
    requestedAuthMethod !== 'client_secret_post' &&
    requestedAuthMethod !== 'client_secret_basic'
  ) {
    throw new OAuthError(
      'invalid_client_metadata',
      'token_endpoint_auth_method não suportado.'
    );
  }

  const allowedGrants = new Set(['authorization_code', 'refresh_token']);
  const requestedGrants = Array.isArray(input.grant_types)
    ? input.grant_types.filter(
        (g): g is string => typeof g === 'string' && allowedGrants.has(g)
      )
    : ['authorization_code', 'refresh_token'];
  const grantTypes =
    requestedGrants.length > 0
      ? Array.from(new Set(requestedGrants))
      : ['authorization_code', 'refresh_token'];

  const scopes = parseScopeString(
    typeof input.scope === 'string' ? input.scope : MCP_SCOPES.join(' ')
  );
  const scopeStr = scopes.join(' ');

  const clientId = `aurum_client_${crypto.randomBytes(16).toString('base64url')}`;
  let clientSecret: string | undefined;
  let clientSecretHash: string | null = null;
  if (requestedAuthMethod !== 'none') {
    clientSecret = `aurum_cs_${crypto.randomBytes(32).toString('base64url')}`;
    clientSecretHash = hashMcpSecret(clientSecret, appSecret);
  }

  const now = new Date();
  const nowIso = now.toISOString();

  db.insert(mcpOauthClients)
    .values({
      clientId,
      clientSecretHash,
      clientName: clientNameRaw,
      redirectUris: serializedUris,
      grantTypes: JSON.stringify(grantTypes),
      tokenEndpointAuthMethod: requestedAuthMethod,
      scope: scopeStr,
      createdByIp: ipAddress?.slice(0, 80) ?? null,
      createdAt: nowIso,
    })
    .run();

  const issuedAt = Math.floor(now.getTime() / 1000);
  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: issuedAt,
    client_name: clientNameRaw,
    redirect_uris: validatedUris,
    grant_types: grantTypes,
    response_types: ['code'],
    token_endpoint_auth_method: requestedAuthMethod,
    scope: scopeStr,
  };
}

export function validateAuthorizeRequest(
  db: AppDatabase,
  params: {
    client_id?: string;
    redirect_uri?: string;
    response_type?: string;
    code_challenge?: string;
    code_challenge_method?: string;
    scope?: string;
    state?: string;
    resource?: string;
  },
  options?: { expectedResource?: string }
): {
  client: ParsedOAuthClient;
  redirectUri: string;
  codeChallenge: string;
  scopes: McpScope[];
  state: string | null;
  resource: string | null;
} {
  if (!params.client_id) {
    throw new OAuthError('invalid_request', 'client_id é obrigatório.');
  }
  const client = getOAuthClient(db, params.client_id);
  if (!client) {
    throw new OAuthError('invalid_client', 'Cliente OAuth não registrado.');
  }

  if (!params.redirect_uri) {
    throw new OAuthError('invalid_request', 'redirect_uri é obrigatório.');
  }
  const normalizedCheck = validateOauthRedirectUri(params.redirect_uri);
  if (
    !normalizedCheck.ok ||
    !normalizedCheck.normalized ||
    (!client.redirectUris.includes(params.redirect_uri) &&
      !client.redirectUris.includes(normalizedCheck.normalized))
  ) {
    throw new OAuthError(
      'invalid_request',
      'redirect_uri não corresponde às URIs registradas para este cliente.'
    );
  }
  const matchedRedirectUri = client.redirectUris.includes(params.redirect_uri)
    ? params.redirect_uri
    : normalizedCheck.normalized;

  if (params.response_type !== 'code') {
    throw new OAuthError('unsupported_response_type', 'Apenas response_type=code é suportado.');
  }

  if (!params.code_challenge || !CODE_CHALLENGE_RE.test(params.code_challenge)) {
    throw new OAuthError(
      'invalid_request',
      'code_challenge (PKCE) ausente ou inválido.'
    );
  }
  if (params.code_challenge_method !== 'S256') {
    throw new OAuthError(
      'invalid_request',
      'PKCE obrigatório com code_challenge_method=S256.'
    );
  }

  const clientAllowedScopes = new Set(parseScopeString(client.scope));
  const rawRequestedScopes = parseScopeString(params.scope);
  const requestedScopes = rawRequestedScopes.filter((s) =>
    clientAllowedScopes.has(s)
  );
  if (requestedScopes.length === 0) {
    throw new OAuthError(
      'invalid_scope',
      'Os escopos solicitados não são permitidos para este cliente.'
    );
  }
  const resource =
    typeof params.resource === 'string' && params.resource.trim()
      ? params.resource.trim().slice(0, 512)
      : null;
  if (resource && options?.expectedResource) {
    if (!isMatchingResourceUrl(resource, options.expectedResource)) {
      throw new OAuthError(
        'invalid_target',
        'O parâmetro resource não corresponde a este servidor MCP.'
      );
    }
  }

  return {
    client,
    redirectUri: matchedRedirectUri,
    codeChallenge: params.code_challenge,
    scopes: requestedScopes,
    state: typeof params.state === 'string' ? params.state.slice(0, 512) : null,
    resource,
  };
}

export function createAuthorizationCode(
  db: AppDatabase,
  appSecret: string,
  params: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    scopes: McpScope[];
    resource: string | null;
  }
): string {
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + AUTH_CODE_TTL_MS).toISOString();

  // Limpa códigos expirados
  db.delete(mcpOauthCodes).where(lt(mcpOauthCodes.expiresAt, nowIso)).run();

  const rawCode = `aurum_code_${crypto.randomBytes(32).toString('base64url')}`;
  const codeHash = hashMcpSecret(rawCode, appSecret);

  db.insert(mcpOauthCodes)
    .values({
      codeHash,
      clientId: params.clientId,
      userId: params.userId,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      codeChallengeMethod: 'S256',
      scopes: JSON.stringify(Array.from(new Set(params.scopes))),
      resource: params.resource,
      expiresAt,
      usedAt: null,
      createdAt: nowIso,
    })
    .run();

  return rawCode;
}

function verifyClientCredentials(
  client: ParsedOAuthClient,
  appSecret: string,
  providedSecret?: string
): void {
  if (client.tokenEndpointAuthMethod === 'none') return;
  if (!client.clientSecretHash || !providedSecret) {
    throw new OAuthError('invalid_client', 'Credenciais de cliente inválidas.', 401);
  }
  const computed = hashMcpSecret(providedSecret, appSecret);
  if (!timingSafeStringEqual(computed, client.clientSecretHash)) {
    throw new OAuthError('invalid_client', 'Credenciais de cliente inválidas.', 401);
  }
}

function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || !CODE_CHALLENGE_RE.test(codeVerifier)) return false;
  const computed = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return timingSafeStringEqual(computed, expectedChallenge);
}

export function exchangeAuthorizationCode(
  db: AppDatabase,
  appSecret: string,
  params: {
    code: string;
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    codeVerifier: string;
    resource?: string;
    expectedResource?: string;
  }
): {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
} {
  const client = getOAuthClient(db, params.clientId);
  if (!client) {
    throw new OAuthError('invalid_client', 'Cliente OAuth desconhecido.', 401);
  }
  verifyClientCredentials(client, appSecret, params.clientSecret);

  const codeHash = hashMcpSecret(params.code, appSecret);
  const now = new Date();
  const nowIso = now.toISOString();

  const outcome = db.transaction(
    (tx):
      | {
          ok: true;
          data: {
            access_token: string;
            token_type: 'Bearer';
            expires_in: number;
            refresh_token: string;
            scope: string;
          };
        }
      | { ok: false; error: OAuthError } => {
      const codeRow = tx
        .select()
        .from(mcpOauthCodes)
        .where(eq(mcpOauthCodes.codeHash, codeHash))
        .get();

      if (!codeRow) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'Código de autorização inválido.'),
        };
      }

      if (codeRow.expiresAt < nowIso) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'Código de autorização expirado.'),
        };
      }

      if (codeRow.clientId !== client.clientId) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'client_id não corresponde ao código.'),
        };
      }

      // Defesa RFC 6749 §10.5 contra reutilização de authorization_code:
      // executada apenas após validar validade/expiração e propriedade do client_id!
      if (codeRow.usedAt) {
        tx.update(mcpOauthTokens)
          .set({ revokedAt: nowIso })
          .where(
            and(
              eq(mcpOauthTokens.clientId, codeRow.clientId),
              eq(mcpOauthTokens.userId, codeRow.userId),
              isNull(mcpOauthTokens.revokedAt)
            )
          )
          .run();
        return {
          ok: false,
          error: new OAuthError(
            'invalid_grant',
            'Código de autorização já utilizado; tokens associados foram revogados por segurança.'
          ),
        };
      }

      if (codeRow.redirectUri !== params.redirectUri) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'redirect_uri não corresponde ao código.'),
        };
      }

      if (
        codeRow.resource &&
        params.resource &&
        !isMatchingResourceUrl(params.resource, codeRow.resource)
      ) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'resource não corresponde ao código.'),
        };
      }
      if (!codeRow.resource && params.resource && params.expectedResource) {
        if (!isMatchingResourceUrl(params.resource, params.expectedResource)) {
          return {
            ok: false,
            error: new OAuthError('invalid_target', 'resource inválido para este servidor MCP.'),
          };
        }
      }

      if (!verifyPkceS256(params.codeVerifier, codeRow.codeChallenge)) {
        return {
          ok: false,
          error: new OAuthError(
            'invalid_grant',
            'Falha na validação PKCE (code_verifier inválido).'
          ),
        };
      }

      const user = tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, codeRow.userId))
        .get();
      if (!user) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'Usuário associado não encontrado.'),
        };
      }

      // Marca código como consumido
      tx.update(mcpOauthCodes)
        .set({ usedAt: nowIso })
        .where(eq(mcpOauthCodes.codeHash, codeHash))
        .run();

      const scopes = parseScopesJson(codeRow.scopes);
      const rawAccessToken = generateMcpRawToken(OAUTH_ACCESS_PREFIX);
      const rawRefreshToken = generateMcpRawToken(OAUTH_REFRESH_PREFIX);

      const accessExpiresAt = new Date(
        now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000
      ).toISOString();
      const refreshExpiresAt = new Date(
        now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000
      ).toISOString();

      tx.insert(mcpOauthTokens)
        .values({
          id: crypto.randomUUID(),
          clientId: client.clientId,
          userId: codeRow.userId,
          accessTokenHash: hashMcpSecret(rawAccessToken, appSecret),
          refreshTokenHash: hashMcpSecret(rawRefreshToken, appSecret),
          scopes: JSON.stringify(scopes),
          resource: codeRow.resource ?? params.resource ?? null,
          accessExpiresAt,
          refreshExpiresAt,
          lastUsedAt: null,
          lastUsedIp: null,
          revokedAt: null,
          createdAt: nowIso,
        })
        .run();

      return {
        ok: true,
        data: {
          access_token: rawAccessToken,
          token_type: 'Bearer' as const,
          expires_in: ACCESS_TOKEN_TTL_SECONDS,
          refresh_token: rawRefreshToken,
          scope: scopes.join(' '),
        },
      };
    },
    { behavior: 'immediate' }
  );

  if (!outcome.ok) throw outcome.error;
  return outcome.data;
}

export function exchangeRefreshToken(
  db: AppDatabase,
  appSecret: string,
  params: {
    refreshToken: string;
    clientId: string;
    clientSecret?: string;
    scope?: string;
    resource?: string;
  }
): {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
} {
  const client = getOAuthClient(db, params.clientId);
  if (!client) {
    throw new OAuthError('invalid_client', 'Cliente OAuth desconhecido.', 401);
  }
  verifyClientCredentials(client, appSecret, params.clientSecret);

  const refreshHash = hashMcpSecret(params.refreshToken, appSecret);
  const now = new Date();
  const nowIso = now.toISOString();

  const outcome = db.transaction(
    (tx):
      | {
          ok: true;
          data: {
            access_token: string;
            token_type: 'Bearer';
            expires_in: number;
            refresh_token: string;
            scope: string;
          };
        }
      | { ok: false; error: OAuthError } => {
      const existing = tx
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.refreshTokenHash, refreshHash))
        .get();

      if (!existing) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'Refresh token inválido.'),
        };
      }

      if (existing.clientId !== client.clientId) {
        return {
          ok: false,
          error: new OAuthError(
            'invalid_grant',
            'Refresh token não pertence a este cliente.'
          ),
        };
      }

      // Detecção de reutilização de refresh token já rotacionado/revogado:
      // commita a revogação de todos os tokens do cliente antes de lançar erro!
      if (existing.revokedAt) {
        tx.update(mcpOauthTokens)
          .set({ revokedAt: nowIso })
          .where(
            and(
              eq(mcpOauthTokens.clientId, existing.clientId),
              eq(mcpOauthTokens.userId, existing.userId),
              isNull(mcpOauthTokens.revokedAt)
            )
          )
          .run();
        return {
          ok: false,
          error: new OAuthError(
            'invalid_grant',
            'Refresh token reutilizado ou revogado; sessões OAuth do cliente foram revogadas.'
          ),
        };
      }

      if (existing.refreshExpiresAt && existing.refreshExpiresAt < nowIso) {
        return {
          ok: false,
          error: new OAuthError('invalid_grant', 'Refresh token expirado.'),
        };
      }

      const grantedScopes = parseScopesJson(existing.scopes);
      let nextScopes = grantedScopes;
      if (params.scope && params.scope.trim()) {
        const requested = parseScopeString(params.scope);
        const grantedSet = new Set(grantedScopes);
        if (requested.some((s) => !grantedSet.has(s))) {
          return {
            ok: false,
            error: new OAuthError(
              'invalid_scope',
              'Não é permitido ampliar escopos durante refresh.'
            ),
          };
        }
        nextScopes = requested;
      }

      // Rotaciona revogando o registro anterior
      tx.update(mcpOauthTokens)
        .set({ revokedAt: nowIso })
        .where(eq(mcpOauthTokens.id, existing.id))
        .run();

      const rawAccessToken = generateMcpRawToken(OAUTH_ACCESS_PREFIX);
      const rawRefreshToken = generateMcpRawToken(OAUTH_REFRESH_PREFIX);
      const accessExpiresAt = new Date(
        now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000
      ).toISOString();
      const refreshExpiresAt = new Date(
        now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000
      ).toISOString();

      tx.insert(mcpOauthTokens)
        .values({
          id: crypto.randomUUID(),
          clientId: client.clientId,
          userId: existing.userId,
          accessTokenHash: hashMcpSecret(rawAccessToken, appSecret),
          refreshTokenHash: hashMcpSecret(rawRefreshToken, appSecret),
          scopes: JSON.stringify(nextScopes),
          resource: existing.resource ?? params.resource ?? null,
          accessExpiresAt,
          refreshExpiresAt,
          lastUsedAt: null,
          lastUsedIp: null,
          revokedAt: null,
          createdAt: nowIso,
        })
        .run();

      return {
        ok: true,
        data: {
          access_token: rawAccessToken,
          token_type: 'Bearer' as const,
          expires_in: ACCESS_TOKEN_TTL_SECONDS,
          refresh_token: rawRefreshToken,
          scope: nextScopes.join(' '),
        },
      };
    },
    { behavior: 'immediate' }
  );

  if (!outcome.ok) throw outcome.error;
  return outcome.data;
}

export function revokeOAuthRawToken(
  db: AppDatabase,
  appSecret: string,
  rawToken: string,
  options?: { clientId?: string; clientSecret?: string }
): void {
  if (!rawToken || rawToken.length > 512) return;
  const trimmed = rawToken.trim();
  if (
    !trimmed.startsWith(OAUTH_ACCESS_PREFIX) &&
    !trimmed.startsWith(OAUTH_REFRESH_PREFIX)
  ) {
    return;
  }

  let verifiedClientId: string | undefined;
  if (options?.clientId) {
    const client = getOAuthClient(db, options.clientId);
    if (!client) return;
    try {
      verifyClientCredentials(client, appSecret, options.clientSecret);
    } catch {
      return;
    }
    verifiedClientId = client.clientId;
  }

  const hash = hashMcpSecret(trimmed, appSecret);
  const nowIso = new Date().toISOString();

  if (trimmed.startsWith(OAUTH_ACCESS_PREFIX)) {
    const existing = db
      .select({ id: mcpOauthTokens.id, clientId: mcpOauthTokens.clientId, revokedAt: mcpOauthTokens.revokedAt })
      .from(mcpOauthTokens)
      .where(eq(mcpOauthTokens.accessTokenHash, hash))
      .get();
    if (!existing || existing.revokedAt) return;
    const owner = getOAuthClient(db, existing.clientId);
    if (
      owner &&
      owner.tokenEndpointAuthMethod !== 'none' &&
      verifiedClientId !== owner.clientId
    ) {
      return;
    }
    if (verifiedClientId && existing.clientId !== verifiedClientId) return;
    db.update(mcpOauthTokens)
      .set({ revokedAt: nowIso })
      .where(and(eq(mcpOauthTokens.id, existing.id), isNull(mcpOauthTokens.revokedAt)))
      .run();
    return;
  }

  const existing = db
    .select({ id: mcpOauthTokens.id, clientId: mcpOauthTokens.clientId, revokedAt: mcpOauthTokens.revokedAt })
    .from(mcpOauthTokens)
    .where(eq(mcpOauthTokens.refreshTokenHash, hash))
    .get();
  if (!existing || existing.revokedAt) return;
  const owner = getOAuthClient(db, existing.clientId);
  if (
    owner &&
    owner.tokenEndpointAuthMethod !== 'none' &&
    verifiedClientId !== owner.clientId
  ) {
    return;
  }
  if (verifiedClientId && existing.clientId !== verifiedClientId) return;
  db.update(mcpOauthTokens)
    .set({ revokedAt: nowIso })
    .where(and(eq(mcpOauthTokens.id, existing.id), isNull(mcpOauthTokens.revokedAt)))
    .run();
}

export function listOAuthConnections(
  db: AppDatabase,
  userId: string,
  isAdmin: boolean
): McpOauthConnectionItem[] {
  const nowIso = new Date().toISOString();
  const rows = isAdmin
    ? db
        .select()
        .from(mcpOauthTokens)
        .orderBy(desc(mcpOauthTokens.createdAt))
        .limit(100)
        .all()
    : db
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.userId, userId))
        .orderBy(desc(mcpOauthTokens.createdAt))
        .limit(100)
        .all();

  const clientIds = Array.from(new Set(rows.map((r) => r.clientId)));
  const clientMap = new Map(
    clientIds.length > 0
      ? db
          .select({
            clientId: mcpOauthClients.clientId,
            clientName: mcpOauthClients.clientName,
          })
          .from(mcpOauthClients)
          .where(inArray(mcpOauthClients.clientId, clientIds))
          .all()
          .map((c) => [c.clientId, c])
      : []
  );

  return rows.map((row) => {
    const client = clientMap.get(row.clientId);
    let status: 'active' | 'expired' | 'revoked' = 'active';
    if (row.revokedAt) status = 'revoked';
    else if (
      row.accessExpiresAt < nowIso &&
      (!row.refreshExpiresAt || row.refreshExpiresAt < nowIso)
    ) {
      status = 'expired';
    }

    return {
      id: row.id,
      clientId: row.clientId,
      clientName: client?.clientName || row.clientId,
      scopes: parseScopesJson(row.scopes),
      accessExpiresAt: row.accessExpiresAt,
      refreshExpiresAt: row.refreshExpiresAt,
      lastUsedAt: row.lastUsedAt,
      lastUsedIp: row.lastUsedIp,
      revokedAt: row.revokedAt,
      createdAt: row.createdAt,
      status,
    };
  });
}

export function revokeOAuthConnection(
  db: AppDatabase,
  connectionId: string,
  actorUserId: string,
  isAdmin: boolean
): boolean {
  const existing = db
    .select()
    .from(mcpOauthTokens)
    .where(eq(mcpOauthTokens.id, connectionId))
    .get();
  if (!existing) return false;
  if (!isAdmin && existing.userId !== actorUserId) return false;

  if (!existing.revokedAt) {
    db.update(mcpOauthTokens)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(mcpOauthTokens.id, connectionId))
      .run();
  }
  return true;
}

export function createConsentCsrfToken(
  appSecret: string,
  nonce: string,
  clientId: string
): string {
  const ts = Date.now().toString(36);
  const payload = `${ts}.${nonce}.${clientId}`;
  const sig = crypto
    .createHmac('sha256', appSecret)
    .update(`aurum-oauth-csrf:${payload}`)
    .digest('base64url');
  return `${ts}.${sig}`;
}

export function verifyConsentCsrfToken(
  appSecret: string,
  token: string | undefined,
  cookieNonce: string | undefined,
  clientId: string
): boolean {
  if (!token || !cookieNonce || !clientId) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [ts, sig] = parts;
  const issuedAt = parseInt(ts, 36);
  if (!Number.isFinite(issuedAt)) return false;
  if (Date.now() - issuedAt > CONSENT_CSRF_TTL_MS || issuedAt > Date.now() + 60_000) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', appSecret)
    .update(`aurum-oauth-csrf:${ts}.${cookieNonce}.${clientId}`)
    .digest('base64url');
  return timingSafeStringEqual(sig, expected);
}
