import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Server,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Switch } from '@astryxdesign/core/Switch';
import type {
  AutoBackupStatusResponse,
  SystemVersionInfo,
} from '@shared/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Label, Select } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupSource(
  source: AutoBackupStatusResponse['lastBackupSource']
): string {
  switch (source) {
    case 'auto':
      return 'Snapshot automático (.db)';
    case 'manual_db':
      return 'Download manual (.db)';
    case 'manual_json':
      return 'Download manual (.json)';
    default:
      return '—';
  }
}

function formatDaysAgo(days: number): string {
  if (days === 0) return 'hoje';
  if (days === 1) return 'há 1 dia';
  return `há ${days} dias`;
}

export function AutoBackupPanel() {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'admin';

  const [status, setStatus] = useState<AutoBackupStatusResponse | null>(null);
  const [versionInfo, setVersionInfo] = useState<SystemVersionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningNow, setRunningNow] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [intervalHours, setIntervalHours] = useState(24);
  const [retentionCount, setRetentionCount] = useState(7);
  const [staleWarningDays, setStaleWarningDays] = useState(7);

  const hydrate = (next: AutoBackupStatusResponse) => {
    setStatus(next);
    setEnabled(next.config.enabled);
    setIntervalHours(next.config.intervalHours);
    setRetentionCount(next.config.retentionCount);
    setStaleWarningDays(next.config.staleWarningDays);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [backupRes, verRes] = await Promise.all([
        api.get<AutoBackupStatusResponse>('/api/data/backups/status'),
        api.get<SystemVersionInfo>('/api/system/version'),
      ]);
      hydrate(backupRes);
      setVersionInfo(verRes);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o status de backup.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      const next = await api.put<AutoBackupStatusResponse>(
        '/api/data/backups/config',
        {
          enabled,
          intervalHours: Number(intervalHours),
          retentionCount: Number(retentionCount),
          staleWarningDays: Number(staleWarningDays),
        }
      );
      hydrate(next);
      notify('Política de backup automático atualizada.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao salvar configuração.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRunSnapshotNow = async () => {
    if (!isAdmin) return;
    setRunningNow(true);
    try {
      const res = await api.post<{
        ok: boolean;
        snapshot: { filename: string; sizeBytes: number };
        prunedCount: number;
        status: AutoBackupStatusResponse;
      }>('/api/data/backups/run', {});
      hydrate(res.status);
      notify(
        `Snapshot ${res.snapshot.filename} gerado (${formatBytes(res.snapshot.sizeBytes)}).`
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Falha ao gerar snapshot SQLite.',
        'error'
      );
    } finally {
      setRunningNow(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Alerta visual de saúde / idade do último backup */}
      {status && (
        <Banner
          status={status.isStale ? 'warning' : 'success'}
          title={
            status.lastBackupAt === null
              ? 'Nenhum backup registrado ainda'
              : status.isStale && status.daysSinceLastBackup !== null
                ? `Atenção: último backup ${formatDaysAgo(status.daysSinceLastBackup)}`
                : `Backup em dia · último backup ${formatDaysAgo(status.daysSinceLastBackup ?? 0)}`
          }
          description={
            status.lastBackupAt
              ? `${formatBackupSource(status.lastBackupSource)} em ${new Date(status.lastBackupAt).toLocaleString('pt-BR')}${status.lastBackupSizeBytes ? ` (${formatBytes(status.lastBackupSizeBytes)})` : ''}. Limite de alerta configurado: ${status.config.staleWarningDays} dia(s).`
              : `Gere um snapshot automático ou baixe uma cópia .db/.json para proteger seus dados. Alerta configurado para ${status.config.staleWarningDays} dia(s) sem backup.`
          }
        />
      )}

      {status?.lastError && (
        <Banner
          status="error"
          title="Último backup automático encontrou erro"
          description={`${status.lastError}${status.lastErrorAt ? ` (${new Date(status.lastErrorAt).toLocaleString('pt-BR')})` : ''}`}
        />
      )}

      {/* Configuração do agendamento interno + lista de snapshots */}
      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[var(--accent-gold)]" />
              Backup Automático Integrado (SQLite VACUUM INTO)
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Gera snapshots consistentes em disco automaticamente (com WAL consolidado) e mantém apenas os arquivos mais recentes conforme a retenção configurada.
            </p>
          </div>
          {status && (
            <Badge
              variant={status.config.enabled ? 'success' : 'neutral'}
              label={
                status.config.enabled
                  ? `Ativo · últimos ${status.config.retentionCount}`
                  : 'Desativado'
              }
            />
          )}
        </div>

        {loading && !status ? (
          <p className="text-xs text-[var(--text-muted)]">
            Carregando status do backup automático...
          </p>
        ) : (
          <form onSubmit={handleSaveConfig} className="space-y-4">
            <Switch
              label="Ativar snapshot automático periódico"
              description={
                status?.backupDir
                  ? `Pasta de destino: ${status.backupDir}`
                  : 'Salva snapshots na subpasta backups/ ao lado do arquivo SQLite.'
              }
              value={enabled}
              isDisabled={!isAdmin || !status?.supported}
              onChange={setEnabled}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="autobackup-interval">Periodicidade</Label>
                <Select
                  id="autobackup-interval"
                  value={intervalHours}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => setIntervalHours(Number(e.target.value))}
                >
                  <option value={6}>A cada 6 horas</option>
                  <option value={12}>A cada 12 horas</option>
                  <option value={24}>Diário (24 horas)</option>
                  <option value={48}>A cada 2 dias</option>
                  <option value={168}>Semanal (7 dias)</option>
                </Select>
              </div>

              <div>
                <Label htmlFor="autobackup-retention">
                  Retenção de arquivos
                </Label>
                <Select
                  id="autobackup-retention"
                  value={retentionCount}
                  disabled={!isAdmin || !enabled}
                  onChange={(e) => setRetentionCount(Number(e.target.value))}
                >
                  <option value={7}>Últimos 7 snapshots</option>
                  <option value={14}>Últimos 14 snapshots</option>
                  <option value={30}>Últimos 30 snapshots</option>
                  <option value={60}>Últimos 60 snapshots</option>
                </Select>
              </div>

              <div>
                <Label htmlFor="autobackup-stale-days">
                  Alertar sem backup após
                </Label>
                <Select
                  id="autobackup-stale-days"
                  value={staleWarningDays}
                  disabled={!isAdmin}
                  onChange={(e) => setStaleWarningDays(Number(e.target.value))}
                >
                  <option value={3}>3 dias</option>
                  <option value={7}>7 dias</option>
                  <option value={14}>14 dias</option>
                  <option value={30}>30 dias</option>
                </Select>
              </div>
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <Button
                  type="button"
                  variant="outline"
                  isLoading={runningNow}
                  disabled={!status?.supported}
                  onClick={() => void handleRunSnapshotNow()}
                >
                  <Play className="w-3.5 h-3.5" /> Gerar snapshot agora
                </Button>
                <Button type="submit" isLoading={saving}>
                  Salvar agendamento
                </Button>
              </div>
            )}
          </form>
        )}

        {/* Snapshots armazenados em disco (visível para admin) */}
        {isAdmin && status && status.snapshots.length > 0 && (
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
                Snapshots automáticos disponíveis ({status.snapshots.length})
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void loadData()}
              >
                <RefreshCw className="w-3.5 h-3.5" /> Atualizar
              </Button>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
              {status.snapshots.slice(0, 10).map((snap) => (
                <div
                  key={snap.filename}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-[var(--bg-canvas)]/50"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary)] num truncate">
                      {snap.filename}
                    </div>
                    <div className="text-[var(--text-muted)] num">
                      {new Date(snap.createdAt).toLocaleString('pt-BR')} ·{' '}
                      {formatBytes(snap.sizeBytes)}
                    </div>
                  </div>
                  <a
                    href={`/api/data/backups/files/${encodeURIComponent(snap.filename)}`}
                    download
                  >
                    <Button size="sm" variant="outline">
                      <Download className="w-3.5 h-3.5" /> Baixar
                    </Button>
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Identificação da versão / commit em execução */}
      {versionInfo && (
        <Card className="py-4 px-5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <Server className="w-4 h-4 text-[var(--accent-gold)] shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--text-primary)]">
                  Versão em execução: v{versionInfo.version}{' '}
                  <span className="num text-[var(--accent-gold)]">
                    ({versionInfo.shortCommit})
                  </span>
                </div>
                <div className="text-[var(--text-muted)] num truncate">
                  Branch: {versionInfo.branch} · Ambiente:{' '}
                  {versionInfo.environment} · Node {versionInfo.nodeVersion}
                  {versionInfo.builtAt
                    ? ` · Build: ${new Date(versionInfo.builtAt).toLocaleString('pt-BR')}`
                    : ''}
                </div>
              </div>
            </div>
            <Badge
              variant="neutral"
              label={`Iniciado ${new Date(versionInfo.startedAt).toLocaleString('pt-BR')}`}
            />
          </div>
        </Card>
      )}
    </div>
  );
}
