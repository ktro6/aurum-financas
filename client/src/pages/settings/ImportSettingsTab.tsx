import React, { useCallback, useEffect, useState } from 'react';
import { Check, RotateCcw, SlidersHorizontal, Upload } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { formatBRL, formatDateBR } from '@shared/formatters';
import type {
  AccountWithBalance,
  CategoryItem,
  CreditCardWithSummary,
} from '@shared/types';
import { api } from '@/lib/api';
import { Button, Card, Label, Select } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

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

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_FILENAME_LENGTH = 200;

const EMPTY_MAPPING = {
  dateColumn: '',
  descriptionColumn: '',
  amountColumn: '',
  typeColumn: '',
  invertSign: false,
};

function clampFilename(name: string, fallback: string): string {
  const trimmed = name.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, MAX_IMPORT_FILENAME_LENGTH);
}

function detectImportFormat(filename: string, content: string): 'csv' | 'ofx' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.ofx') || lower.endsWith('.qfx')) return 'ofx';
  if (/<OFX\b|<STMTTRN\b/i.test(content.slice(0, 65536))) return 'ofx';
  return 'csv';
}

export function ImportSettingsTab({
  refreshKey,
  onDataChanged,
}: {
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();

  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  const [format, setFormat] = useState<'csv' | 'ofx'>('csv');
  const [filename, setFilename] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [targetType, setTargetType] = useState<'account' | 'card'>('account');
  const [targetAccountId, setTargetAccountId] = useState('');
  const [targetCreditCardId, setTargetCreditCardId] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState(EMPTY_MAPPING);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [invalidRowCount, setInvalidRowCount] = useState(0);
  const [hasPreviewed, setHasPreviewed] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [showColumnMapping, setShowColumnMapping] = useState(false);
  const [autoDetectedMapping, setAutoDetectedMapping] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importing, setImporting] = useState(false);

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

      setTargetAccountId((prev) =>
        prev && activeAccounts.some((a) => a.id === prev)
          ? prev
          : activeAccounts[0]?.id || ''
      );
      setTargetCreditCardId((prev) =>
        prev && activeCards.some((c) => c.id === prev)
          ? prev
          : activeCards[0]?.id || ''
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar contas e histórico de importações.',
        'error'
      );
    }
  }, [notify]);

  useEffect(() => {
    void loadBase();
  }, [loadBase, refreshKey]);

  const runPreview = useCallback(
    async (
      content: string,
      fmt: 'csv' | 'ofx',
      customMapping?: Partial<typeof EMPTY_MAPPING>,
      accId = targetAccountId,
      cardId = targetCreditCardId,
      tType = targetType
    ) => {
      if (!content) return;
      setPreviewLoading(true);
      try {
        const payloadMapping =
          fmt === 'ofx'
            ? { invertSign: Boolean(customMapping?.invertSign) }
            : customMapping;

        const res = await api.post<{
          headers?: string[];
          mapping?: typeof EMPTY_MAPPING;
          autoDetected?: boolean;
          invalidRowCount?: number;
          rows: Array<Omit<PreviewRow, 'selected' | 'categoryId'>>;
        }>('/api/data/import/preview', {
          format: fmt,
          content,
          targetAccountId: tType === 'account' ? accId || null : null,
          targetCreditCardId: tType === 'card' ? cardId || null : null,
          mapping: payloadMapping,
        });

        if (fmt === 'csv') {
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
          if (!customMapping) {
            const detectedOk = Boolean(res.autoDetected);
            setAutoDetectedMapping(detectedOk);
            setShowColumnMapping(!detectedOk);
          }
        } else {
          setCsvHeaders([]);
          setShowColumnMapping(false);
          setAutoDetectedMapping(false);
        }

        setInvalidRowCount(res.invalidRowCount ?? 0);
        setHasPreviewed(true);
        setPreviewRows(
          res.rows.map((r) => ({
            ...r,
            selected: !r.isDuplicate,
            categoryId: '',
          }))
        );
      } catch (err) {
        setPreviewRows([]);
        setInvalidRowCount(0);
        setHasPreviewed(false);
        notify(
          err instanceof Error ? err.message : 'Erro ao ler arquivo',
          'error'
        );
      } finally {
        setPreviewLoading(false);
      }
    },
    [notify, targetAccountId, targetCreditCardId, targetType]
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Permite reenviar o mesmo arquivo após editar ou desfazer um lote
    e.target.value = '';
    if (!file) return;

    if (file.size === 0) {
      notify('O arquivo selecionado está vazio.', 'error');
      return;
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      notify('O arquivo excede o limite máximo de 5 MB.', 'error');
      return;
    }

    const buffer = await file.arrayBuffer();
    // Tenta UTF-8 primeiro; se houver caracteres inválidos, usa ISO-8859-1 comum em bancos brasileiros
    let text = new TextDecoder('utf-8').decode(buffer);
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('iso-8859-1').decode(buffer);
    }

    const detectedFmt = detectImportFormat(file.name, text);
    const safeName = clampFilename(file.name, `extrato.${detectedFmt}`);

    setFormat(detectedFmt);
    setFilename(safeName);
    setFileContent(text);
    setMapping(EMPTY_MAPPING);
    setCsvHeaders([]);
    setPreviewRows([]);
    setInvalidRowCount(0);
    setHasPreviewed(false);
    setShowColumnMapping(false);
    setAutoDetectedMapping(false);

    await runPreview(text, detectedFmt, undefined);
  };

  const commitImport = async () => {
    const selected = previewRows.filter((r) => r.selected);
    if (selected.length === 0) {
      notify('Selecione ao menos um lançamento para importar.', 'error');
      return;
    }

    const hasTarget =
      targetType === 'card'
        ? Boolean(targetCreditCardId)
        : Boolean(targetAccountId);
    if (!hasTarget) {
      notify(
        targetType === 'card'
          ? 'Selecione um cartão de destino antes de importar.'
          : 'Selecione uma conta de destino antes de importar.',
        'error'
      );
      return;
    }

    setImporting(true);
    try {
      const res = await api.post<{
        importedRows: number;
        skippedDuplicates: number;
      }>('/api/data/import/commit', {
        filename: clampFilename(filename, `extrato.${format}`),
        format,
        targetAccountId:
          targetType === 'account' ? targetAccountId || null : null,
        targetCreditCardId:
          targetType === 'card' ? targetCreditCardId || null : null,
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
      setInvalidRowCount(0);
      setHasPreviewed(false);
      setFileContent('');
      setFilename('');
      setMapping(EMPTY_MAPPING);
      setCsvHeaders([]);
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

  const dupCount = previewRows.filter((r) => r.isDuplicate).length;
  const selectedCount = previewRows.filter((r) => r.selected).length;
  const allSelected =
    previewRows.length > 0 && selectedCount === previewRows.length;

  const toggleSelectAll = (checked: boolean) => {
    setPreviewRows((prev) => prev.map((r) => ({ ...r, selected: checked })));
  };

  return (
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
                  if (fileContent) {
                    void runPreview(
                      fileContent,
                      format,
                      mapping,
                      targetAccountId,
                      e.target.value,
                      'card'
                    );
                  }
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
                  if (fileContent) {
                    void runPreview(
                      fileContent,
                      format,
                      mapping,
                      e.target.value,
                      targetCreditCardId,
                      'account'
                    );
                  }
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
              <Upload className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {previewLoading
                  ? 'Lendo arquivo...'
                  : filename || 'Escolher arquivo CSV / OFX'}
              </span>
              <input
                type="file"
                accept=".csv,.ofx,.qfx,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Opções de leitura para OFX */}
        {fileContent && format === 'ofx' && (
          <div className="mt-6 pt-5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                Opções do Arquivo OFX
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Identificação automática de datas, valores e códigos FITID para evitar duplicatas.
              </p>
            </div>
            <Switch
              size="sm"
              label="Inverter sinal"
              description="Útil para faturas OFX onde compras vêm positivas"
              value={mapping.invertSign}
              onChange={(checked) => {
                const next = { ...mapping, invertSign: checked };
                setMapping(next);
                void runPreview(fileContent, 'ofx', next);
              }}
            />
          </div>
        )}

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

        {/* Avisos de linhas ignoradas ou arquivo sem lançamentos válidos */}
        {hasPreviewed && !previewLoading && previewRows.length === 0 && (
          <div className="mt-6">
            <Banner
              status="warning"
              title="Nenhum lançamento válido encontrado neste arquivo"
              description={
                invalidRowCount > 0
                  ? `${invalidRowCount} linha(s) foram descartadas por data inválida ou valor zerado. ${format === 'csv' ? 'Verifique o mapeamento das colunas Data e Valor acima.' : 'Confira se o extrato OFX contém blocos de transações válidos.'}`
                  : format === 'csv'
                    ? 'Verifique se o arquivo possui cabeçalho e ao menos uma linha com data e valor.'
                    : 'Nenhuma transação (<STMTTRN>) foi encontrada neste arquivo OFX.'
              }
            />
          </div>
        )}

        {/* Pré-visualização */}
        {previewRows.length > 0 && (
          <div className="mt-6 space-y-3">
            {invalidRowCount > 0 && (
              <Banner
                status="info"
                title={`${invalidRowCount} linha(s) ignorada(s) na leitura`}
                description="Linhas sem data válida ou com valor R$ 0,00 (como cabeçalhos extras ou saldos parciais) são descartadas automaticamente."
              />
            )}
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
                  disabled={selectedCount === 0 || previewLoading}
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
                    <th className="py-2.5 px-3">
                      <CheckboxInput
                        size="sm"
                        label="Selecionar todos os lançamentos"
                        isLabelHidden
                        value={allSelected}
                        onChange={toggleSelectAll}
                      />
                    </th>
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
                    <td className="py-3 px-4 font-mono">
                      {b.skippedDuplicates}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void undoBatch(b)}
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
  );
}
