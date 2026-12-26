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

export function toDueAlertsConfigView(
  config: StoredDueAlertsConfig
): DueAlertsConfigView {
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
      chatId: config.telegram.chatId,
      hasBotToken: Boolean(config.telegram.botToken),
    },
    discord: {
      enabled: config.discord.enabled,
      hasWebhookUrl: Boolean(config.discord.webhookUrl),
      webhookHint: maskDiscordWebhookUrl(config.discord.webhookUrl),
    },
    webhook: {
      enabled: config.webhook.enabled,
      url: config.webhook.url,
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
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === '169.254.170.2' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.startsWith('169.254.') ||
    host.startsWith('[fe80:') ||
    host === '[fd00:ec2::254]'
  ) {
    throw new DueAlertConfigError(
      'Endereço de metadata/link-local bloqueado por segurança.'
    );
  }
  return trimmed;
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
