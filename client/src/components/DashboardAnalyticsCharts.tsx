import React, { useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { formatBRL, formatMonthBR } from '@shared/formatters';
import type { DashboardData } from '@shared/types';
import { Button } from '@/components/ui/primitives';

export function DashboardAnalyticsCharts({
  data,
  month,
  onNavigateToInvoices,
}: {
  data: DashboardData | null;
  month: string;
  onNavigateToInvoices: () => void;
}) {
  const [chartType, setChartType] = useState<'donut' | 'bar'>('donut');

  return (
    <div className="space-y-6 pt-2">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 border-t border-[var(--border-subtle)] pt-5">
        {/* Evolução 6 meses */}
        <div className="lg:col-span-7">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Receitas vs. Despesas
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Últimos 6 meses · sem transferências nem pagamentos de fatura
              </p>
            </div>
            <TrendingUp className="w-4 h-4 text-[var(--accent-gold)]" />
          </div>

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={(data?.evolutionLast6Months ?? []).map((d) => ({
                  label: d.label,
                  Receitas: d.incomeCents / 100,
                  Despesas: d.expenseCents / 100,
                }))}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                barGap={6}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border-subtle)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                  axisLine={{ stroke: 'var(--border-subtle)' }}
                  tickLine={false}
                />
                <YAxis
                  width={48}
                  tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) =>
                    Number(v) >= 1000
                      ? `${(Number(v) / 1000).toFixed(Number(v) % 1000 === 0 ? 0 : 1)}k`
                      : `${v}`
                  }
                />
                <RechartsTooltip
                  cursor={{
                    fill: 'var(--bg-surface-elevated)',
                    opacity: 0.45,
                  }}
                  formatter={(value: number) =>
                    formatBRL(Math.round(Number(value) * 100))
                  }
                  contentStyle={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                    borderRadius: '10px',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                    boxShadow: '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                  }}
                  itemStyle={{
                    fontWeight: 600,
                  }}
                  labelStyle={{
                    color: 'var(--text-secondary)',
                    fontWeight: 600,
                    marginBottom: '2px',
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
                />
                <Bar
                  dataKey="Receitas"
                  fill="var(--accent-emerald)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={26}
                />
                <Bar
                  dataKey="Despesas"
                  fill="var(--accent-danger)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={26}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Despesas por categoria com alternador Rosca / Barras */}
        <div className="lg:col-span-5 flex flex-col lg:border-l lg:border-[var(--border-subtle)] lg:pl-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Despesas por Categoria
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {formatMonthBR(month)}
              </p>
            </div>
            <SegmentedControl
              label="Formato do gráfico de despesas"
              value={chartType}
              size="sm"
              onChange={(val) => setChartType(val as 'donut' | 'bar')}
            >
              <SegmentedControlItem value="donut" label="Rosca" />
              <SegmentedControlItem value="bar" label="Barras" />
            </SegmentedControl>
          </div>

          {!data || data.expensesByCategory.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-sm text-[var(--text-muted)]">
              Nenhuma despesa registrada neste mês.
            </div>
          ) : chartType === 'donut' ? (
            <div className="flex-1 flex flex-col">
              <div className="h-[175px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.expensesByCategory}
                      dataKey="totalCents"
                      nameKey="categoryName"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {data.expensesByCategory.map((entry, index) => (
                        <Cell key={index} fill={entry.color} />
                      ))}
                    </Pie>
                    <RechartsTooltip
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
              <div className="space-y-2 mt-3 max-h-[120px] overflow-y-auto pr-1">
                {data.expensesByCategory.map((item) => (
                  <div
                    key={item.categoryName}
                    className="flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate text-[var(--text-secondary)] font-medium">
                        {item.categoryName}
                      </span>
                    </div>
                    <span className="num font-semibold text-[var(--text-primary)] whitespace-nowrap ml-2">
                      {formatBRL(item.totalCents)}{' '}
                      <span className="text-[var(--text-muted)] font-normal">
                        ({item.percent}%)
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3 flex-1 overflow-y-auto pr-1 max-h-[260px]">
              {data.expensesByCategory.map((item) => (
                <div key={item.categoryName}>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)] font-semibold">
                      {item.categoryName}
                    </span>
                    <span className="num text-[var(--text-primary)] font-semibold">
                      {formatBRL(item.totalCents)}{' '}
                      <span className="text-[var(--text-muted)] font-normal">
                        ({item.percent}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-surface-elevated)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, item.percent)}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Previsão de Faturas dos próximos 6 meses */}
      <div className="border-t border-[var(--border-subtle)] pt-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[var(--accent-gold)]" />
              Previsão de Faturas
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Próximos 6 meses · parcelas lançadas + recorrências ativas
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={onNavigateToInvoices}
          >
            Ver faturas
          </Button>
        </div>

        <div className="h-[210px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={(data?.upcomingInvoices ?? []).map((item) => ({
                label: item.label,
                Previsto: item.totalCents / 100,
              }))}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                axisLine={{ stroke: 'var(--border-subtle)' }}
                tickLine={false}
              />
              <YAxis
                width={48}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) =>
                  Number(v) >= 1000
                    ? `${(Number(v) / 1000).toFixed(Number(v) % 1000 === 0 ? 0 : 1)}k`
                    : `${v}`
                }
              />
              <RechartsTooltip
                cursor={{
                  fill: 'var(--bg-surface-elevated)',
                  opacity: 0.45,
                }}
                formatter={(val: number) =>
                  formatBRL(Math.round(Number(val) * 100))
                }
                contentStyle={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  borderRadius: '10px',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  boxShadow: '0 10px 28px -8px rgba(0, 0, 0, 0.45)',
                }}
                itemStyle={{
                  color: 'var(--accent-gold)',
                  fontWeight: 600,
                }}
                labelStyle={{
                  color: 'var(--text-secondary)',
                  fontWeight: 600,
                  marginBottom: '2px',
                }}
              />
              <Bar
                dataKey="Previsto"
                fill="var(--accent-gold)"
                radius={[6, 6, 0, 0]}
                maxBarSize={36}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
