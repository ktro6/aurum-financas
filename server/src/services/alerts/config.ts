import dns from 'node:dns/promises';
import net from 'node:net';
import { eq } from 'drizzle-orm';
import type {
  DueAlertsConfigView,
  DueAlertsDeliveryLogEntry,
} from '@shared/types.js';
import type { AppDatabase } from '../../db/index.js';
import { appSettings } from '../../db/schema.js';

export const DUE_ALERTS_CONFIG_KEY = 'due_alerts_config';
export const DUE_ALERTS_STATE_KEY = 'due_alerts_state';

export const MAX_DELIVERY_LOG = 20;

export interface StoredDueAlertsConfig {
  enabled: boolean;
  daysAhead: number;
  includeInvoiceClosing: boolean;
  includeInvoiceDue: boolean;
  includeFixedExpenses: boolean;
  includeObligations: boolean;
  inAppEnabled: boolean;
  checkIntervalMinutes: number;
  telegram: {
    enabled: boolean;
    botToken: string;
    chatId: string;
  };
  discord: {
    enabled: boolean;
    webhookUrl: string;
  };
  webhook: {
    enabled: boolean;
    url: string;
    secret: string;
  };
}

export interface StoredDueAlertsState {
  lastAutoCheckAt: string | null;
  sentKeysByDate: Record<string, string[]>;
  recentDeliveries: DueAlertsDeliveryLogEntry[];
}

export const DEFAULT_DUE_ALERTS_CONFIG: StoredDueAlertsConfig = {
  enabled: true,
  daysAhead: 3,
  includeInvoiceClosing: true,
  includeInvoiceDue: true,
  includeFixedExpenses: true,
  includeObligations: true,
  inAppEnabled: true,
  checkIntervalMinutes: 60,
  telegram: {
    enabled: false,
    botToken: '',
    chatId: '',
  },
  discord: {
    enabled: false,
    webhookUrl: '',
  },
  webhook: {
    enabled: false,
    url: '',
    secret: '',
  },
};

export class DueAlertConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DueAlertConfigError';
  }
}

function readJsonSetting<T>(db: AppDatabase, key: string): Partial<T> | null {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

function writeJsonSetting(db: AppDatabase, key: string, value: unknown): void {
  const now = new Date().toISOString();
  const serialized = JSON.stringify(value);
  db.insert(appSettings)
    .values({ key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: serialized, updatedAt: now },
    })
    .run();
}

export function getStoredDueAlertsConfig(
  db: AppDatabase
): StoredDueAlertsConfig {
  const raw = readJsonSetting<StoredDueAlertsConfig>(db, DUE_ALERTS_CONFIG_KEY);
  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_DUE_ALERTS_CONFIG.enabled,
    daysAhead:
      typeof raw?.daysAhead === 'number' &&
      raw.daysAhead >= 1 &&
      raw.daysAhead <= 30
        ? Math.round(raw.daysAhead)
        : DEFAULT_DUE_ALERTS_CONFIG.daysAhead,
    includeInvoiceClosing:
      typeof raw?.includeInvoiceClosing === 'boolean'
        ? raw.includeInvoiceClosing
        : DEFAULT_DUE_ALERTS_CONFIG.includeInvoiceClosing,
    includeInvoiceDue:
      typeof raw?.includeInvoiceDue === 'boolean'
        ? raw.includeInvoiceDue
        : DEFAULT_DUE_ALERTS_CONFIG.includeInvoiceDue,
    includeFixedExpenses:
      typeof raw?.includeFixedExpenses === 'boolean'
        ? raw.includeFixedExpenses
        : DEFAULT_DUE_ALERTS_CONFIG.includeFixedExpenses,
    includeObligations:
      typeof raw?.includeObligations === 'boolean'
        ? raw.includeObligations
        : DEFAULT_DUE_ALERTS_CONFIG.includeObligations,
    inAppEnabled:
      typeof raw?.inAppEnabled === 'boolean'
        ? raw.inAppEnabled
        : DEFAULT_DUE_ALERTS_CONFIG.inAppEnabled,
    checkIntervalMinutes:
      typeof raw?.checkIntervalMinutes === 'number' &&
      raw.checkIntervalMinutes >= 15 &&
      raw.checkIntervalMinutes <= 1440
        ? Math.round(raw.checkIntervalMinutes)
        : DEFAULT_DUE_ALERTS_CONFIG.checkIntervalMinutes,
    telegram: {
      enabled: Boolean(raw?.telegram?.enabled),
      botToken:
        typeof raw?.telegram?.botToken === 'string'
          ? raw.telegram.botToken
          : '',
      chatId:
        typeof raw?.telegram?.chatId === 'string' ? raw.telegram.chatId : '',
    },
    discord: {
      enabled: Boolean(raw?.discord?.enabled),
      webhookUrl:
        typeof raw?.discord?.webhookUrl === 'string'
          ? raw.discord.webhookUrl
          : '',
    },
    webhook: {
      enabled: Boolean(raw?.webhook?.enabled),
      url: typeof raw?.webhook?.url === 'string' ? raw.webhook.url : '',
      secret:
        typeof raw?.webhook?.secret === 'string' ? raw.webhook.secret : '',
    },
  };
}

export function getDueAlertsState(db: AppDatabase): StoredDueAlertsState {
  const raw = readJsonSetting<StoredDueAlertsState>(db, DUE_ALERTS_STATE_KEY);
  return {
    lastAutoCheckAt:
      typeof raw?.lastAutoCheckAt === 'string' ? raw.lastAutoCheckAt : null,
    sentKeysByDate:
      raw?.sentKeysByDate && typeof raw.sentKeysByDate === 'object'
        ? raw.sentKeysByDate
        : {},
    recentDeliveries: Array.isArray(raw?.recentDeliveries)
      ? raw.recentDeliveries.slice(0, MAX_DELIVERY_LOG)
      : [],
  };
}

export function saveDueAlertsState(
  db: AppDatabase,
  state: StoredDueAlertsState
): void {
  writeJsonSetting(db, DUE_ALERTS_STATE_KEY, {
    ...state,
    recentDeliveries: state.recentDeliveries.slice(0, MAX_DELIVERY_LOG),
  });
}

function maskDiscordWebhookUrl(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const tail = url.slice(-4);
    return `${parsed.host}/api/webhooks/••••${tail}`;
  } catch {
    return 'configurado';
  }
}

function maskGenericWebhookUrl(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.origin}/••••`;
  } catch {
    return '';
  }
}

export function toDueAlertsConfigView(
  config: StoredDueAlertsConfig,
  options?: { isAdmin?: boolean }
): DueAlertsConfigView {
  const isAdmin = options?.isAdmin ?? true;
  return {
    enabled: config.enabled,
    daysAhead: config.daysAhead,
    includeInvoiceClosing: config.includeInvoiceClosing,
    includeInvoiceDue: config.includeInvoiceDue,
    includeFixedExpenses: config.includeFixedExpenses,
    includeObligations: config.includeObligations,
    inAppEnabled: config.inAppEnabled,
    checkIntervalMinutes: config.checkIntervalMinutes,
    telegram: {
      enabled: config.telegram.enabled,
      chatId: isAdmin ? config.telegram.chatId : '',
      hasBotToken: Boolean(config.telegram.botToken),
    },
    discord: {
      enabled: config.discord.enabled,
      hasWebhookUrl: Boolean(config.discord.webhookUrl),
      webhookHint: maskDiscordWebhookUrl(config.discord.webhookUrl),
    },
    webhook: {
      enabled: config.webhook.enabled,
      url: isAdmin ? config.webhook.url : maskGenericWebhookUrl(config.webhook.url),
      hasSecret: Boolean(config.webhook.secret),
    },
  };
}

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export function validateDiscordWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DueAlertConfigError('URL do webhook do Discord inválida.');
  }
  if (parsed.protocol !== 'https:') {
    throw new DueAlertConfigError('O webhook do Discord deve usar HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new DueAlertConfigError(
      'A URL do webhook do Discord não deve conter credenciais embutidas.'
    );
  }
  if (
    !DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase()) ||
    !parsed.pathname.startsWith('/api/webhooks/')
  ) {
    throw new DueAlertConfigError(
      'Informe uma URL oficial de webhook do Discord (https://discord.com/api/webhooks/...).'
    );
  }
  return trimmed;
}

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.aws.internal',
  'metadata.azure.com',
]);

function expandIpv6Groups(rawIp: string): number[] | null {
  const lower = rawIp.toLowerCase().split('%')[0];
  if (!lower.includes(':')) return null;

  // Handle dotted-quad tail like ::ffff:169.254.169.254
  let working = lower;
  const lastColon = working.lastIndexOf(':');
  const tail = working.slice(lastColon + 1);
  if (tail.includes('.') && net.isIPv4(tail)) {
    const octets = tail.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const parts = working.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':').filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(':').filter(Boolean) : [];
  const missing = 8 - left.length - right.length;
  if (parts.length === 1 && left.length !== 8) return null;
  if (parts.length === 2 && missing < 0) return null;
  const full =
    parts.length === 2
      ? [...left, ...Array<string>(missing).fill('0'), ...right]
      : left;
  if (full.length !== 8) return null;
  const groups = full.map((g) => Number.parseInt(g, 16));
  if (groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return groups;
}

function isBlockedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c, d] = octets;
  // Unspecified 0.0.0.0/8
  if (a === 0) return true;
  // Carrier-grade NAT / Alibaba Cloud metadata (100.100.100.200 in 100.64.0.0/10)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // Azure WireServer
  if (a === 168 && b === 63 && c === 129 && d === 16) return true;
  // Link-local & cloud metadata (AWS/GCP/Azure 169.254.169.254, ECS 169.254.170.2)
  if (a === 169 && b === 254) return true;
  return false;
}

export function isBlockedWebhookIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleaned)) {
    return isBlockedIpv4(cleaned);
  }
  const groups = expandIpv6Groups(cleaned);
  if (!groups) {
    return net.isIPv6(cleaned);
  }

  // Unspecified ::/128
  if (groups.every((g) => g === 0)) return true;

  // Deprecated IPv4-compatible IPv6 ::/96 (e.g., ::169.254.169.254)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    // Allow IPv6 loopback ::1 intentionally for local self-hosted integrations
    if (a === 0 && b === 0 && c === 0 && d === 1) return false;
    return isBlockedIpv4(`${a}.${b}.${c}.${d}`);
  }

  // IPv4-mapped IPv6 ::ffff:0:0/96 (also catches ::ffff:a9fe:a9fe from WHATWG URL)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isBlockedIpv4(`${a}.${b}.${c}.${d}`);
  }

  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    if (groups[2] === 1 || isBlockedIpv4(`${a}.${b}.${c}.${d}`)) {
      return true;
    }
  }

  // 6to4 (2002::/16) embedding an IPv4 address in groups 1-2
  if (groups[0] === 0x2002) {
    const a = (groups[1] >> 8) & 0xff;
    const b = groups[1] & 0xff;
    const c = (groups[2] >> 8) & 0xff;
    const d = groups[2] & 0xff;
    if (isBlockedIpv4(`${a}.${b}.${c}.${d}`)) return true;
  }

  // Teredo (2001:0000::/32)
  if (groups[0] === 0x2001 && groups[1] === 0x0000) return true;

  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // AWS EC2 IPv6 Instance Metadata fd00:ec2::254
  if (
    groups[0] === 0xfd00 &&
    groups[1] === 0x0ec2 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 0x0254
  ) {
    return true;
  }

  return false;
}

export function validateGenericWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DueAlertConfigError('URL de webhook inválida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new DueAlertConfigError(
      'A URL de webhook deve usar protocolo http:// ou https://.'
    );
  }
  if (parsed.username || parsed.password) {
    throw new DueAlertConfigError(
      'Não inclua usuário/senha na URL do webhook; utilize o campo Segredo HMAC.'
    );
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (BLOCKED_METADATA_HOSTS.has(host) || isBlockedWebhookIp(host)) {
    throw new DueAlertConfigError(
      'Endereço de metadata/link-local bloqueado por segurança.'
    );
  }
  return trimmed;
}

export async function resolveValidatedWebhookAddress(rawUrl: string): Promise<{
  url: URL;
  address: string;
  family: 4 | 6;
}> {
  const validated = validateGenericWebhookUrl(rawUrl);
  const parsed = new URL(validated);
  const hostLiteral = parsed.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = net.isIP(hostLiteral);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedWebhookIp(hostLiteral)) {
      throw new DueAlertConfigError(
        'Endereço de metadata/link-local bloqueado por segurança.'
      );
    }
    return { url: parsed, address: hostLiteral, family: literalFamily };
  }

  const results = await dns.lookup(hostLiteral, { all: true, verbatim: true });
  if (!results.length) {
    throw new DueAlertConfigError('Não foi possível resolver o host do webhook.');
  }
  for (const entry of results) {
    if (isBlockedWebhookIp(entry.address)) {
      throw new DueAlertConfigError(
        'O host do webhook resolve para um endereço de metadata/link-local bloqueado.'
      );
    }
  }
  const chosen = results[0];
  return {
    url: parsed,
    address: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
  };
}

export function validateTelegramCredentials(
  botToken: string,
  chatId: string
): void {
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken.trim())) {
    throw new DueAlertConfigError(
      'Token do bot do Telegram inválido (formato esperado: 123456:ABC...).'
    );
  }
  if (!/^-?\d+$|^@[A-Za-z0-9_]{5,}$/.test(chatId.trim())) {
    throw new DueAlertConfigError(
      'Chat ID do Telegram inválido (use o ID numérico ou @canal).'
    );
  }
}

export interface UpdateDueAlertsConfigInput {
  enabled?: boolean;
  daysAhead?: number;
  includeInvoiceClosing?: boolean;
  includeInvoiceDue?: boolean;
  includeFixedExpenses?: boolean;
  includeObligations?: boolean;
  inAppEnabled?: boolean;
  checkIntervalMinutes?: number;
  telegram?: {
    enabled: boolean;
    chatId: string;
    botToken?: string;
    clearBotToken?: boolean;
  };
  discord?: {
    enabled: boolean;
    webhookUrl?: string;
    clearWebhookUrl?: boolean;
  };
  webhook?: {
    enabled: boolean;
    url: string;
    secret?: string;
    clearSecret?: boolean;
  };
}

export function saveDueAlertsConfig(
  db: AppDatabase,
  input: UpdateDueAlertsConfigInput
): DueAlertsConfigView {
  const current = getStoredDueAlertsConfig(db);

  const nextTelegramToken = input.telegram?.clearBotToken
    ? ''
    : input.telegram?.botToken && input.telegram.botToken.trim().length > 0
      ? input.telegram.botToken.trim()
      : current.telegram.botToken;
  const nextTelegramChatId =
    input.telegram !== undefined
      ? input.telegram.chatId.trim()
      : current.telegram.chatId;
  const nextTelegramEnabled =
    input.telegram !== undefined
      ? input.telegram.enabled
      : current.telegram.enabled;

  if (nextTelegramEnabled) {
    validateTelegramCredentials(nextTelegramToken, nextTelegramChatId);
  } else if (
    input.telegram?.botToken &&
    input.telegram.botToken.trim().length > 0 &&
    nextTelegramChatId
  ) {
    validateTelegramCredentials(nextTelegramToken, nextTelegramChatId);
  }

  const nextDiscordUrl = input.discord?.clearWebhookUrl
    ? ''
    : input.discord?.webhookUrl && input.discord.webhookUrl.trim().length > 0
      ? validateDiscordWebhookUrl(input.discord.webhookUrl)
      : current.discord.webhookUrl;
  const nextDiscordEnabled =
    input.discord !== undefined
      ? input.discord.enabled
      : current.discord.enabled;
  if (nextDiscordEnabled && !nextDiscordUrl) {
    throw new DueAlertConfigError(
      'Informe a URL do webhook do Discord para ativar este canal.'
    );
  }

  const nextWebhookUrl =
    input.webhook !== undefined
      ? input.webhook.url.trim()
        ? validateGenericWebhookUrl(input.webhook.url)
        : ''
      : current.webhook.url;
  const nextWebhookSecret = input.webhook?.clearSecret
    ? ''
    : input.webhook?.secret && input.webhook.secret.trim().length > 0
      ? input.webhook.secret.trim()
      : current.webhook.secret;
  const nextWebhookEnabled =
    input.webhook !== undefined
      ? input.webhook.enabled
      : current.webhook.enabled;
  if (nextWebhookEnabled && !nextWebhookUrl) {
    throw new DueAlertConfigError(
      'Informe a URL do webhook para ativar este canal.'
    );
  }

  const next: StoredDueAlertsConfig = {
    enabled: input.enabled ?? current.enabled,
    daysAhead: input.daysAhead ?? current.daysAhead,
    includeInvoiceClosing:
      input.includeInvoiceClosing ?? current.includeInvoiceClosing,
    includeInvoiceDue: input.includeInvoiceDue ?? current.includeInvoiceDue,
    includeFixedExpenses:
      input.includeFixedExpenses ?? current.includeFixedExpenses,
    includeObligations: input.includeObligations ?? current.includeObligations,
    inAppEnabled: input.inAppEnabled ?? current.inAppEnabled,
    checkIntervalMinutes:
      input.checkIntervalMinutes ?? current.checkIntervalMinutes,
    telegram: {
      enabled: nextTelegramEnabled,
      botToken: nextTelegramToken,
      chatId: nextTelegramChatId,
    },
    discord: {
      enabled: nextDiscordEnabled,
      webhookUrl: nextDiscordUrl,
    },
    webhook: {
      enabled: nextWebhookEnabled,
      url: nextWebhookUrl,
      secret: nextWebhookSecret,
    },
  };

  writeJsonSetting(db, DUE_ALERTS_CONFIG_KEY, next);
  return toDueAlertsConfigView(next);
}
