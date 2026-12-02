import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Copy,
  Pencil,
  PieChart,
  Plus,
  Tag,
  Trash2,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  addMonthsYM,
  formatBRL,
  formatMonthBR,
  getCurrentYearMonth,
} from '@shared/formatters';
import {
  AUVP_BUCKETS,
  AUVP_BUCKET_LABELS,
  type AuvpBucketKey,
  type AuvpBudgetSummary,
  type BudgetProgressItem,
  type CategoryItem,
  type CategoryType,
} from '@shared/types';
import { api } from '@/lib/api';
import { AVAILABLE_ICONS, COLOR_SWATCHES, DynamicIcon } from '@/lib/icons';
import { AuvpBudgetSection } from '@/components/AuvpBudgetSection';
import { MonthPicker } from '@/components/layout/MonthPicker';
import {
  Button,
  Card,
  CurrencyInput,
  EmptyState,
  Input,
  Label,
  Modal,
  Select,
  SubNavTabs,
  TableSkeleton,
} from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

type BudgetTab = 'divisao' | 'orcamento' | 'categorias';
const VALID_BUDGET_TABS: BudgetTab[] = ['divisao', 'orcamento', 'categorias'];

function normalizeBudgetTab(raw: string | null): BudgetTab {
  if (raw === 'orcamento' || raw === 'categorias') return raw;
  return 'divisao';
}

function getHealthVariant(
  health: BudgetProgressItem['health']
): 'success' | 'warning' | 'error' {
  switch (health) {
    case 'healthy':
      return 'success';
    case 'warning':
    case 'critical':
      return 'warning';
    case 'exceeded':
      return 'error';
  }
}

function getHealthBarColor(health: BudgetProgressItem['health']): string {
  switch (health) {
    case 'healthy':
      return 'var(--accent-emerald)';
    case 'warning':
      return 'var(--accent-warning)';
    case 'critical':
      return '#F97316';
    case 'exceeded':
      return 'var(--accent-danger)';
  }
}

function getHealthLabel(health: BudgetProgressItem['health']): string {
  switch (health) {
    case 'healthy':
      return 'Dentro do teto';
    case 'warning':
      return 'Atenção (>75%)';
    case 'critical':
      return 'No limite (>95%)';
    case 'exceeded':
      return 'Estourado (>100%)';
  }
}

export function BudgetPage({ refreshKey }: { refreshKey: number }) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab');
  const [tab, setTabState] = useState<BudgetTab>(() => normalizeBudgetTab(paramTab));

  useEffect(() => {
    if (!paramTab) return;
    const normalized = normalizeBudgetTab(paramTab);
    if (VALID_BUDGET_TABS.includes(normalized) && normalized !== tab) {
      setTabState(normalized);
    }
  }, [paramTab, tab]);

  const setTab = (next: BudgetTab) => {
    setTabState(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const [month, setMonth] = useState(getCurrentYearMonth());
  const [catTypeFilter, setCatTypeFilter] = useState<CategoryType>('expense');

  const [auvpBudget, setAuvpBudget] = useState<AuvpBudgetSummary | null>(null);
  const [budgets, setBudgets] = useState<BudgetProgressItem[]>([]);
  const [totalLimitCents, setTotalLimitCents] = useState(0);
  const [totalSpentCents, setTotalSpentCents] = useState(0);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal de Orçamento
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetForm, setBudgetForm] = useState({
    categoryId: '',
    limitCents: 100000,
  });

  // Modal de Categoria
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryItem | null>(null);
  const [catForm, setCatForm] = useState({
    name: '',
    type: 'expense' as CategoryType,
    parentId: '',
    color: '#DDB15B',
    icon: 'tag',
    auvpBucket: '' as AuvpBucketKey | '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [auvpRes, bRes, cRes] = await Promise.all([
        api.get<AuvpBudgetSummary>(`/api/budgets/auvp?month=${month}`),
        api.get<{
          items: BudgetProgressItem[];
          totalLimitCents: number;
          totalSpentCents: number;
        }>(`/api/budgets?month=${month}`),
        api.get<{ categories: CategoryItem[] }>('/api/categories'),
      ]);
      setAuvpBudget(auvpRes);
      setBudgets(bRes.items);
      setTotalLimitCents(bRes.totalLimitCents);
      setTotalSpentCents(bRes.totalSpentCents);
      setCategories(cRes.categories);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar orçamento', 'error');
    } finally {
      setLoading(false);
    }
  }, [month, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const expenseCategories = categories.filter(
    (c) => c.type === 'expense' && !c.archived
  );
  const parentExpenseCategories = expenseCategories.filter((c) => !c.parentId);

  const openAddBudget = (preset?: BudgetProgressItem) => {
    if (preset) {
      setBudgetForm({
        categoryId: preset.categoryId,
        limitCents: preset.limitCents,
      });
    } else {
      const firstAvailable = parentExpenseCategories.find(
        (c) => !budgets.some((b) => b.categoryId === c.id)
      );
      setBudgetForm({
        categoryId: firstAvailable?.id || parentExpenseCategories[0]?.id || '',
        limitCents: 100000,
      });
    }
    setBudgetModalOpen(true);
  };

  const saveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/budgets', {
        categoryId: budgetForm.categoryId,
        month,
        limitCents: budgetForm.limitCents,
      });
      notify('Teto de gastos salvo.');
      setBudgetModalOpen(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar orçamento', 'error');
    }
  };

  const deleteBudget = async (b: BudgetProgressItem) => {
    const ok = await confirm({
      title: `Remover teto de "${b.categoryName}"?`,
      description: `O limite mensal de ${formatBRL(b.limitCents)} para ${formatMonthBR(month)} será removido. Seus lançamentos não serão afetados.`,
      actionLabel: 'Remover teto',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/budgets/${b.id}`);
      notify('Orçamento removido.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover', 'error');
    }
  };

  const copyPrevMonth = async () => {
    const prev = addMonthsYM(month, -1);
    try {
      const res = await api.post<{ copied: number }>('/api/budgets/copy', {
        fromMonth: prev,
        toMonth: month,
      });
      notify(
        res.copied > 0
          ? `${res.copied} teto(s) copiado(s) de ${formatMonthBR(prev)}!`
          : `Nenhum teto novo para copiar de ${formatMonthBR(prev)}.`
      );
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao copiar orçamento', 'error');
    }
  };

  // Categorias
  const openCreateCat = (parentId = '') => {
    setEditingCat(null);
    setCatForm({
      name: '',
      type: catTypeFilter,
      parentId,
      color: '#DDB15B',
      icon: 'tag',
      auvpBucket: '',
    });
    setCatModalOpen(true);
  };

  const openEditCat = (cat: CategoryItem) => {
    setEditingCat(cat);
    setCatForm({
      name: cat.name,
      type: cat.type,
      parentId: cat.parentId || '',
      color: cat.color,
      icon: cat.icon,
      auvpBucket: cat.auvpBucket || '',
    });
    setCatModalOpen(true);
  };

  const saveCat = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...catForm,
        parentId: catForm.parentId || null,
        auvpBucket:
          catForm.type === 'expense' ? catForm.auvpBucket || null : null,
      };
      if (editingCat) {
        await api.put(`/api/categories/${editingCat.id}`, payload);
        notify('Categoria atualizada.');
      } else {
        await api.post('/api/categories', payload);
        notify('Categoria criada.');
      }
      setCatModalOpen(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar categoria', 'error');
    }
  };

  const deleteCat = async (cat: CategoryItem) => {
    const ok = await confirm({
      title: `Excluir categoria "${cat.name}"?`,
      description:
        'A categoria será removida. Lançamentos vinculados permanecerão salvos, porém sem esta classificação.',
      actionLabel: 'Excluir categoria',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/categories/${cat.id}`);
      notify('Categoria excluída.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir', 'error');
    }
  };

  const overallPercent =
    totalLimitCents > 0
      ? Math.round((totalSpentCents / totalLimitCents) * 1000) / 10
      : 0;

  const filteredParents = categories.filter(
    (c) => c.type === catTypeFilter && !c.parentId
  );

  return (
    <div>
      <SubNavTabs
        title="Orçamento e Categorias"
        dataTour="budget-tabs"
        tabs={[
          { id: 'divisao', label: 'Divisão da Renda (%)' },
          { id: 'orcamento', label: 'Tetos por Categoria' },
          { id: 'categorias', label: 'Categorias & Subcategorias' },
        ]}
        active={tab}
        onChange={setTab}
        rightSlot={<MonthPicker month={month} onChange={setMonth} />}
      />

      {tab === 'divisao' && (
        <AuvpBudgetSection
          month={month}
          data={auvpBudget}
          loading={loading}
          onUpdated={setAuvpBudget}
          onOpenCategories={() => {
            setCatTypeFilter('expense');
            setTab('categorias');
          }}
        />
      )}

      {tab === 'orcamento' && (
        <div className="space-y-5">
          {/* Resumo consolidado do orçamento — 2 colunas + Margem full no mobile */}
          <div
            data-tour="budget-caps-kpis"
            className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4"
          >
            <Card className="p-4 sm:p-6">
              <p className="text-xs text-[var(--text-muted)]">Teto Planejado</p>
              <p className="text-lg sm:text-2xl font-bold num text-[var(--accent-gold)] mt-1 truncate">
                {formatBRL(totalLimitCents)}
              </p>
            </Card>
            <Card className="p-4 sm:p-6">
              <p className="text-xs text-[var(--text-muted)]">Realizado</p>
              <p className="text-lg sm:text-2xl font-bold num text-[var(--text-primary)] mt-1 truncate">
                {formatBRL(totalSpentCents)}
              </p>
              <p className="text-xs text-[var(--text-muted)] mt-1 num">
                {overallPercent}% usado
              </p>
            </Card>
            <Card className="col-span-2 sm:col-span-1 p-4 sm:p-6 flex sm:block items-center justify-between">
              <p className="text-xs text-[var(--text-muted)]">Margem Disponível</p>
              <p
                className="text-lg sm:text-2xl font-bold num sm:mt-1"
                style={{
                  color:
                    totalLimitCents - totalSpentCents >= 0
                      ? 'var(--accent-emerald)'
                      : 'var(--accent-danger)',
                }}
              >
                {formatBRL(totalLimitCents - totalSpentCents)}
              </p>
            </Card>
          </div>

          <Card data-tour="budget-caps-list">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  Tetos por Categoria — {formatMonthBR(month)}
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Verde até 75% • Amarelo até 95% • Vermelho acima de 100%. Categorias pai somam automaticamente suas subcategorias.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={copyPrevMonth}>
                  <Copy className="w-4 h-4" /> Copiar mês anterior
                </Button>
                <Button onClick={() => openAddBudget()}>
                  <Plus className="w-4 h-4" /> Definir teto
                </Button>
              </div>
            </div>

            {loading ? (
              <TableSkeleton rows={4} />
            ) : budgets.length === 0 ? (
              <EmptyState
                icon={<PieChart className="w-6 h-6" />}
                title="Nenhum teto definido para este mês"
                description="Defina limites de gastos por categoria ou copie o orçamento do mês anterior."
                action={
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={copyPrevMonth}>
                      Copiar mês anterior
                    </Button>
                    <Button onClick={() => openAddBudget()}>
                      <Plus className="w-4 h-4" /> Definir primeiro teto
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] -mx-6">
                {budgets.map((b) => {
                  const barColor = getHealthBarColor(b.health);
                  const barWidth = Math.min(100, b.percentUsed);
                  return (
                    <div
                      key={b.id}
                      className="px-6 py-4 hover:bg-[var(--bg-surface-elevated)]/45 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 mb-2.5">
                        <div className="flex items-center gap-3">
                          <span
                            className="w-9 h-9 rounded-lg flex items-center justify-center"
                            style={{
                              backgroundColor: `${b.categoryColor}22`,
                              color: b.categoryColor,
                            }}
                          >
                            <DynamicIcon name={b.categoryIcon} className="w-4 h-4" />
                          </span>
                          <div>
                            <div className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                              <span>{b.categoryName}</span>
                              <Badge
                                variant={getHealthVariant(b.health)}
                                label={getHealthLabel(b.health)}
                              />
                            </div>
                            <div className="text-xs text-[var(--text-muted)] font-mono">
                              Gasto: {formatBRL(b.spentCents)} de {formatBRL(b.limitCents)} (
                              {b.percentUsed}%)
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {b.remainingCents >= 0 ? 'Restante' : 'Excedido'}
                            </div>
                            <div
                              className="font-mono text-sm font-bold"
                              style={{ color: barColor }}
                            >
                              {formatBRL(Math.abs(b.remainingCents))}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="gold"
                            onClick={() => openAddBudget(b)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteBudget(b)}
                          >
                            <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                          </Button>
                        </div>
                      </div>

                      <ProgressBar
                        label={`Consumo do teto de ${b.categoryName}`}
                        isLabelHidden
                        value={barWidth}
                        max={100}
                        variant={getHealthVariant(b.health)}
                        marks={[
                          { value: 75, label: '75%' },
                          { value: 95, label: '95%' },
                        ]}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ABA CATEGORIAS */}
      {tab === 'categorias' && (
        <Card data-tour="budget-categories-card" className="p-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <SegmentedControl
              label="Filtrar categorias por tipo"
              value={catTypeFilter}
              size="sm"
              onChange={(val) => setCatTypeFilter(val as CategoryType)}
            >
              <SegmentedControlItem value="expense" label="Despesas" />
              <SegmentedControlItem value="income" label="Receitas" />
            </SegmentedControl>
            <Button onClick={() => openCreateCat('')}>
              <Plus className="w-4 h-4" /> Nova categoria
            </Button>
          </div>

          {/* Lista mobile nativa para categorias e subcategorias */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {filteredParents.map((parent) => {
              const subs = categories.filter((c) => c.parentId === parent.id);
              return (
                <div key={parent.id} className="px-4 py-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${parent.color}22`,
                          color: parent.color,
                        }}
                      >
                        <DynamicIcon name={parent.icon} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <span className="font-semibold text-sm text-[var(--text-primary)] truncate block">
                          {parent.name}
                        </span>
                        {parent.type === 'expense' && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {parent.auvpBucket
                              ? `Balde: ${AUVP_BUCKET_LABELS[parent.auvpBucket]}`
                              : 'Sem balde'}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEditCat(parent)}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteCat(parent)}
                        aria-label="Excluir categoria"
                      >
                        <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {subs.map((sub) => (
                      <span
                        key={sub.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: sub.color }}
                        />
                        <span>{sub.name}</span>
                        <button
                          type="button"
                          onClick={() => openEditCat(sub)}
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--accent-gold)] cursor-pointer"
                          aria-label={`Editar ${sub.name}`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteCat(sub)}
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--accent-danger)] cursor-pointer"
                          aria-label={`Excluir ${sub.name}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => openCreateCat(parent.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:border-[var(--accent-gold)] hover:text-[var(--accent-gold)] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Subcategoria
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto px-4 pb-5">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                  <th className="py-3 px-4 rounded-l-md">Categoria</th>
                  <th className="py-3 px-4">Subcategorias</th>
                  <th className="py-3 px-4 text-right rounded-r-md">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                {filteredParents.map((parent) => {
                  const subs = categories.filter((c) => c.parentId === parent.id);
                  return (
                    <tr key={parent.id}>
                      <td className="py-4 px-4 align-top">
                        <div className="flex items-center gap-3">
                          <span
                            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: `${parent.color}22`,
                              color: parent.color,
                            }}
                          >
                            <DynamicIcon name={parent.icon} className="w-4 h-4" />
                          </span>
                          <div>
                            <span className="font-semibold text-[var(--text-primary)] block">
                              {parent.name}
                            </span>
                            {parent.type === 'expense' && (
                              <span className="text-[11px] text-[var(--text-muted)]">
                                {parent.auvpBucket
                                  ? `Balde: ${AUVP_BUCKET_LABELS[parent.auvpBucket]}`
                                  : 'Sem balde'}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          {subs.map((sub) => (
                            <span
                              key={sub.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                            >
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: sub.color }}
                              />
                              <span>
                                {sub.name}
                                {sub.auvpBucket ? (
                                  <span className="text-[10px] text-[var(--accent-gold)] ml-1">
                                    ({AUVP_BUCKET_LABELS[sub.auvpBucket]})
                                  </span>
                                ) : null}
                              </span>
                              <button
                                type="button"
                                onClick={() => openEditCat(sub)}
                                className="text-[var(--text-muted)] hover:text-[var(--accent-gold)] cursor-pointer"
                                title="Editar subcategoria"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteCat(sub)}
                                className="text-[var(--text-muted)] hover:text-[var(--accent-danger)] cursor-pointer"
                                title="Excluir subcategoria"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => openCreateCat(parent.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:border-[var(--accent-gold)] hover:text-[var(--accent-gold)] cursor-pointer"
                          >
                            <Plus className="w-3 h-3" /> Subcategoria
                          </button>
                        </div>
                      </td>
                      <td className="py-4 px-4 align-top">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="gold"
                            onClick={() => openEditCat(parent)}
                          >
                            <Pencil className="w-3.5 h-3.5" /> Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteCat(parent)}
                          >
                            <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Modal Teto de Orçamento */}
      <Modal
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        title="Definir teto mensal"
        subtitle={`Referência: ${formatMonthBR(month)}`}
      >
        <form onSubmit={saveBudget} className="space-y-4">
          <div>
            <Label>Categoria de despesa</Label>
            <Select
              value={budgetForm.categoryId}
              onChange={(e) =>
                setBudgetForm({ ...budgetForm, categoryId: e.target.value })
              }
              required
            >
              <option value="">Selecione</option>
              {parentExpenseCategories.map((p) => {
                const subs = expenseCategories.filter((c) => c.parentId === p.id);
                return (
                  <React.Fragment key={p.id}>
                    <option value={p.id}>{p.name}</option>
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>
                        &nbsp;&nbsp;↳ {s.name}
                      </option>
                    ))}
                  </React.Fragment>
                );
              })}
            </Select>
          </div>
          <div>
            <Label>Limite máximo do mês</Label>
            <CurrencyInput
              valueCents={budgetForm.limitCents}
              onChangeCents={(c) =>
                setBudgetForm({ ...budgetForm, limitCents: c })
              }
              required
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setBudgetModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar teto</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Categoria */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCat ? 'Editar categoria' : 'Nova categoria'}
      >
        <form onSubmit={saveCat} className="space-y-4">
          <div>
            <Label>Nome</Label>
            <Input
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
              placeholder="Ex: Pets, Investimentos, Delivery..."
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Tipo</Label>
              <Select
                value={catForm.type}
                onChange={(e) =>
                  setCatForm({
                    ...catForm,
                    type: e.target.value as CategoryType,
                    parentId: '',
                  })
                }
                disabled={Boolean(editingCat)}
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </Select>
            </div>
            <div>
              <Label>Categoria pai (opcional)</Label>
              <Select
                value={catForm.parentId}
                onChange={(e) =>
                  setCatForm({ ...catForm, parentId: e.target.value })
                }
              >
                <option value="">Categoria principal</option>
                {categories
                  .filter(
                    (c) =>
                      c.type === catForm.type &&
                      !c.parentId &&
                      c.id !== editingCat?.id
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            </div>
          </div>
          {catForm.type === 'expense' && (
            <div>
              <Label>Balde do Orçamento</Label>
              <Select
                value={catForm.auvpBucket}
                onChange={(e) =>
                  setCatForm({
                    ...catForm,
                    auvpBucket: e.target.value as AuvpBucketKey | '',
                  })
                }
              >
                <option value="">
                  {catForm.parentId
                    ? 'Herdar da categoria pai'
                    : 'Sem balde definido'}
                </option>
                {AUVP_BUCKETS.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label} ({b.defaultPercent}% padrão)
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label>Cor</Label>
            <div className="flex flex-wrap gap-2">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Selecionar cor ${c}`}
                  aria-pressed={catForm.color === c}
                  onClick={() => setCatForm({ ...catForm, color: c })}
                  className="w-7 h-7 rounded-full cursor-pointer"
                  style={{
                    backgroundColor: c,
                    outline: catForm.color === c ? '2px solid white' : 'none',
                  }}
                />
              ))}
            </div>
          </div>
          <div>
            <Label>Ícone</Label>
            <div className="grid grid-cols-8 gap-2">
              {AVAILABLE_ICONS.map((iconName) => (
                <button
                  key={iconName}
                  type="button"
                  aria-label={`Selecionar ícone ${iconName}`}
                  aria-pressed={catForm.icon === iconName}
                  onClick={() => setCatForm({ ...catForm, icon: iconName })}
                  className={`p-2 rounded-lg border flex items-center justify-center cursor-pointer ${
                    catForm.icon === iconName
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  <DynamicIcon name={iconName} className="w-4 h-4" />
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCatModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">
              <Tag className="w-4 h-4" /> Salvar categoria
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
