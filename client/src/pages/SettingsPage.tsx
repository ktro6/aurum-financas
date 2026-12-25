import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  Database,
  Download,
  FileSpreadsheet,
  KeyRound,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Switch } from '@astryxdesign/core/Switch';
import { formatBRL, formatDateBR } from '@shared/formatters';
import type {
  AccountWithBalance,
  AuthUser,
  CategoryItem,
  CreditCardWithSummary,
} from '@shared/types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  SubNavTabs,
} from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
const McpSettingsPanel = lazy(() =>
  import('@/components/McpSettingsPanel').then((m) => ({
    default: m.McpSettingsPanel,
  }))
);
const DueAlertsSettingsPanel = lazy(() =>
  import('@/components/DueAlertsSettingsPanel').then((m) => ({
    default: m.DueAlertsSettingsPanel,
  }))
);
const AutoBackupPanel = lazy(() =>
  import('@/components/AutoBackupPanel').then((m) => ({
    default: m.AutoBackupPanel,
  }))
);

type SettingsTab = 'importar' | 'backup' | 'usuarios' | 'alertas' | 'mcp';
const VALID_SETTINGS_TABS: SettingsTab[] = [
  'importar',
  'backup',
  'usuarios',
  'alertas',
  'mcp',
];

interface PreviewRow {
  rowIndex: number;
  date: string;
  description: string;
  amountCents: number;
  type: 'income' | 'expense';
  importHash: string;
  isDuplicate: boolean;
  selected: boolean;
  categoryId: string;
}

interface ImportBatch {
  id: string;
  filename: string;
  format: 'csv' | 'ofx';
  totalRows: number;
  importedRows: number;
  skippedDuplicates: number;
  createdAt: string;
}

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

export function SettingsPage({
  refreshKey,
  onDataChanged,
}: {
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as SettingsTab | null;
  const [tab, setTabState] = useState<SettingsTab>(
    paramTab && VALID_SETTINGS_TABS.includes(paramTab) ? paramTab : 'importar'
  );

  useEffect(() => {
    if (paramTab && VALID_SETTINGS_TABS.includes(paramTab) && paramTab !== tab) {
      setTabState(paramTab);
    }
  }, [paramTab, tab]);

  const setTab = (next: SettingsTab) => {
    setTabState(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  // Dados auxiliares
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  // Estado de Importação CSV/OFX
  const [format, setFormat] = useState<'csv' | 'ofx'>('csv');
  const [filename, setFilename] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [targetType, setTargetType] = useState<'account' | 'card'>('account');
  const [targetAccountId, setTargetAccountId] = useState('');
  const [targetCreditCardId, setTargetCreditCardId] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState({
    dateColumn: '',
    descriptionColumn: '',
    amountColumn: '',
    typeColumn: '',
    invertSign: false,
  });
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [showColumnMapping, setShowColumnMapping] = useState(false);
  const [autoDetectedMapping, setAutoDetectedMapping] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importing, setImporting] = useState(false);
  const [restorePreview, setRestorePreview] = useState<JsonRestorePreview | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);

  // Usuários & Senha
  const [usersList, setUsersList] = useState<AuthUser[]>([]);
  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role: 'member' as 'admin' | 'member',
  });
  const [passForm, setPassForm] = useState({
    currentPassword: '',
    newPassword: '',
  });

  const loadBase = useCallback(async () => {
    try {
      const [accRes, cardRes, catRes, batchRes] = await Promise.all([
        api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
        api.get<{ cards: CreditCardWithSummary[] }>('/api/cards'),
        api.get<{ categories: CategoryItem[] }>('/api/categories'),
        api.get<{ batches: ImportBatch[] }>('/api/data/imports'),
      ]);
      const activeAccounts = accRes.accounts.filter((a) => !a.archived);
      const activeCards = cardRes.cards.filter((c) => !c.archived);
      setAccounts(activeAccounts);
      setCards(activeCards);
      setCategories(catRes.categories.filter((c) => !c.archived));
      setBatches(batchRes.batches);

      if (
        (!targetAccountId || !activeAccounts.some((a) => a.id === targetAccountId)) &&
        activeAccounts[0]
      ) {
        setTargetAccountId(activeAccounts[0].id);
      }
      if (
        (!targetCreditCardId ||
          !activeCards.some((c) => c.id === targetCreditCardId)) &&
        activeCards[0]
      ) {
        setTargetCreditCardId(activeCards[0].id);
      }

      if (user?.role === 'admin') {
        const uRes = await api.get<{ users: AuthUser[] }>('/api/auth/users');
        setUsersList(uRes.users);
      }
    } catch {
      // ignora silenciosamente
    }
  }, [targetAccountId, targetCreditCardId, user?.role]);

  useEffect(() => {
    void loadBase();
  }, [loadBase, refreshKey]);

  const runPreview = useCallback(
    async (
      content: string,
      fmt: 'csv' | 'ofx',
      customMapping?: typeof mapping,
      accId = targetAccountId,
      cardId = targetCreditCardId,
      tType = targetType
    ) => {
      if (!content) return;
      try {
        const res = await api.post<{
          headers?: string[];
          mapping?: typeof mapping;
          autoDetected?: boolean;
          rows: Array<Omit<PreviewRow, 'selected' | 'categoryId'>>;
        }>('/api/data/import/preview', {
          format: fmt,
          content,
          targetAccountId: tType === 'account' ? accId || null : null,
          targetCreditCardId: tType === 'card' ? cardId || null : null,
          mapping: customMapping,
        });

        if (res.headers) setCsvHeaders(res.headers);
        if (res.mapping) {
          setMapping({
            dateColumn: res.mapping.dateColumn || '',
            descriptionColumn: res.mapping.descriptionColumn || '',
            amountColumn: res.mapping.amountColumn || '',
            typeColumn: res.mapping.typeColumn || '',
            invertSign: Boolean(res.mapping.invertSign),
          });
        }
        if (fmt === 'csv' && !customMapping) {
          const detectedOk = Boolean(res.autoDetected);
          setAutoDetectedMapping(detectedOk);
          setShowColumnMapping(!detectedOk);
        }
        setPreviewRows(
          res.rows.map((r) => ({
            ...r,
            selected: !r.isDuplicate,
            categoryId: '',
          }))
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Erro ao ler arquivo', 'error');
      }
    },
    [notify, targetAccountId, targetCreditCardId, targetType]
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const detectedFmt: 'csv' | 'ofx' = file.name.toLowerCase().endsWith('.ofx')
      ? 'ofx'
      : 'csv';
    setFormat(detectedFmt);
    setFilename(file.name);

    const buffer = await file.arrayBuffer();
    // Tenta UTF-8 primeiro; se houver caracteres inválidos (), usa ISO-8859-1 comum em bancos brasileiros
    let text = new TextDecoder('utf-8').decode(buffer);
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('iso-8859-1').decode(buffer);
    }

    setFileContent(text);
    await runPreview(text, detectedFmt, undefined);
  };

  const commitImport = async () => {
    const selected = previewRows.filter((r) => r.selected);
    if (selected.length === 0) {
      notify('Selecione ao menos um lançamento para importar.', 'error');
      return;
    }

    setImporting(true);
    try {
      const res = await api.post<{
        importedRows: number;
        skippedDuplicates: number;
      }>('/api/data/import/commit', {
        filename: filename || `extrato.${format}`,
        format,
        targetAccountId: targetType === 'account' ? targetAccountId || null : null,
        targetCreditCardId: targetType === 'card' ? targetCreditCardId || null : null,
        skipDuplicates,
        rows: previewRows.map((r) => ({
          date: r.date,
          description: r.description,
          amountCents: r.amountCents,
          type: r.type,
          categoryId: r.categoryId || null,
          importHash: r.importHash,
          selected: r.selected,
        })),
      });

      notify(
        `Importação concluída: ${res.importedRows} importado(s), ${res.skippedDuplicates} duplicado(s) ignorado(s).`
      );
      setPreviewRows([]);
      setFileContent('');
      setFilename('');
      setShowColumnMapping(false);
      setAutoDetectedMapping(false);
      await loadBase();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao importar', 'error');
    } finally {
      setImporting(false);
    }
  };

  const undoBatch = async (b: ImportBatch) => {
    const ok = await confirm({
      title: `Desfazer importação "${b.filename}"?`,
      description: `Todos os ${b.importedRows} lançamento(s) importados neste lote serão removidos e os saldos das contas serão recalculados.`,
      actionLabel: 'Desfazer lote',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/data/imports/${b.id}`);
      notify('Lote de importação desfeito.');
      await loadBase();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao desfazer', 'error');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/auth/users', newUser);
      notify('Membro familiar adicionado.');
      setNewUser({ name: '', email: '', password: '', role: 'member' });
      await loadBase();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao criar usuário', 'error');
    }
  };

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
      await loadBase();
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

  const handleDeleteUser = async (u: AuthUser) => {
    const ok = await confirm({
      title: `Remover acesso de "${u.name}"?`,
      description: `O usuário ${u.email} perderá imediatamente o acesso a esta instância. Contas, lançamentos e demais dados financeiros compartilhados serão preservados.`,
      actionLabel: 'Remover usuário',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/auth/users/${u.id}`);
      notify('Usuário removido.');
      await loadBase();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put('/api/auth/password', passForm);
      notify('Senha atualizada com sucesso.');
      setPassForm({ currentPassword: '', newPassword: '' });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao alterar senha', 'error');
    }
  };

  const dupCount = previewRows.filter((r) => r.isDuplicate).length;
  const selectedCount = previewRows.filter((r) => r.selected).length;

  return (
    <div>
      <SubNavTabs
        title="Configurações e Dados"
        dataTour="settings-tabs"
        tabs={[
          { id: 'importar', label: 'Importar CSV / OFX' },
          { id: 'backup', label: 'Backup & Exportação' },
          { id: 'usuarios', label: 'Conta & Família' },
          { id: 'alertas', label: 'Alertas' },
          { id: 'mcp', label: 'MCP & Agentes' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {/* ABA IMPORTAÇÃO */}
      {tab === 'importar' && (
        <div className="space-y-6">
          <Card data-tour="settings-import-card">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              Importar Extrato Bancário (CSV ou OFX)
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Suporta extratos de bancos brasileiros (Nubank, Itaú, Inter, Bradesco, BTG, BB, Caixa), mapeamento de colunas e detecção automática de duplicatas.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-5">
              <div>
                <Label>Destino da importação</Label>
                <SegmentedControl
                  label="Destino da importação"
                  value={targetType}
                  layout="fill"
                  size="md"
                  onChange={(next) => {
                    const nextType = next as 'account' | 'card';
                    setTargetType(nextType);
                    if (fileContent) {
                      void runPreview(
                        fileContent,
                        format,
                        mapping,
                        targetAccountId,
                        targetCreditCardId,
                        nextType
                      );
                    }
                  }}
                >
                  <SegmentedControlItem value="account" label="Conta" />
                  <SegmentedControlItem value="card" label="Cartão" />
                </SegmentedControl>
              </div>

              <div>
                <Label>{targetType === 'card' ? 'Cartão' : 'Conta'}</Label>
                {targetType === 'card' ? (
                  <Select
                    value={targetCreditCardId}
                    onChange={(e) => {
                      setTargetCreditCardId(e.target.value);
                      if (fileContent)
                        void runPreview(
                          fileContent,
                          format,
                          mapping,
                          targetAccountId,
                          e.target.value,
                          'card'
                        );
                    }}
                  >
                    <option value="">Selecione um cartão</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Select
                    value={targetAccountId}
                    onChange={(e) => {
                      setTargetAccountId(e.target.value);
                      if (fileContent)
                        void runPreview(
                          fileContent,
                          format,
                          mapping,
                          e.target.value,
                          targetCreditCardId,
                          'account'
                        );
                    }}
                  >
                    <option value="">Selecione uma conta</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>

              <div>
                <Label>Arquivo (.csv ou .ofx)</Label>
                <label className="flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-dashed border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]/40 text-xs font-semibold text-[var(--accent-gold)] cursor-pointer hover:bg-[var(--accent-gold-soft)] transition-colors">
                  <Upload className="w-4 h-4" />
                  <span className="truncate">
                    {filename || 'Escolher arquivo CSV / OFX'}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.ofx,.txt"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* Mapeamento de colunas para CSV (recolhido por padrão quando auto-detectado com sucesso) */}
            {fileContent && format === 'csv' && csvHeaders.length > 0 && (
              <div className="mt-6 pt-5 border-t border-[var(--border-subtle)] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                      Mapeamento de Colunas CSV
                    </h3>
                    {!showColumnMapping && autoDetectedMapping && (
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Colunas detectadas automaticamente:{' '}
                        <strong className="text-[var(--text-secondary)]">
                          {mapping.dateColumn}
                        </strong>{' '}
                        ·{' '}
                        <strong className="text-[var(--text-secondary)]">
                          {mapping.descriptionColumn}
                        </strong>{' '}
                        ·{' '}
                        <strong className="text-[var(--text-secondary)]">
                          {mapping.amountColumn}
                        </strong>
                        {mapping.typeColumn ? ` · ${mapping.typeColumn}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {showColumnMapping && (
                      <Switch
                        size="sm"
                        label="Inverter sinal"
                        description="Útil para faturas onde compras vêm positivas"
                        value={mapping.invertSign}
                        onChange={(checked) => {
                          const next = { ...mapping, invertSign: checked };
                          setMapping(next);
                          void runPreview(fileContent, 'csv', next);
                        }}
                      />
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setShowColumnMapping((prev) => !prev)}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      {showColumnMapping ? 'Ocultar colunas' : 'Ajustar colunas'}
                    </Button>
                  </div>
                </div>

                {showColumnMapping && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <Label>Coluna Data</Label>
                      <Select
                        value={mapping.dateColumn}
                        onChange={(e) => {
                          const next = { ...mapping, dateColumn: e.target.value };
                          setMapping(next);
                          void runPreview(fileContent, 'csv', next);
                        }}
                      >
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Coluna Descrição</Label>
                      <Select
                        value={mapping.descriptionColumn}
                        onChange={(e) => {
                          const next = {
                            ...mapping,
                            descriptionColumn: e.target.value,
                          };
                          setMapping(next);
                          void runPreview(fileContent, 'csv', next);
                        }}
                      >
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Coluna Valor</Label>
                      <Select
                        value={mapping.amountColumn}
                        onChange={(e) => {
                          const next = { ...mapping, amountColumn: e.target.value };
                          setMapping(next);
                          void runPreview(fileContent, 'csv', next);
                        }}
                      >
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Coluna Tipo (opcional)</Label>
                      <Select
                        value={mapping.typeColumn}
                        onChange={(e) => {
                          const next = { ...mapping, typeColumn: e.target.value };
                          setMapping(next);
                          void runPreview(fileContent, 'csv', next);
                        }}
                      >
                        <option value="">Detectar pelo sinal (+/-)</option>
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Pré-visualização */}
            {previewRows.length > 0 && (
              <div className="mt-6 space-y-3">
                {dupCount > 0 && (
                  <Banner
                    status="warning"
                    title={`${dupCount} possível(is) duplicata(s) detectada(s)`}
                    description="As linhas marcadas como duplicatas já existem na sua base e vêm desmarcadas por padrão."
                  />
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Pré-visualização: {previewRows.length} linha(s) válidas ·{' '}
                      {selectedCount} selecionada(s)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Switch
                      size="sm"
                      label="Ignorar duplicatas"
                      value={skipDuplicates}
                      onChange={setSkipDuplicates}
                    />
                    <Button
                      onClick={commitImport}
                      isLoading={importing}
                      disabled={selectedCount === 0}
                      icon={<Check className="w-4 h-4" />}
                      label={
                        importing
                          ? 'Importando...'
                          : `Confirmar importação (${selectedCount})`
                      }
                    />
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-[var(--border-subtle)] rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10">
                      <tr className="aurum-gold-header uppercase">
                        <th className="py-2.5 px-3">Sel.</th>
                        <th className="py-2.5 px-3">Data</th>
                        <th className="py-2.5 px-3">Descrição</th>
                        <th className="py-2.5 px-3">Categoria</th>
                        <th className="py-2.5 px-3 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {previewRows.map((row, idx) => (
                        <tr
                          key={`${row.importHash}-${idx}`}
                          className={row.isDuplicate ? 'opacity-55' : ''}
                        >
                          <td className="py-2 px-3">
                            <CheckboxInput
                              size="sm"
                              label={`Selecionar ${row.description}`}
                              isLabelHidden
                              value={row.selected}
                              onChange={(checked) => {
                                const next = [...previewRows];
                                next[idx] = { ...row, selected: checked };
                                setPreviewRows(next);
                              }}
                            />
                          </td>
                          <td className="py-2 px-3 font-mono whitespace-nowrap">
                            {formatDateBR(row.date)}
                          </td>
                          <td className="py-2 px-3">
                            <span className="font-medium text-[var(--text-primary)]">
                              {row.description}
                            </span>
                            {row.isDuplicate && (
                              <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                                Duplicata detectada
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={row.categoryId}
                              onChange={(e) => {
                                const next = [...previewRows];
                                next[idx] = { ...row, categoryId: e.target.value };
                                setPreviewRows(next);
                              }}
                              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
                            >
                              <option value="">Sem categoria</option>
                              {categories
                                .filter((c) => c.type === row.type)
                                .map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.parentId ? `↳ ${c.name}` : c.name}
                                  </option>
                                ))}
                            </select>
                          </td>
                          <td
                            className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap"
                            style={{
                              color:
                                row.type === 'income'
                                  ? 'var(--accent-emerald)'
                                  : 'var(--accent-danger)',
                            }}
                          >
                            {row.type === 'income' ? '+' : '-'}
                            {formatBRL(row.amountCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Card>

          {/* Histórico de Lotes Importados */}
          {batches.length > 0 && (
            <Card
              data-tour="settings-import-history"
              className="p-0 overflow-hidden"
            >
              <div className="px-6 py-4">
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Histórico de Importações
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Você pode desfazer qualquer importação recente em 1 clique.
                </p>
              </div>
              <div className="overflow-x-auto px-4 pb-5">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="aurum-gold-header uppercase">
                      <th className="py-2.5 px-4 rounded-l-md">Arquivo</th>
                      <th className="py-2.5 px-4">Formato</th>
                      <th className="py-2.5 px-4">Importados</th>
                      <th className="py-2.5 px-4">Ignorados</th>
                      <th className="py-2.5 px-4 text-right rounded-r-md">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {batches.map((b) => (
                      <tr key={b.id}>
                        <td className="py-3 px-4 font-semibold text-[var(--text-primary)]">
                          {b.filename}
                        </td>
                        <td className="py-3 px-4 uppercase">{b.format}</td>
                        <td className="py-3 px-4 font-mono">{b.importedRows}</td>
                        <td className="py-3 px-4 font-mono">{b.skippedDuplicates}</td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => undoBatch(b)}
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Desfazer lote
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ABA BACKUP & EXPORTAÇÃO */}
      {tab === 'backup' && (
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
                    Gera um snapshot consistente via <code className="font-mono">VACUUM INTO</code> (seguro mesmo com WAL ativo) pronto para restauração direta no volume Docker.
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
                  Exporta todas as contas, cartões, categorias, lançamentos, orçamentos e metas em formato JSON legível e portável.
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
                  Planilha UTF-8 separada por ponto e vírgula pronta para abrir diretamente no Excel ou LibreOffice Calc em pt-BR.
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
            <Card className="space-y-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <h3 className="font-bold text-base text-[var(--text-primary)]">
                    Restaurar Backup (.json)
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Restaura contas, cartões, categorias, recorrências, lançamentos, orçamentos, metas e configurações a partir de um backup <code className="font-mono">.json</code> do Aurum. Usuários e logins atuais são mantidos.
                  </p>
                </div>

                <label className="flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-dashed border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]/40 text-xs font-semibold text-[var(--accent-gold)] cursor-pointer hover:bg-[var(--accent-gold-soft)] transition-colors">
                  <Upload className="w-4 h-4" />
                  <span>
                    {restorePreview ? 'Trocar arquivo JSON' : 'Selecionar backup .json'}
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
                      onClick={handleConfirmRestore}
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
      )}

      {/* ABA CONTA & FAMÍLIA */}
      {tab === 'usuarios' && (
        <div
          data-tour="settings-users-grid"
          className="grid grid-cols-1 lg:grid-cols-2 gap-6"
        >
          <Card>
            <div className="flex items-center gap-2 mb-4">
              <KeyRound className="w-5 h-5 text-[var(--accent-gold)]" />
              <h3 className="font-bold text-base text-[var(--text-primary)]">
                Alterar Minha Senha
              </h3>
            </div>
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <Label>Senha atual</Label>
                <Input
                  type="password"
                  value={passForm.currentPassword}
                  onChange={(e) =>
                    setPassForm({ ...passForm, currentPassword: e.target.value })
                  }
                  required
                />
              </div>
              <div>
                <Label>Nova senha (mínimo 6 caracteres)</Label>
                <Input
                  type="password"
                  minLength={6}
                  value={passForm.newPassword}
                  onChange={(e) =>
                    setPassForm({ ...passForm, newPassword: e.target.value })
                  }
                  required
                />
              </div>
              <Button type="submit">Atualizar senha</Button>
            </form>
          </Card>

          {user?.role === 'admin' && (
            <Card>
              <div className="flex items-center gap-2 mb-4">
                <Users className="w-5 h-5 text-[var(--accent-gold)]" />
                <div>
                  <h3 className="font-bold text-base text-[var(--text-primary)]">
                    Membros da Família
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Acesso multiusuário opcional compartilhando o livro financeiro local.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[var(--border-subtle)] mb-5 border-y border-[var(--border-subtle)]">
                {usersList.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between py-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={u.name} size="sm" tooltip={false} />
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                          <span className="truncate">{u.name}</span>
                          <Badge
                            variant={u.role === 'admin' ? 'info' : 'neutral'}
                            label={u.role === 'admin' ? 'Admin' : 'Membro'}
                          />
                        </div>
                        <div className="text-[var(--text-muted)] truncate">
                          {u.email}
                        </div>
                      </div>
                    </div>
                    {u.id !== user.id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remover usuário ${u.name}`}
                        onClick={() => handleDeleteUser(u)}
                      >
                        <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateUser}
                className="space-y-3 pt-4 border-t border-[var(--border-subtle)]"
              >
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                  Adicionar membro
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Nome</Label>
                    <Input
                      value={newUser.name}
                      onChange={(e) =>
                        setNewUser({ ...newUser, name: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label>E-mail</Label>
                    <Input
                      type="email"
                      value={newUser.email}
                      onChange={(e) =>
                        setNewUser({ ...newUser, email: e.target.value })
                      }
                      required
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Senha inicial</Label>
                    <Input
                      type="password"
                      minLength={6}
                      value={newUser.password}
                      onChange={(e) =>
                        setNewUser({ ...newUser, password: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label>Perfil</Label>
                    <Select
                      value={newUser.role}
                      onChange={(e) =>
                        setNewUser({
                          ...newUser,
                          role: e.target.value as 'admin' | 'member',
                        })
                      }
                    >
                      <option value="member">Membro</option>
                      <option value="admin">Administrador</option>
                    </Select>
                  </div>
                </div>
                <Button type="submit" size="sm">
                  <UserPlus className="w-4 h-4" /> Adicionar usuário
                </Button>
              </form>
            </Card>
          )}
        </div>
      )}

      {/* ABA ALERTAS PROATIVOS */}
      {tab === 'alertas' && (
        <Suspense
          fallback={
            <div className="py-12 flex items-center justify-center">
              <Spinner size="md" label="Carregando alertas..." />
            </div>
          }
        >
          <DueAlertsSettingsPanel onSaved={onDataChanged} />
        </Suspense>
      )}

      {/* ABA MCP & AGENTES */}
      {tab === 'mcp' && (
        <Suspense
          fallback={
            <div className="py-12 flex items-center justify-center">
              <Spinner size="md" label="Carregando painel MCP..." />
            </div>
          }
        >
          <McpSettingsPanel />
        </Suspense>
      )}
    </div>
  );
}
