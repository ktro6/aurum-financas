import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Switch } from '@astryxdesign/core/Switch';
import { formatBRL, formatDateBR } from '@shared/formatters';
import type {
  DueAlertChannel,
  DueAlertItem,
  DueAlertsActiveResponse,
  DueAlertsConfigView,
} from '@shared/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Input, Label, Select } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

const KIND_LABELS: Record<DueAlertItem['kind'], string> = {
  invoice_closing: 'Fatura fechando',
  invoice_due: 'Fatura',
  fixed_expense: 'Conta fixa',
  obligation: 'Compromisso',
};

const CHANNEL_LABELS: Record<DueAlertChannel, string> = {
  telegram: 'Telegram',
  discord: 'Discord',
  webhook: 'Webhook',
};

export function DueAlertsSettingsPanel({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'admin';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [testingChannel, setTestingChannel] = useState<DueAlertChannel | null>(
    null
  );

  const [configView, setConfigView] = useState<DueAlertsConfigView | null>(null);
  const [activeAlerts, setActiveAlerts] =
    useState<DueAlertsActiveResponse | null>(null);

  // Campos editáveis
  const [enabled, setEnabled] = useState(true);
  const [daysAhead, setDaysAhead] = useState(3);
  const [checkIntervalMinutes, setCheckIntervalMinutes] = useState(60);
  const [inAppEnabled, setInAppEnabled] = useState(true);
  const [includeInvoiceClosing, setIncludeInvoiceClosing] = useState(true);
  const [includeInvoiceDue, setIncludeInvoiceDue] = useState(true);
  const [includeFixedExpenses, setIncludeFixedExpenses] = useState(true);
  const [includeObligations, setIncludeObligations] = useState(true);

  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [telegramChatId, setTelegramChatId] = useState('');
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [clearTelegramToken, setClearTelegramToken] = useState(false);

  const [discordEnabled, setDiscordEnabled] = useState(false);
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState('');
  const [clearDiscordUrl, setClearDiscordUrl] = useState(false);

  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [clearWebhookSecret, setClearWebhookSecret] = useState(false);

  const hydrateForm = (cfg: DueAlertsConfigView) => {
    setConfigView(cfg);
    setEnabled(cfg.enabled);
    setDaysAhead(cfg.daysAhead);
    setCheckIntervalMinutes(cfg.checkIntervalMinutes);
    setInAppEnabled(cfg.inAppEnabled);
    setIncludeInvoiceClosing(cfg.includeInvoiceClosing);
    setIncludeInvoiceDue(cfg.includeInvoiceDue);
    setIncludeFixedExpenses(cfg.includeFixedExpenses);
    setIncludeObligations(cfg.includeObligations);

    setTelegramEnabled(cfg.telegram.enabled);
    setTelegramChatId(cfg.telegram.chatId);
    setTelegramBotToken('');
    setClearTelegramToken(false);

    setDiscordEnabled(cfg.discord.enabled);
    setDiscordWebhookUrl('');
    setClearDiscordUrl(false);

    setWebhookEnabled(cfg.webhook.enabled);
    setWebhookUrl(cfg.webhook.url);
    setWebhookSecret('');
    setClearWebhookSecret(false);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, activeRes] = await Promise.all([
        api.get<{ config: DueAlertsConfigView }>('/api/alerts/config'),
        api.get<DueAlertsActiveResponse>('/api/alerts/active'),
      ]);
      hydrateForm(cfgRes.config);
      setActiveAlerts(activeRes);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar configurações de alertas.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      const res = await api.put<{ config: DueAlertsConfigView }>(
        '/api/alerts/config',
        {
          enabled,
          daysAhead: Number(daysAhead),
          checkIntervalMinutes: Number(checkIntervalMinutes),
          inAppEnabled,
          includeInvoiceClosing,
          includeInvoiceDue,
          includeFixedExpenses,
          includeObligations,
          telegram: {
            enabled: telegramEnabled,
            chatId: telegramChatId,
            ...(telegramBotToken.trim()
              ? { botToken: telegramBotToken.trim() }
              : {}),
            ...(clearTelegramToken ? { clearBotToken: true } : {}),
          },
          discord: {
            enabled: discordEnabled,
            ...(discordWebhookUrl.trim()
              ? { webhookUrl: discordWebhookUrl.trim() }
              : {}),
            ...(clearDiscordUrl ? { clearWebhookUrl: true } : {}),
          },
          webhook: {
            enabled: webhookEnabled,
            url: webhookUrl.trim(),
            ...(webhookSecret.trim() ? { secret: webhookSecret.trim() } : {}),
            ...(clearWebhookSecret ? { clearSecret: true } : {}),
          },
        }
      );
      hydrateForm(res.config);
      const activeRes = await api.get<DueAlertsActiveResponse>(
        '/api/alerts/active'
      );
      setActiveAlerts(activeRes);
      notify('Configurações de alertas salvas com sucesso.');
      onSaved?.();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar os alertas.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestChannel = async (channel: DueAlertChannel) => {
    setTestingChannel(channel);
    try {
      await api.post('/api/alerts/test', { channel });
      notify(`Notificação de teste enviada para ${CHANNEL_LABELS[channel]}.`);
      const activeRes = await api.get<DueAlertsActiveResponse>(
        '/api/alerts/active'
      );
      setActiveAlerts(activeRes);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : `Falha ao testar ${CHANNEL_LABELS[channel]}.`,
        'error'
      );
    } finally {
      setTestingChannel(null);
    }
  };

  const handleDispatchNow = async () => {
    setDispatching(true);
    try {
      const res = await api.post<{
        ok: boolean;
        itemCount: number;
        dispatchedCount: number;
      }>('/api/alerts/dispatch', { force: true });
      if (res.dispatchedCount > 0) {
        notify(
          `Resumo com ${res.dispatchedCount} alerta(s) enviado para os canais ativos.`
        );
      } else if (res.itemCount === 0) {
        notify('Nenhum vencimento na janela atual para enviar.');
      } else {
        notify(
          'Ative e salve pelo menos um canal externo (Telegram, Discord ou Webhook) para disparar.',
          'error'
        );
      }
      const activeRes = await api.get<DueAlertsActiveResponse>(
        '/api/alerts/active'
      );
      setActiveAlerts(activeRes);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao disparar resumo.',
        'error'
      );
    } finally {
      setDispatching(false);
    }
  };

  const hasAnyExternalChannelSaved = Boolean(
    configView &&
      (configView.telegram.enabled ||
        configView.discord.enabled ||
        configView.webhook.enabled)
  );

  if (loading && !configView) {
    return (
      <Card>
        <p className="text-sm text-[var(--text-muted)]">
          Carregando configurações de alertas...
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {!isAdmin && (
        <Banner
          status="info"
          icon={<ShieldCheck className="w-5 h-5" />}
          title="Configuração gerenciada pelo administrador"
          description="Apenas administradores podem alterar canais externos (Telegram, Discord e Webhook). Você pode acompanhar abaixo os alertas ativos."
        />
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Regras gerais e tipos monitorados */}
        <Card data-tour="settings-alerts-rules" className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Bell className="w-5 h-5 text-[var(--accent-gold)]" />
                Alertas de Vencimento Proativos
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Receba avisos antecipados no aplicativo ou via Telegram, Discord e Webhook quando faturas estiverem fechando ou contas fixas e compromissos estiverem próximos do vencimento.
              </p>
            </div>
            <Badge
              variant={enabled ? 'success' : 'neutral'}
              label={enabled ? 'Ativo' : 'Pausado'}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Switch
              label="Ativar monitoramento proativo de vencimentos"
              description="Calcula faturas fechando, contas fixas e compromissos dentro da janela configurada."
              value={enabled}
              isDisabled={!isAdmin}
              onChange={setEnabled}
            />
            <Switch
              label="Lembrete interno na barra superior"
              description="Exibe contador no ícone de sino no topo do aplicativo."
              value={inAppEnabled}
              isDisabled={!isAdmin || !enabled}
              onChange={setInAppEnabled}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
            <div>
              <Label htmlFor="alerts-days-ahead">
                Antecedência do alerta (dias)
              </Label>
              <Input
                id="alerts-days-ahead"
                type="number"
                min={1}
                max={30}
                value={daysAhead}
                disabled={!isAdmin || !enabled}
                onChange={(e) => setDaysAhead(Number(e.target.value))}
                required
              />
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Itens vencidos também são incluídos automaticamente até serem quitados.
              </p>
            </div>
            <div>
              <Label htmlFor="alerts-interval">
                Frequência da checagem automática
              </Label>
              <Select
                id="alerts-interval"
                value={checkIntervalMinutes}
                disabled={!isAdmin || !enabled}
                onChange={(e) => setCheckIntervalMinutes(Number(e.target.value))}
              >
                <option value={15}>A cada 15 minutos</option>
                <option value={30}>A cada 30 minutos</option>
                <option value={60}>A cada 1 hora</option>
                <option value={180}>A cada 3 horas</option>
                <option value={360}>A cada 6 horas</option>
                <option value={720}>A cada 12 horas</option>
                <option value={1440}>Uma vez por dia</option>
              </Select>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Cada item é enviado no máximo uma vez por dia para evitar spam.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <Switch
              label="Faturas fechando"
              description="Avisa antes do dia de fechamento da fatura aberta."
              value={includeInvoiceClosing}
              isDisabled={!isAdmin || !enabled}
              onChange={setIncludeInvoiceClosing}
            />
            <Switch
              label="Faturas vencendo ou atrasadas"
              description="Avisa sobre faturas com saldo em aberto próximas do vencimento."
              value={includeInvoiceDue}
              isDisabled={!isAdmin || !enabled}
              onChange={setIncludeInvoiceDue}
            />
            <Switch
              label="Contas fixas e despesas pendentes"
              description="Monitora despesas pendentes e recorrências ativas de conta."
              value={includeFixedExpenses}
              isDisabled={!isAdmin || !enabled}
              onChange={setIncludeFixedExpenses}
            />
            <Switch
              label="Compromissos e dívidas"
              description="Monitora parcelas em aberto registradas na aba Dívidas."
              value={includeObligations}
              isDisabled={!isAdmin || !enabled}
              onChange={setIncludeObligations}
            />
          </div>
        </Card>

        {/* Canais externos opcionais */}
        <Card data-tour="settings-alerts-channels" className="space-y-5">
          <div>
            <h3 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Webhook className="w-4 h-4 text-[var(--accent-gold)]" />
              Canais Externos Opcionais
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Credenciais ficam armazenadas apenas no SQLite local e são automaticamente excluídas dos backups JSON.
            </p>
          </div>

          {/* Telegram */}
          <div className="rounded-lg border border-[var(--border-subtle)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Switch
                label="Telegram Bot"
                description="Envia resumo direto via Bot API oficial (api.telegram.org)."
                value={telegramEnabled}
                isDisabled={!isAdmin || !enabled}
                onChange={setTelegramEnabled}
              />
              {configView?.telegram.hasBotToken && (
                <Badge variant="success" label="Token salvo" />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="alerts-tg-token">Bot Token</Label>
                <Input
                  id="alerts-tg-token"
                  type="password"
                  value={telegramBotToken}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => {
                    setTelegramBotToken(e.target.value);
                    setClearTelegramToken(false);
                  }}
                  placeholder={
                    configView?.telegram.hasBotToken
                      ? '•••••••• (deixe em branco para manter)'
                      : '123456789:AAH...'
                  }
                  autoComplete="off"
                />
              </div>
              <div>
                <Label htmlFor="alerts-tg-chat">Chat ID</Label>
                <Input
                  id="alerts-tg-chat"
                  value={telegramChatId}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="Ex: 123456789 ou @meucanal"
                />
              </div>
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  isLoading={testingChannel === 'telegram'}
                  disabled={!configView?.telegram.hasBotToken || !configView?.telegram.chatId}
                  onClick={() => void handleTestChannel('telegram')}
                >
                  <Send className="w-3.5 h-3.5" /> Testar Telegram
                </Button>
                {configView?.telegram.hasBotToken && !clearTelegramToken && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setClearTelegramToken(true);
                      setTelegramEnabled(false);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remover token ao salvar
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Discord */}
          <div className="rounded-lg border border-[var(--border-subtle)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Switch
                label="Discord Webhook"
                description="Publica alertas em um canal privado do seu servidor Discord."
                value={discordEnabled}
                isDisabled={!isAdmin || !enabled}
                onChange={setDiscordEnabled}
              />
              {configView?.discord.hasWebhookUrl && (
                <Badge
                  variant="success"
                  label={configView.discord.webhookHint || 'Webhook salvo'}
                />
              )}
            </div>

            <div>
              <Label htmlFor="alerts-discord-url">Webhook URL do Discord</Label>
              <Input
                id="alerts-discord-url"
                type="password"
                value={discordWebhookUrl}
                disabled={!isAdmin || !enabled}
                onChange={(e) => {
                  setDiscordWebhookUrl(e.target.value);
                  setClearDiscordUrl(false);
                }}
                placeholder={
                  configView?.discord.hasWebhookUrl
                    ? '•••••••• (deixe em branco para manter)'
                    : 'https://discord.com/api/webhooks/...'
                }
                autoComplete="off"
              />
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  isLoading={testingChannel === 'discord'}
                  disabled={!configView?.discord.hasWebhookUrl}
                  onClick={() => void handleTestChannel('discord')}
                >
                  <Send className="w-3.5 h-3.5" /> Testar Discord
                </Button>
                {configView?.discord.hasWebhookUrl && !clearDiscordUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setClearDiscordUrl(true);
                      setDiscordEnabled(false);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remover webhook ao salvar
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Webhook genérico */}
          <div className="rounded-lg border border-[var(--border-subtle)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Switch
                label="Webhook Genérico (JSON + HMAC)"
                description="Compatível com ntfy, Home Assistant, n8n, Make ou servidor próprio."
                value={webhookEnabled}
                isDisabled={!isAdmin || !enabled}
                onChange={setWebhookEnabled}
              />
              {configView?.webhook.hasSecret && (
                <Badge variant="info" label="Assinatura HMAC ativa" />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="alerts-webhook-url">URL de destino</Label>
                <Input
                  id="alerts-webhook-url"
                  type="url"
                  value={webhookUrl}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://meu-servidor.local/webhook/aurum"
                />
              </div>
              <div>
                <Label htmlFor="alerts-webhook-secret">
                  Segredo HMAC (opcional)
                </Label>
                <Input
                  id="alerts-webhook-secret"
                  type="password"
                  value={webhookSecret}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => {
                    setWebhookSecret(e.target.value);
                    setClearWebhookSecret(false);
                  }}
                  placeholder={
                    configView?.webhook.hasSecret
                      ? '•••••••• (deixe em branco para manter)'
                      : 'Envia cabeçalho X-Aurum-Signature'
                  }
                  autoComplete="off"
                />
              </div>
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  isLoading={testingChannel === 'webhook'}
                  disabled={!configView?.webhook.url}
                  onClick={() => void handleTestChannel('webhook')}
                >
                  <Send className="w-3.5 h-3.5" /> Testar Webhook
                </Button>
                {configView?.webhook.hasSecret && !clearWebhookSecret && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setClearWebhookSecret(true)}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remover segredo ao salvar
                  </Button>
                )}
              </div>
            )}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
              <Button
                type="button"
                variant="outline"
                isLoading={dispatching}
                disabled={!hasAnyExternalChannelSaved}
                onClick={() => void handleDispatchNow()}
              >
                <Send className="w-4 h-4" /> Enviar resumo agora
              </Button>
              <Button type="submit" isLoading={saving}>
                Salvar configurações de alertas
              </Button>
            </div>
          )}
        </Card>
      </form>

      {/* Prévia ao vivo dos alertas detectados */}
      <Card data-tour="settings-alerts-preview" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Prévia da Janela Atual ({activeAlerts?.daysAhead ?? daysAhead} dias)
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Itens detectados agora que entrarão no lembrete interno e nos disparos externos.
            </p>
          </div>
          <Badge
            variant={
              (activeAlerts?.counts.overdue ?? 0) > 0
                ? 'error'
                : (activeAlerts?.counts.total ?? 0) > 0
                  ? 'warning'
                  : 'success'
            }
            label={`${activeAlerts?.counts.total ?? 0} alerta(s)`}
          />
        </div>

        {!activeAlerts || activeAlerts.items.length === 0 ? (
          <div className="py-5 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <CheckCircle2 className="w-4 h-4 text-[var(--accent-emerald)] shrink-0" />
            <span>Nenhum alerta ativo na janela configurada.</span>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {activeAlerts.items.map((item) => (
              <div
                key={item.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant={
                        item.isOverdue
                          ? 'error'
                          : item.kind === 'invoice_closing'
                            ? 'info'
                            : 'warning'
                      }
                      label={KIND_LABELS[item.kind]}
                    />
                    <span className="font-semibold text-[var(--text-primary)] truncate">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-[var(--text-muted)] mt-0.5 num truncate">
                    {formatDateBR(item.eventDate)} · {item.subtitle}
                  </p>
                </div>
                <span className="num font-bold text-[var(--text-primary)] whitespace-nowrap shrink-0">
                  {formatBRL(item.amountCents)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Histórico recente de entregas */}
      {activeAlerts && activeAlerts.recentDeliveries.length > 0 && (
        <Card className="space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            Últimos Envios Externos
          </h3>
          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {activeAlerts.recentDeliveries.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Badge
                    variant={entry.status === 'sent' ? 'success' : 'error'}
                    label={entry.status === 'sent' ? 'Enviado' : 'Falhou'}
                  />
                  <span className="font-semibold text-[var(--text-primary)]">
                    {CHANNEL_LABELS[entry.channel]}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {entry.isTest
                      ? 'Teste manual'
                      : `${entry.itemCount} item(ns)`}
                  </span>
                  {entry.error && (
                    <span className="text-[var(--accent-danger)] truncate">
                      · {entry.error}
                    </span>
                  )}
                </div>
                <span className="num text-[var(--text-muted)]">
                  {new Date(entry.sentAt).toLocaleString('pt-BR')}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
