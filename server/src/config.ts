import crypto from 'node:crypto';
import path from 'node:path';

export type TrustProxyConfig = boolean | string | string[];

export interface AppConfig {
  port: number;
  host: string;
  databasePath: string;
  backupDir?: string | null;
  appSecret: string;
  cookieSecure: 'auto' | 'true' | 'false';
  trustProxy?: TrustProxyConfig;
  sessionTtlDays: number;
  nodeEnv: string;
  mcpEnabled?: boolean;
  mcpOauthEnabled?: boolean;
  mcpPublicUrl?: string | null;
  mcpAllowedOrigins?: string[];
  mcpAllowedHosts?: string[];
}

export function parseCsvList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseBoolFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const lower = raw.trim().toLowerCase();
  if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
    return false;
  }
  if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') {
    return true;
  }
  return defaultValue;
}

export function normalizePublicUrl(raw?: string): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseTrustProxy(raw?: string): TrustProxyConfig {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
    return false;
  }
  if (lower === 'true') {
    return true;
  }
  // Fastify 5 rejeita contagem numérica de hops (fail-closed) porque não valida o IP do peer.
  // Exija IP/CIDR/preset explícito (ex.: 127.0.0.1, loopback, 172.16.0.0/12).
  if (/^\d+$/.test(trimmed)) {
    return false;
  }
  if (trimmed.includes(',')) {
    const entries = trimmed
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return entries.length > 0 ? entries : false;
  }
  return trimmed;
}

const PLACEHOLDER_SECRET_PREFIXES = [
  'troque-por',
  'changeme',
  'change-me',
  'change_me',
  'placeholder',
  'example',
  'secret',
];

export function isWeakOrPlaceholderSecret(secret: string | undefined): boolean {
  if (!secret) return true;
  const trimmed = secret.trim();
  if (trimmed.length < 32) return true;
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_SECRET_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  // Rejeita segredos compostos por um único caractere repetido
  if (new Set(trimmed).size < 8) {
    return true;
  }
  return false;
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const databasePath = path.resolve(
    process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'aurum.db')
  );
  const backupDir = process.env.BACKUP_DIR?.trim()
    ? path.resolve(process.env.BACKUP_DIR.trim())
    : null;
  const nodeEnv = process.env.NODE_ENV || 'development';
  const rawSecret = process.env.APP_SECRET?.trim();

  if (nodeEnv === 'production' && isWeakOrPlaceholderSecret(rawSecret)) {
    throw new Error(
      'APP_SECRET ausente, fraco ou com valor padrão de exemplo em NODE_ENV=production. Gere um segredo aleatório com >= 32 caracteres (ex: openssl rand -hex 32).'
    );
  }

  const appSecret =
    rawSecret && rawSecret.length >= 16
      ? rawSecret
      : crypto.createHash('sha256').update(`aurum-local-${databasePath}`).digest('hex');

  const rawCookieSecure = (process.env.COOKIE_SECURE || 'auto').toLowerCase();
  const cookieSecure: 'auto' | 'true' | 'false' =
    rawCookieSecure === 'true' || rawCookieSecure === 'false'
      ? rawCookieSecure
      : 'auto';

  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  const sessionTtlDays = Math.max(1, Number(process.env.SESSION_TTL_DAYS || 30));
  const mcpEnabled = parseBoolFlag(process.env.MCP_ENABLED, true);
  const mcpOauthEnabled = parseBoolFlag(process.env.MCP_OAUTH_ENABLED, true);
  const mcpPublicUrl = normalizePublicUrl(process.env.MCP_PUBLIC_URL);
  const mcpAllowedOrigins = parseCsvList(process.env.MCP_ALLOWED_ORIGINS);
  const mcpAllowedHosts = parseCsvList(process.env.MCP_ALLOWED_HOSTS);

  return {
    port: Number.isFinite(port) ? port : 3000,
    host,
    databasePath,
    backupDir,
    appSecret,
    cookieSecure,
    trustProxy,
    sessionTtlDays,
    nodeEnv,
    mcpEnabled,
    mcpOauthEnabled,
    mcpPublicUrl,
    mcpAllowedOrigins,
    mcpAllowedHosts,
  };
}
