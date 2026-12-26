import React from 'react';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import type {
  AccountWithBalance,
  CategoryItem,
  CreditCardWithSummary,
  RecurringFrequency,
  RecurringRuleItem,
} from '@shared/types';
import {
  Button,
  CurrencyInput,
  Input,
  Label,
  Modal,
  Select,
} from '@/components/ui/primitives';

export interface RecurringRuleFormState {
  description: string;
  type: 'income' | 'expense';
  amountCents: number;
  frequency: RecurringFrequency;
  dayOfMonth: number;
  monthOfYear: number;
  dayOfWeek: number;
  startDate: string;
  endDate: string;
  medium: 'account' | 'card';
  accountId: string;
  creditCardId: string;
  categoryId: string;
  active: boolean;
  notes: string;
}

interface RecurringRuleModalProps {
  open: boolean;
  editingRule: RecurringRuleItem | null;
  ruleForm: RecurringRuleFormState;
  setRuleForm: React.Dispatch<React.SetStateAction<RecurringRuleFormState>>;
  accounts: AccountWithBalance[];
  cards: CreditCardWithSummary[];
  categories: CategoryItem[];
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function RecurringRuleModal({
  open,
  editingRule,
  ruleForm,
  setRuleForm,
  accounts,
  cards,
  categories,
  onClose,
  onSubmit,
}: RecurringRuleModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingRule ? 'Editar recorrência' : 'Nova conta fixa / assinatura'}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <SegmentedControl
          label="Tipo de recorrência"
          value={ruleForm.type}
          layout="fill"
          size="md"
          onChange={(val) =>
            setRuleForm({
              ...ruleForm,
              type: val as 'income' | 'expense',
              medium: val === 'income' ? 'account' : ruleForm.medium,
            })
          }
        >
          <SegmentedControlItem value="expense" label="Despesa fixa" />
          <SegmentedControlItem value="income" label="Receita fixa" />
        </SegmentedControl>

        <div>
          <Label>Descrição</Label>
          <Input
            value={ruleForm.description}
            onChange={(e) =>
              setRuleForm({ ...ruleForm, description: e.target.value })
            }
            placeholder="Ex: Aluguel, Netflix, Internet, Salário"
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Valor</Label>
            <CurrencyInput
              valueCents={ruleForm.amountCents}
              onChangeCents={(c) =>
                setRuleForm({ ...ruleForm, amountCents: c })
              }
              required
            />
          </div>
          <div>
            <Label>Frequência</Label>
            <Select
              value={ruleForm.frequency}
              onChange={(e) =>
                setRuleForm({
                  ...ruleForm,
                  frequency: e.target.value as RecurringFrequency,
                })
              }
            >
              <option value="monthly">Mensal</option>
              <option value="yearly">Anual</option>
              <option value="weekly">Semanal</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Data de início</Label>
            <Input
              type="date"
              value={ruleForm.startDate}
              onChange={(e) =>
                setRuleForm({ ...ruleForm, startDate: e.target.value })
              }
              required
            />
          </div>
          {ruleForm.frequency !== 'weekly' ? (
            <div>
              <Label>Dia do vencimento (1–31)</Label>
              <Input
                type="number"
                min={1}
                max={31}
                value={ruleForm.dayOfMonth}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    dayOfMonth: Number(e.target.value),
                  })
                }
              />
            </div>
          ) : (
            <div>
              <Label>Dia da semana</Label>
              <Select
                value={ruleForm.dayOfWeek}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    dayOfWeek: Number(e.target.value),
                  })
                }
              >
                <option value={0}>Domingo</option>
                <option value={1}>Segunda-feira</option>
                <option value={2}>Terça-feira</option>
                <option value={3}>Quarta-feira</option>
                <option value={4}>Quinta-feira</option>
                <option value={5}>Sexta-feira</option>
                <option value={6}>Sábado</option>
              </Select>
            </div>
          )}
        </div>

        {ruleForm.frequency === 'yearly' && (
          <div>
            <Label>Mês da cobrança anual (1–12)</Label>
            <Input
              type="number"
              min={1}
              max={12}
              value={ruleForm.monthOfYear}
              onChange={(e) =>
                setRuleForm({
                  ...ruleForm,
                  monthOfYear: Number(e.target.value),
                })
              }
            />
          </div>
        )}

        {cards.length > 0 && ruleForm.type === 'expense' && (
          <SegmentedControl
            label="Meio de pagamento da recorrência"
            value={ruleForm.medium}
            layout="fill"
            size="sm"
            onChange={(val) =>
              setRuleForm({ ...ruleForm, medium: val as 'account' | 'card' })
            }
          >
            <SegmentedControlItem value="account" label="Conta" />
            <SegmentedControlItem value="card" label="Cartão de Crédito" />
          </SegmentedControl>
        )}

        <div className="grid grid-cols-2 gap-3">
          {ruleForm.medium === 'card' ? (
            <div>
              <Label>Cartão</Label>
              <Select
                value={ruleForm.creditCardId}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, creditCardId: e.target.value })
                }
                required
              >
                <option value="">Selecione</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div>
              <Label>Conta</Label>
              <Select
                value={ruleForm.accountId}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, accountId: e.target.value })
                }
                required
              >
                <option value="">Selecione</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <Label>Categoria</Label>
            <Select
              value={ruleForm.categoryId}
              onChange={(e) =>
                setRuleForm({ ...ruleForm, categoryId: e.target.value })
              }
            >
              <option value="">Sem categoria</option>
              {categories
                .filter((c) => c.type === ruleForm.type)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentId ? `↳ ${c.name}` : c.name}
                  </option>
                ))}
            </Select>
          </div>
        </div>

        <Switch
          label="Recorrência ativa"
          description="Quando desativada, não entra na geração mensal nem na previsão de faturas."
          value={ruleForm.active}
          onChange={(checked) => setRuleForm({ ...ruleForm, active: checked })}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">Salvar recorrência</Button>
        </div>
      </form>
    </Modal>
  );
}
