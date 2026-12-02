import React, { useEffect, useState } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatBRL, formatMonthBR, formatMonthShortBR } from '@shared/formatters';
import {
  AUVP_BUCKETS,
  DEFAULT_AUVP_BUCKET_PERCENTS,
  type AuvpBucketKey,
  type AuvpBucketProgress,
  type AuvpBudgetSummary,
  type AuvpIncomeSource,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  Badge,
  Banner,
  Button,
  Card,
  CurrencyInput,
  Input,
  Label,
  Modal,
  ProgressBar,
  Skeleton,
  TableSkeleton,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

function getBucketVariant(
  bucket: AuvpBucketProgress
): 'success' | 'warning' | 'error' | 'accent' {
  if (bucket.kind === 'saving') {
    if (bucket.health === 'healthy') return 'success';
    return 'accent';
  }
  switch (bucket.health) {
    case 'healthy':
      return 'success';
    case 'warning':
    case 'critical':
      return 'warning';
    case 'exceeded':
      return 'error';
  }
}

function getBucketBadgeVariant(
  bucket: AuvpBucketProgress
): 'success' | 'warning' | 'error' | 'neutral' {
  if (bucket.kind === 'saving') {
    if (bucket.health === 'healthy') return 'success';
    if (bucket.health === 'warning') return 'warning';
    return 'neutral';
  }
  switch (bucket.health) {
    case 'healthy':
      return 'success';
    case 'warning':
    case 'critical':
      return 'warning';
    case 'exceeded':
      return 'error';
  }
}

export function getIncomeSourceBadgeLabel(source: AuvpIncomeSource): string {
  switch (source) {
    case 'actual':
      return 'Base: realizado';
    case 'projected':
      return 'Base: previsto';
    case 'previous_month':
      return 'Base: mês anterior';
    case 'override':
      return 'Base: manual';
    default:
      return 'Sem receita base';
  }
}

function getBucketStatusLabel(bucket: AuvpBucketProgress): string {
  if (bucket.kind === 'saving') {
    if (bucket.health === 'healthy') return 'Meta batida';
    if (bucket.health === 'warning') return 'Em andamento';
    return 'Pague-se 1º';
  }
  switch (bucket.health) {
    case 'healthy':
      return 'Dentro do teto';
    case 'warning':
      return 'Atenção (>75%)';
    case 'critical':
      return 'No limite (>95%)';
    case 'exceeded':
      return 'Estourado';
  }
}

export function AuvpBudgetSection({
  month,
  data,
  loading,
  onUpdated,
  onOpenCategories,
}: {
  month: string;
  data: AuvpBudgetSummary | null;
  loading: boolean;
  onUpdated: (next: AuvpBudgetSummary) => void;
  onOpenCategories: () => void;
}) {
  const { notify } = useToast();
  const [configOpen, setConfigOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [incomeOverrideCents, setIncomeOverrideCents] = useState(0);
  const [percents, setPercents] = useState<Record<AuvpBucketKey, number>>({
    ...DEFAULT_AUVP_BUCKET_PERCENTS,
  });

  useEffect(() => {
    if (!configOpen || !data) return;
    setIncomeOverrideCents(data.config.monthlyIncomeOverrideCents ?? 0);
    setPercents({ ...data.config.buckets });
  }, [configOpen, data]);

  const percentSum =
    Math.round(
      Object.values(percents).reduce((acc, v) => acc + (Number(v) || 0), 0) * 10
    ) / 10;
  const isSumValid = Math.abs(percentSum - 100) < 0.01;

  const restoreDefaultPercents = () => {
    setPercents({ ...DEFAULT_AUVP_BUCKET_PERCENTS });
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSumValid) {
      notify('A soma dos 6 baldes precisa ser exatamente 100%.', 'error');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.put<AuvpBudgetSummary>(
        `/api/budgets/auvp/config?month=${month}`,
        {
          monthlyIncomeOverrideCents:
            incomeOverrideCents > 0 ? incomeOverrideCents : null,
          buckets: percents,
        }
      );
      notify('Divisão do orçamento salva.');
      setConfigOpen(false);
      onUpdated(updated);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao salvar divisão do orçamento',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl col-span-2 sm:col-span-1" />
        </div>
        <Card>
          <TableSkeleton rows={6} />
        </Card>
      </div>
    );
  }

  if (!data) return null;

  const freedomBucket = data.buckets.find((b) => b.key === 'financial_freedom');
  const chartSlices = data.buckets
    .filter((b) => b.actualCents > 0)
    .map((b) => ({
      name: b.label,
      value: b.actualCents,
      color: b.color,
      percentOfIncome: b.percentOfIncome,
    }));

  const previewBaseCents =
    incomeOverrideCents > 0 ? incomeOverrideCents : data.monthIncomeCents;

  return (
    <div className="space-y-5">
      {/* KPIs do topo */}
      <div
        data-tour="auvp-kpis"
        className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4"
      >
        <Card className="p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[var(--text-muted)]">
              Renda-base do Mês
            </p>
            <button
              type="button"
              onClick={() => setConfigOpen(true)}
              className="text-[11px] font-semibold text-[var(--accent-gold)] hover:underline cursor-pointer"
            >
              Ajustar
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <p className="text-lg sm:text-2xl font-bold num text-[var(--accent-gold)] truncate">
              {formatBRL(data.incomeBaseCents)}
            </p>
            {data.incomeSource !== 'none' && (
              <Badge
                variant="neutral"
                label={getIncomeSourceBadgeLabel(data.incomeSource)}
              />
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)] mt-1 truncate num">
            {data.incomeSource === 'override'
              ? `Manual (realizado no mês: ${formatBRL(data.monthIncomeCents)})`
              : data.incomeSource === 'actual'
                ? `Receitas recebidas em ${formatMonthBR(month)}`
                : data.incomeSource === 'projected'
                  ? `Recorrentes previstas (recebido: ${formatBRL(data.monthIncomeCents)})`
                  : data.incomeSource === 'previous_month'
                    ? `Fallback de ${data.incomeReferenceMonth ? formatMonthShortBR(data.incomeReferenceMonth) : 'mês anterior'}`
                    : 'Nenhuma receita lançada ou prevista'}
          </p>
        </Card>

        <Card className="p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)]">Total Alocado</p>
          <p className="text-lg sm:text-2xl font-bold num text-[var(--text-primary)] mt-1 truncate">
            {formatBRL(data.totalAllocatedCents)}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-1 num">
            {data.overallPercentUsed}% da renda-base
          </p>
        </Card>

        <Card className="col-span-2 sm:col-span-1 p-4 sm:p-6 flex sm:block items-center justify-between gap-3">
          <div>
            <p className="text-xs text-[var(--text-muted)]">
              Liberdade Financeira
            </p>
            <p className="text-[11px] text-[var(--text-muted)] sm:hidden">
              Meta: {freedomBucket?.targetPercent ?? 25}% da renda
            </p>
          </div>
          <div className="text-right sm:text-left">
            <p
              className={`text-lg sm:text-2xl font-bold num sm:mt-1 ${
                freedomBucket?.health === 'healthy'
                  ? 'text-[var(--accent-emerald)]'
                  : 'text-[var(--accent-gold)]'
              }`}
            >
              {formatBRL(freedomBucket?.actualCents ?? 0)}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 num">
              {freedomBucket?.percentOfIncome ?? 0}% da renda (meta{' '}
              {freedomBucket?.targetPercent ?? 25}%)
            </p>
          </div>
        </Card>
      </div>

      {data.incomeBaseCents === 0 && (
        <Banner
          status="info"
          title={`Sem renda definida para ${formatMonthBR(month)}`}
          description="Lance sua receita mensal (ex.: Salário) ou informe uma renda-base fixa para o Aurum calcular os tetos e metas dos 6 baldes."
          endContent={
            <Button size="sm" onClick={() => setConfigOpen(true)}>
              Definir renda-base
            </Button>
          }
        />
      )}

      {data.unclassifiedCents > 0 && (
        <Banner
          status="warning"
          title={`${formatBRL(data.unclassifiedCents)} em ${data.unclassifiedCount} lançamento(s) sem balde definido`}
          description="Algumas despesas deste mês estão sem categoria ou em uma categoria sem balde definido. Classifique para que apareçam na tabela abaixo."
          endContent={
            <Button size="sm" variant="outline" onClick={onOpenCategories}>
              Classificar categorias
            </Button>
          }
        />
      )}

      {/* Card principal dos 6 baldes */}
      <Card data-tour="auvp-buckets">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              Divisão da Renda (6 Baldes) — {formatMonthBR(month)}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Pague-se primeiro: transferências para contas de Investimento entram automaticamente em Liberdade Financeira, e aportes em caixinhas entram em Metas.
            </p>
          </div>
          <Button variant="outline" onClick={() => setConfigOpen(true)}>
            <SlidersHorizontal className="w-4 h-4" /> Configurar % e Renda
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Rosca de distribuição */}
          <div className="lg:col-span-4 flex flex-col border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] pb-5 lg:pb-0 lg:pr-6">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
              Distribuição do Mês
            </h3>
            {chartSlices.length === 0 ? (
              <div className="h-[190px] flex items-center justify-center text-center text-xs text-[var(--text-muted)] px-4">
                Lance despesas, aportes em caixinhas ou transferências para investimentos para ver a divisão dos baldes.
              </div>
            ) : (
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartSlices}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {chartSlices.map((slice) => (
                        <Cell key={slice.name} fill={slice.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: number) => formatBRL(Number(val))}
                      contentStyle={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        borderRadius: '10px',
                        color: 'var(--text-primary)',
                        fontSize: '12px',
                        boxShadow: '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                      }}
                      itemStyle={{
                        color: 'var(--text-primary)',
                        fontWeight: 600,
                      }}
                      labelStyle={{
                        color: 'var(--text-secondary)',
                        fontWeight: 600,
                        marginBottom: '2px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="space-y-2 mt-3 pt-3 border-t border-[var(--border-subtle)]">
              {data.buckets.map((b) => (
                <div
                  key={b.key}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: b.color }}
                    />
                    <span className="text-[var(--text-secondary)] font-medium truncate">
                      {b.label}
                    </span>
                  </span>
                  <span className="num text-[var(--text-muted)] whitespace-nowrap">
                    <strong className="text-[var(--text-primary)]">
                      {b.percentOfIncome}%
                    </strong>{' '}
                    / {b.targetPercent}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Lista mobile + Tabela desktop (5 colunas) */}
          <div className="lg:col-span-8 min-w-0">
            {/* Mobile */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)] -mx-2">
              {data.buckets.map((b) => (
                <div key={b.key} className="px-2 py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: b.color }}
                      />
                      <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
                        {b.label}
                      </span>
                    </div>
                    <Badge
                      variant={getBucketBadgeVariant(b)}
                      label={getBucketStatusLabel(b)}
                    />
                  </div>

                  <div className="flex items-baseline justify-between gap-2 text-xs num">
                    <span className="font-bold text-[var(--text-primary)]">
                      {formatBRL(b.actualCents)}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      Meta: {formatBRL(b.targetCents)} ({b.targetPercent}%)
                    </span>
                  </div>

                  <ProgressBar
                    label={`Progresso de ${b.label}`}
                    isLabelHidden
                    value={Math.min(100, b.percentOfTarget)}
                    max={100}
                    variant={getBucketVariant(b)}
                  />

                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] num">
                    <span>Utilizado: {b.percentOfTarget}%</span>
                    <span>Da renda: {b.percentOfIncome}%</span>
                  </div>

                  {b.automaticCents > 0 && (
                    <p className="text-[11px] text-[var(--text-muted)] num">
                      {b.key === 'financial_freedom'
                        ? `Inclui ${formatBRL(b.automaticCents)} em transferências para investimentos`
                        : `Inclui ${formatBRL(b.automaticCents)} em aportes nas caixinhas`}
                    </p>
                  )}
                </div>
              ))}

              <div className="px-2 pt-3.5 flex items-center justify-between text-xs font-bold num">
                <span className="text-[var(--text-secondary)]">
                  Total alocado
                </span>
                <span className="text-[var(--text-primary)]">
                  {formatBRL(data.totalAllocatedCents)} /{' '}
                  {formatBRL(data.totalTargetCents)} ({data.overallPercentUsed}%)
                </span>
              </div>
            </div>

            {/* Desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                    <th className="py-3 px-3.5 rounded-l-md">Balde</th>
                    <th className="py-3 px-3.5 text-right">Realizado</th>
                    <th className="py-3 px-3.5 text-right">
                      Devo gastar / aportar
                    </th>
                    <th className="py-3 px-3.5 w-44">Utilizado</th>
                    <th className="py-3 px-3.5 text-right rounded-r-md">
                      % Renda
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                  {data.buckets.map((b) => (
                    <tr
                      key={b.key}
                      className="hover:bg-[var(--bg-surface-elevated)]/45 transition-colors"
                    >
                      <td className="py-3.5 px-3.5">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: b.color }}
                          />
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                              <span>{b.label}</span>
                              <Badge
                                variant={getBucketBadgeVariant(b)}
                                label={getBucketStatusLabel(b)}
                              />
                            </div>
                            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              {b.automaticCents > 0
                                ? b.key === 'financial_freedom'
                                  ? `Inclui ${formatBRL(b.automaticCents)} em transf. p/ investimentos`
                                  : `Inclui ${formatBRL(b.automaticCents)} em aportes de metas`
                                : b.description}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3.5 text-right num font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {formatBRL(b.actualCents)}
                      </td>
                      <td className="py-3.5 px-3.5 text-right num text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        <div>{formatBRL(b.targetCents)}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Meta {b.targetPercent}%
                        </div>
                      </td>
                      <td className="py-3.5 px-3.5">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] num text-[var(--text-secondary)]">
                            <span className="font-semibold">
                              {b.percentOfTarget}%
                            </span>
                            <span className="text-[var(--text-muted)]">
                              {b.kind === 'saving'
                                ? b.differenceCents <= 0
                                  ? 'OK'
                                  : `Falta ${formatBRL(b.differenceCents)}`
                                : b.differenceCents >= 0
                                  ? `Resta ${formatBRL(b.differenceCents)}`
                                  : `+${formatBRL(Math.abs(b.differenceCents))}`}
                            </span>
                          </div>
                          <ProgressBar
                            label={`Utilização de ${b.label}`}
                            isLabelHidden
                            value={Math.min(100, b.percentOfTarget)}
                            max={100}
                            variant={getBucketVariant(b)}
                            marks={
                              b.kind === 'expense'
                                ? [
                                    { value: 75, label: '75%' },
                                    { value: 95, label: '95%' },
                                  ]
                                : undefined
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3.5 px-3.5 text-right num font-semibold text-[var(--text-primary)] whitespace-nowrap">
                        {b.percentOfIncome}%
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[var(--border-strong)] text-xs font-bold bg-[var(--bg-surface-elevated)]/40">
                    <td className="py-3 px-3.5 text-[var(--text-primary)] uppercase tracking-wider">
                      Total consolidado
                    </td>
                    <td className="py-3 px-3.5 text-right num text-[var(--text-primary)]">
                      {formatBRL(data.totalAllocatedCents)}
                    </td>
                    <td className="py-3 px-3.5 text-right num text-[var(--accent-gold)]">
                      {formatBRL(data.totalTargetCents)} (100%)
                    </td>
                    <td className="py-3 px-3.5 num text-[var(--text-secondary)]">
                      {data.overallPercentUsed}% utilizado
                    </td>
                    <td className="py-3 px-3.5 text-right num text-[var(--text-primary)]">
                      {data.overallPercentUsed}%
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </Card>

      {/* Modal Configuração dos 6 Baldes e Renda-base */}
      <Modal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title="Configurar Divisão da Renda"
        subtitle="Ajuste sua divisão percentual (soma obrigatória de 100%) e renda-base opcional."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveConfig} className="space-y-5">
          <div>
            <Label>Renda-base mensal fixa (opcional)</Label>
            <CurrencyInput
              valueCents={incomeOverrideCents}
              onChangeCents={setIncomeOverrideCents}
              placeholder="Automático pelas receitas do mês"
            />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Deixe zerado para calcular automaticamente com base nas receitas reais lançadas em cada mês (atual:{' '}
              <span className="num font-semibold">
                {formatBRL(data.monthIncomeCents)}
              </span>
              ).
            </p>
          </div>

          <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[var(--text-primary)]">
                  Percentuais dos 6 baldes
                </span>
                <Badge
                  variant={isSumValid ? 'success' : 'error'}
                  label={`Soma: ${percentSum}%`}
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={restoreDefaultPercents}
              >
                <RotateCcw className="w-3.5 h-3.5" /> Padrão sugerido
              </Button>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
              {AUVP_BUCKETS.map((meta) => {
                const pct = percents[meta.key];
                const previewCents = Math.round(
                  (previewBaseCents * (Number(pct) || 0)) / 100
                );
                return (
                  <div
                    key={meta.key}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`auvp-pct-${meta.key}`}
                        className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>{meta.label}</span>
                      </label>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-snug">
                        {meta.description}
                      </p>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      {previewBaseCents > 0 && (
                        <span className="text-xs num font-medium text-[var(--text-secondary)] whitespace-nowrap">
                          {formatBRL(previewCents)}
                        </span>
                      )}
                      <div className="relative flex items-center w-24">
                        <Input
                          id={`auvp-pct-${meta.key}`}
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={pct}
                          onChange={(e) =>
                            setPercents((prev) => ({
                              ...prev,
                              [meta.key]: Math.max(
                                0,
                                Math.min(100, Number(e.target.value) || 0)
                              ),
                            }))
                          }
                          className="pr-7 text-right num font-semibold h-9"
                          required
                        />
                        <span className="pointer-events-none absolute right-2.5 text-xs font-bold text-[var(--text-muted)]">
                          %
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfigOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={!isSumValid} isLoading={saving}>
              Salvar divisão
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
