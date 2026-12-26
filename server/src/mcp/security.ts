import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import {
  MCP_SCOPES,
  type McpAuditLogItem,
  type McpScope,
  type McpTokenItem,
} from '@shared/mcp.js';
import type { AuthUser } from '@shared/types.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import {
  mcpAuditLogs,
  mcpOauthClients,
  mcpOauthCodes,
  mcpOauthTokens,
  mcpTokens,
  users,
} from '../db/schema.js';

export const PAT_PREFIX = 'aurum_mcp_';
export const OAUTH_ACCESS_PREFIX = 'aurum_oa_';
export const OAUTH_REFRESH_PREFIX = 'aurum_or_';

export interface McpPrincipal {
  user: AuthUser;
  scopes: Set<McpScope>;
  authMethod: 'pat' | 'oauth';
  tokenId?: string;
  oauthClientId?: string;
  actorLabel: string;
}

export function hashMcpSecret(rawSecret: string, appSecret: string): string {
  return crypto
    .createHmac('sha256', appSecret)
    .update(`aurum-mcp:${rawSecret}`)
    .digest('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseScopesJson(raw: string): McpScope[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set<string>(MCP_SCOPES);
    return Array.from(
      new Set(parsed.filter((s): s is McpScope => typeof s === 'string' && allowed.has(s)))
    );
  } catch {
    return [];
  }
}

export function parseScopeString(raw: string | undefined): McpScope[] {
  if (!raw || !raw.trim()) return ['mcp:read'];
  const allowed = new Set<string>(MCP_SCOPES);
  const parts = raw
    .trim()
    .split(/\s+/)
    .filter((s): s is McpScope => allowed.has(s));
  return parts.length > 0 ? Array.from(new Set(parts)) : ['mcp:read'];
}

export function hasScope(principal: McpPrincipal, required: McpScope): boolean {
  return principal.scopes.has(required);
}

export function generateMcpRawToken(prefix: string): string {
  return `${prefix}${crypto.randomBytes(32).toString('base64url')}`;
}

export function createMcpToken(
  db: AppDatabase,
  appSecret: string,
  params: {
    userId: string;
    name: string;
    scopes: McpScope[];
    expiresInDays?: number | null;
  }
): { rawToken: string; token: McpTokenItem } {
  const now = new Date();
  const nowIso = now.toISOString();
  const id = crypto.randomUUID();
  const rawToken = generateMcpRawToken(PAT_PREFIX);
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenHash = hashMcpSecret(rawToken, appSecret);
  const normalizedScopes = Array.from(new Set(params.scopes));
  const expiresAt =
    params.expiresInDays && params.expiresInDays > 0
      ? new Date(now.getTime() + params.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;

  db.insert(mcpTokens)
    .values({
      id,
      userId: params.userId,
      name: params.name.trim(),
      tokenPrefix,
      tokenHash,
      scopes: JSON.stringify(normalizedScopes),
      expiresAt,
      lastUsedAt: null,
      lastUsedIp: null,
      lastUsedAgent: null,
      revokedAt: null,
      createdAt: nowIso,
    })
    .run();

  return {
    rawToken,
    token: {
      id,
      userId: params.userId,
      name: params.name.trim(),
      tokenPrefix,
      scopes: normalizedScopes,
      expiresAt,
      lastUsedAt: null,
      lastUsedIp: null,
      lastUsedAgent: null,
      revokedAt: null,
      createdAt: nowIso,
      status: 'active',
    },
  };
}

function computeTokenStatus(
  revokedAt: string | null,
  expiresAt: string | null,
  nowIso: string
): 'active' | 'expired' | 'revoked' {
  if (revokedAt) return 'revoked';
  if (expiresAt && expiresAt < nowIso) return 'expired';
  return 'active';
}

export function listMcpTokens(
  db: AppDatabase,
  userId: string,
  isAdmin: boolean
): McpTokenItem[] {
  const nowIso = new Date().toISOString();
  const rows = isAdmin
    ? db.select().from(mcpTokens).orderBy(desc(mcpTokens.createdAt)).all()
    : db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.userId, userId))
        .orderBy(desc(mcpTokens.createdAt))
        .all();

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scopes: parseScopesJson(row.scopes),
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    lastUsedIp: row.lastUsedIp,
    lastUsedAgent: row.lastUsedAgent,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    status: computeTokenStatus(row.revokedAt, row.expiresAt, nowIso),
  }));
}

export function revokeMcpToken(
  db: AppDatabase,
  tokenId: string,
  actorUserId: string,
  isAdmin: boolean
): boolean {
  const existing = db
    .select()
    .from(mcpTokens)
    .where(eq(mcpTokens.id, tokenId))
    .get();
  if (!existing) return false;
  if (!isAdmin && existing.userId !== actorUserId) return false;

  if (!existing.revokedAt) {
    db.update(mcpTokens)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(mcpTokens.id, tokenId))
      .run();
  }
  return true;
}

export function revokeAllMcpAccessForUser(
  db: AppDatabase,
  userId: string
): { revokedTokens: number; revokedOauthTokens: number } {
  const nowIso = new Date().toISOString();
  const resPat = db
    .update(mcpTokens)
    .set({ revokedAt: nowIso })
    .where(and(eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
    .run();
  const resOauth = db
    .update(mcpOauthTokens)
    .set({ revokedAt: nowIso })
    .where(and(eq(mcpOauthTokens.userId, userId), isNull(mcpOauthTokens.revokedAt)))
    .run();
  db.delete(mcpOauthCodes).where(eq(mcpOauthCodes.userId, userId)).run();
  return {
    revokedTokens: resPat.changes,
    revokedOauthTokens: resOauth.changes,
  };
}

export function parseStrictScopes(rawList: string[]): McpScope[] {
  const allowed = new Set<string>(MCP_SCOPES);
  return Array.from(
    new Set(rawList.filter((s): s is McpScope => allowed.has(s)))
  );
}

export function normalizeResourceUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin}${pathname}`;
  } catch {
    return url.trim().replace(/\/+$/, '');
  }
}

export function isMatchingResourceUrl(
  candidate: string,
  expectedResource: string
): boolean {
  const bound = normalizeResourceUrl(candidate);
  const expected = normalizeResourceUrl(expectedResource);
  try {
    const expectedOrigin = new URL(expected).origin;
    return bound === expected || bound === `${expectedOrigin}/`;
  } catch {
    return bound === expected;
  }
}

export function resolveBearerPrincipal(
  db: AppDatabase,
  appSecret: string,
  rawToken: string,
  meta?: {
    ipAddress?: string;
    userAgent?: string;
    expectedResource?: string;
    allowOauth?: boolean;
  }
): McpPrincipal | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 512) return null;

  const nowIso = new Date().toISOString();
  const tokenHash = hashMcpSecret(trimmed, appSecret);

  if (trimmed.startsWith(PAT_PREFIX)) {
    const row = db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.tokenHash, tokenHash))
      .get();
    if (!row) return null;
    if (row.revokedAt) return null;
    if (row.expiresAt && row.expiresAt < nowIso) return null;

    const user = db.select().from(users).where(eq(users.id, row.userId)).get();
    if (!user) return null;

    const scopes = parseScopesJson(row.scopes);
    if (scopes.length === 0) return null;

    db.update(mcpTokens)
      .set({
        lastUsedAt: nowIso,
        lastUsedIp: meta?.ipAddress?.slice(0, 80) ?? row.lastUsedIp,
        lastUsedAgent: meta?.userAgent?.slice(0, 200) ?? row.lastUsedAgent,
      })
      .where(eq(mcpTokens.id, row.id))
      .run();

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      },
      scopes: new Set(scopes),
      authMethod: 'pat',
      tokenId: row.id,
      actorLabel: `Token: ${row.name}`,
    };
  }

  if (trimmed.startsWith(OAUTH_ACCESS_PREFIX)) {
    if (meta?.allowOauth === false) return null;
    const row = db
      .select()
      .from(mcpOauthTokens)
      .where(eq(mcpOauthTokens.accessTokenHash, tokenHash))
      .get();
    if (!row) return null;
    if (row.revokedAt) return null;
    if (row.accessExpiresAt < nowIso) return null;

    // RFC 8707 audience/resource enforcement when bound
    if (row.resource && meta?.expectedResource) {
      if (!isMatchingResourceUrl(row.resource, meta.expectedResource)) {
        return null;
      }
    }

    const user = db.select().from(users).where(eq(users.id, row.userId)).get();
    if (!user) return null;

    const client = db
      .select()
      .from(mcpOauthClients)
      .where(eq(mcpOauthClients.clientId, row.clientId))
      .get();

    const scopes = parseScopesJson(row.scopes);
    if (scopes.length === 0) return null;

    db.update(mcpOauthTokens)
      .set({
        lastUsedAt: nowIso,
        lastUsedIp: meta?.ipAddress?.slice(0, 80) ?? row.lastUsedIp,
      })
      .where(eq(mcpOauthTokens.id, row.id))
      .run();

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      },
      scopes: new Set(scopes),
      authMethod: 'oauth',
      tokenId: row.id,
      oauthClientId: row.clientId,
      actorLabel: `OAuth: ${client?.clientName || row.clientId}`,
    };
  }

  return null;
}

const MAX_AUDIT_ROWS = 1000;
const MAX_AUTH_DENIED_AUDIT_ROWS = 150;
const AUDIT_RETENTION_DAYS = 90;

export function recordMcpAudit(
  db: AppDatabase,
  entry: {
    userId?: string | null;
    tokenId?: string | null;
    oauthClientId?: string | null;
    actorLabel: string;
    transport: 'http' | 'stdio';
    method: string;
    toolName?: string | null;
    status: 'ok' | 'denied' | 'error';
    summary?: string | null;
    ipAddress?: string | null;
    durationMs?: number;
  }
): void {
  const now = new Date();
  const nowIso = now.toISOString();
  try {
    db.insert(mcpAuditLogs)
      .values({
        id: crypto.randomUUID(),
        userId: entry.userId ?? null,
        tokenId: entry.tokenId ?? null,
        oauthClientId: entry.oauthClientId ?? null,
        actorLabel: entry.actorLabel.slice(0, 120),
        transport: entry.transport,
        method: entry.method.slice(0, 80),
        toolName: entry.toolName ? entry.toolName.slice(0, 80) : null,
        status: entry.status,
        summary: entry.summary ? entry.summary.slice(0, 300) : null,
        ipAddress: entry.ipAddress ? entry.ipAddress.slice(0, 80) : null,
        durationMs: Math.max(0, Math.round(entry.durationMs ?? 0)),
        createdAt: nowIso,
      })
      .run();

    // Limpeza periódica para manter o SQLite compacto
    const cutoff = new Date(
      now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();
    db.delete(mcpAuditLogs).where(lt(mcpAuditLogs.createdAt, cutoff)).run();

    // Limita falhas de autenticação não autenticadas separadamente e exclui-as
    // da cota global legítima para impedir que um flood apague o histórico de tools/oauth
    const authDeniedIds = db
      .select({ id: mcpAuditLogs.id })
      .from(mcpAuditLogs)
      .where(and(eq(mcpAuditLogs.method, 'auth'), eq(mcpAuditLogs.status, 'denied')))
      .orderBy(desc(mcpAuditLogs.createdAt))
      .limit(5000)
      .offset(MAX_AUTH_DENIED_AUDIT_ROWS)
      .all()
      .map((r) => r.id);
    for (let i = 0; i < authDeniedIds.length; i += 200) {
      db.delete(mcpAuditLogs)
        .where(inArray(mcpAuditLogs.id, authDeniedIds.slice(i, i + 200)))
        .run();
    }

    const overflowIds = db
      .select({ id: mcpAuditLogs.id })
      .from(mcpAuditLogs)
      .where(or(ne(mcpAuditLogs.method, 'auth'), ne(mcpAuditLogs.status, 'denied')))
      .orderBy(desc(mcpAuditLogs.createdAt))
      .limit(5000)
      .offset(MAX_AUDIT_ROWS)
      .all()
      .map((r) => r.id);
    for (let i = 0; i < overflowIds.length; i += 200) {
      db.delete(mcpAuditLogs)
        .where(inArray(mcpAuditLogs.id, overflowIds.slice(i, i + 200)))
        .run();
    }
  } catch {
    // Nunca quebra execução de tool caso auditoria falhe
  }
}

export function listMcpAuditLogs(
  db: AppDatabase,
  options: { userId: string; isAdmin: boolean; limit?: number }
): McpAuditLogItem[] {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  const rows = options.isAdmin
    ? db
        .select()
        .from(mcpAuditLogs)
        .orderBy(desc(mcpAuditLogs.createdAt))
        .limit(limit)
        .all()
    : db
        .select()
        .from(mcpAuditLogs)
        .where(eq(mcpAuditLogs.userId, options.userId))
        .orderBy(desc(mcpAuditLogs.createdAt))
        .limit(limit)
        .all();

  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    actorLabel: r.actorLabel,
    transport: r.transport,
    method: r.method,
    toolName: r.toolName,
    status: r.status,
    summary: r.summary,
    ipAddress: r.ipAddress,
    durationMs: r.durationMs,
    createdAt: r.createdAt,
  }));
}

export function resolvePublicOrigin(
  request: FastifyRequest,
  config: AppConfig
): string {
  if (config.mcpPublicUrl) {
    return config.mcpPublicUrl;
  }
  const host =
    typeof request.headers.host === 'string' && request.headers.host.trim()
      ? request.headers.host.trim()
      : `127.0.0.1:${config.port || 3000}`;
  const proto = request.protocol === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end >= 0 ? trimmed.slice(0, end + 1) : trimmed;
  }
  return trimmed.split(':')[0] || trimmed;
}

export function isHostAllowed(
  request: FastifyRequest,
  config: AppConfig
): boolean {
  const hostHeader = String(request.headers.host || '').trim().toLowerCase();
  if (!hostHeader) return false;
  const hostnameOnly = extractHostname(hostHeader);

  const allowedHosts = config.mcpAllowedHosts;
  if (allowedHosts && allowedHosts.length > 0) {
    return allowedHosts.some((entry) => {
      const norm = entry.trim().toLowerCase();
      return norm === hostHeader || norm === hostnameOnly;
    });
  }

  // Sem MCP_ALLOWED_HOSTS explícito: se MCP_PUBLIC_URL estiver definido,
  // restringe ao host público configurado + loopback local (evita DNS rebinding e Host spoofing).
  if (config.mcpPublicUrl) {
    try {
      const publicUrl = new URL(config.mcpPublicUrl);
      const publicHost = publicUrl.host.toLowerCase();
      const publicHostname = publicUrl.hostname.toLowerCase();
      if (
        hostHeader === publicHost ||
        hostnameOnly === publicHostname ||
        hostnameOnly === 'localhost' ||
        hostnameOnly === '127.0.0.1' ||
        hostnameOnly === '[::1]'
      ) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  return true;
}

export function resolveCorsOrigin(
  request: FastifyRequest,
  config: AppConfig
): string | null {
  const origin = request.headers.origin;
  if (!origin || typeof origin !== 'string') return null;

  const publicOrigin = resolvePublicOrigin(request, config);
  if (origin === publicOrigin) return origin;

  const allowed = config.mcpAllowedOrigins ?? [];
  if (allowed.includes('*')) return origin;
  if (allowed.includes(origin)) return origin;

  return null;
}

export function validateOauthRedirectUri(rawUri: string): {
  ok: boolean;
  normalized?: string;
  error?: string;
} {
  if (!rawUri || rawUri.length > 512) {
    return { ok: false, error: 'redirect_uri inválida ou muito longa.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUri);
  } catch {
    return { ok: false, error: 'redirect_uri malformada.' };
  }

  if (parsed.hash) {
    return { ok: false, error: 'redirect_uri não pode conter fragmento (#).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'redirect_uri não pode conter credenciais embutidas.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback =
    host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';

  if (parsed.protocol === 'http:') {
    if (!isLoopback) {
      return {
        ok: false,
        error: 'redirect_uri HTTP só é permitida para loopback (localhost / 127.0.0.1). Use HTTPS.',
      };
    }
    return { ok: true, normalized: parsed.toString() };
  }

  if (parsed.protocol === 'https:') {
    if (host === '169.254.169.254' || host === '0.0.0.0') {
      return { ok: false, error: 'Host de redirect_uri não permitido.' };
    }
    return { ok: true, normalized: parsed.toString() };
  }

  return {
    ok: false,
    error: 'Esquema de redirect_uri não suportado (use https:// ou http://localhost).',
  };
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: { windowMs: number; maxRequests: number; maxKeys?: number }) {
    this.windowMs = Math.max(1000, options.windowMs);
    this.maxRequests = Math.max(1, options.maxRequests);
    this.maxKeys = Math.max(100, options.maxKeys ?? 5000);
  }

  consume(
    key: string,
    cost = 1
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const units = Math.max(1, Math.min(this.maxRequests, Math.floor(cost)));
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length + units > this.maxRequests) {
      this.buckets.set(key, active);
      const waitMs =
        active.length > 0
          ? Math.max(1000, active[0] + this.windowMs - now)
          : this.windowMs;
      return { allowed: false, retryAfterSeconds: Math.ceil(waitMs / 1000) };
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) {
      for (const [k, list] of this.buckets.entries()) {
        const kept = list.filter((ts) => ts > cutoff);
        if (kept.length === 0) this.buckets.delete(k);
        else this.buckets.set(k, kept);
      }
      if (this.buckets.size >= this.maxKeys) {
        // Prioriza remover uma chave não-bloqueada para evitar resetar lockouts ativos
        let evictKey: string | undefined;
        for (const [k, list] of this.buckets.entries()) {
          if (list.length < this.maxRequests) {
            evictKey = k;
            break;
          }
        }
        const fallbackKey = evictKey ?? this.buckets.keys().next().value;
        if (fallbackKey !== undefined) this.buckets.delete(fallbackKey);
      }
    }

    for (let i = 0; i < units; i++) active.push(now);
    this.buckets.set(key, active);
    return { allowed: true };
  }
}
