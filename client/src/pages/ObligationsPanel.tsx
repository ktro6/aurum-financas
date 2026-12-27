import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { formatBRL, formatDateBR, getTodayISO } from '@shared/formatters';
import { buildObligationSchedule, obligationSchema, type ObligationView } from '@shared/obligations';
import type { AccountWithBalance } from '@shared/types';
import { Button, CurrencyInput, Input, Label, Modal } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ObligationPaymentForm } from './ObligationPaymentForm';

function operationId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
export { operationId };

const initialForm = () => ({
  id: operationId(), description: '', creditor: '', source: '',
  purchaseDate: getTodayISO(), firstDueDate: getTodayISO(), totalCents: 0, count: 1, historicalCount: 0,
});

export function ObligationsPanel({ accounts, onChanged }: {
  accounts: AccountWithBalance[];
  onChanged?: () => void;
}) {
  const { confirm } = useConfirm();
  const { notify } = useToast();
  const [items, setItems] = useState<ObligationView[] | null>(null);
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  useEffect(() => {
    api.get<ObligationView[]>('/api/obligations').then(setItems)
      .catch((failure: Error) => setError(failure.message));
  }, []);
  const parsed = obligationSchema.safeParse(form);
  const open = parsed.success ? buildObligationSchedule(parsed.data).filter((item) => !item.historicalPaid) : [];
  function update(item: ObligationView) {
    setItems((current) => current?.some(({ id }) => id === item.id)
      ? current.map((previous) => previous.id === item.id ? item : previous)
      : [...(current ?? []), item]);
    onChanged?.();
  }

  const current = items?.filter((item) => item.openCents > 0) ?? [];
  const paid = items?.filter((item) => item.openCents === 0) ?? [];
  const visibleItems = showPaid ? paid : current;
  const today = getTodayISO();

  return (
    <section className="grid min-w-0 gap-4 pb-6" aria-labelledby="obligations-title">
      <header data-tour="debt-summary" className="aurum-surface grid gap-4 rounded-xl p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-5">
        <section>
          <h2 id="obligations-title" className="text-lg font-semibold">Dívidas e compromissos</h2>
          <p className="mt-3 text-sm text-[var(--text-secondary)]">Total em aberto</p>
          <p className="mt-1 break-words text-2xl font-bold">{items ? formatBRL(current.reduce((sum, item) => sum + item.openCents, 0)) : '—'}</p>
        </section>
        <Button className="min-h-11 w-full sm:w-auto" label="Novo compromisso" onClick={() => setEditing(true)} disabled={!items} />
      </header>
      {error && !editing && <p role="alert">{error}</p>}
      {!items && !error && <p role="status">Carregando compromissos…</p>}
      <Modal open={editing} onClose={() => { if (!busy) setEditing(false); }} title="Novo compromisso">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (event) => {
          event.preventDefault();
          if (!parsed.success || busy) return;
          setBusy(true);
          setError('');
          try {
            update(await api.post<ObligationView>('/api/obligations', parsed.data));
            setForm(initialForm());
            setEditing(false);
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            setBusy(false);
          }
        }}>
          {error && <p className="sm:col-span-2" role="alert">{error}</p>}
          {([
            ['description', 'Descrição', 'text', 140],
            ['creditor', 'Quem recebe o pagamento', 'text', 100],
            ['source', 'Origem (ex.: cartão da Ana)', 'text', 100],
            ['purchaseDate', 'Data da compra', 'date', undefined],
            ['firstDueDate', 'Vencimento da primeira parcela', 'date', undefined],
          ] as const).map(([key, label, type, maxLength]) => (
            <Label key={key}>{label}
              <Input type={type} required maxLength={maxLength} value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
            </Label>
          ))}
          <Label htmlFor="obligation-total">Valor total
            <CurrencyInput id="obligation-total" valueCents={form.totalCents}
              onChangeCents={(totalCents) => setForm({ ...form, totalCents })} />
          </Label>
          <Label>Número original de parcelas
            <Input type="number" min={1} max={120} value={form.count}
              onChange={(event) => setForm({ ...form, count: Number(event.target.value) })} />
          </Label>
          <Label>Primeiras parcelas já quitadas
            <Input type="number" min={0} max={form.count} value={form.historicalCount}
              onChange={(event) => setForm({ ...form, historicalCount: Number(event.target.value) })} />
          </Label>
          <p className="sm:col-span-2">Indique as parcelas já quitadas cujo pagamento está refletido no saldo ou foi feito por outra pessoa.</p>
          {parsed.success && <p className="sm:col-span-2" role="status">
            Impacto no saldo em conta: {formatBRL(0)}. Em aberto: {formatBRL(open.reduce((sum, item) => sum + item.amountCents, 0))}.
            {open[0] && ' Primeira em aberto: ' + formatDateBR(open[0].dueDate) + '.'}
          </p>}
          <Button type="submit" label="Salvar compromisso" disabled={!parsed.success || busy} isLoading={busy} />
        </form>
      </Modal>
      {items && (
        <section data-tour="debt-list" className="grid grid-cols-2 gap-2 sm:flex" aria-label="Filtrar compromissos">
          <button type="button" aria-pressed={!showPaid} onClick={() => setShowPaid(false)}
            className="aurum-surface min-h-11 rounded-lg border border-[var(--border-subtle)] px-3 text-sm aria-pressed:border-[var(--accent-gold)]">
            Em aberto ({current.length})
          </button>
          <button type="button" aria-pressed={showPaid} onClick={() => setShowPaid(true)}
            className="aurum-surface min-h-11 rounded-lg border border-[var(--border-subtle)] px-3 text-sm aria-pressed:border-[var(--accent-gold)]">
            Quitadas ({paid.length})
          </button>
        </section>
      )}
      {items && visibleItems.length === 0 && (
        <p className="rounded-xl aurum-surface p-4">{showPaid ? 'Nenhum compromisso quitado.' : 'Nenhum compromisso em aberto.'}</p>
      )}
      {visibleItems.map((item, index) => {
        const next = item.installments.find((entry) => entry.openCents > 0);
        const hasActivePayments = item.payments.some((payment) => !payment.reversedAt);
        return (
          <article className="aurum-surface grid min-w-0 gap-3 rounded-xl p-4 sm:p-5" key={item.id}>
            <header className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <section className="min-w-0">
                <h3 className="break-words font-semibold">{item.description}</h3>
                <p className="break-words text-sm text-[var(--text-secondary)]">{item.creditor} · {item.source}</p>
              </section>
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                <p className="break-words font-semibold sm:text-right">{next ? formatBRL(item.openCents) + ' em aberto' : 'Quitada'}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || hasActivePayments}
                  aria-label={`Excluir compromisso ${item.description}`}
                  tooltip={
                    hasActivePayments
                      ? 'Estorne os pagamentos ativos antes de excluir'
                      : 'Excluir compromisso'
                  }
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: `Excluir compromisso "${item.description}"?`,
                        description:
                          'O compromisso e seu cronograma de parcelas serão removidos permanentemente.',
                        actionLabel: 'Excluir compromisso',
                        variant: 'destructive',
                      }))
                    ) {
                      return;
                    }
                    setBusy(true);
                    setError('');
                    try {
                      await api.delete('/api/obligations/' + item.id);
                      setItems((existing) =>
                        existing
                          ? existing.filter((entry) => entry.id !== item.id)
                          : existing
                      );
                      notify('Compromisso excluído.');
                      onChanged?.();
                    } catch (failure) {
                      setError((failure as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Excluir
                </Button>
              </div>
            </header>
            {next && (
              <section data-tour={index === 0 ? 'debt-payment' : undefined} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <p className="text-sm">{next.dueDate < today ? 'Vencida em ' : 'Próximo vencimento: '}{formatDateBR(next.dueDate)}</p>
                <ObligationPaymentForm obligation={item} accounts={accounts} onSaved={update} />
              </section>
            )}
          <details className="mt-3">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Ver cronograma</summary>
            <ul className="mt-2 space-y-1">
            {item.installments.map((installment) => (
              <li key={installment.number} className="border-t border-[var(--border-subtle)] py-2 text-sm">
                {installment.number}/{item.installments.length} · {formatDateBR(installment.dueDate)} · {formatBRL(installment.amountCents)}
                {' · '}{installment.openCents === 0 ? 'Quitada'
                  : installment.openCents < installment.amountCents ? 'Parcial · resta ' + formatBRL(installment.openCents)
                  : installment.dueDate < getTodayISO() ? 'Vencida' : 'Em aberto'}
              </li>
            ))}
            </ul>
          </details>
          {item.payments.length > 0 && (
            <details className="mt-3">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Histórico de quitações</summary>
              <ul className="mt-2 space-y-2">
              {item.payments.map((payment) => (
                <li key={payment.id}>
                  {formatDateBR(payment.paidDate)} · {formatBRL(payment.amountCents)}
                  {payment.origin === 'historical' && ' · Já refletido no saldo'}
                  {payment.origin === 'existing' && ' · Vinculado ao extrato'}
                  {payment.reversedAt ? ' · Estornado' : (
                    <Button variant="ghost" size="sm" label="Estornar" disabled={busy}
                      onClick={async () => {
                        if (!await confirm({ title: 'Estornar pagamento?',
                          description: 'As parcelas voltarão a ficar em aberto pelo valor quitado.',
                          actionLabel: 'Estornar', variant: 'destructive' })) return;
                        setBusy(true);
                        setError('');
                        try {
                          update(await api.post<ObligationView>('/api/obligations/' + item.id + '/payments/' + payment.id + '/reverse'));
                        } catch (failure) {
                          setError((failure as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }} />
                  )}
                </li>
              ))}
              </ul>
            </details>
          )}
          </article>
        );
      })}
    </section>
  );
}
