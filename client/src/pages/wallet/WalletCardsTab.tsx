import React from 'react';
import {
  Archive,
  ArchiveRestore,
  CreditCard as CreditCardIcon,
  Pencil,
  Plus,
} from 'lucide-react';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { formatDayMonthBR } from '@shared/card-cycle';
import { formatBRL, formatMonthShortBR } from '@shared/formatters';
import { CARD_BRAND_LABELS, type CreditCardWithSummary } from '@shared/types';
import {
  Button,
  Card,
  CollapsibleSection,
  EmptyState,
} from '@/components/ui/primitives';

interface WalletCardsTabProps {
  cards: CreditCardWithSummary[];
  archivedCards: CreditCardWithSummary[];
  onCreateCard: () => void;
  onEditCard: (card: CreditCardWithSummary) => void;
  onArchiveCard: (card: CreditCardWithSummary) => void;
  onUnarchiveCard: (card: CreditCardWithSummary) => void;
  onOpenCardInvoice: (cardId: string, targetMonth: string) => void;
}

export function WalletCardsTab({
  cards,
  archivedCards,
  onCreateCard,
  onEditCard,
  onArchiveCard,
  onUnarchiveCard,
  onOpenCardInvoice,
}: WalletCardsTabProps) {
  return (
    <div className="space-y-5">
      <div
        data-tour="wallet-cards-header"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div>
          <h2 className="text-lg font-bold text-[var(--text-primary)]">
            Cartões de Crédito
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Fechamento e vencimento definem automaticamente a fatura mensal de cada compra.
          </p>
        </div>
        <Button onClick={onCreateCard}>
          <Plus className="w-4 h-4" /> Novo cartão
        </Button>
      </div>

      <div data-tour="wallet-cards-grid">
        {cards.length === 0 ? (
          <EmptyState
            icon={<CreditCardIcon className="w-6 h-6" />}
            title="Nenhum cartão ativo"
            description="Cadastre seus cartões com limite, fechamento e vencimento para acompanhar faturas e parcelamentos."
            action={
              <Button onClick={onCreateCard}>
                <Plus className="w-4 h-4" /> Cadastrar cartão
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {cards.map((card) => {
              const usedPct =
                card.limitCents > 0
                  ? Math.min(
                      100,
                      Math.round((card.usedLimitCents / card.limitCents) * 100)
                    )
                  : 0;
              return (
                <Card
                  key={card.id}
                  className="flex flex-col justify-between gap-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${card.color}22`,
                          color: card.color,
                        }}
                      >
                        <CreditCardIcon className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-bold text-base text-[var(--text-primary)] truncate">
                          {card.name}
                        </h3>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5 num truncate">
                          {CARD_BRAND_LABELS[card.brand]}
                          {card.lastFour ? ` •••• ${card.lastFour}` : ''} · Fecha
                          dia {card.closingDay} · Vence dia {card.dueDay}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="gold"
                        onClick={() => onEditCard(card)}
                      >
                        <Pencil className="w-3.5 h-3.5" /> Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onArchiveCard(card)}
                        aria-label={`Arquivar cartão ${card.name}`}
                        tooltip="Arquivar cartão"
                      >
                        <Archive className="w-4 h-4 text-[var(--text-muted)]" />
                      </Button>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-2">
                      <span className="text-[var(--text-muted)]">
                        Limite utilizado ({usedPct}%)
                      </span>
                      <span className="num font-semibold text-[var(--text-primary)]">
                        {formatBRL(card.usedLimitCents)} /{' '}
                        {formatBRL(card.limitCents)}
                      </span>
                    </div>
                    <ProgressBar
                      label={`Limite utilizado de ${card.name}`}
                      isLabelHidden
                      value={usedPct}
                      max={100}
                      variant={
                        usedPct > 90
                          ? 'error'
                          : usedPct > 70
                            ? 'warning'
                            : 'success'
                      }
                    />

                    {/* Duas linhas claras: Fechada (quando houver saldo não pago) vs. Aberta acumulando */}
                    <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] space-y-2">
                      {card.closedInvoiceOpenCents > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCardInvoice(card.id, card.closedInvoiceMonth)
                          }
                          className="w-full flex items-center justify-between gap-2 text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                        >
                          <span className="text-xs font-semibold text-[var(--accent-warning)] flex items-center gap-2 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0" />
                            <span className="num truncate">
                              Fechada · vence{' '}
                              {formatDayMonthBR(card.closedInvoiceDueDate)}
                            </span>
                          </span>
                          <span className="num font-bold text-sm text-[var(--accent-gold)] whitespace-nowrap shrink-0">
                            {formatBRL(card.closedInvoiceOpenCents)}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          onOpenCardInvoice(card.id, card.openInvoiceMonth)
                        }
                        className="w-full flex items-center justify-between gap-2 text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-surface-elevated)]/60 transition-colors cursor-pointer"
                      >
                        <span className="text-xs text-[var(--text-secondary)] flex items-center gap-2 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-emerald)] shrink-0" />
                          <span className="truncate">
                            Aberta · acumulando{' '}
                            <span className="text-[var(--text-muted)] num">
                              ({formatMonthShortBR(card.openInvoiceMonth)})
                            </span>
                          </span>
                        </span>
                        <span className="num font-semibold text-sm text-[var(--text-primary)] whitespace-nowrap shrink-0">
                          {formatBRL(card.openInvoiceOpenCents)}
                        </span>
                      </button>

                      <div className="flex items-center justify-between gap-2 pt-2">
                        <span className="text-[11px] text-[var(--text-muted)] num">
                          Disp.: {formatBRL(card.availableLimitCents)}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onOpenCardInvoice(card.id, card.nextInvoiceMonth)
                          }
                        >
                          Ver próxima fatura
                        </Button>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {archivedCards.length > 0 && (
        <Card className="py-3.5 px-5">
          <CollapsibleSection
            title={`Cartões arquivados (${archivedCards.length})`}
            hint="Fora dos seletores de novos lançamentos, histórico preservado"
            className="border-t-0 pt-0"
          >
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {archivedCards.map((card) => (
                <div
                  key={card.id}
                  className="py-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-secondary)] truncate">
                      {card.name}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] num">
                      {CARD_BRAND_LABELS[card.brand]}
                      {card.lastFour ? ` •••• ${card.lastFour}` : ''} · Limite
                      utilizado: {formatBRL(card.usedLimitCents)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onUnarchiveCard(card)}
                  >
                    <ArchiveRestore className="w-3.5 h-3.5" /> Reativar
                  </Button>
                </div>
              ))}
            </div>
          </CollapsibleSection>
        </Card>
      )}
    </div>
  );
}
