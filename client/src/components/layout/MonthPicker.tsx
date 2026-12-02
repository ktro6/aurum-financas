import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { addMonthsYM, formatMonthBR, getCurrentYearMonth } from '@shared/formatters';

export function BrlBadge({ className = '' }: { className?: string }) {
  return (
    <Tooltip content="Moeda padrão: Real Brasileiro (BRL)" placement="below">
      <div
        className={`inline-flex items-center gap-2 h-9 sm:h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold tracking-wider text-[var(--text-primary)] select-none shrink-0 ${className}`}
      >
        <svg
          viewBox="0 0 28 20"
          className="w-5 h-3.5 rounded-[2px] shrink-0"
          aria-hidden="true"
        >
          <rect width="28" height="20" fill="#009B3A" />
          <polygon points="14,2 26,10 14,18 2,10" fill="#FFDF00" />
          <circle cx="14" cy="10" r="4.2" fill="#002776" />
          <path
            d="M10.3 9.2 Q14 7.6 17.7 10.6"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="0.9"
          />
        </svg>
        <span>BRL</span>
      </div>
    </Tooltip>
  );
}

export function MonthPicker({
  month,
  onChange,
  showBrlBadge = false,
}: {
  month: string;
  onChange: (nextMonth: string) => void;
  showBrlBadge?: boolean;
}) {
  const current = getCurrentYearMonth();
  const isCurrent = month === current;

  return (
    <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
      <div className="inline-flex items-center justify-between flex-1 sm:flex-none h-10 sm:h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1">
        <Tooltip content="Mês anterior" placement="below">
          <button
            type="button"
            onClick={() => onChange(addMonthsYM(month, -1))}
            className="aurum-btn w-9 h-8 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface-elevated)] cursor-pointer"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip
          content={
            isCurrent
              ? 'Visualizando o mês atual'
              : `Voltar para ${formatMonthBR(current)}`
          }
          placement="below"
        >
          <button
            type="button"
            onClick={() => onChange(current)}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 text-[13px] sm:text-xs font-semibold text-[var(--text-primary)] min-w-[132px] text-center hover:text-[var(--accent-gold)] transition-colors cursor-pointer num"
          >
            {!isCurrent && (
              <StatusDot
                variant="accent"
                label="Período diferente do mês atual"
              />
            )}
            <span>{formatMonthBR(month)}</span>
          </button>
        </Tooltip>

        <Tooltip content="Próximo mês" placement="below">
          <button
            type="button"
            onClick={() => onChange(addMonthsYM(month, 1))}
            className="aurum-btn w-9 h-8 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-gold)] hover:bg-[var(--bg-surface-elevated)] cursor-pointer"
            aria-label="Próximo mês"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </Tooltip>
      </div>
      {showBrlBadge && <BrlBadge className="hidden xs:inline-flex sm:inline-flex" />}
    </div>
  );
}
