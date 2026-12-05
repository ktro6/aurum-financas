import { useEffect, useId, useState } from 'react';
import { formatBRL, formatDateBR, getTodayISO } from '@shared/formatters';
import type { ObligationPaymentInput, ObligationView } from '@shared/obligations';
import type { AccountWithBalance, TransactionItem } from '@shared/types';
import { Button, CurrencyInput, Input, Label, Modal, Select } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { operationId } from './ObligationsPanel';

type PaymentKind = ObligationPaymentInput['source']['kind'];

export function ObligationPaymentForm({ obligation, accounts, onSaved }: {
  obligation: ObligationView;
  accounts: AccountWithBalance[];
  onSaved: (item: ObligationView) => void;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [requestKey, setRequestKey] = useState(operationId);
  const [date, setDate] = useState(getTodayISO);
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [kind, setKind] = useState<PaymentKind | ''>('');
  const [accountId, setAccountId] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [movements, setMovements] = useState<TransactionItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || kind !== 'existing') return;
    let active = true;
    api.get<{ transactions: TransactionItem[] }>('/api/transactions?month=all&type=expense&status=paid')
      .then((result) => { if (active) setMovements(result.transactions); })
      .catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [open, kind]);

  const unpaid = obligation.installments.filter((item) => item.openCents > 0);
  const allocations = unpaid.filter(({ number }) => number in selected)
    .map(({ number }) => ({ number, amountCents: selected[number] }));
  const total = allocations.reduce((sum, item) => sum + item.amountCents, 0);
  const candidates = movements?.filter((item) => !item.creditCardId && item.accountId &&
    (item.paidAt ?? item.date) === date && item.amountCents === total);
  const source = kind === 'new' ? { kind, accountId } as const
    : kind === 'existing' ? { kind, transactionId } as const
    : kind === 'historical' ? { kind } as const : null;
  const selectedValid = total > 0 && allocations.every(({ number, amountCents }) =>
    amountCents > 0 && amountCents <= (unpaid.find((item) => item.number === number)?.openCents ?? 0));
  const ready = source && selectedValid && date >= obligation.purchaseDate && date <= getTodayISO() &&
    (source.kind !== 'new' || Boolean(source.accountId)) &&
    (source.kind !== 'existing' || candidates?.some((item) => item.id === transactionId));

  return (
    <>
      <Button className="min-h-11 w-full sm:w-auto" label="Quitar parcelas" onClick={() => setOpen(true)} />
      <Modal open={open} onClose={() => { if (!busy) setOpen(false); }}
        title={step === 1 ? 'Escolher parcelas' : 'Confirmar quitação'}
        subtitle={obligation.description}
        footer={
          <section className="grid gap-2" aria-live="polite">
            <p className="text-sm">
              {allocations.length === 1 ? '1 parcela' : allocations.length + ' parcelas'} · <strong>{formatBRL(total)}</strong>
            </p>
            {step === 2 && source && (
              <p className="text-sm">Impacto no saldo em conta: <strong>{formatBRL(kind === 'new' ? -total : 0)}</strong></p>
            )}
            {step === 1 ? (
              <Button className="min-h-11 w-full" label="Continuar" disabled={!selectedValid} onClick={() => setStep(2)} />
            ) : (
              <section className="grid grid-cols-[auto_1fr] gap-2">
                <Button className="min-h-11" label="Voltar" variant="outline" onClick={() => setStep(1)} disabled={busy} />
                <Button className="min-h-11" type="submit" form={formId} label="Quitar parcelas" isLoading={busy} disabled={busy || !ready} />
              </section>
            )}
          </section>
        }>
    <form id={formId} className="grid min-w-0 gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (step !== 2 || !ready || !source || busy) return;
      setBusy(true);
      setError('');
      try {
        const item = await api.post<ObligationView>('/api/obligations/' + obligation.id + '/payments', {
          requestKey, paidDate: date, allocations, source,
        } satisfies ObligationPaymentInput);
        setRequestKey(operationId());
        setSelected({});
        setTransactionId('');
        setStep(1);
        setKind('');
        setOpen(false);
        onSaved(item);
      } catch (failure) {
        setError((failure as Error).message);
      } finally {
        setBusy(false);
      }
    }}>
      {error && <p role="alert">{error}</p>}
      {step === 1 ? (
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-medium">Parcelas em aberto</legend>
        {unpaid.map((item) => (
          <section key={item.number} className="rounded-lg border border-[var(--border-subtle)] px-3 py-2">
            <label className="grid min-h-12 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
              <input className="size-5" type="checkbox" checked={item.number in selected} disabled={busy}
                onChange={(event) => {
                  const next = { ...selected };
                  if (event.target.checked) next[item.number] = item.openCents;
                  else delete next[item.number];
                  setSelected(next);
                  setTransactionId('');
                }} />
              <small className="min-w-0 text-sm">
                <strong className="block">Parcela {item.number}/{obligation.installments.length}</strong>
                {formatDateBR(item.dueDate)}
              </small>
              <strong className="text-right text-sm">{formatBRL(item.openCents)}</strong>
            </label>
            {item.number in selected && (
              <details className="ml-6 mt-2">
                <summary className="cursor-pointer text-sm">Ajustar valor · {formatBRL(selected[item.number])}</summary>
                <Label htmlFor={obligation.id + '-' + item.number}>Valor a quitar nesta parcela
                  <CurrencyInput id={obligation.id + '-' + item.number} valueCents={selected[item.number]}
                    onChangeCents={(amount) => {
                      setSelected({ ...selected, [item.number]: amount });
                      setTransactionId('');
                    }} />
                </Label>
              </details>
            )}
          </section>
        ))}
      </fieldset>
      ) : (
        <section className="grid min-w-0 gap-3">
      <Label>Como o pagamento aparece no Aurum?
        <Select required value={kind} onChange={(event) => {
          setKind(event.target.value as PaymentKind | '');
          setTransactionId('');
          setError('');
        }}>
          <option value="">Selecione uma opção</option>
          <option value="historical">Já está refletido no saldo, sem lançamento</option>
          <option value="existing">Já aparece como saída no extrato</option>
          <option value="new">Preciso registrar a saída de conta</option>
        </Select>
      </Label>
      {kind === 'historical' && <p>As parcelas serão quitadas e o saldo da conta ficará igual.</p>}
      <Label>Data em que você pagou
        <Input type="date" value={date} min={obligation.purchaseDate} max={getTodayISO()} required
          onChange={(event) => { setDate(event.target.value); setTransactionId(''); }} />
      </Label>
      {kind === 'new' && <Label>Conta de saída
        <Select required value={accountId} onChange={(event) => setAccountId(event.target.value)}>
          <option value="">Selecione a conta</option>
          {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
      </Label>}
      {kind === 'existing' && total > 0 && (
        candidates?.length ? <Label>Saída já registrada
          <Select required value={transactionId} onChange={(event) => setTransactionId(event.target.value)}>
            <option value="">Selecione a saída</option>
            {candidates.map((item) => <option key={item.id} value={item.id}>{item.description} · {item.accountName}</option>)}
          </Select>
        </Label> : <p role="status">{movements
          ? 'Nenhuma saída encontrada com essa data e o valor selecionado.'
          : 'Buscando saídas no extrato…'}</p>
      )}
        </section>
      )}
    </form>
      </Modal>
    </>
  );
}
