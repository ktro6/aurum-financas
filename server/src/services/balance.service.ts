import { eq } from 'drizzle-orm';
import type { AccountWithBalance, TransactionType } from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import { accounts, transactions } from '../db/schema.js';

export interface BalanceTxProjection {
  type: TransactionType;
  amountCents: number;
  status: 'paid' | 'pending';
  accountId: string | null;
  destinationAccountId: string | null;
  creditCardId: string | null;
}

/**
 * Regra pura de cálculo de saldo de uma conta (todos os valores em centavos inteiros).
 * - Receita em conta (sem cartão): +valor
 * - Despesa em conta (sem cartão): -valor
 * - Transferência saída (accountId): -valor
 * - Transferência entrada (destinationAccountId): +valor
 * - Pagamento de fatura (card_payment em accountId): -valor
 */
export function computeAccountBalanceCents(
  accountId: string,
  initialBalanceCents: number,
  txList: BalanceTxProjection[],
  options?: { includePending?: boolean }
): number {
  const includePending = options?.includePending ?? false;
  let balance = initialBalanceCents;

  for (const tx of txList) {
    if (!includePending && tx.status !== 'paid') continue;
    if (tx.type === 'debt_payment' && tx.status !== 'paid') continue;

    if (tx.type === 'income' && tx.accountId === accountId && !tx.creditCardId) {
      balance += tx.amountCents;
    } else if (
      tx.type === 'expense' &&
      tx.accountId === accountId &&
      !tx.creditCardId
    ) {
      balance -= tx.amountCents;
    } else if (tx.type === 'transfer') {
      if (tx.accountId === accountId) {
        balance -= tx.amountCents;
      }
      if (tx.destinationAccountId === accountId) {
        balance += tx.amountCents;
      }
    } else if ((tx.type === 'card_payment' || tx.type === 'debt_payment') && tx.accountId === accountId) {
      balance -= tx.amountCents;
    }
  }

  return balance;
}

export function listAccountsWithBalances(
  db: AppDatabase,
  options?: { includeArchived?: boolean }
): AccountWithBalance[] {
  const allAccounts = options?.includeArchived
    ? db.select().from(accounts).all()
    : db.select().from(accounts).where(eq(accounts.archived, false)).all();

  const allTx = db
    .select({
      type: transactions.type,
      amountCents: transactions.amountCents,
      status: transactions.status,
      accountId: transactions.accountId,
      destinationAccountId: transactions.destinationAccountId,
      creditCardId: transactions.creditCardId,
    })
    .from(transactions)
    .all();

  return allAccounts.map((acc) => ({
    ...acc,
    currentBalanceCents: computeAccountBalanceCents(
      acc.id,
      acc.initialBalanceCents,
      allTx,
      { includePending: false }
    ),
    projectedBalanceCents: computeAccountBalanceCents(
      acc.id,
      acc.initialBalanceCents,
      allTx,
      { includePending: true }
    ),
  }));
}

export function computeTotalBalanceCents(list: AccountWithBalance[]): number {
  return list
    .filter((a) => !a.archived && a.includeInTotal)
    .reduce((sum, a) => sum + a.currentBalanceCents, 0);
}
