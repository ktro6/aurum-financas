import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  EyeOff,
  RotateCcw,
  Settings,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { formatBRL, formatDateBR, getTodayISO } from '@shared/formatters';
import type { DueAlertItem, DueAlertsActiveResponse } from '@shared/types';
import { api } from '@/lib/api';
import { Button, Modal, cn } from '@/components/ui/primitives';

const DISMISSED_ALERTS_KEY = 'aurum_dismissed_alerts_v1';

const KIND_LABELS: Record<DueAlertItem['kind'], string> = {
  invoice_closing: 'Fatura fechando',
  invoice_due: 'Fatura',
  fixed_expense: 'Conta fixa',
  obligation: 'Compromisso',
};

function readDismissedForToday(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DISMISSED_ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { date?: string; ids?: unknown };
    if (parsed?.date !== getTodayISO() || !Array.isArray(parsed.ids)) {
      return [];
    }
    return parsed.ids.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

function writeDismissedForToday(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      DISMISSED_ALERTS_KEY,
      JSON.stringify({ date: getTodayISO(), ids })
    );
  } catch {
    // Ignora falhas de storage
  }
}

function formatDueBadgeLabel(item: DueAlertItem): string {
  if (item.isOverdue) {
    return `Atrasado (${Math.abs(item.daysUntil)}d)`;
  }
  if (item.daysUntil === 0) return 'Hoje';
  if (item.daysUntil === 1) return 'Amanhã';
  return `Em ${item.daysUntil}d`;
}

export function DueAlertsBell({ refreshKey = 0 }: { refreshKey?: number }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<DueAlertsActiveResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() =>
    readDismissedForToday()
  );

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<DueAlertsActiveResponse>('/api/alerts/active');
      setData(res);
    } catch {
      // Silencioso para não poluir a barra superior se o usuário estiver desconectando
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts, refreshKey]);

  useEffect(() => {
    if (open) {
      setDismissedIds(readDismissedForToday());
      void loadAlerts();
    }
  }, [open, loadAlerts]);

  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);

  const visibleItems = useMemo(
    () => (data?.items ?? []).filter((item) => !dismissedSet.has(item.id)),
    [data?.items, dismissedSet]
  );

  const hiddenCount = (data?.items.length ?? 0) - visibleItems.length;
  const activeCount = data?.inAppEnabled ? visibleItems.length : 0;
  const hasOverdue = data?.inAppEnabled
    ? visibleItems.some((item) => item.isOverdue)
    : false;

  const dismissItemToday = (id: string) => {
    const next = Array.from(new Set([...dismissedIds, id]));
    setDismissedIds(next);
    writeDismissedForToday(next);
  };

  const restoreDismissed = () => {
    setDismissedIds([]);
    writeDismissedForToday([]);
  };

  const handleNavigateItem = (actionPath: string) => {
    setOpen(false);
    navigate(actionPath);
  };

  return (
    <>
      <Tooltip
        content={
          activeCount > 0
            ? `${activeCount} alerta(s) de vencimento`
            : 'Alertas de vencimento'
        }
        placement="below"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={
            activeCount > 0
              ? `Alertas de vencimento (${activeCount} pendente${activeCount > 1 ? 's' : ''})`
              : 'Alertas de vencimento'
          }
          className={cn(
            'aurum-btn relative w-10 h-10 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center cursor-pointer',
            open
              ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface)]'
          )}
        >
          <Bell className="w-[18px] h-[18px]" />
          {activeCount > 0 && (
            <span
              className={cn(
                'num absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center leading-none ring-2 ring-[var(--bg-shell)]',
                hasOverdue
                  ? 'bg-[var(--accent-danger)] text-white'
                  : 'bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]'
              )}
            >
              {activeCount > 99 ? '99+' : activeCount}
            </span>
          )}
        </button>
      </Tooltip>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Alertas de Vencimento"
        subtitle={
          data
            ? `Janela ativa: próximos ${data.daysAhead} dia(s) · faturas fechando, contas fixas e compromissos.`
            : 'Carregando alertas...'
        }
      >
        <div className="space-y-4">
          {data && !data.inAppEnabled && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
              O indicador interno está desativado nas configurações. Você ainda pode consultar os vencimentos abaixo ou configurar Telegram, Discord e Webhook.
            </div>
          )}

          {loading && !data ? (
            <p className="py-6 text-center text-sm text-[var(--text-muted)]">
              Verificando vencimentos...
            </p>
          ) : visibleItems.length === 0 ? (
            <div className="py-8 flex flex-col items-center justify-center text-center gap-2">
              <CheckCircle2 className="w-7 h-7 text-[var(--accent-emerald)]" />
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Tudo tranquilo por aqui
              </p>
              <p className="text-xs text-[var(--text-muted)] max-w-xs">
                Nenhuma fatura fechando, conta fixa ou compromisso prestes a vencer nos próximos{' '}
                {data?.daysAhead ?? 3} dia(s).
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] max-h-[55vh] overflow-y-auto">
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant={
                          item.isOverdue
                            ? 'error'
                            : item.kind === 'invoice_closing'
                              ? 'info'
                              : item.daysUntil <= 1
                                ? 'warning'
                                : 'neutral'
                        }
                        label={KIND_LABELS[item.kind]}
                      />
                      <span
                        className={cn(
                          'text-[11px] font-semibold num',
                          item.isOverdue
                            ? 'text-[var(--accent-danger)]'
                            : item.daysUntil <= 1
                              ? 'text-[var(--accent-warning)]'
                              : 'text-[var(--text-muted)]'
                        )}
                      >
                        {formatDueBadgeLabel(item)} · {formatDateBR(item.eventDate)}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {item.title}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] truncate">
                      {item.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="num text-sm font-bold text-[var(--text-primary)] whitespace-nowrap">
                      {formatBRL(item.amountCents)}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleNavigateItem(item.actionPath)}
                      >
                        Abrir <ArrowRight className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Dispensar lembrete "${item.title}" hoje`}
                        tooltip="Dispensar por hoje"
                        onClick={() => dismissItemToday(item.id)}
                      >
                        <EyeOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {hiddenCount > 0 ? (
              <Button size="sm" variant="ghost" onClick={restoreDismissed}>
                <RotateCcw className="w-3.5 h-3.5" /> Mostrar {hiddenCount} dispensado(s)
              </Button>
            ) : (
              <span className="text-xs text-[var(--text-muted)] num">
                {visibleItems.length > 0
                  ? `Total: ${formatBRL(visibleItems.reduce((s, i) => s + i.amountCents, 0))}`
                  : ''}
              </span>
            )}

            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setOpen(false);
                navigate('/ferramentas?tab=alertas');
              }}
            >
              <Settings className="w-3.5 h-3.5" /> Configurar alertas
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
