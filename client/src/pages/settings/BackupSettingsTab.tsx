import React, { Suspense, lazy, useState } from 'react';
import {
  Database,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Spinner } from '@astryxdesign/core/Spinner';
import { formatDateBR } from '@shared/formatters';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

const AutoBackupPanel = lazy(() =>
  import('@/components/AutoBackupPanel').then((m) => ({
    default: m.AutoBackupPanel,
  }))
);

interface JsonRestorePreview {
  filename: string;
  exportedAt: string | null;
  counts: {
    accounts: number;
    creditCards: number;
    categories: number;
    transactions: number;
    recurringRules: number;
    budgets: number;
    goals: number;
  };
  payload: unknown;
}

export function BackupSettingsTab({
  onDataChanged,
}: {
  onDataChanged: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const { user } = useAuth();

  const [restorePreview, setRestorePreview] =
    useState<JsonRestorePreview | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);

  const handleRestoreFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      notify('Arquivo excede o limite de 20 MB para restauração.', 'error');
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        app?: unknown;
        version?: unknown;
        exportedAt?: unknown;
        data?: Record<string, unknown>;
      };

      if (
        !parsed ||
        parsed.app !== 'aurum-financas' ||
        parsed.version !== 1 ||
        !parsed.data ||
        typeof parsed.data !== 'object'
      ) {
        notify(
          'Arquivo inválido: selecione um backup JSON v1 exportado pelo Aurum Finanças.',
          'error'
        );
        return;
      }

      const d = parsed.data;
      const arrLen = (key: string) =>
        Array.isArray(d[key]) ? (d[key] as unknown[]).length : 0;

      if (
        !Array.isArray(d.accounts) ||
        !Array.isArray(d.creditCards) ||
        !Array.isArray(d.categories) ||
        !Array.isArray(d.transactions)
      ) {
        notify(
          'Estrutura do backup JSON incompleta (contas, cartões, categorias ou lançamentos ausentes).',
          'error'
        );
        return;
      }

      setRestorePreview({
        filename: file.name,
        exportedAt:
          typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
        counts: {
          accounts: arrLen('accounts'),
          creditCards: arrLen('creditCards'),
          categories: arrLen('categories'),
          transactions: arrLen('transactions'),
          recurringRules: arrLen('recurringRules'),
          budgets: arrLen('budgets'),
          goals: arrLen('goals'),
        },
        payload: parsed,
      });
    } catch {
      notify('Não foi possível ler o JSON selecionado.', 'error');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;

    const ok = await confirm({
      title: `Restaurar backup "${restorePreview.filename}"?`,
      description: `Todos os dados financeiros atuais serão substituídos por ${restorePreview.counts.accounts} conta(s), ${restorePreview.counts.creditCards} cartão(ões) e ${restorePreview.counts.transactions} lançamento(s). Usuários e sessões ativas serão preservados.`,
      actionLabel: 'Restaurar backup',
    });
    if (!ok) return;

    setRestoringBackup(true);
    try {
      const res = await api.post<{
        ok: boolean;
        restored: {
          accounts: number;
          creditCards: number;
          transactions: number;
        };
      }>('/api/data/restore/json', restorePreview.payload);

      notify(
        `Backup restaurado: ${res.restored.accounts} conta(s), ${res.restored.creditCards} cartão(ões) e ${res.restored.transactions} lançamento(s).`
      );
      setRestorePreview(null);
      onDataChanged();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao restaurar backup JSON',
        'error'
      );
    } finally {
      setRestoringBackup(false);
    }
  };

  return (
    <div className="space-y-6">
      <Suspense
        fallback={
          <div className="py-6 flex items-center justify-center">
            <Spinner size="sm" label="Carregando status de backup..." />
          </div>
        }
      >
        <AutoBackupPanel onDataChanged={onDataChanged} />
      </Suspense>

      <div
        data-tour="settings-backup-grid"
        className="grid grid-cols-1 md:grid-cols-3 gap-5"
      >
        {user?.role === 'admin' && (
          <Card className="flex flex-col justify-between gap-4">
            <div>
              <div className="w-10 h-10 rounded-lg bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] flex items-center justify-center mb-3">
                <Database className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-base text-[var(--text-primary)]">
                Backup Completo SQLite (.db)
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Gera um snapshot consistente via{' '}
                <code className="font-mono">VACUUM INTO</code> (seguro mesmo com
                WAL ativo) pronto para restauração direta no volume Docker.
              </p>
            </div>
            <a href="/api/data/backup/db" download>
              <Button className="w-full">
                <Download className="w-4 h-4" /> Baixar banco (.db)
              </Button>
            </a>
          </Card>
        )}

        <Card className="flex flex-col justify-between gap-4">
          <div>
            <div className="w-10 h-10 rounded-lg bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)] flex items-center justify-center mb-3">
              <Download className="w-5 h-5" />
            </div>
            <h3 className="font-bold text-base text-[var(--text-primary)]">
              Backup Estruturado (.json)
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Exporta todas as contas, cartões, categorias, lançamentos,
              orçamentos e metas em formato JSON legível e portável.
            </p>
          </div>
          <a href="/api/data/backup/json" download>
            <Button variant="emerald" className="w-full">
              <Download className="w-4 h-4" /> Baixar JSON completo
            </Button>
          </a>
        </Card>

        <Card className="flex flex-col justify-between gap-4">
          <div>
            <div className="w-10 h-10 rounded-lg bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] flex items-center justify-center mb-3">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <h3 className="font-bold text-base text-[var(--text-primary)]">
              Exportar Transações (.csv)
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Planilha UTF-8 separada por ponto e vírgula pronta para abrir
              diretamente no Excel ou LibreOffice Calc em pt-BR.
            </p>
          </div>
          <a href="/api/data/export/csv?month=all" download>
            <Button variant="outline" className="w-full">
              <FileSpreadsheet className="w-4 h-4" /> Exportar CSV
            </Button>
          </a>
        </Card>
      </div>

      {user?.role === 'admin' && (
        <Card data-tour="settings-backup-restore" className="space-y-4">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h3 className="font-bold text-base text-[var(--text-primary)]">
                Restaurar Backup (.json)
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Restaura contas, cartões, categorias, recorrências, lançamentos,
                orçamentos, metas e configurações a partir de um backup{' '}
                <code className="font-mono">.json</code> do Aurum. Usuários e
                logins atuais são mantidos.
              </p>
            </div>

            <label className="flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-dashed border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]/40 text-xs font-semibold text-[var(--accent-gold)] cursor-pointer hover:bg-[var(--accent-gold-soft)] transition-colors">
              <Upload className="w-4 h-4" />
              <span>
                {restorePreview
                  ? 'Trocar arquivo JSON'
                  : 'Selecionar backup .json'}
              </span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleRestoreFileSelect}
                className="hidden"
              />
            </label>
          </div>

          <Banner
            status="warning"
            title="A restauração substitui os registros financeiros atuais"
            description="Baixe um backup .db ou .json antes de confirmar caso queira preservar o estado atual."
          />

          {restorePreview && (
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {restorePreview.filename}
                  </div>
                  {restorePreview.exportedAt && (
                    <div className="text-xs text-[var(--text-muted)]">
                      Exportado em{' '}
                      {formatDateBR(restorePreview.exportedAt.slice(0, 10))}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge
                    variant="neutral"
                    label={`${restorePreview.counts.accounts} conta(s)`}
                  />
                  <Badge
                    variant="neutral"
                    label={`${restorePreview.counts.creditCards} cartão(ões)`}
                  />
                  <Badge
                    variant="neutral"
                    label={`${restorePreview.counts.categories} categoria(s)`}
                  />
                  <Badge
                    variant="info"
                    label={`${restorePreview.counts.transactions} lançamento(s)`}
                  />
                  <Badge
                    variant="neutral"
                    label={`${restorePreview.counts.budgets} orçamento(s)`}
                  />
                  <Badge
                    variant="neutral"
                    label={`${restorePreview.counts.goals} meta(s)`}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setRestorePreview(null)}
                  disabled={restoringBackup}
                >
                  Cancelar
                </Button>
                <Button
                  variant="danger"
                  isLoading={restoringBackup}
                  onClick={() => void handleConfirmRestore()}
                  icon={<RotateCcw className="w-4 h-4" />}
                  label={
                    restoringBackup
                      ? 'Restaurando...'
                      : 'Restaurar backup selecionado'
                  }
                />
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
