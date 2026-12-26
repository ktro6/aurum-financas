import React from 'react';
import { CheckCircle2, Receipt } from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { formatDayMonthBR } from '@shared/card-cycle';
import {
  formatBRL,
  formatDateBR,
  formatMonthBR,
  formatMonthShortBR,
} from '@shared/formatters';
import type {
  CardInvoiceSummary,
  CreditCardWithSummary,
  TransactionItem,
} from '@shared/types';
import { Button, Card, EmptyState, Pill } from '@/components/ui/primitives';

interface WalletInvoicesTabProps {
  cards: CreditCardWithSummary[];
  selectedCardId: string;
  selectedCardObj: CreditCardWithSummary | null;
  month: string;
  invoiceDetail: {
    summary: CardInvoiceSummary;
    transactions: TransactionItem[];
  } | null;
  onSelectCard: (card: CreditCardWithSummary) => void;
  onMonthChange: (nextMonth: string) => void;
  onGoToCards: () => void;
  onPayInvoice: (summary: CardInvoiceSummary) => void;
}

export function WalletInvoicesTab({
  cards,
  selectedCardId,
  selectedCardObj,
  month,
  invoiceDetail,
  onSelectCard,
  onMonthChange,
  onGoToCards,
  onPayInvoice,
}: WalletInvoicesTabProps) {
  return (
    <div data-tour="wallet-faturas-section" className="space-y-4">
      {cards.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6" />}
          title="Cadastre um cartão para ver faturas"
          description="Adicione pelo menos um cartão de crédito na aba Cartões."
          action={<Button onClick={onGoToCards}>Ir para Cartões</Button>}
        />
      ) : (
        <>
          <div
            data-tour="wallet-invoice-selector"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              {cards.map((c) => (
                <Pill
                  key={c.id}
                  active={selectedCardId === c.id}
                  variant="gold"
                  onClick={() => onSelectCard(c)}
                >
                  {c.name}
                </Pill>
              ))}
            </div>

            {selectedCardObj && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {selectedCardObj.closedInvoiceOpenCents > 0 &&
                  month !== selectedCardObj.closedInvoiceMonth && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onMonthChange(selectedCardObj.closedInvoiceMonth)
                      }
                    >
                      Fechada · vence{' '}
                      {formatDayMonthBR(selectedCardObj.closedInvoiceDueDate)}
                    </Button>
                  )}
                {month !== selectedCardObj.openInvoiceMonth && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      onMonthChange(selectedCardObj.openInvoiceMonth)
                    }
                  >
                    Aberta ({formatMonthShortBR(selectedCardObj.openInvoiceMonth)})
                  </Button>
                )}
              </div>
            )}
          </div>

          {invoiceDetail && (
            <Card
              data-tour="wallet-invoice-detail"
              className="p-0 overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-[var(--border-subtle)]">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-lg font-bold text-[var(--text-primary)]">
                      Fatura {invoiceDetail.summary.cardName} —{' '}
                      {formatMonthBR(invoiceDetail.summary.billingMonth)}
                    </h2>
                    <Badge
                      variant={
                        invoiceDetail.summary.status === 'paid'
                          ? 'success'
                          : invoiceDetail.summary.status === 'empty'
                            ? 'neutral'
                            : 'warning'
                      }
                      label={
                        invoiceDetail.summary.status === 'paid'
                          ? 'Paga'
                          : invoiceDetail.summary.status === 'partial'
                            ? 'Parcialmente paga'
                            : invoiceDetail.summary.status === 'empty'
                              ? 'Sem lançamentos'
                              : selectedCardObj?.openInvoiceMonth ===
                                  invoiceDetail.summary.billingMonth
                                ? 'Aberta · acumulando'
                                : 'Fechada · em aberto'
                      }
                    />
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-1 num">
                    Fechamento:{' '}
                    {formatDateBR(invoiceDetail.summary.closingDate)} •
                    Vencimento: {formatDateBR(invoiceDetail.summary.dueDate)} •
                    Total:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {formatBRL(invoiceDetail.summary.totalCents)}
                    </strong>{' '}
                    • Pago:{' '}
                    <strong className="text-[var(--accent-emerald)]">
                      {formatBRL(invoiceDetail.summary.paidCents)}
                    </strong>
                  </p>
                </div>

                {invoiceDetail.summary.openCents > 0 && (
                  <Button
                    variant="emerald"
                    onClick={() => onPayInvoice(invoiceDetail.summary)}
                  >
                    <CheckCircle2 className="w-4 h-4" /> Pagar fatura (
                    {formatBRL(invoiceDetail.summary.openCents)})
                  </Button>
                )}
              </div>

              {invoiceDetail.transactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                  Nenhum lançamento nesta fatura.
                </div>
              ) : (
                <>
                  {/* Lista mobile nativa dos itens da fatura */}
                  <div className="md:hidden divide-y divide-[var(--border-subtle)]">
                    {invoiceDetail.transactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between gap-3 px-4 py-3.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                            {tx.description}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] mt-0.5 num">
                            {formatDateBR(tx.date)} ·{' '}
                            {tx.installmentNumber && tx.installmentTotal
                              ? `Parcela ${tx.installmentNumber}/${tx.installmentTotal}`
                              : tx.type === 'card_payment'
                                ? 'Pagamento'
                                : 'À vista'}
                          </div>
                        </div>
                        <div
                          className="num font-bold text-sm whitespace-nowrap shrink-0"
                          style={{
                            color:
                              tx.type === 'expense'
                                ? 'var(--accent-danger)'
                                : 'var(--accent-emerald)',
                          }}
                        >
                          {tx.type === 'expense' ? '-' : '+'}
                          {formatBRL(tx.amountCents)}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden md:block overflow-x-auto px-4 py-4">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="aurum-gold-header text-xs uppercase tracking-wider">
                          <th className="py-3 px-4 rounded-l-md">Data</th>
                          <th className="py-3 px-4">Descrição</th>
                          <th className="py-3 px-4">Parcela</th>
                          <th className="py-3 px-4 text-right rounded-r-md">
                            Valor
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                        {invoiceDetail.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-3.5 px-4 text-xs text-[var(--text-muted)] font-mono">
                              {formatDateBR(tx.date)}
                            </td>
                            <td className="py-3.5 px-4 font-medium text-[var(--text-primary)]">
                              {tx.description}
                              {tx.type === 'card_payment' && (
                                <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-emerald-soft)] text-[var(--accent-emerald)]">
                                  Pagamento
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-[var(--text-muted)]">
                              {tx.installmentNumber && tx.installmentTotal
                                ? `${tx.installmentNumber}/${tx.installmentTotal}`
                                : 'À vista'}
                            </td>
                            <td
                              className="py-3.5 px-4 text-right font-mono font-semibold"
                              style={{
                                color:
                                  tx.type === 'expense'
                                    ? 'var(--accent-danger)'
                                    : 'var(--accent-emerald)',
                              }}
                            >
                              {tx.type === 'expense' ? '-' : '+'}
                              {formatBRL(tx.amountCents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
