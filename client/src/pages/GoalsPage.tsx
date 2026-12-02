import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Calendar,
  History,
  Pencil,
  Plus,
  Target,
  Trash2,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { formatBRL, formatDateBR, getTodayISO } from '@shared/formatters';
import type {
  AccountWithBalance,
  EmergencyFundStatus,
  GoalContributionItem,
  GoalWithProgress,
} from '@shared/types';
import { api } from '@/lib/api';
import { COLOR_SWATCHES, DynamicIcon } from '@/lib/icons';
import { EmergencyFundCard } from '@/components/EmergencyFundCard';
import {
  Button,
  Card,
  CurrencyInput,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

export function GoalsPage({
  refreshKey,
  onDataChanged,
}: {
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { notify } = useToast();
  const { confirm } = useConfirm();
  const [goals, setGoals] = useState<GoalWithProgress[]>([]);
  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [emergencyFund, setEmergencyFund] = useState<EmergencyFundStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<GoalWithProgress | null>(null);
  const [goalForm, setGoalForm] = useState({
    name: '',
    description: '',
    targetAmountCents: 1000000,
    targetDate: '',
    linkedAccountId: '',
    color: '#DDB15B',
    icon: 'target',
  });

  const [contribGoal, setContribGoal] = useState<GoalWithProgress | null>(null);
  const [contribForm, setContribForm] = useState({
    type: 'deposit' as 'deposit' | 'withdraw',
    amountCents: 0,
    date: getTodayISO(),
    accountId: '',
    createTransaction: false,
    notes: '',
  });

  const [historyGoal, setHistoryGoal] = useState<GoalWithProgress | null>(null);
  const [contributions, setContributions] = useState<GoalContributionItem[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, aRes, efRes] = await Promise.all([
        api.get<{ goals: GoalWithProgress[] }>('/api/goals'),
        api.get<{ accounts: AccountWithBalance[] }>('/api/accounts'),
        api.get<EmergencyFundStatus>('/api/emergency-fund'),
      ]);
      setGoals(gRes.goals);
      setAccounts(aRes.accounts.filter((a) => !a.archived));
      setEmergencyFund(efRes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar metas', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const openCreateGoal = () => {
    setEditingGoal(null);
    setGoalForm({
      name: '',
      description: '',
      targetAmountCents: 1000000,
      targetDate: '',
      linkedAccountId: '',
      color: '#DDB15B',
      icon: 'target',
    });
    setGoalModalOpen(true);
  };

  const openEditGoal = (g: GoalWithProgress) => {
    setEditingGoal(g);
    setGoalForm({
      name: g.name,
      description: g.description || '',
      targetAmountCents: g.targetAmountCents,
      targetDate: g.targetDate || '',
      linkedAccountId: g.linkedAccountId || '',
      color: g.color,
      icon: g.icon,
    });
    setGoalModalOpen(true);
  };

  const saveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...goalForm,
        description: goalForm.description.trim() || null,
        targetDate: goalForm.targetDate || null,
        linkedAccountId: goalForm.linkedAccountId || null,
      };
      if (editingGoal) {
        await api.put(`/api/goals/${editingGoal.id}`, payload);
        notify('Meta atualizada.');
      } else {
        await api.post('/api/goals', payload);
        notify('Meta criada.');
      }
      setGoalModalOpen(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao salvar meta', 'error');
    }
  };

  const deleteGoal = async (g: GoalWithProgress) => {
    const ok = await confirm({
      title: `Excluir meta "${g.name}"?`,
      description:
        'A meta e todo o histórico de aportes e resgates registrados nela serão removidos permanentemente.',
      actionLabel: 'Excluir meta',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/goals/${g.id}`);
      notify('Meta excluída.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao excluir', 'error');
    }
  };

  const openContrib = (
    g: GoalWithProgress,
    type: 'deposit' | 'withdraw' = 'deposit'
  ) => {
    const otherAccounts = accounts.filter((a) => a.id !== g.linkedAccountId);
    setContribGoal(g);
    setContribForm({
      type,
      amountCents: 0,
      date: getTodayISO(),
      accountId: otherAccounts[0]?.id || '',
      createTransaction: false,
      notes: '',
    });
  };

  const submitContrib = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal) return;
    try {
      await api.post(`/api/goals/${contribGoal.id}/contributions`, {
        ...contribForm,
        accountId: contribForm.createTransaction
          ? contribForm.accountId || null
          : null,
        createTransaction: contribForm.createTransaction,
        notes: contribForm.notes.trim() || null,
      });
      notify(
        contribForm.createTransaction
          ? contribForm.type === 'deposit'
            ? 'Aporte e transferência registrados.'
            : 'Resgate e transferência registrados.'
          : contribForm.type === 'deposit'
            ? 'Aporte registrado (controle lógico).'
            : 'Resgate registrado (controle lógico).'
      );
      setContribGoal(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao registrar movimentação',
        'error'
      );
    }
  };

  const openHistory = async (g: GoalWithProgress) => {
    setHistoryGoal(g);
    try {
      const res = await api.get<{ contributions: GoalContributionItem[] }>(
        `/api/goals/${g.id}/contributions`
      );
      setContributions(res.contributions);
    } catch {
      setContributions([]);
    }
  };

  const removeContribution = async (contrib: GoalContributionItem) => {
    if (!historyGoal) return;
    const ok = await confirm({
      title: 'Remover movimentação da meta?',
      description: contrib.transactionId
        ? 'Este registro e a transferência vinculada no extrato serão excluídos, recalculando a meta e o saldo das contas.'
        : 'Este aporte ou resgate será excluído e o saldo acumulado da meta será recalculado.',
      actionLabel: 'Remover',
    });
    if (!ok) return;
    try {
      await api.delete(
        `/api/goals/${historyGoal.id}/contributions/${contrib.id}`
      );
      notify('Movimentação removida.');
      await openHistory(historyGoal);
      await loadData();
      onDataChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao remover', 'error');
    }
  };

  const totalTarget = goals.reduce((s, g) => s + g.targetAmountCents, 0);
  const totalSaved = goals.reduce((s, g) => s + g.savedAmountCents, 0);

  return (
    <div>
      <PageHeader
        title="Metas & Reserva"
        subtitle="Acompanhe a cobertura da reserva de emergência e o progresso das suas caixinhas."
        rightSlot={
          <Button onClick={openCreateGoal}>
            <Plus className="w-4 h-4" /> Nova meta
          </Button>
        }
      />

      <div data-tour="goals-emergency">
        <EmergencyFundCard
          data={emergencyFund}
          loading={loading}
          accounts={accounts}
          goals={goals}
          onUpdated={setEmergencyFund}
        />
      </div>

      <div
        data-tour="goals-kpis"
        className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-6"
      >
        <Card className="p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)]">Acumulado em Metas</p>
          <p className="text-lg sm:text-2xl font-bold num text-[var(--accent-emerald)] mt-1 truncate">
            {formatBRL(totalSaved)}
          </p>
        </Card>
        <Card className="p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)]">Objetivo Total</p>
          <p className="text-lg sm:text-2xl font-bold num text-[var(--accent-gold)] mt-1 truncate">
            {formatBRL(totalTarget)}
          </p>
        </Card>
        <Card className="col-span-2 sm:col-span-1 p-4 sm:p-6">
          <p className="text-xs text-[var(--text-muted)]">Metas Ativas</p>
          <p className="text-lg sm:text-2xl font-bold num text-[var(--text-primary)] mt-1">
            {goals.filter((g) => g.status !== 'archived').length}
          </p>
        </Card>
      </div>

      <div data-tour="goals-grid">
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5" aria-busy="true">
          <Skeleton className="h-52 rounded-xl" />
          <Skeleton className="h-52 rounded-xl" />
        </div>
      ) : goals.length === 0 ? (
        <EmptyState
          icon={<Target className="w-6 h-6" />}
          title="Nenhuma meta ou caixinha criada"
          description="Crie objetivos como Reserva de Emergência, Viagem ou Troca de Carro e acompanhe cada aporte."
          action={
            <Button onClick={openCreateGoal}>
              <Plus className="w-4 h-4" /> Criar primeira meta
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {goals.map((g) => (
            <Card key={g.id} className="flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: `${g.color}22`,
                      color: g.color,
                    }}
                  >
                    <DynamicIcon name={g.icon} className="w-5 h-5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-base text-[var(--text-primary)]">
                        {g.name}
                      </h3>
                      {g.status === 'completed' && (
                        <Badge variant="success" label="Concluída" />
                      )}
                    </div>
                    {g.description && (
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        {g.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-[var(--text-muted)]">
                      {g.targetDate && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> Prazo: {formatDateBR(g.targetDate)}
                        </span>
                      )}
                      {g.linkedAccountName && (
                        <span>Conta: {g.linkedAccountName}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Editar meta ${g.name}`}
                    onClick={() => openEditGoal(g)}
                  >
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Excluir meta ${g.name}`}
                    onClick={() => deleteGoal(g)}
                  >
                    <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                  </Button>
                </div>
              </div>

              <div>
                <div className="flex justify-between items-baseline mb-1.5">
                  <span className="num text-lg font-bold text-[var(--text-primary)]">
                    {formatBRL(g.savedAmountCents)}
                  </span>
                  <span className="text-xs text-[var(--text-muted)] num">
                    Alvo: {formatBRL(g.targetAmountCents)} ({g.percentComplete}%)
                  </span>
                </div>
                <ProgressBar
                  label={`Progresso da meta ${g.name}`}
                  isLabelHidden
                  value={Math.min(100, g.percentComplete)}
                  max={100}
                  variant={g.percentComplete >= 100 ? 'success' : 'accent'}
                />
                <div className="flex justify-between text-[11px] text-[var(--text-muted)] mt-1.5">
                  <span>{g.contributionsCount} movimentação(ões)</span>
                  <span>Faltam {formatBRL(g.remainingCents)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <Button size="sm" onClick={() => openContrib(g, 'deposit')}>
                  <ArrowUpCircle className="w-4 h-4" /> Aportar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openContrib(g, 'withdraw')}
                >
                  <ArrowDownCircle className="w-4 h-4" /> Resgatar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openHistory(g)}
                  className="ml-auto"
                >
                  <History className="w-4 h-4" /> Histórico
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      </div>

      {/* Modal Meta */}
      <Modal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title={editingGoal ? 'Editar meta' : 'Nova meta / caixinha'}
      >
        <form onSubmit={saveGoal} className="space-y-4">
          <div>
            <Label>Nome do objetivo</Label>
            <Input
              value={goalForm.name}
              onChange={(e) => setGoalForm({ ...goalForm, name: e.target.value })}
              placeholder="Ex: Reserva de Emergência, Viagem..."
              required
            />
          </div>
          <div>
            <Label>Descrição (opcional)</Label>
            <Input
              value={goalForm.description}
              onChange={(e) =>
                setGoalForm({ ...goalForm, description: e.target.value })
              }
              placeholder="Ex: 6 meses de custo de vida"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Valor alvo</Label>
              <CurrencyInput
                valueCents={goalForm.targetAmountCents}
                onChangeCents={(c) =>
                  setGoalForm({ ...goalForm, targetAmountCents: c })
                }
                required
              />
            </div>
            <div>
              <Label>Prazo (opcional)</Label>
              <Input
                type="date"
                value={goalForm.targetDate}
                onChange={(e) =>
                  setGoalForm({ ...goalForm, targetDate: e.target.value })
                }
              />
            </div>
          </div>
          <div>
            <Label>Conta vinculada (opcional)</Label>
            <Select
              value={goalForm.linkedAccountId}
              onChange={(e) =>
                setGoalForm({ ...goalForm, linkedAccountId: e.target.value })
              }
            >
              <option value="">Sem vínculo direto</option>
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
                  aria-pressed={goalForm.color === c}
                  onClick={() => setGoalForm({ ...goalForm, color: c })}
                  className="w-7 h-7 rounded-full cursor-pointer"
                  style={{
                    backgroundColor: c,
                    outline: goalForm.color === c ? '2px solid white' : 'none',
                  }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setGoalModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit">Salvar meta</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Aporte/Resgate */}
      <Modal
        open={Boolean(contribGoal)}
        onClose={() => setContribGoal(null)}
        title={
          contribForm.type === 'deposit'
            ? `Novo aporte — ${contribGoal?.name}`
            : `Registrar resgate — ${contribGoal?.name}`
        }
      >
        <form onSubmit={submitContrib} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Valor</Label>
              <CurrencyInput
                valueCents={contribForm.amountCents}
                onChangeCents={(c) =>
                  setContribForm({ ...contribForm, amountCents: c })
                }
                required
                autoFocus
              />
            </div>
            <div>
              <Label>Data</Label>
              <Input
                type="date"
                value={contribForm.date}
                onChange={(e) =>
                  setContribForm({ ...contribForm, date: e.target.value })
                }
                required
              />
            </div>
          </div>

          {(() => {
            const otherAccounts = accounts.filter(
              (a) => a.id !== contribGoal?.linkedAccountId
            );
            const canTransfer = Boolean(
              contribGoal?.linkedAccountId && otherAccounts.length > 0
            );
            const linkedLabel = contribGoal?.linkedAccountName || 'conta vinculada';

            return (
              <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
                {canTransfer && (
                  <CheckboxInput
                    size="sm"
                    label={
                      contribForm.type === 'deposit'
                        ? 'Registrar transferência para a conta vinculada'
                        : 'Registrar transferência a partir da conta vinculada'
                    }
                    description={
                      contribForm.type === 'deposit'
                        ? `Move o saldo da conta de origem para ${linkedLabel} sem contar como despesa.`
                        : `Move o saldo de ${linkedLabel} para a conta de destino sem contar como despesa.`
                    }
                    value={contribForm.createTransaction}
                    onChange={(checked) =>
                      setContribForm((prev) => ({
                        ...prev,
                        createTransaction: checked,
                        accountId:
                          checked && !prev.accountId
                            ? otherAccounts[0]?.id || ''
                            : prev.accountId,
                      }))
                    }
                  />
                )}

                {canTransfer && contribForm.createTransaction && (
                  <div>
                    <Label htmlFor="goal-transfer-account">
                      {contribForm.type === 'deposit'
                        ? 'Conta de origem'
                        : 'Conta de destino'}
                    </Label>
                    <Select
                      id="goal-transfer-account"
                      value={contribForm.accountId}
                      onChange={(e) =>
                        setContribForm({
                          ...contribForm,
                          accountId: e.target.value,
                        })
                      }
                      required
                    >
                      <option value="">Selecione a conta</option>
                      {otherAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatBRL(a.currentBalanceCents)})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {canTransfer && contribForm.createTransaction ? (
                    <>
                      <strong className="text-[var(--text-secondary)]">
                        Movimentação entre contas:
                      </strong>{' '}
                      registra o progresso da meta e cria uma transferência no extrato (não entra como despesa), atualizando o saldo das duas contas.
                    </>
                  ) : (
                    <>
                      <strong className="text-[var(--text-secondary)]">
                        Controle lógico:
                      </strong>{' '}
                      atualiza apenas o valor guardado nesta meta, sem movimentar saldos de contas nem gerar lançamento no extrato.
                      {!contribGoal?.linkedAccountId
                        ? ' Para espelhar transferências, edite a meta e vincule uma conta.'
                        : otherAccounts.length === 0
                          ? ` Cadastre outra conta além de ${linkedLabel} para habilitar transferências.`
                          : ''}
                    </>
                  )}
                </p>
              </div>
            );
          })()}

          <div>
            <Label>Observação (opcional)</Label>
            <Input
              value={contribForm.notes}
              onChange={(e) =>
                setContribForm({ ...contribForm, notes: e.target.value })
              }
              placeholder="Ex: Aporte mensal do salário"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setContribGoal(null)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant={contribForm.type === 'deposit' ? 'emerald' : 'gold'}
            >
              {contribForm.type === 'deposit'
                ? 'Registrar aporte'
                : 'Registrar resgate'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Histórico de Aportes */}
      <Modal
        open={Boolean(historyGoal)}
        onClose={() => setHistoryGoal(null)}
        title={`Histórico — ${historyGoal?.name}`}
        purpose="info"
      >
        {contributions.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)] text-center py-6">
            Nenhum aporte ou resgate registrado ainda.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {contributions.map((c) => (
              <div
                key={c.id}
                className="py-3 flex items-center justify-between gap-3 text-sm"
              >
                <div>
                  <div className="font-medium text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                    <span>
                      {c.type === 'deposit' ? 'Aporte' : 'Resgate'}{' '}
                      {c.notes ? `— ${c.notes}` : ''}
                    </span>
                    <Badge
                      variant={c.transactionId ? 'info' : 'neutral'}
                      label={c.transactionId ? 'Transferência' : 'Controle lógico'}
                    />
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {formatDateBR(c.date)}
                    {c.accountName ? ` • ${c.accountName}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="num font-bold"
                    style={{
                      color:
                        c.type === 'deposit'
                          ? 'var(--accent-emerald)'
                          : 'var(--accent-danger)',
                    }}
                  >
                    {c.type === 'deposit' ? '+' : '-'}
                    {formatBRL(c.amountCents)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remover ${c.type === 'deposit' ? 'aporte' : 'resgate'} de ${formatBRL(c.amountCents)}`}
                    onClick={() => removeContribution(c)}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[var(--accent-danger)]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
