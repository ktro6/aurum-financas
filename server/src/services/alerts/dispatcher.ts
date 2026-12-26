import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import {
  addDaysISO,
  formatBRL,
  formatDateBR,
  getTodayISO,
} from '@shared/formatters.js';
import type {
  DueAlertChannel,
  DueAlertItem,
  DueAlertsDeliveryLogEntry,
} from '@shared/types.js';
import type { AppDatabase } from '../../db/index.js';
import { collectDueAlerts } from './collector.js';
import {
  DueAlertConfigError,
  getDueAlertsState,
  getStoredDueAlertsConfig,
  MAX_DELIVERY_LOG,
  resolveValidatedWebhookAddress,
  saveDueAlertsState,
  validateDiscordWebhookUrl,
  validateGenericWebhookUrl,
  validateTelegramCredentials,
  type StoredDueAlertsConfig,
} from './config.js';

function postJsonPinned(params: {
  url: URL;
  address: string;
  family: 4 | 6;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}): Promise<{ ok: boolean; status: number }> {
  const { url, address, family, headers, body, timeoutMs } = params;
  const transport = url.protocol === 'https:' ? https : http;
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const reqHeaders = {
    ...headers,
    'Content-Length': String(Buffer.byteLength(body, 'utf8')),
  };

  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        servername:
          url.protocol === 'https:'
            ? url.hostname.replace(/^\[|\]$/g, '')
            : undefined,
        port,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: reqHeaders,
        timeout: timeoutMs,
        lookup: (_hostname, _opts, cb) => {
          cb(null, address, family);
        },
      },
      (res) => {
        // Descarta corpo e NÃO segue redirects (evita bypass 302/307/308 para IMDS/rede interna)
        res.resume();
        const status = res.statusCode ?? 0;
        resolve({ ok: status >= 200 && status < 300, status });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Tempo limite excedido ao enviar webhook.'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const OUTBOUND_TIMEOUT_MS = 8_000;

export type FetchLike = typeof fetch;

function formatRelativeDayLabel(item: DueAlertItem): string {
  if (item.isOverdue) {
    const overdueDays = Math.abs(item.daysUntil);
    return `ATRASADO (${overdueDays}d · ${formatDateBR(item.eventDate)})`;
  }
  if (item.daysUntil === 0) return `HOJE (${formatDateBR(item.eventDate)})`;
  if (item.daysUntil === 1) return `AMANHÃ (${formatDateBR(item.eventDate)})`;
  return `em ${item.daysUntil}d (${formatDateBR(item.eventDate)})`;
}

const KIND_LABELS: Record<DueAlertItem['kind'], string> = {
  invoice_closing: 'Fatura fechando',
  invoice_due: 'Fatura',
  fixed_expense: 'Conta fixa',
  obligation: 'Compromisso',
};

export function formatAlertSummaryText(
  items: DueAlertItem[],
  referenceDateISO: string
): string {
  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  const header = `Aurum Finanças — Alertas de Vencimento (${formatDateBR(referenceDateISO)})`;
  const lines = [
    header,
    `${items.length} item(ns) · Total: ${formatBRL(totalCents)}`,
    '',
  ];

  for (const item of items.slice(0, 20)) {
    lines.push(
      `• [${KIND_LABELS[item.kind]}] ${item.title} — ${formatBRL(item.amountCents)} (${formatRelativeDayLabel(item)})`
    );
  }

  if (items.length > 20) {
    lines.push(`… e mais ${items.length - 20} item(ns) no Aurum Finanças.`);
  }

  return lines.join('\n');
}

async function postToChannel(params: {
  channel: DueAlertChannel;
  config: StoredDueAlertsConfig;
  text: string;
  items: DueAlertItem[];
  isTest: boolean;
  referenceDateISO: string;
  fetchImpl: FetchLike;
}): Promise<void> {
  const { channel, config, text, items, isTest, referenceDateISO, fetchImpl } =
    params;

  if (channel === 'telegram') {
    validateTelegramCredentials(
      config.telegram.botToken,
      config.telegram.chatId
    );
    const endpoint = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.telegram.chatId,
        text,
        disable_web_page_preview: true,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Telegram retornou HTTP ${res.status}`);
    }
    return;
  }

  if (channel === 'discord') {
    const url = validateDiscordWebhookUrl(config.discord.webhookUrl);
    const content = text.length > 1900 ? `${text.slice(0, 1890)}\n…` : text;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Aurum Finanças',
        content,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Discord retornou HTTP ${res.status}`);
    }
    return;
  }

  const url = validateGenericWebhookUrl(config.webhook.url);
  const payload = JSON.stringify({
    event: isTest ? 'due_alerts.test' : 'due_alerts.summary',
    app: 'aurum-financas',
    referenceDate: referenceDateISO,
    generatedAt: new Date().toISOString(),
    totalAmountCents: items.reduce((s, i) => s + i.amountCents, 0),
    count: items.length,
    text,
    items,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Aurum-Event': isTest ? 'due_alerts.test' : 'due_alerts.summary',
  };
  if (config.webhook.secret) {
    const signature = crypto
      .createHmac('sha256', config.webhook.secret)
      .update(payload)
      .digest('hex');
    headers['X-Aurum-Signature'] = `sha256=${signature}`;
  }

  if (fetchImpl === fetch) {
    const target = await resolveValidatedWebhookAddress(url);
    const res = await postJsonPinned({
      url: target.url,
      address: target.address,
      family: target.family,
      headers,
      body: payload,
      timeoutMs: OUTBOUND_TIMEOUT_MS,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Webhook retornou redirecionamento bloqueado (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`Webhook retornou HTTP ${res.status}`);
    }
    return;
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`Webhook retornou redirecionamento bloqueado (HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new Error(`Webhook retornou HTTP ${res.status}`);
  }
}

function getEnabledExternalChannels(
  config: StoredDueAlertsConfig
): DueAlertChannel[] {
  const channels: DueAlertChannel[] = [];
  if (
    config.telegram.enabled &&
    config.telegram.botToken &&
    config.telegram.chatId
  ) {
    channels.push('telegram');
  }
  if (config.discord.enabled && config.discord.webhookUrl) {
    channels.push('discord');
  }
  if (config.webhook.enabled && config.webhook.url) {
    channels.push('webhook');
  }
  return channels;
}

function pruneSentKeysByDate(
  sentKeysByDate: Record<string, string[]>,
  referenceDateISO: string
): Record<string, string[]> {
  const cutoff = addDaysISO(referenceDateISO, -7);
  const next: Record<string, string[]> = {};
  for (const [dateKey, keys] of Object.entries(sentKeysByDate)) {
    if (dateKey >= cutoff && Array.isArray(keys)) {
      next[dateKey] = keys;
    }
  }
  return next;
}

export async function dispatchDueAlerts(
  db: AppDatabase,
  options?: {
    force?: boolean;
    referenceDateISO?: string;
    fetchImpl?: FetchLike;
    recordAutoCheck?: boolean;
  }
): Promise<{
  itemCount: number;
  dispatchedCount: number;
  deliveries: DueAlertsDeliveryLogEntry[];
}> {
  const config = getStoredDueAlertsConfig(db);
  const state = getDueAlertsState(db);
  const referenceDateISO = options?.referenceDateISO ?? getTodayISO();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const force = Boolean(options?.force);

  if (options?.recordAutoCheck) {
    state.lastAutoCheckAt = new Date().toISOString();
  }

  const items = collectDueAlerts(db, { referenceDateISO, config });
  const channels = getEnabledExternalChannels(config);

  if (!config.enabled || channels.length === 0) {
    if (options?.recordAutoCheck) {
      saveDueAlertsState(db, state);
    }
    return { itemCount: items.length, dispatchedCount: 0, deliveries: [] };
  }

  const sentToday = new Set(state.sentKeysByDate[referenceDateISO] ?? []);
  const pendingItems = force
    ? items
    : items.filter((item) => !sentToday.has(item.id));

  if (pendingItems.length === 0) {
    if (options?.recordAutoCheck) {
      saveDueAlertsState(db, state);
    }
    return { itemCount: items.length, dispatchedCount: 0, deliveries: [] };
  }

  const text = formatAlertSummaryText(pendingItems, referenceDateISO);
  const deliveries: DueAlertsDeliveryLogEntry[] = [];
  let anySucceeded = false;

  for (const channel of channels) {
    const sentAt = new Date().toISOString();
    try {
      await postToChannel({
        channel,
        config,
        text,
        items: pendingItems,
        isTest: false,
        referenceDateISO,
        fetchImpl,
      });
      anySucceeded = true;
      deliveries.push({
        id: crypto.randomUUID(),
        channel,
        status: 'sent',
        itemCount: pendingItems.length,
        isTest: false,
        error: null,
        sentAt,
      });
    } catch (err) {
      deliveries.push({
        id: crypto.randomUUID(),
        channel,
        status: 'failed',
        itemCount: pendingItems.length,
        isTest: false,
        error: err instanceof Error ? err.message : 'Falha ao enviar alerta',
        sentAt,
      });
    }
  }

  if (anySucceeded) {
    for (const item of pendingItems) {
      sentToday.add(item.id);
    }
    state.sentKeysByDate = pruneSentKeysByDate(
      {
        ...state.sentKeysByDate,
        [referenceDateISO]: Array.from(sentToday),
      },
      referenceDateISO
    );
  }

  state.recentDeliveries = [...deliveries, ...state.recentDeliveries].slice(
    0,
    MAX_DELIVERY_LOG
  );
  saveDueAlertsState(db, state);

  return {
    itemCount: items.length,
    dispatchedCount: anySucceeded ? pendingItems.length : 0,
    deliveries,
  };
}

export async function sendTestDueAlert(
  db: AppDatabase,
  channel: DueAlertChannel,
  options?: {
    referenceDateISO?: string;
    fetchImpl?: FetchLike;
  }
): Promise<DueAlertsDeliveryLogEntry> {
  const config = getStoredDueAlertsConfig(db);
  const state = getDueAlertsState(db);
  const referenceDateISO = options?.referenceDateISO ?? getTodayISO();
  const fetchImpl = options?.fetchImpl ?? fetch;

  const text = [
    `Aurum Finanças — Teste de Notificação (${formatDateBR(referenceDateISO)})`,
    'Se você recebeu esta mensagem, o canal está configurado corretamente para enviar alertas proativos de faturas fechando, contas fixas e compromissos.',
  ].join('\n');

  const sentAt = new Date().toISOString();
  let entry: DueAlertsDeliveryLogEntry;
  try {
    await postToChannel({
      channel,
      config,
      text,
      items: [],
      isTest: true,
      referenceDateISO,
      fetchImpl,
    });
    entry = {
      id: crypto.randomUUID(),
      channel,
      status: 'sent',
      itemCount: 0,
      isTest: true,
      error: null,
      sentAt,
    };
  } catch (err) {
    if (err instanceof DueAlertConfigError) {
      throw err;
    }
    entry = {
      id: crypto.randomUUID(),
      channel,
      status: 'failed',
      itemCount: 0,
      isTest: true,
      error: err instanceof Error ? err.message : 'Falha ao enviar teste',
      sentAt,
    };
  }

  state.recentDeliveries = [entry, ...state.recentDeliveries].slice(
    0,
    MAX_DELIVERY_LOG
  );
  saveDueAlertsState(db, state);
  return entry;
}

export async function maybeRunScheduledDueAlerts(
  db: AppDatabase,
  fetchImpl: FetchLike = fetch
): Promise<void> {
  const config = getStoredDueAlertsConfig(db);
  if (!config.enabled || getEnabledExternalChannels(config).length === 0) {
    return;
  }
  const state = getDueAlertsState(db);
  if (state.lastAutoCheckAt) {
    const elapsedMs = Date.now() - Date.parse(state.lastAutoCheckAt);
    if (
      Number.isFinite(elapsedMs) &&
      elapsedMs < config.checkIntervalMinutes * 60_000
    ) {
      return;
    }
  }
  await dispatchDueAlerts(db, {
    force: false,
    recordAutoCheck: true,
    fetchImpl,
  });
}
