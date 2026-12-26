import React from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { formatBRL, formatMonthBR } from '@shared/formatters';
import {
  ACCOUNT_TYPE_LABELS,
  CARD_BRAND_LABELS,
  type AccountType,
  type AccountWithBalance,
  type CardBrand,
  type CreditCardWithSummary,
} from '@shared/types';
import { COLOR_SWATCHES, DynamicIcon } from '@/lib/icons';
import {
  Button,
  CollapsibleSection,
  CurrencyInput,
  Input,
  Label,
  Modal,
  Select,
} from '@/components/ui/primitives';

const ACCOUNT_ICON_CHOICES = [
  'wallet',
  'landmark',
  'piggy-bank',
  'trending-up',
  'briefcase',
  'shield',
] as const;

export interface AccountFormState {
  name: string;
  type: AccountType;
  institution: string;
  initialBalanceCents: number;
  color: string;
  icon: string;
  includeInTotal: boolean;
  includeInFreeBalance: boolean;
}

export interface CreditCardFormState {
  name: string;
  brand: CardBrand;
  lastFour: string;
  limitCents: number;
  closingDay: number;
  dueDay: number;
  defaultPaymentAccountId: string;
  color: string;
}

export interface PayInvoiceFormState {
  cardId: string;
  cardName: string;
  billingMonth: string;
  accountId: string;
  amountCents: number;
  date: string;
}

export function AccountFormModal({
  open,
  onClose,
  editingAccount,
  accForm,
  setAccForm,
  accAdvancedOpen,
  setAccAdvancedOpen,
  freeBalanceTouched,
  setFreeBalanceTouched,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  editingAccount: AccountWithBalance | null;
  accForm: AccountFormState;
  setAccForm: React.Dispatch<React.SetStateAction<AccountFormState>>;
  accAdvancedOpen: boolean;
  setAccAdvancedOpen: React.Dispatch<React.SetStateAction<boolean>>;
  freeBalanceTouched: boolean;
  setFreeBalanceTouched: React.Dispatch<React.SetStateAction<boolean>>;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingAccount ? 'Editar conta' : 'Nova conta'}
      subtitle="Informe o saldo inicial de abertura da conta."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label htmlFor="acc-name">Nome da conta</Label>
          <Input
            id="acc-name"
            value={accForm.name}
            onChange={(e) => setAccForm({ ...accForm, name: e.target.value })}
            placeholder="Ex: Nubank, Itaú CC, Carteira"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="acc-type">Tipo</Label>
            <Select
              id="acc-type"
              value={accForm.type}
              onChange={(e) => {
                const nextType = e.target.value as AccountType;
                setAccForm({
                  ...accForm,
                  type: nextType,
                  includeInFreeBalance: freeBalanceTouched
                    ? accForm.includeInFreeBalance
                    : nextType === 'checking' || nextType === 'cash',
                });
              }}
            >
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="acc-initial">Saldo inicial</Label>
            <CurrencyInput
              id="acc-initial"
              valueCents={accForm.initialBalanceCents}
              onChangeCents={(c) =>
                setAccForm({ ...accForm, initialBalanceCents: c })
              }
              allowNegative
            />
          </div>
        </div>

        <CollapsibleSection
          title="Avançado"
          hint="Instituição, cor, ícone e visibilidade"
          isOpen={accAdvancedOpen}
          onOpenChange={setAccAdvancedOpen}
        >
          <div>
            <Label htmlFor="acc-inst">Instituição (opcional)</Label>
            <Input
              id="acc-inst"
              value={accForm.institution}
              onChange={(e) =>
                setAccForm({ ...accForm, institution: e.target.value })
              }
              placeholder="Ex: Banco Inter"
            />
          </div>

          <div>
            <Label>Cor de destaque</Label>
            <div className="flex flex-wrap gap-2">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Selecionar cor ${c}`}
                  aria-pressed={accForm.color === c}
                  onClick={() => setAccForm({ ...accForm, color: c })}
                  className="w-7 h-7 rounded-full cursor-pointer transition-transform"
                  style={{
                    backgroundColor: c,
                    transform:
                      accForm.color === c ? 'scale(1.18)' : 'scale(1)',
                    outline: accForm.color === c ? '2px solid white' : 'none',
                  }}
                />
              ))}
            </div>
          </div>

          <div>
            <Label>Ícone</Label>
            <div className="flex flex-wrap gap-2">
              {ACCOUNT_ICON_CHOICES.map((iconName) => {
                const selected = accForm.icon === iconName;
                return (
                  <button
                    key={iconName}
                    type="button"
                    aria-label={`Selecionar ícone ${iconName}`}
                    aria-pressed={selected}
                    onClick={() => setAccForm({ ...accForm, icon: iconName })}
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                      selected
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <DynamicIcon name={iconName} className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          </div>

          <Switch
            label="Incluir no Saldo Total do Dashboard"
            description="Desative para contas de controle separado."
            value={accForm.includeInTotal}
            onChange={(checked) =>
              setAccForm({ ...accForm, includeInTotal: checked })
            }
          />

          <Switch
            label="Incluir no saldo Livre agora"
            description="Contas líquidas do dia a dia (desativado por padrão para Poupança e Investimentos)."
            value={accForm.includeInFreeBalance}
            onChange={(checked) => {
              setFreeBalanceTouched(true);
              setAccForm({ ...accForm, includeInFreeBalance: checked });
            }}
          />
        </CollapsibleSection>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">Salvar conta</Button>
        </div>
      </form>
    </Modal>
  );
}

export function CreditCardFormModal({
  open,
  onClose,
  editingCard,
  cardForm,
  setCardForm,
  cardAdvancedOpen,
  setCardAdvancedOpen,
  accounts,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  editingCard: CreditCardWithSummary | null;
  cardForm: CreditCardFormState;
  setCardForm: React.Dispatch<React.SetStateAction<CreditCardFormState>>;
  cardAdvancedOpen: boolean;
  setCardAdvancedOpen: React.Dispatch<React.SetStateAction<boolean>>;
  accounts: AccountWithBalance[];
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingCard ? 'Editar cartão' : 'Novo cartão de crédito'}
      subtitle="Configure limite, dia de fechamento e dia de vencimento da fatura."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label htmlFor="card-name">Nome do cartão</Label>
          <Input
            id="card-name"
            value={cardForm.name}
            onChange={(e) => setCardForm({ ...cardForm, name: e.target.value })}
            placeholder="Ex: Nubank Ultravioleta, XP Infinite"
            required
          />
        </div>

        <div>
          <Label htmlFor="card-limit">Limite total</Label>
          <CurrencyInput
            id="card-limit"
            valueCents={cardForm.limitCents}
            onChangeCents={(c) => setCardForm({ ...cardForm, limitCents: c })}
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="card-closing">Dia de fechamento (1–31)</Label>
            <Input
              id="card-closing"
              type="number"
              min={1}
              max={31}
              value={cardForm.closingDay}
              onChange={(e) =>
                setCardForm({
                  ...cardForm,
                  closingDay: Number(e.target.value),
                })
              }
              required
            />
          </div>
          <div>
            <Label htmlFor="card-due">Dia de vencimento (1–31)</Label>
            <Input
              id="card-due"
              type="number"
              min={1}
              max={31}
              value={cardForm.dueDay}
              onChange={(e) =>
                setCardForm({ ...cardForm, dueDay: Number(e.target.value) })
              }
              required
            />
          </div>
        </div>

        <CollapsibleSection
          title="Avançado"
          hint="Bandeira, últimos 4 dígitos, conta de pagamento e cor"
          isOpen={cardAdvancedOpen}
          onOpenChange={setCardAdvancedOpen}
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="card-brand">Bandeira</Label>
              <Select
                id="card-brand"
                value={cardForm.brand}
                onChange={(e) =>
                  setCardForm({
                    ...cardForm,
                    brand: e.target.value as CardBrand,
                  })
                }
              >
                {Object.entries(CARD_BRAND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="card-last4">Últimos 4 dígitos (opcional)</Label>
              <Input
                id="card-last4"
                maxLength={4}
                value={cardForm.lastFour}
                onChange={(e) =>
                  setCardForm({
                    ...cardForm,
                    lastFour: e.target.value.replace(/\D/g, ''),
                  })
                }
                placeholder="1234"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="card-pay-acc">Conta padrão para pagamento</Label>
            <Select
              id="card-pay-acc"
              value={cardForm.defaultPaymentAccountId}
              onChange={(e) =>
                setCardForm({
                  ...cardForm,
                  defaultPaymentAccountId: e.target.value,
                })
              }
            >
              <option value="">Selecionar ao pagar</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Cor</Label>
            <div className="flex flex-wrap gap-2">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Selecionar cor ${c}`}
                  aria-pressed={cardForm.color === c}
                  onClick={() => setCardForm({ ...cardForm, color: c })}
                  className="w-7 h-7 rounded-full cursor-pointer"
                  style={{
                    backgroundColor: c,
                    outline: cardForm.color === c ? '2px solid white' : 'none',
                  }}
                />
              ))}
            </div>
          </div>
        </CollapsibleSection>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">Salvar cartão</Button>
        </div>
      </form>
    </Modal>
  );
}

export function PayInvoiceModal({
  open,
  onClose,
  payForm,
  setPayForm,
  accounts,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  payForm: PayInvoiceFormState;
  setPayForm: React.Dispatch<React.SetStateAction<PayInvoiceFormState>>;
  accounts: AccountWithBalance[];
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Pagar Fatura — ${payForm.cardName}`}
      subtitle={`Referência ${formatMonthBR(payForm.billingMonth)}. O pagamento abate o saldo da conta sem duplicar despesas do mês.`}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label>Conta de origem</Label>
          <Select
            value={payForm.accountId}
            onChange={(e) =>
              setPayForm({ ...payForm, accountId: e.target.value })
            }
            required
          >
            <option value="">Selecione a conta</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatBRL(a.currentBalanceCents)})
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Valor pago</Label>
            <CurrencyInput
              valueCents={payForm.amountCents}
              onChangeCents={(c) =>
                setPayForm({ ...payForm, amountCents: c })
              }
              required
            />
          </div>
          <div>
            <Label>Data do pagamento</Label>
            <Input
              type="date"
              value={payForm.date}
              onChange={(e) => setPayForm({ ...payForm, date: e.target.value })}
              required
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="emerald">
            Confirmar pagamento
          </Button>
        </div>
      </form>
    </Modal>
  );
}
