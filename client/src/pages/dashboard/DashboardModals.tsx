import React from 'react';
import { formatBRL, formatMonthBR } from '@shared/formatters';
import type { AccountWithBalance, DueSoonItem } from '@shared/types';
import {
  Button,
  CurrencyInput,
  Input,
  Label,
  Modal,
  Select,
} from '@/components/ui/primitives';

export function FirstAccountModal({
  open,
  name,
  balanceCents,
  submitting,
  onNameChange,
  onBalanceChange,
  onClose,
  onSubmit,
}: {
  open: boolean;
  name: string;
  balanceCents: number;
  submitting: boolean;
  onNameChange: (val: string) => void;
  onBalanceChange: (cents: number) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Criar primeira conta"
      subtitle="Informe o nome e o saldo atual para começar a lançar suas movimentações."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label htmlFor="first-acc-name">Nome da conta</Label>
          <Input
            id="first-acc-name"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Ex: Nubank, Itaú CC, Carteira"
            autoFocus
            required
          />
        </div>
        <div>
          <Label htmlFor="first-acc-balance">Saldo atual</Label>
          <CurrencyInput
            id="first-acc-balance"
            valueCents={balanceCents}
            onChangeCents={onBalanceChange}
            allowNegative
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" isLoading={submitting}>
            Criar conta
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function QuickPayInvoiceModal({
  item,
  accounts,
  payForm,
  setPayForm,
  submitting,
  onClose,
  onSubmit,
}: {
  item: DueSoonItem | null;
  accounts: AccountWithBalance[];
  payForm: {
    accountId: string;
    amountCents: number;
    date: string;
  };
  setPayForm: React.Dispatch<
    React.SetStateAction<{
      accountId: string;
      amountCents: number;
      date: string;
    }>
  >;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <Modal
      open={Boolean(item)}
      onClose={onClose}
      title={`Pagar ${item?.title ?? 'Fatura'}`}
      subtitle={
        item?.billingMonth
          ? `Referência ${formatMonthBR(item.billingMonth)}. Abate o saldo da conta sem duplicar despesas.`
          : undefined
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <Label htmlFor="dash-pay-acc">Conta de origem</Label>
          <Select
            id="dash-pay-acc"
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
            <Label htmlFor="dash-pay-val">Valor pago</Label>
            <CurrencyInput
              id="dash-pay-val"
              valueCents={payForm.amountCents}
              onChangeCents={(c) => setPayForm({ ...payForm, amountCents: c })}
              required
            />
          </div>
          <div>
            <Label htmlFor="dash-pay-date">Data do pagamento</Label>
            <Input
              id="dash-pay-date"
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
          <Button type="submit" variant="emerald" isLoading={submitting}>
            Confirmar pagamento
          </Button>
        </div>
      </form>
    </Modal>
  );
}
