import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import {
  formatDayMonthBR,
  getCardCurrentCycles,
  getInvoiceDates,
} from '@shared/card-cycle.js';
import {
  addDaysISO,
  addMonthsYM,
  diffDaysISO,
  formatBRL,
  formatDateBR,
  formatMonthShortBR,
  getTodayISO,
} from '@shared/formatters.js';
import type {
  DueAlertChannel,
  DueAlertItem,
  DueAlertsActiveResponse,
  DueAlertsConfigView,
  DueAlertsDeliveryLogEntry,
} from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  appSettings,
  categories,
  creditCards,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  recurringRules,
  recurringSkips,
  transactions,
} from '../db/schema.js';
import { getRuleOccurrencesForMonth } from './recurring.service.js';

export const DUE_ALERTS_CONFIG_KEY = 'due_alerts_config';
export const DUE_ALERTS_STATE_KEY = 'due_alerts_state';

const MAX_ALERT_ITEMS = 100;
const MAX_DELIVERY_LOG = 20;
const OUTBOUND_TIMEOUT_MS = 8_000;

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

interface StoredDueAlertsState {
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

const DEFAULT_DUE_ALERTS_STATE: StoredDueAlertsState = {
  lastAutoCheckAt: null,
  sentKeysByDate: {},
  recentDeliveries: [],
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

function getDueAlertsState(db: AppDatabase): StoredDueAlertsState {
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

function saveDueAlertsState(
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

/**
 * Coleta proativamente todos os vencimentos e fechamentos na janela configurada:
 * 1. Faturas fechando (cartões com saldo parcial na fatura aberta)
 * 2. Faturas vencendo ou em atraso
 * 3. Contas fixas (despesas pendentes + recorrências ativas ainda não materializadas)
 * 4. Compromissos / obrigações em aberto
 */
export function collectDueAlerts(
  db: AppDatabase,
  options?: {
    referenceDateISO?: string;
    config?: StoredDueAlertsConfig;
  }
): DueAlertItem[] {
  const config = options?.config ?? getStoredDueAlertsConfig(db);
  if (!config.enabled) return [];

  const todayISO = options?.referenceDateISO ?? getTodayISO();
  const endISO = addDaysISO(todayISO, config.daysAhead);
  const items: DueAlertItem[] = [];

  const activeCards = db
    .select()
    .from(creditCards)
    .where(eq(creditCards.archived, false))
    .all();
  const allAccounts = db.select().from(accounts).all();
  const accountNameMap = new Map(allAccounts.map((a) => [a.id, a.name]));
  const allCategories = db.select().from(categories).all();
  const categoryNameMap = new Map(allCategories.map((c) => [c.id, c.name]));
  const allTx = db.select().from(transactions).all();

  // Índice rápido de faturas por cartão/mês
  const invoiceTotals = new Map<
    string,
    { expensesCents: number; refundsCents: number; paidCents: number }
  >();
  const monthsByCard = new Map<string, Set<string>>();

  for (const tx of allTx) {
    if (!tx.creditCardId || !tx.billingMonth) continue;
    let months = monthsByCard.get(tx.creditCardId);
    if (!months) {
      months = new Set<string>();
      monthsByCard.set(tx.creditCardId, months);
    }
    months.add(tx.billingMonth);

    const key = `${tx.creditCardId}::${tx.billingMonth}`;
    let acc = invoiceTotals.get(key);
    if (!acc) {
      acc = { expensesCents: 0, refundsCents: 0, paidCents: 0 };
      invoiceTotals.set(key, acc);
    }
    if (tx.type === 'expense') acc.expensesCents += tx.amountCents;
    else if (tx.type === 'income') acc.refundsCents += tx.amountCents;
    else if (tx.type === 'card_payment' && tx.status !== 'pending') {
      acc.paidCents += tx.amountCents;
    }
  }

  const getInvoiceOpen = (cardId: string, bm: string): number => {
    const acc = invoiceTotals.get(`${cardId}::${bm}`);
    if (!acc) return 0;
    const total = Math.max(0, acc.expensesCents - acc.refundsCents);
    return Math.max(0, total - acc.paidCents);
  };

  for (const card of activeCards) {
    const cycles = getCardCurrentCycles(card.closingDay, card.dueDay, todayISO);

    // 1. Fatura aberta prestes a fechar
    if (config.includeInvoiceClosing) {
      const openCents = getInvoiceOpen(card.id, cycles.openBillingMonth);
      if (
        openCents > 0 &&
        cycles.openClosingDate >= todayISO &&
        cycles.openClosingDate <= endISO
      ) {
        items.push({
          id: `invoice_closing:${card.id}:${cycles.openBillingMonth}`,
          kind: 'invoice_closing',
          title: `Fatura fechando · ${card.name}`,
          subtitle: `Fecha em ${formatDayMonthBR(cycles.openClosingDate)} · Ref. ${formatMonthShortBR(cycles.openBillingMonth)}`,
          eventDate: cycles.openClosingDate,
          daysUntil: diffDaysISO(todayISO, cycles.openClosingDate),
          isOverdue: false,
          amountCents: openCents,
          actionPath: `/carteira?tab=faturas&cardId=${card.id}&month=${cycles.openBillingMonth}`,
        });
      }
    }

    // 2. Faturas vencendo ou atrasadas
    if (config.includeInvoiceDue) {
      const candidateMonths = new Set<string>([
        cycles.closedBillingMonth,
        cycles.openBillingMonth,
      ]);
      const cardMonths = monthsByCard.get(card.id);
      if (cardMonths) {
        for (const bm of cardMonths) {
          if (bm <= cycles.openBillingMonth) {
            candidateMonths.add(bm);
          }
        }
      }

      for (const bm of candidateMonths) {
        const openCents = getInvoiceOpen(card.id, bm);
        if (openCents <= 0) continue;
        const { dueDate } = getInvoiceDates(bm, card.closingDay, card.dueDay);
        const isOverdue = dueDate < todayISO;
        if (!isOverdue && dueDate > endISO) continue;

        items.push({
          id: `invoice_due:${card.id}:${bm}`,
          kind: 'invoice_due',
          title: `Fatura ${card.name}`,
          subtitle: `Ref. ${formatMonthShortBR(bm)} · Venc. ${formatDayMonthBR(dueDate)}`,
          eventDate: dueDate,
          daysUntil: diffDaysISO(todayISO, dueDate),
          isOverdue,
          amountCents: openCents,
          actionPath: `/carteira?tab=faturas&cardId=${card.id}&month=${bm}`,
        });
      }
    }
  }

  // 3. Contas fixas: despesas pendentes de conta + recorrências ativas não materializadas
  if (config.includeFixedExpenses) {
    const overdueCutoff = addDaysISO(todayISO, -30);
    const materializedKeys = new Set<string>();

    for (const tx of allTx) {
      if (tx.recurringRuleId && tx.recurrencePeriod) {
        materializedKeys.add(`${tx.recurringRuleId}::${tx.recurrencePeriod}`);
      }
      if (tx.type !== 'expense' || tx.status !== 'pending' || tx.creditCardId) {
        continue;
      }
      if (tx.date < overdueCutoff || tx.date > endISO) continue;
      const isOverdue = tx.date < todayISO;
      const accName = tx.accountId ? accountNameMap.get(tx.accountId) : null;
      const catName = tx.categoryId ? categoryNameMap.get(tx.categoryId) : null;
      items.push({
        id: `fixed_expense:${tx.id}`,
        kind: 'fixed_expense',
        title: tx.description,
        subtitle: [accName || catName || 'Conta fixa', tx.recurringRuleId ? 'Recorrente' : 'Pendente']
          .filter(Boolean)
          .join(' · '),
        eventDate: tx.date,
        daysUntil: diffDaysISO(todayISO, tx.date),
        isOverdue,
        amountCents: tx.amountCents,
        actionPath: '/lancamentos?tab=lancamentos&type=expense',
      });
    }

    // Recorrências ativas de conta que vencem na janela e ainda não foram materializadas
    const activeRules = db
      .select()
      .from(recurringRules)
      .where(
        and(eq(recurringRules.active, true), eq(recurringRules.type, 'expense'))
      )
      .all()
      .filter((r) => !r.creditCardId);

    if (activeRules.length > 0) {
      const skippedKeys = new Set(
        db
          .select({
            recurringRuleId: recurringSkips.recurringRuleId,
            recurrencePeriod: recurringSkips.recurrencePeriod,
          })
          .from(recurringSkips)
          .all()
          .map((s) => `${s.recurringRuleId}::${s.recurrencePeriod}`)
      );

      const candidateMonths = new Set<string>([
        todayISO.slice(0, 7),
        endISO.slice(0, 7),
      ]);
      // Se janela cruzar mês (ex.: 30 dias), inclui o mês intermediário
      const midYM = addMonthsYM(todayISO.slice(0, 7), 1);
      if (midYM <= endISO.slice(0, 7)) {
        candidateMonths.add(midYM);
      }

      for (const rule of activeRules) {
        for (const ym of candidateMonths) {
          const occs = getRuleOccurrencesForMonth(rule, ym, null);
          for (const occ of occs) {
            if (occ.date < todayISO || occ.date > endISO) continue;
            const key = `${rule.id}::${occ.period}`;
            if (materializedKeys.has(key) || skippedKeys.has(key)) continue;
            const accName = rule.accountId
              ? accountNameMap.get(rule.accountId)
              : null;
            const catName = rule.categoryId
              ? categoryNameMap.get(rule.categoryId)
              : null;
            items.push({
              id: `recurring_due:${rule.id}:${occ.period}`,
              kind: 'fixed_expense',
              title: rule.description,
              subtitle: `${accName || catName || 'Conta fixa'} · Recorrência prevista`,
              eventDate: occ.date,
              daysUntil: diffDaysISO(todayISO, occ.date),
              isOverdue: false,
              amountCents: rule.amountCents,
              actionPath: '/lancamentos?tab=recorrencias',
            });
          }
        }
      }
    }
  }

  // 4. Compromissos / obrigações em aberto
  if (config.includeObligations) {
    const allObligations = db.select().from(obligations).all();
    if (allObligations.length > 0) {
      const allInstallments = db.select().from(obligationInstallments).all();
      const activeAllocations = db
        .select({
          obligationId: obligationPayments.obligationId,
          installmentNumber: obligationAllocations.installmentNumber,
          amountCents: obligationAllocations.amountCents,
        })
        .from(obligationAllocations)
        .innerJoin(
          obligationPayments,
          eq(obligationPayments.id, obligationAllocations.paymentId)
        )
        .where(isNull(obligationPayments.reversedAt))
        .all();

      const paidByInstallment = new Map<string, number>();
      for (const alloc of activeAllocations) {
        const key = `${alloc.obligationId}::${alloc.installmentNumber}`;
        paidByInstallment.set(
          key,
          (paidByInstallment.get(key) ?? 0) + alloc.amountCents
        );
      }

      const countByObligation = new Map<string, number>();
      for (const inst of allInstallments) {
        countByObligation.set(
          inst.obligationId,
          (countByObligation.get(inst.obligationId) ?? 0) + 1
        );
      }

      const obligationById = new Map(allObligations.map((o) => [o.id, o]));

      for (const inst of allInstallments) {
        if (inst.historicalPaid) continue;
        const paid =
          paidByInstallment.get(`${inst.obligationId}::${inst.number}`) ?? 0;
        const openCents = Math.max(0, inst.amountCents - paid);
        if (openCents <= 0) continue;

        const isOverdue = inst.dueDate < todayISO;
        if (!isOverdue && inst.dueDate > endISO) continue;

        const ob = obligationById.get(inst.obligationId);
        if (!ob) continue;
        const totalCount = countByObligation.get(inst.obligationId) ?? 1;

        items.push({
          id: `obligation:${ob.id}:${inst.number}`,
          kind: 'obligation',
          title:
            totalCount > 1
              ? `${ob.description} (${inst.number}/${totalCount})`
              : ob.description,
          subtitle: `${ob.creditor} · ${ob.source}`,
          eventDate: inst.dueDate,
          daysUntil: diffDaysISO(todayISO, inst.dueDate),
          isOverdue,
          amountCents: openCents,
          actionPath: '/carteira?tab=compromissos',
        });
      }
    }
  }

  return items
    .sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      if (a.eventDate !== b.eventDate)
        return a.eventDate < b.eventDate ? -1 : 1;
      return b.amountCents - a.amountCents;
    })
    .slice(0, MAX_ALERT_ITEMS);
}

export function buildActiveDueAlertsResponse(
  db: AppDatabase,
  referenceDateISO = getTodayISO()
): DueAlertsActiveResponse {
  const config = getStoredDueAlertsConfig(db);
  const state = getDueAlertsState(db);
  const items = collectDueAlerts(db, { referenceDateISO, config });

  const counts = {
    total: items.length,
    overdue: items.filter((i) => i.isOverdue).length,
    invoiceClosing: items.filter((i) => i.kind === 'invoice_closing').length,
    invoiceDue: items.filter((i) => i.kind === 'invoice_due').length,
    fixedExpense: items.filter((i) => i.kind === 'fixed_expense').length,
    obligation: items.filter((i) => i.kind === 'obligation').length,
  };

  return {
    generatedAt: new Date().toISOString(),
    daysAhead: config.daysAhead,
    inAppEnabled: config.enabled && config.inAppEnabled,
    items,
    counts,
    lastAutoCheckAt: state.lastAutoCheckAt,
    recentDeliveries: state.recentDeliveries,
  };
}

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

export type FetchLike = typeof fetch;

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

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: payload,
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Webhook retornou HTTP ${res.status}`);
  }
}

function getEnabledExternalChannels(
  config: StoredDueAlertsConfig
): DueAlertChannel[] {
  const channels: DueAlertChannel[] = [];
  if (config.telegram.enabled && config.telegram.botToken && config.telegram.chatId) {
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
