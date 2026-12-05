import React, { useEffect } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Button as AstryxButton } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton as AstryxSkeleton } from '@astryxdesign/core/Skeleton';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { formatCentsForInput, parseBRLToCents } from '@shared/formatters';

export { Badge, Banner, ProgressBar, Tooltip };

export function cn(...inputs: Array<string | false | null | undefined>) {
  return twMerge(clsx(inputs));
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node).trim();
  }
  if (Array.isArray(node)) {
    return node.map(extractText).filter(Boolean).join(' ').trim();
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'gold' | 'outline' | 'emerald' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  isLoading?: boolean;
  icon?: React.ReactNode;
  isIconOnly?: boolean;
  tooltip?: string;
}

export function Button({
  variant = 'gold',
  size = 'md',
  label,
  isLoading = false,
  icon,
  isIconOnly = false,
  tooltip,
  disabled,
  className,
  children,
  type = 'button',
  onClick,
  title,
  'aria-label': ariaLabel,
  name,
  value,
  form,
}: ButtonProps) {
  const extracted = extractText(children);
  const resolvedLabel = label || ariaLabel || title || extracted || 'Ação';
  const astryxVariant =
    variant === 'gold' || variant === 'emerald'
      ? 'primary'
      : variant === 'outline'
        ? 'secondary'
        : variant === 'danger'
          ? 'destructive'
          : 'ghost';

  const hasCustomChildren =
    !isIconOnly && children !== undefined && typeof children !== 'string';

  return (
    <AstryxButton
      type={type}
      name={name}
      value={value}
      form={form}
      label={resolvedLabel}
      variant={astryxVariant}
      size={size}
      isDisabled={Boolean(disabled)}
      isLoading={isLoading}
      icon={icon}
      isIconOnly={isIconOnly}
      tooltip={tooltip ?? title}
      onClick={onClick}
      className={cn(
        'font-semibold whitespace-nowrap',
        variant === 'emerald' && 'aurum-btn-emerald',
        className
      )}
    >
      {hasCustomChildren ? (
        <span className="inline-flex items-center justify-center gap-1.5">
          {children}
        </span>
      ) : undefined}
    </AstryxButton>
  );
}

export function Card({
  className,
  interactive = false,
  onClick,
  onKeyDown,
  role,
  tabIndex,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  const isClickable = Boolean(interactive && onClick);

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (e) => {
    onKeyDown?.(e);
    if (isClickable && !e.defaultPrevented && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>);
    }
  };

  return (
    <div
      {...props}
      onClick={onClick}
      onKeyDown={isClickable ? handleKeyDown : onKeyDown}
      role={role ?? (isClickable ? 'button' : undefined)}
      tabIndex={tabIndex ?? (isClickable ? 0 : undefined)}
      className={cn(
        'rounded-xl aurum-surface p-5 sm:p-6',
        interactive && 'aurum-card-interactive',
        isClickable && 'cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent-gold)] focus-visible:outline-offset-2',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'w-full h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] hover:border-[var(--border-strong)] focus:border-[var(--accent-gold)] focus:ring-3 focus:ring-[var(--accent-gold)]/15 transition-colors duration-150',
        className
      )}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'w-full h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-sm text-[var(--text-primary)] hover:border-[var(--border-strong)] focus:border-[var(--accent-gold)] focus:ring-3 focus:ring-[var(--accent-gold)]/15 transition-colors duration-150',
        className
      )}
    >
      {children}
    </select>
  );
}

export function Label({
  children,
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      {...props}
      className={cn(
        'block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5',
        className
      )}
    >
      {children}
    </label>
  );
}

/**
 * Input de valor monetário em BRL que trabalha estritamente com centavos (INTEGER).
 */
export function CurrencyInput({
  valueCents,
  onChangeCents,
  allowNegative = false,
  placeholder = '0,00',
  className,
  id,
  required,
  autoFocus,
}: {
  valueCents: number;
  onChangeCents: (cents: number) => void;
  allowNegative?: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
  required?: boolean;
  autoFocus?: boolean;
}) {
  const [text, setText] = React.useState(() =>
    valueCents === 0 ? '' : formatCentsForInput(valueCents)
  );
  const [focused, setFocused] = React.useState(false);

  useEffect(() => {
    if (!focused) {
      setText(valueCents === 0 ? '' : formatCentsForInput(valueCents));
    }
  }, [valueCents, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setText(raw);
    const parsed = parseBRLToCents(raw);
    onChangeCents(allowNegative ? parsed : Math.abs(parsed));
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseBRLToCents(text);
    const finalCents = allowNegative ? parsed : Math.abs(parsed);
    onChangeCents(finalCents);
    setText(finalCents === 0 ? '' : formatCentsForInput(finalCents));
  };

  return (
    <div className="relative flex items-center">
      <span className="pointer-events-none absolute left-3.5 text-xs font-bold text-[var(--accent-gold)] select-none">
        R$
      </span>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        required={required}
        autoFocus={autoFocus}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={handleChange}
        onBlur={handleBlur}
        placeholder={placeholder}
        className={cn('pl-10 num font-semibold', className)}
      />
    </div>
  );
}

const MODAL_WIDTH_MAP: Record<string, number> = {
  'max-w-sm': 420,
  'max-w-md': 480,
  'max-w-lg': 540,
  'max-w-xl': 620,
  'max-w-2xl': 720,
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-lg',
  purpose = 'form',
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
  purpose?: 'form' | 'info' | 'required';
}) {
  const width = MODAL_WIDTH_MAP[maxWidth] ?? 540;

  return (
    <Dialog
      isOpen={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      width={width}
      maxHeight="88dvh"
      purpose={purpose}
      padding={0}
    >
      <div className="flex flex-col max-h-[88dvh]">
        <div className="px-5 pt-4 sm:px-6 shrink-0">
          <DialogHeader
            title={title}
            subtitle={subtitle}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) onClose();
            }}
            hasDivider
          />
        </div>
        <div className="p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 min-h-0 overflow-y-auto overscroll-contain">
          {children}
        </div>
        {footer && (
          <footer className="shrink-0 border-t border-[var(--border-subtle)] px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-3">
            {footer}
          </footer>
        )}
      </div>
    </Dialog>
  );
}

export function Pill({
  active,
  variant = 'gold',
  children,
  onClick,
  className,
}: {
  active?: boolean;
  variant?: 'gold' | 'emerald' | 'neutral';
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={Boolean(active)}
      onClick={onClick}
      className={cn(
        'aurum-btn px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer border',
        active &&
          variant === 'gold' &&
          'bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] border-[var(--accent-gold)]',
        active &&
          variant === 'emerald' &&
          'bg-[var(--accent-emerald)] text-[#0d2217] border-[var(--accent-emerald)]',
        active &&
          variant === 'neutral' &&
          'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] border-[var(--border-strong)]',
        !active &&
          'bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-gold)] hover:text-[var(--text-primary)]',
        className
      )}
    >
      {children}
    </button>
  );
}

export function PageHeader({
  title,
  subtitle,
  rightSlot,
}: {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
}) {
  return (
    <div className="mb-6 sm:mb-7 pb-4 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] leading-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="text-[13px] text-[var(--text-muted)] mt-1 max-w-[65ch]">
            {subtitle}
          </p>
        )}
      </div>
      {rightSlot && (
        <div className="flex items-center justify-between sm:justify-end gap-2.5 w-full sm:w-auto shrink-0">
          {rightSlot}
        </div>
      )}
    </div>
  );
}

export function SubNavTabs<T extends string>({
  title,
  tabs,
  active,
  onChange,
  rightSlot,
  dataTour,
}: {
  title?: string;
  tabs: Array<{ id: T; label: string; icon?: React.ReactNode; endContent?: React.ReactNode }>;
  active: T;
  onChange: (id: T) => void;
  rightSlot?: React.ReactNode;
  dataTour?: string;
}) {
  const activeTabLabel = tabs.find((t) => t.id === active)?.label ?? tabs[0]?.label ?? '';

  return (
    <div className="mb-6 sm:mb-7" data-tour={dataTour}>
      {title ? (
        <h1 className="sr-only">{title}</h1>
      ) : (
        <h1 className="sr-only">{activeTabLabel}</h1>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 border-b border-[var(--border-subtle)] pb-1">
        <div className="min-w-0 flex-1">
          <TabList
            value={active}
            onChange={(nextVal) => onChange(nextVal as T)}
            size="md"
            hasDivider={false}
          >
            {tabs.map((tab) => (
              <Tab
                key={tab.id}
                value={tab.id}
                label={tab.label}
                icon={tab.icon}
                endContent={tab.endContent}
              />
            ))}
          </TabList>
        </div>
        {rightSlot && (
          <div className="flex items-center justify-between sm:justify-end gap-2.5 w-full sm:w-auto shrink-0 pb-2 sm:pb-1">
            {rightSlot}
          </div>
        )}
      </div>
    </div>
  );
}

export function Skeleton({
  className,
  width,
  height,
  index = 0,
}: {
  className?: string;
  width?: number | string;
  height?: number | string;
  index?: number;
}) {
  return (
    <div className={cn('overflow-hidden', className)}>
      <AstryxSkeleton
        width={width ?? '100%'}
        height={height ?? '100%'}
        radius={2}
        index={index}
      />
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="px-5 pb-5 space-y-3" aria-busy="true" aria-label="Carregando dados">
      <AstryxSkeleton width="100%" height={40} radius={2} index={0} />
      {Array.from({ length: rows }).map((_, i) => (
        <AstryxSkeleton
          key={i}
          width="100%"
          height={48}
          radius={2}
          index={i + 1}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  isCompact = false,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  isCompact?: boolean;
}) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40">
      <AstryxEmptyState
        title={title}
        description={description}
        isCompact={isCompact}
        icon={
          <div className="w-12 h-12 rounded-full bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] flex items-center justify-center">
            {icon}
          </div>
        }
        actions={action}
      />
    </div>
  );
}

export function CollapsibleSection({
  title,
  hint,
  defaultOpen = false,
  isOpen,
  onOpenChange,
  children,
  className,
}: {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('border-t border-[var(--border-subtle)] pt-2', className)}>
      <Collapsible
        defaultIsOpen={defaultOpen}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        trigger={
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
            <span>{title}</span>
            {hint && (
              <span className="font-normal text-[var(--text-muted)]">
                · {hint}
              </span>
            )}
          </span>
        }
      >
        <div className="pt-3 space-y-3.5">{children}</div>
      </Collapsible>
    </div>
  );
}
