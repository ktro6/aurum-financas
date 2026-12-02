import React, { useEffect, useState } from 'react';
import { ArrowRight, SlidersHorizontal } from 'lucide-react';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { formatBRL } from '@shared/formatters';
import type {
  AccountWithBalance,
  EmergencyCostBasis,
  EmergencyFundStatus,
  GoalWithProgress,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  Button,
  Card,
  CollapsibleSection,
  CurrencyInput,
  Input,
  Label,
  Modal,
  ProgressBar,
  Select,
  Skeleton,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

function formatDecimalBR(value: number): string {
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: value % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  });
}

function monthUnit(value: number): string {
  return value === 1 ? 'mês' : 'meses';
}

function getStatusMeta(status: EmergencyFundStatus['status']): {
  label: string;
  dotVariant: 'success' | 'accent' | 'warning' | 'error' | 'neutral';
  barVariant: 'success' | 'accent' | 'warning' | 'error' | 'neutral';
  fillColor: string;
} {
  switch (status) {
    case 'complete':
      return {
        label: 'Meta atingida',
        dotVariant: 'success',
        barVariant: 'success',
        fillColor: 'var(--accent-emerald)',
      };
    case 'almost':
      return {
        label: 'Quase lá',
        dotVariant: 'accent',
        barVariant: 'accent',
        fillColor: 'var(--accent-gold)',
      };
    case 'building':
      return {
        label: 'Em construção',
        dotVariant: 'warning',
        barVariant: 'warning',
        fillColor: 'var(--accent-warning)',
      };
    case 'critical':
      return {
        label: 'Cobertura baixa',
        dotVariant: 'error',
        barVariant: 'error',
        fillColor: 'var(--accent-danger)',
      };
    default:
      return {
        label: 'Não configurada',
        dotVariant: 'neutral',
        barVariant: 'neutral',
        fillColor: 'var(--border-strong)',
      };
  }
}

function describeCostSource(data: EmergencyFundStatus): string {
  const basisLabel =
    data.config.costBasis === 'fixed_costs'
      ? 'Custos Fixos'
      : 'Despesas totais';
  if (data.monthlyCostSource === 'manual') {
    return 'Custo manual';
  }
  if (data.monthlyCostSource === 'current_month') {
    return `${basisLabel} · mês atual`;
  }
  if (data.monthlyCostSource === 'average') {
    return `${basisLabel} · média ${data.monthsAnalyzed}m`;
  }
  return `${basisLabel} · sem histórico`;
}

/**
 * Medidor mensal segmentado (1 segmento por mês até 12 meses).
 * Comunica quantos meses inteiros estão cobertos sem ornamento decorativo.
 */
function CoverageMeter({
  monthsCovered,
  targetMonths,
  percentComplete,
  fillColor,
  barVariant,
  showMonthTicks = false,
}: {
  monthsCovered: number;
  targetMonths: number;
  percentComplete: number;
  fillColor: string;
  barVariant: 'success' | 'accent' | 'warning' | 'error' | 'neutral';
  showMonthTicks?: boolean;
}) {
  if (targetMonths > 12) {
    return (
      <ProgressBar
        label="Cobertura da reserva de emergência"
        isLabelHidden
        value={Math.min(100, percentComplete)}
        max={100}
        variant={barVariant}
      />
    );
  }

  return (
    <div
      role="progressbar"
      aria-label="Cobertura da reserva de emergência em meses"
      aria-valuemin={0}
      aria-valuemax={targetMonths}
      aria-valuenow={Math.min(targetMonths, Number(monthsCovered.toFixed(1)))}
      className="space-y-1.5"
    >
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${targetMonths}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: targetMonths }).map((_, idx) => {
          const fillRatio = Math.max(0, Math.min(1, monthsCovered - idx));
          return (
            <div
              key={idx}
              className="h-2 rounded-[3px] bg-[var(--bg-surface-elevated)] overflow-hidden"
            >
              {fillRatio > 0 && (
                <div
                  className="h-full rounded-[3px] transition-[width] duration-300"
                  style={{
                    width: `${Math.round(fillRatio * 100)}%`,
                    backgroundColor: fillColor,
                  }}
                />
              )}
            </div>
          );
        })}
      </div>

      {showMonthTicks && (
        <div
          className="grid gap-1.5 text-[11px] num text-[var(--text-muted)]"
          style={{ gridTemplateColumns: `repeat(${targetMonths}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: targetMonths }).map((_, idx) => {
            const monthNum = idx + 1;
            const reached = monthsCovered >= monthNum;
            const showLabel =
              targetMonths <= 6 ||
              monthNum === 1 ||
              monthNum === targetMonths ||
              monthNum % 3 === 0;
            return (
              <span
                key={idx}
                className={
                  reached
                    ? 'text-[var(--text-secondary)] font-medium'
                    : undefined
                }
              >
                {showLabel ? `${monthNum}m` : ''}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function EmergencyFundCard({
  data,
  loading = false,
  accounts = [],
  goals = [],
  onUpdated,
  compact = false,
  onNavigate,
}: {
  data: EmergencyFundStatus | null;
  loading?: boolean;
  accounts?: AccountWithBalance[];
  goals?: GoalWithProgress[];
  onUpdated?: (next: EmergencyFundStatus) => void;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const { notify } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [targetMonths, setTargetMonths] = useState(6);
  const [costBasis, setCostBasis] = useState<EmergencyCostBasis>('all');
  const [lookbackMonths, setLookbackMonths] = useState(3);
  const [manualMonthlyCostCents, setManualMonthlyCostCents] = useState(0);
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [goalIds, setGoalIds] = useState<string[]>([]);

  useEffect(() => {
    if (!modalOpen || !data) return;
    setAdvancedOpen(false);
    setTargetMonths(data.config.targetMonths);
    setCostBasis(data.config.costBasis);
    setLookbackMonths(data.config.lookbackMonths);
    setManualMonthlyCostCents(data.config.manualMonthlyCostCents ?? 0);
    setAccountIds(data.config.accountIds);
    setGoalIds(data.config.goalIds);
  }, [modalOpen, data]);

  const toggleItem = (
    id: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.put<EmergencyFundStatus>(
        `/api/emergency-fund/config${data?.month ? `?month=${data.month}` : ''}`,
        {
          targetMonths,
          costBasis,
          lookbackMonths,
          manualMonthlyCostCents:
            manualMonthlyCostCents > 0 ? manualMonthlyCostCents : null,
          accountIds,
          goalIds,
        }
      );
      notify('Reserva de emergência atualizada.');
      setModalOpen(false);
      onUpdated?.(updated);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar configuração da reserva.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return (
      <Card className="w-full h-full">
        <Skeleton className="h-32 rounded-lg" />
      </Card>
    );
  }

  if (!data) return null;

  const meta = getStatusMeta(data.status);

  // Versão compacta no Dashboard — mesma linguagem limpa de Saldo Total e 6 Baldes
  if (compact) {
    return (
      <Card
        interactive={Boolean(onNavigate)}
        aria-label={onNavigate ? 'Abrir Reserva de Emergência em Metas' : undefined}
        onClick={onNavigate}
        className="w-full h-full flex flex-col justify-between gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Reserva de Emergência
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate num">
              {data.monthlyCostCents > 0
                ? `${formatBRL(data.monthlyCostCents)}/mês · ${describeCostSource(data)}`
                : describeCostSource(data)}
            </p>
          </div>
          {onNavigate && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-gold)] shrink-0">
              Ajustar <ArrowRight className="w-3.5 h-3.5" />
            </span>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <div className="num">
              {data.monthlyCostCents > 0 ? (
                <>
                  <span className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-[var(--text-primary)]">
                    {formatDecimalBR(data.monthsCovered)}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-muted)] ml-1.5">
                    de {data.config.targetMonths} {monthUnit(data.config.targetMonths)}
                  </span>
                </>
              ) : (
                <span className="text-sm font-semibold text-[var(--text-muted)]">
                  Sem custo mensal base
                </span>
              )}
            </div>
            <span className="text-xs font-semibold num text-[var(--text-secondary)]">
              {formatBRL(data.currentReserveCents)}
              {data.targetReserveCents > 0 && (
                <span className="text-[var(--text-muted)] font-normal">
                  {' '}
                  / {formatBRL(data.targetReserveCents)}
                </span>
              )}
            </span>
          </div>

          <CoverageMeter
            monthsCovered={data.monthsCovered}
            targetMonths={data.config.targetMonths}
            percentComplete={data.percentComplete}
            fillColor={meta.fillColor}
            barVariant={meta.barVariant}
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)] text-xs">
          <span className="inline-flex items-center gap-2 text-[var(--text-secondary)] font-medium">
            <StatusDot variant={meta.dotVariant} label={meta.label} />
            <span>{meta.label}</span>
          </span>
          <span className="num text-[var(--text-muted)]">
            {!data.isConfigured ? (
              'Vincule contas em Metas'
            ) : data.monthlyCostCents === 0 ? (
              'Defina o custo em Metas'
            ) : data.missingCents > 0 ? (
              <>
                Faltam{' '}
                <strong className="text-[var(--text-primary)]">
                  {formatBRL(data.missingCents)}
                </strong>
              </>
            ) : (
              <strong className="text-[var(--accent-emerald)]">
                {formatDecimalBR(data.percentComplete)}% coberto
              </strong>
            )}
          </span>
        </div>
      </Card>
    );
  }

  // Versão completa na página Metas
  return (
    <>
      <Card className="mb-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                Reserva de Emergência
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <StatusDot variant={meta.dotVariant} label={meta.label} />
                <span>{meta.label}</span>
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 num">
              {describeCostSource(data)} · meta de {data.config.targetMonths}{' '}
              {data.config.targetMonths === 1 ? 'mês' : 'meses'}
            </p>
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setModalOpen(true)}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> Configurar
          </Button>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="flex items-baseline gap-2 num">
              {data.monthlyCostCents > 0 ? (
                <>
                  <span className="text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
                    {formatDecimalBR(data.monthsCovered)} {monthUnit(data.monthsCovered)}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    de {data.config.targetMonths} {monthUnit(data.config.targetMonths)}
                  </span>
                </>
              ) : (
                <span className="text-base font-semibold text-[var(--text-muted)]">
                  Sem custo mensal base
                </span>
              )}
            </div>

            <div className="text-right num">
              <span className="text-base font-bold text-[var(--text-primary)]">
                {formatBRL(data.currentReserveCents)}
              </span>
              {data.targetReserveCents > 0 && (
                <span className="text-xs text-[var(--text-muted)] ml-1.5">
                  de {formatBRL(data.targetReserveCents)} ({formatDecimalBR(data.percentComplete)}%)
                </span>
              )}
            </div>
          </div>

          <CoverageMeter
            monthsCovered={data.monthsCovered}
            targetMonths={data.config.targetMonths}
            percentComplete={data.percentComplete}
            fillColor={meta.fillColor}
            barVariant={meta.barVariant}
            showMonthTicks
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-[var(--border-subtle)] text-xs">
          <div>
            <p className="text-[var(--text-muted)]">Custo mensal base</p>
            <p className="text-sm font-bold num text-[var(--text-primary)] mt-0.5">
              {data.monthlyCostCents > 0
                ? formatBRL(data.monthlyCostCents)
                : 'Sem base ainda'}
            </p>
          </div>

          <div>
            <p className="text-[var(--text-muted)]">
              {data.missingCents > 0 ? 'Falta para a meta' : 'Situação'}
            </p>
            <p
              className={`text-sm font-bold num mt-0.5 ${
                data.status === 'complete'
                  ? 'text-[var(--accent-emerald)]'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {data.monthlyCostCents === 0
                ? 'Defina um custo ou lance despesas'
                : data.missingCents > 0
                  ? formatBRL(data.missingCents)
                  : 'Meta atingida'}
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[var(--text-muted)]">Contas e metas vinculadas</p>
              {!data.isConfigured && (
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="text-xs font-semibold text-[var(--accent-gold)] hover:underline cursor-pointer"
                >
                  Vincular
                </button>
              )}
            </div>
            {data.sources.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)] mt-0.5">
                Nenhuma fonte selecionada
              </p>
            ) : (
              <p className="text-sm font-medium text-[var(--text-primary)] mt-0.5 num leading-relaxed">
                {data.sources
                  .map((src) => `${src.name} (${formatBRL(src.balanceCents)})`)
                  .join(' · ')}
              </p>
            )}
          </div>
        </div>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Configurar Reserva de Emergência"
        subtitle="Defina quantos meses de custo de vida deseja cobrir e quais contas ou metas compõem a reserva."
      >
        <form onSubmit={handleSave} className="space-y-5">
          <div className="space-y-2.5">
            <Label htmlFor="ef-target-months">
              Meta em meses de custo de vida
            </Label>
            <SegmentedControl
              label="Presets de meses de reserva"
              value={[3, 6, 9, 12].includes(targetMonths) ? String(targetMonths) : ''}
              layout="fill"
              size="sm"
              onChange={(val) => setTargetMonths(Number(val))}
            >
              <SegmentedControlItem value="3" label="3 meses" />
              <SegmentedControlItem value="6" label="6 meses" />
              <SegmentedControlItem value="9" label="9 meses" />
              <SegmentedControlItem value="12" label="12 meses" />
            </SegmentedControl>
            <Input
              id="ef-target-months"
              type="number"
              min={1}
              max={36}
              value={targetMonths}
              onChange={(e) =>
                setTargetMonths(
                  Math.max(1, Math.min(36, Number(e.target.value) || 1))
                )
              }
              required
            />
          </div>

          <div className="space-y-4 pt-3 border-t border-[var(--border-subtle)]">
            <div>
              <Label>Contas que compõem a reserva</Label>
              {accounts.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Cadastre uma conta na Carteira para vinculá-la aqui.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] max-h-44 overflow-y-auto">
                  {accounts.map((acc) => {
                    const checked = accountIds.includes(acc.id);
                    return (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between gap-3 py-2.5 px-1"
                      >
                        <CheckboxInput
                          size="sm"
                          label={acc.name}
                          value={checked}
                          onChange={() => toggleItem(acc.id, setAccountIds)}
                        />
                        <span className="num text-xs font-semibold text-[var(--text-secondary)] shrink-0">
                          {formatBRL(acc.currentBalanceCents)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {goals.length > 0 && (
              <div>
                <Label>Ou metas / caixinhas dedicadas</Label>
                <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] max-h-40 overflow-y-auto">
                  {goals
                    .filter((g) => g.status !== 'archived')
                    .map((goal) => {
                      const alreadyCoveredByAccount = Boolean(
                        goal.linkedAccountId &&
                          accountIds.includes(goal.linkedAccountId)
                      );
                      const checked =
                        !alreadyCoveredByAccount && goalIds.includes(goal.id);
                      return (
                        <div
                          key={goal.id}
                          className="flex items-center justify-between gap-3 py-2.5 px-1"
                        >
                          <CheckboxInput
                            size="sm"
                            label={goal.name}
                            description={
                              alreadyCoveredByAccount
                                ? 'Conta vinculada já selecionada acima'
                                : undefined
                            }
                            value={checked}
                            isDisabled={alreadyCoveredByAccount}
                            onChange={() => toggleItem(goal.id, setGoalIds)}
                          />
                          <span className="num text-xs font-semibold text-[var(--text-secondary)] shrink-0">
                            {formatBRL(goal.savedAmountCents)}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          <CollapsibleSection
            title="Avançado"
            hint="Base do custo, janela da média e custo manual"
            isOpen={advancedOpen}
            onOpenChange={setAdvancedOpen}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <Label>Base do custo mensal</Label>
                <Select
                  value={costBasis}
                  onChange={(e) =>
                    setCostBasis(e.target.value as EmergencyCostBasis)
                  }
                >
                  <option value="all">Despesas totais do mês</option>
                  <option value="fixed_costs">Apenas Custos Fixos</option>
                </Select>
              </div>
              <div>
                <Label>Janela da média</Label>
                <Select
                  value={lookbackMonths}
                  onChange={(e) => setLookbackMonths(Number(e.target.value))}
                >
                  <option value={3}>Últimos 3 meses</option>
                  <option value={6}>Últimos 6 meses</option>
                  <option value={12}>Últimos 12 meses</option>
                </Select>
              </div>
            </div>

            <div>
              <Label>Custo mensal manual (opcional)</Label>
              <CurrencyInput
                valueCents={manualMonthlyCostCents}
                onChangeCents={setManualMonthlyCostCents}
                placeholder="Automático pelas despesas"
              />
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Deixe zerado para usar automaticamente a média das suas despesas reais.
              </p>
            </div>
          </CollapsibleSection>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" isLoading={saving}>
              Salvar reserva
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
