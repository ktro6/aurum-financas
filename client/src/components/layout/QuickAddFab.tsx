import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CreditCard,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Selector, type SelectorOptionType } from '@astryxdesign/core/Selector';
import { Banner } from '@astryxdesign/core/Banner';
import { formatInvoiceNotice } from '@shared/card-cycle';
import { formatBRL, getTodayISO } from '@shared/formatters';
import type {
  AccountWithBalance,
  CategoryItem,
  CreditCardWithSummary,
  TransactionDescriptionSuggestion,
} from '@shared/types';
import { api } from '@/lib/api';
import { DynamicIcon } from '@/lib/icons';
import {
  Button,
  CollapsibleSection,
  CurrencyInput,
  Input,
  Label,
  Modal,
  Select,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';

const QUICK_ADD_PREFS_KEY = 'aurum_quick_add_prefs_v1';

interface QuickAddPrefs {
  accountId?: string;
  creditCardId?: string;
  paymentMedium?: 'account' | 'card';
}

function readQuickAddPrefs(): QuickAddPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(QUICK_ADD_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return {
      accountId:
        typeof parsed.accountId === 'string' ? parsed.accountId : undefined,
      creditCardId:
        typeof parsed.creditCardId === 'string'
          ? parsed.creditCardId
          : undefined,
      paymentMedium:
        parsed.paymentMedium === 'card' || parsed.paymentMedium === 'account'
          ? parsed.paymentMedium
          : undefined,
    };
  } catch {
    return {};
  }
}

function writeQuickAddPrefs(patch: QuickAddPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readQuickAddPrefs();
    window.localStorage.setItem(
      QUICK_ADD_PREFS_KEY,
      JSON.stringify({ ...current, ...patch })
    );
  } catch {
    // Ignora falhas de storage (modo privado / cota)
  }
}

function normalizeDescriptionKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getYesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 640px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(min-width: 640px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function QuickAddModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const isDesktop = useIsDesktop();
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [cards, setCards] = useState<CreditCardWithSummary[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [suggestions, setSuggestions] = useState<TransactionDescriptionSuggestion[]>([]);

  const [type, setType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [paymentMedium, setPaymentMedium] = useState<'account' | 'card'>('account');
  const [amountCents, setAmountCents] = useState(0);
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(getTodayISO());
  const [accountId, setAccountId] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [creditCardId, setCreditCardId] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [categoryTouchedManually, setCategoryTouchedManually] = useState(false);
  const [suggestedCategoryApplied, setSuggestedCategoryApplied] = useState(false);
  const [installments, setInstallments] = useState(1);
  const [amountMode, setAmountMode] = useState<'total' | 'per_installment'>('total');
  const [status, setStatus] = useState<'paid' | 'pending'>('paid');
  const [notes, setNotes] = useState('');
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMoreOptionsOpen(false);
    setCategoryTouchedManually(false);
    setSuggestedCategoryApplied(false);

    Promise.all([
      api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
      api.get<{ cards: CreditCardWithSummary[] }>('/api/cards'),
      api.get<{ categories: CategoryItem[] }>('/api/categories'),
      api.get<{ suggestions: TransactionDescriptionSuggestion[] }>(
        '/api/transactions/suggestions?limit=150'
      ),
    ])
      .then(([accRes, cardRes, catRes, sugRes]) => {
        const activeAccounts = accRes.accounts.filter((a) => !a.archived);
        const activeCards = cardRes.cards.filter((c) => !c.archived);
        setAccounts(activeAccounts);
        setCards(activeCards);
        setCategories(catRes.categories.filter((c) => !c.archived));
        setSuggestions(sugRes.suggestions);

        const prefs = readQuickAddPrefs();

        const validSavedAccount =
          prefs.accountId &&
          activeAccounts.some((a) => a.id === prefs.accountId)
            ? prefs.accountId
            : null;
        const resolvedAccountId =
          validSavedAccount ||
          (accountId && activeAccounts.some((a) => a.id === accountId)
            ? accountId
            : activeAccounts[0]?.id || '');
        setAccountId(resolvedAccountId);

        const fallbackDest =
          activeAccounts.find((a) => a.id !== resolvedAccountId)?.id ||
          activeAccounts[1]?.id ||
          '';
        setDestinationAccountId((prev) =>
          prev &&
          prev !== resolvedAccountId &&
          activeAccounts.some((a) => a.id === prev)
            ? prev
            : fallbackDest
        );

        const validSavedCard =
          prefs.creditCardId &&
          activeCards.some((c) => c.id === prefs.creditCardId)
            ? prefs.creditCardId
            : null;
        const resolvedCardId =
          validSavedCard ||
          (creditCardId && activeCards.some((c) => c.id === creditCardId)
            ? creditCardId
            : activeCards[0]?.id || '');
        setCreditCardId(resolvedCardId);

        if (type === 'expense') {
          if (prefs.paymentMedium === 'card' && activeCards.length > 0) {
            setPaymentMedium('card');
          } else {
            setPaymentMedium('account');
          }
        } else {
          setPaymentMedium('account');
        }
      })
      .catch(() => {});
  }, [open]);

  const filteredCategories = useMemo(
    () =>
      categories.filter((c) =>
        type === 'income' ? c.type === 'income' : c.type === 'expense'
      ),
    [categories, type]
  );

  // Mapa descrição normalizada -> última categoria usada + sugestões de descrição (via /api/transactions/suggestions)
  const { lastCategoryByDescription, recentDescriptions } = useMemo(() => {
    const activeCatIds = new Set(filteredCategories.map((c) => c.id));
    const catByDesc = new Map<string, string>();
    const descList: string[] = [];
    const seenDesc = new Set<string>();

    if (type !== 'transfer') {
      for (const item of suggestions) {
        if (item.type !== type) continue;
        const key = normalizeDescriptionKey(item.description);
        if (!key) continue;

        if (!catByDesc.has(key) && item.categoryId && activeCatIds.has(item.categoryId)) {
          catByDesc.set(key, item.categoryId);
        }
        if (!seenDesc.has(key) && descList.length < 40) {
          seenDesc.add(key);
          descList.push(item.description);
        }
      }
    }

    return {
      lastCategoryByDescription: catByDesc,
      recentDescriptions: descList,
    };
  }, [suggestions, type, filteredCategories]);

  // Opções agrupadas e pesquisáveis para o Selector do Astryx
  const categoryOptions = useMemo<SelectorOptionType[]>(() => {
    const parents = filteredCategories.filter((c) => !c.parentId);
    const sections: SelectorOptionType[] = [];

    for (const parent of parents) {
      const subs = filteredCategories.filter((c) => c.parentId === parent.id);
      if (subs.length === 0) {
        sections.push({
          value: parent.id,
          label: parent.name,
          icon: (
            <span
              className="w-5 h-5 rounded flex items-center justify-center shrink-0"
              style={{
                backgroundColor: `${parent.color}22`,
                color: parent.color,
              }}
            >
              <DynamicIcon name={parent.icon} className="w-3.5 h-3.5" />
            </span>
          ),
        });
      } else {
        sections.push({
          type: 'section',
          title: parent.name,
          options: [
            {
              value: parent.id,
              label: `${parent.name} (Geral)`,
              icon: (
                <span
                  className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: `${parent.color}22`,
                    color: parent.color,
                  }}
                >
                  <DynamicIcon name={parent.icon} className="w-3.5 h-3.5" />
                </span>
              ),
            },
            ...subs.map((sub) => ({
              value: sub.id,
              label: sub.name,
              description: parent.name,
              icon: (
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: sub.color }}
                />
              ),
            })),
          ],
        });
      }
    }

    return sections;
  }, [filteredCategories]);

  const accountOptions = useMemo<SelectorOptionType[]>(
    () =>
      accounts.map((a) => ({
        value: a.id,
        label: a.name,
        description: `Saldo atual: ${formatBRL(a.currentBalanceCents)}`,
        icon: (
          <span
            className="w-5 h-5 rounded flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${a.color}22`, color: a.color }}
          >
            <DynamicIcon name={a.icon} className="w-3.5 h-3.5" />
          </span>
        ),
      })),
    [accounts]
  );

  const cardOptions = useMemo<SelectorOptionType[]>(
    () =>
      cards.map((c) => ({
        value: c.id,
        label: c.name,
        description: `Fecha dia ${c.closingDay} · Disp.: ${formatBRL(c.availableLimitCents)}`,
        icon: (
          <span
            className="w-5 h-5 rounded flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${c.color}22`, color: c.color }}
          >
            <CreditCard className="w-3.5 h-3.5" />
          </span>
        ),
      })),
    [cards]
  );

  const selectedCard = useMemo(
    () => cards.find((c) => c.id === creditCardId) ?? null,
    [cards, creditCardId]
  );

  const invoicePreview = useMemo(() => {
    if (
      type === 'transfer' ||
      paymentMedium !== 'card' ||
      !selectedCard ||
      !date
    ) {
      return null;
    }
    return formatInvoiceNotice(
      date,
      selectedCard.closingDay,
      selectedCard.dueDay
    );
  }, [type, paymentMedium, selectedCard, date]);

  const handleDescriptionChange = (nextDesc: string) => {
    setDescription(nextDesc);
    if (categoryTouchedManually || type === 'transfer') return;
    const key = normalizeDescriptionKey(nextDesc);
    if (!key) {
      if (suggestedCategoryApplied) {
        setCategoryId(null);
        setSuggestedCategoryApplied(false);
      }
      return;
    }
    const matchedCategoryId = lastCategoryByDescription.get(key);
    if (matchedCategoryId) {
      setCategoryId(matchedCategoryId);
      setSuggestedCategoryApplied(true);
    }
  };

  const resetForm = () => {
    setAmountCents(0);
    setDescription('');
    setDate(getTodayISO());
    setCategoryId(null);
    setCategoryTouchedManually(false);
    setSuggestedCategoryApplied(false);
    setInstallments(1);
    setAmountMode('total');
    setStatus('paid');
    setNotes('');
    setMoreOptionsOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amountCents <= 0) {
      notify('Informe um valor maior que zero.', 'error');
      return;
    }

    const useCard =
      type !== 'transfer' && paymentMedium === 'card' && Boolean(creditCardId);
    if (type === 'transfer' && (!accountId || !destinationAccountId)) {
      notify('Selecione a conta de origem e a conta de destino.', 'error');
      return;
    }
    if (type !== 'transfer' && !useCard && !accountId) {
      notify('Selecione uma conta para este lançamento.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/api/transactions', {
        type,
        description:
          description.trim() ||
          (type === 'transfer' ? 'Transferência' : 'Lançamento'),
        amountCents,
        amountMode,
        date,
        status: useCard ? 'paid' : status,
        accountId: type === 'transfer' || !useCard ? accountId || null : null,
        destinationAccountId:
          type === 'transfer' ? destinationAccountId || null : null,
        creditCardId: useCard ? creditCardId : null,
        categoryId: type === 'transfer' ? null : categoryId || null,
        installments: type === 'transfer' ? 1 : installments,
        notes: notes.trim() || null,
      });

      // Persiste a última conta e meio de pagamento utilizados
      const prefsPatch: QuickAddPrefs = {};
      if (type === 'expense') {
        prefsPatch.paymentMedium = useCard ? 'card' : 'account';
      }
      if (useCard && creditCardId) {
        prefsPatch.creditCardId = creditCardId;
      } else if (accountId) {
        prefsPatch.accountId = accountId;
      }
      writeQuickAddPrefs(prefsPatch);

      if (useCard && invoicePreview) {
        notify(
          installments > 1
            ? `Parcelamento em ${installments}x salvo · ${invoicePreview.label}.`
            : `Lançamento salvo · ${invoicePreview.label}.`
        );
      } else {
        notify(
          installments > 1
            ? `Parcelamento em ${installments}x registrado.`
            : 'Lançamento salvo.'
        );
      }
      resetForm();
      onSuccess();
      onClose();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar o lançamento.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const todayISO = getTodayISO();
  const yesterdayISO = getYesterdayISO();

  const perParcelPreview =
    installments > 1 && amountCents > 0
      ? amountMode === 'per_installment'
        ? `${installments}x de ${formatBRL(amountCents)} · Total ${formatBRL(amountCents * installments)}`
        : `${installments}x de ~${formatBRL(Math.floor(amountCents / installments))} · Total ${formatBRL(amountCents)}`
      : null;

  const showStatusInMoreOptions =
    type !== 'transfer' && paymentMedium === 'account';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Lançamento Rápido"
      subtitle={
        isDesktop
          ? 'Atalhos: pressione N para lançar ou Ctrl+K para buscar comandos.'
          : undefined
      }
      purpose="form"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Tipo — Astryx SegmentedControl com indicador deslizante */}
        <SegmentedControl
          label="Tipo de lançamento"
          value={type}
          layout="fill"
          size="md"
          onChange={(next) => {
            const nextType = next as 'expense' | 'income' | 'transfer';
            setType(nextType);
            setCategoryId(null);
            setCategoryTouchedManually(false);
            setSuggestedCategoryApplied(false);
            if (nextType !== 'expense') {
              setPaymentMedium('account');
            } else {
              const prefs = readQuickAddPrefs();
              if (prefs.paymentMedium === 'card' && cards.length > 0) {
                setPaymentMedium('card');
              }
            }
            if (nextType === 'transfer') {
              setInstallments(1);
            }
          }}
        >
          <SegmentedControlItem
            value="expense"
            label="Despesa"
            icon={<ArrowDownLeft className="w-4 h-4 text-[var(--accent-danger)]" />}
          />
          <SegmentedControlItem
            value="income"
            label="Receita"
            icon={<ArrowUpRight className="w-4 h-4 text-[var(--accent-emerald)]" />}
          />
          <SegmentedControlItem
            value="transfer"
            label="Transferência"
            icon={<ArrowLeftRight className="w-4 h-4 text-[var(--accent-gold)]" />}
          />
        </SegmentedControl>

        {/* Valor + Data com chips rápidos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <Label htmlFor="qa-amount">Valor</Label>
            <CurrencyInput
              id="qa-amount"
              valueCents={amountCents}
              onChangeCents={setAmountCents}
              className="h-11 text-lg font-bold"
              required
              autoFocus
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="qa-date"
                className="text-[13px] font-medium text-[var(--text-secondary)]"
              >
                Data
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setDate(todayISO)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded cursor-pointer transition-colors ${
                    date === todayISO
                      ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Hoje
                </button>
                <button
                  type="button"
                  onClick={() => setDate(yesterdayISO)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded cursor-pointer transition-colors ${
                    date === yesterdayISO
                      ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Ontem
                </button>
              </div>
            </div>
            <Input
              id="qa-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-11"
              required
            />
          </div>
        </div>

        <div>
          <Label htmlFor="qa-desc">Descrição (opcional)</Label>
          <Input
            id="qa-desc"
            list={recentDescriptions.length > 0 ? 'qa-desc-history' : undefined}
            value={description}
            onChange={(e) => handleDescriptionChange(e.target.value)}
            placeholder={
              type === 'expense'
                ? 'Supermercado, Uber, Café...'
                : type === 'income'
                  ? 'Salário, Freelance...'
                  : 'Reserva para Poupança'
            }
          />
          {recentDescriptions.length > 0 && (
            <datalist id="qa-desc-history">
              {recentDescriptions.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          )}
        </div>

        {/* Meio de pagamento (Conta ou Cartão) */}
        {type !== 'transfer' ? (
          <>
            {cards.length > 0 && type === 'expense' && (
              <SegmentedControl
                label="Meio de pagamento"
                value={paymentMedium}
                layout="fill"
                size="sm"
                onChange={(next) => setPaymentMedium(next as 'account' | 'card')}
              >
                <SegmentedControlItem
                  value="account"
                  label="Conta / Dinheiro"
                  icon={<Wallet className="w-3.5 h-3.5" />}
                />
                <SegmentedControlItem
                  value="card"
                  label="Cartão de Crédito"
                  icon={<CreditCard className="w-3.5 h-3.5" />}
                />
              </SegmentedControl>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {paymentMedium === 'card' && cards.length > 0 ? (
                <Selector
                  label="Cartão de Crédito"
                  options={cardOptions}
                  value={creditCardId || undefined}
                  onChange={(val) => setCreditCardId(val || '')}
                  placeholder="Selecione o cartão"
                  presentation="adaptive"
                  width="100%"
                  isRequired
                  emptyText="Nenhum cartão cadastrado"
                />
              ) : (
                <Selector
                  label="Conta"
                  options={accountOptions}
                  value={accountId || undefined}
                  onChange={(val) => setAccountId(val || '')}
                  placeholder="Selecione a conta"
                  presentation="adaptive"
                  width="100%"
                  isRequired
                  emptyText="Nenhuma conta cadastrada"
                />
              )}

              <div>
                <Selector
                  label="Categoria"
                  options={categoryOptions}
                  value={categoryId}
                  onChange={(val) => {
                    setCategoryId(val);
                    setCategoryTouchedManually(true);
                    setSuggestedCategoryApplied(false);
                  }}
                  hasSearch
                  hasClear
                  searchPlaceholder="Buscar categoria..."
                  placeholder="Sem categoria"
                  emptyText="Nenhuma categoria disponível"
                  emptySearchText="Nenhuma categoria encontrada"
                  presentation="adaptive"
                  width="100%"
                />
                {suggestedCategoryApplied && categoryId && (
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    Sugerida pelo histórico
                  </p>
                )}
              </div>
            </div>

            {invoicePreview && (
              <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 -mt-1">
                <CreditCard className="w-3.5 h-3.5 text-[var(--accent-gold)] shrink-0" />
                <span className="num">
                  {invoicePreview.label}
                  {installments > 1 ? ` · 1ª de ${installments}x` : ''}
                </span>
              </p>
            )}

            <div
              className={
                installments > 1 && paymentMedium === 'card'
                  ? 'grid grid-cols-2 gap-3.5'
                  : ''
              }
            >
              <div>
                <Label htmlFor="qa-inst">Parcelas</Label>
                <Select
                  id="qa-inst"
                  value={installments}
                  onChange={(e) => setInstallments(Number(e.target.value))}
                >
                  <option value={1}>À vista (1x)</option>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24].map((n) => (
                    <option key={n} value={n}>
                      {n}x parcelas
                    </option>
                  ))}
                </Select>
              </div>
              {paymentMedium === 'card' && installments > 1 && (
                <div>
                  <Label htmlFor="qa-mode">Valor informado</Label>
                  <Select
                    id="qa-mode"
                    value={amountMode}
                    onChange={(e) =>
                      setAmountMode(
                        e.target.value as 'total' | 'per_installment'
                      )
                    }
                  >
                    <option value="total">Valor total</option>
                    <option value="per_installment">Valor da parcela</option>
                  </Select>
                </div>
              )}
            </div>

            {perParcelPreview && (
              <Banner
                status="info"
                title="Prévia do parcelamento"
                description={
                  <span className="num font-semibold">{perParcelPreview}</span>
                }
              />
            )}
          </>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Selector
              label="Conta de origem"
              options={accountOptions}
              value={accountId || undefined}
              onChange={(val) => setAccountId(val || '')}
              placeholder="Selecione a origem"
              presentation="adaptive"
              width="100%"
              isRequired
              emptyText="Nenhuma conta cadastrada"
            />
            <Selector
              label="Conta de destino"
              options={accountOptions}
              value={destinationAccountId || undefined}
              onChange={(val) => setDestinationAccountId(val || '')}
              placeholder="Selecione o destino"
              presentation="adaptive"
              width="100%"
              isRequired
              emptyText="Nenhuma conta cadastrada"
            />
          </div>
        )}

        <CollapsibleSection
          title="Mais opções"
          hint={showStatusInMoreOptions ? 'Situação e observações' : 'Observações'}
          isOpen={moreOptionsOpen}
          onOpenChange={setMoreOptionsOpen}
        >
          {showStatusInMoreOptions && (
            <div>
              <Label htmlFor="qa-status">Situação</Label>
              <Select
                id="qa-status"
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as 'paid' | 'pending')
                }
              >
                <option value="paid">
                  {type === 'income' ? 'Recebido' : 'Pago'}
                </option>
                <option value="pending">Pendente</option>
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="qa-notes">Observações (opcional)</Label>
            <Input
              id="qa-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Nota interna..."
            />
          </div>
        </CollapsibleSection>

        <div className="flex gap-2.5 sm:justify-end pt-2 border-t border-[var(--border-subtle)]">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="flex-1 sm:flex-none"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            isLoading={submitting}
            icon={<Zap className="w-4 h-4" />}
            label={submitting ? 'Salvando...' : 'Salvar lançamento'}
            className="flex-[2] sm:flex-none"
          />
        </div>
      </form>
    </Modal>
  );
}
