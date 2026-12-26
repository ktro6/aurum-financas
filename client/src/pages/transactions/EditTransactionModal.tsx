import React from 'react';
import { CreditCard } from 'lucide-react';
import { formatInvoiceNotice } from '@shared/card-cycle';
import { formatMonthShortBR } from '@shared/formatters';
import type {
  CategoryItem,
  CreditCardWithSummary,
  TransactionItem,
} from '@shared/types';
import {
  Button,
  CurrencyInput,
  Input,
  Label,
  Modal,
  Select,
} from '@/components/ui/primitives';

export interface EditTransactionFormState {
  description: string;
  amountCents: number;
  date: string;
  status: 'paid' | 'pending';
  creditCardId: string;
  categoryId: string;
  notes: string;
}

interface EditTransactionModalProps {
  editTx: TransactionItem | null;
  editForm: EditTransactionFormState;
  setEditForm: React.Dispatch<React.SetStateAction<EditTransactionFormState>>;
  cards: CreditCardWithSummary[];
  allCards: CreditCardWithSummary[];
  categories: CategoryItem[];
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function EditTransactionModal({
  editTx,
  editForm,
  setEditForm,
  cards,
  allCards,
  categories,
  onClose,
  onSubmit,
}: EditTransactionModalProps) {
  return (
    <Modal open={Boolean(editTx)} onClose={onClose} title="Editar lançamento">
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label>Descrição</Label>
          <Input
            value={editForm.description}
            onChange={(e) =>
              setEditForm({ ...editForm, description: e.target.value })
            }
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Valor</Label>
            <CurrencyInput
              valueCents={editForm.amountCents}
              onChangeCents={(c) =>
                setEditForm({ ...editForm, amountCents: c })
              }
              required
            />
          </div>
          <div>
            <Label>Data</Label>
            <Input
              type="date"
              value={editForm.date}
              onChange={(e) =>
                setEditForm({ ...editForm, date: e.target.value })
              }
              required
            />
          </div>
        </div>
        {editTx &&
          editTx.type !== 'transfer' &&
          editTx.type !== 'card_payment' && (
            <>
              {editTx.creditCardId &&
                (() => {
                  const editCardChoices = cards.some(
                    (c) => c.id === editTx.creditCardId
                  )
                    ? cards
                    : [
                        ...cards,
                        ...allCards.filter((c) => c.id === editTx.creditCardId),
                      ];
                  const selectedEditCard = allCards.find(
                    (c) => c.id === editForm.creditCardId
                  );
                  const preview =
                    !editTx.installmentGroupId &&
                    selectedEditCard &&
                    editForm.date
                      ? formatInvoiceNotice(
                          editForm.date,
                          selectedEditCard.closingDay,
                          selectedEditCard.dueDay
                        )
                      : null;

                  return editTx.installmentGroupId ? (
                    <div>
                      <Label>Cartão de Crédito</Label>
                      <Input
                        value={editTx.creditCardName || 'Cartão'}
                        disabled
                      />
                      <p className="text-[11px] text-[var(--text-muted)] mt-1">
                        Troca de cartão indisponível para compras parceladas. Exclua o parcelamento para lançar em outro cartão.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <Label htmlFor="edit-tx-card">Cartão de Crédito</Label>
                      <Select
                        id="edit-tx-card"
                        value={editForm.creditCardId}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            creditCardId: e.target.value,
                          })
                        }
                        required
                      >
                        {editCardChoices.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {c.archived ? ' (arquivado)' : ''}
                          </option>
                        ))}
                      </Select>
                      {preview && (
                        <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 mt-1.5 num">
                          <CreditCard className="w-3.5 h-3.5 text-[var(--accent-gold)] shrink-0" />
                          <span>
                            {preview.label}
                            {editTx.billingMonth &&
                            preview.billingMonth !== editTx.billingMonth
                              ? ` (antes: ${formatMonthShortBR(editTx.billingMonth)})`
                              : ''}
                          </span>
                        </p>
                      )}
                    </div>
                  );
                })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Categoria</Label>
                  <Select
                    value={editForm.categoryId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, categoryId: e.target.value })
                    }
                  >
                    <option value="">Sem categoria</option>
                    {categories
                      .filter((c) => c.type === editTx.type)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.parentId ? `↳ ${c.name}` : c.name}
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <Label>Status</Label>
                  <Select
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        status: e.target.value as 'paid' | 'pending',
                      })
                    }
                  >
                    <option value="paid">Pago / Recebido</option>
                    <option value="pending">Pendente</option>
                  </Select>
                </div>
              </div>
            </>
          )}
        <div>
          <Label>Observações</Label>
          <Input
            value={editForm.notes}
            onChange={(e) =>
              setEditForm({ ...editForm, notes: e.target.value })
            }
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">Salvar alterações</Button>
        </div>
      </form>
    </Modal>
  );
}
