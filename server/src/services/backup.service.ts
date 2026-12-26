import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { count, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { formatCentsForInput, formatDateBR } from '@shared/formatters.js';
import type { JsonBackupRestorePayload } from '@shared/schemas.js';
import { TRANSACTION_TYPE_LABELS } from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  appSettings,
  budgets,
  categories,
  creditCards,
  goalContributions,
  goals,
  importBatches,
  obligationAllocations,
  obligationInstallments,
  obligationPayments,
  obligations,
  recurringRules,
  recurringSkips,
  transactions,
  users,
} from '../db/schema.js';
import { seedDefaultCategories } from '../db/seed.js';
import type { AppConfig } from '../config.js';
import type { ResetFinancialDataResponse } from '@shared/types.js';
import { enrichTransactions } from '../routes/transactions.routes.js';
import {
  AUVP_BUDGET_CONFIG_KEY,
  EMERGENCY_FUND_CONFIG_KEY,
} from './auvp.service.js';
import { DUE_ALERTS_CONFIG_KEY, DUE_ALERTS_STATE_KEY } from './alerts.service.js';
import {
  AUTO_BACKUP_CONFIG_KEY,
  AUTO_BACKUP_STATE_KEY,
  resolveBackupDir,
  runAutoBackupSnapshot,
} from './auto-backup.service.js';

const REDACTED_APP_SETTING_KEYS = new Set([
  DUE_ALERTS_CONFIG_KEY,
  DUE_ALERTS_STATE_KEY,
  AUTO_BACKUP_CONFIG_KEY,
  AUTO_BACKUP_STATE_KEY,
]);

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function escapeCsvCell(value: string, options?: { isNumeric?: boolean }): string {
  const neutralized =
    !options?.isNumeric && FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
  if (
    neutralized.includes(';') ||
    neutralized.includes('"') ||
    neutralized.includes('\n') ||
    neutralized.includes('\r')
  ) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function exportTransactionsCsv(
  db: AppDatabase,
  month?: string
): string {
  const rows =
    month && month !== 'all'
      ? db
          .select()
          .from(transactions)
          .where(eq(transactions.competenceMonth, month))
          .orderBy(desc(transactions.date))
          .all()
      : db
          .select()
          .from(transactions)
          .orderBy(desc(transactions.date))
          .all();

  const enriched = enrichTransactions(db, rows);
  const header = [
    'Data',
    'Competencia',
    'Tipo',
    'Descricao',
    'Categoria',
    'Conta',
    'Conta Destino',
    'Cartao',
    'Parcela',
    'Status',
    'Valor (R$)',
    'Observacoes',
  ];

  const lines = [header.join(';')];
  for (const tx of enriched) {
    if (tx.type === 'debt_payment' && tx.status !== 'paid') continue;
    const signedCents =
      (tx.type === 'expense' || tx.type === 'debt_payment') ? -tx.amountCents : tx.amountCents;
    const cols: Array<{ value: string; isNumeric?: boolean }> = [
      { value: formatDateBR(tx.date) },
      { value: tx.competenceMonth },
      { value: TRANSACTION_TYPE_LABELS[tx.type] },
      { value: tx.description },
      {
        value: tx.parentCategoryName
          ? `${tx.parentCategoryName} > ${tx.categoryName}`
          : tx.categoryName || '',
      },
      { value: tx.accountName || '' },
      { value: tx.destinationAccountName || '' },
      { value: tx.creditCardName || '' },
      {
        value:
          tx.installmentNumber && tx.installmentTotal
            ? `${tx.installmentNumber}/${tx.installmentTotal}`
            : '',
      },
      { value: tx.status === 'paid' ? 'Pago' : 'Pendente' },
      { value: formatCentsForInput(signedCents), isNumeric: true },
      { value: tx.notes || '' },
    ];
    lines.push(
      cols.map((c) => escapeCsvCell(c.value, { isNumeric: c.isNumeric })).join(';')
    );
  }

  // BOM UTF-8 para abrir com acentuação correta no Excel pt-BR
  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportJsonBackup(db: AppDatabase) {
  return {
    app: 'aurum-financas',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      accounts: db.select().from(accounts).all(),
      creditCards: db.select().from(creditCards).all(),
      categories: db.select().from(categories).all(),
      recurringRules: db.select().from(recurringRules).all(),
      recurringSkips: db.select().from(recurringSkips).all(),
      transactions: db.select().from(transactions).all(),
      budgets: db.select().from(budgets).all(),
      goals: db.select().from(goals).all(),
      goalContributions: db.select().from(goalContributions).all(),
      importBatches: db.select().from(importBatches).all(),
      appSettings: db
        .select()
        .from(appSettings)
        .all()
        .filter((s) => !REDACTED_APP_SETTING_KEYS.has(s.key)),
    },
  };
}

export class BackupRestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupRestoreError';
  }
}

export interface RestoreJsonSummary {
  accounts: number;
  creditCards: number;
  categories: number;
  recurringRules: number;
  recurringSkips: number;
  transactions: number;
  budgets: number;
  goals: number;
  goalContributions: number;
  importBatches: number;
  appSettings: number;
}

function collectUniqueIds(
  rows: Array<{ id: string }>,
  label: string
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (ids.has(row.id)) {
      throw new BackupRestoreError(
        `Backup inválido: ID duplicado em ${label} (${row.id}).`
      );
    }
    ids.add(row.id);
  }
  return ids;
}

function assertForeignRef(
  id: string | null | undefined,
  validSet: Set<string>,
  tableLabel: string,
  fieldLabel: string
): void {
  if (id && !validSet.has(id)) {
    throw new BackupRestoreError(
      `Backup inconsistente: ${tableLabel}.${fieldLabel} referencia ID inexistente (${id}).`
    );
  }
}

function sortCategoriesTopologically(
  list: JsonBackupRestorePayload['data']['categories'],
  validCategoryIds: Set<string>
): JsonBackupRestorePayload['data']['categories'] {
  for (const cat of list) {
    if (cat.parentId === cat.id) {
      throw new BackupRestoreError(
        `Backup inconsistente: categoria "${cat.name}" referencia a si mesma como pai.`
      );
    }
    assertForeignRef(cat.parentId, validCategoryIds, 'categories', 'parentId');
  }

  const remaining = [...list];
  const inserted = new Set<string>();
  const ordered: JsonBackupRestorePayload['data']['categories'] = [];

  while (remaining.length > 0) {
    const nextRound: JsonBackupRestorePayload['data']['categories'] = [];
    let progressed = false;

    for (const cat of remaining) {
      if (!cat.parentId || inserted.has(cat.parentId)) {
        ordered.push(cat);
        inserted.add(cat.id);
        progressed = true;
      } else {
        nextRound.push(cat);
      }
    }

    if (!progressed) {
      throw new BackupRestoreError(
        'Backup inconsistente: ciclo detectado na hierarquia de categorias.'
      );
    }
    remaining.splice(0, remaining.length, ...nextRound);
  }

  return ordered;
}

/**
 * Restaura integralmente os dados financeiros a partir de um backup JSON v1
 * sem alterar usuários nem sessões ativas.
 */
export function restoreJsonBackup(
  db: AppDatabase,
  payload: JsonBackupRestorePayload,
  actorUserId: string
): RestoreJsonSummary {
  const actor = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, actorUserId))
    .get();
  if (!actor) {
    throw new BackupRestoreError('Administrador executor não encontrado.');
  }

  const d = payload.data;

  const accountIds = collectUniqueIds(d.accounts, 'accounts');
  const cardIds = collectUniqueIds(d.creditCards, 'creditCards');
  const categoryIds = collectUniqueIds(d.categories, 'categories');
  const ruleIds = collectUniqueIds(d.recurringRules, 'recurringRules');
  collectUniqueIds(d.recurringSkips, 'recurringSkips');
  const batchIds = collectUniqueIds(d.importBatches, 'importBatches');
  const txIds = collectUniqueIds(d.transactions, 'transactions');
  collectUniqueIds(d.budgets, 'budgets');
  const goalIds = collectUniqueIds(d.goals, 'goals');
  collectUniqueIds(d.goalContributions, 'goalContributions');

  // Valida integridade referencial antes de tocar no banco
  for (const card of d.creditCards) {
    assertForeignRef(
      card.defaultPaymentAccountId,
      accountIds,
      'creditCards',
      'defaultPaymentAccountId'
    );
  }

  const orderedCategories = sortCategoriesTopologically(
    d.categories,
    categoryIds
  );

  for (const rule of d.recurringRules) {
    assertForeignRef(rule.accountId, accountIds, 'recurringRules', 'accountId');
    assertForeignRef(rule.creditCardId, cardIds, 'recurringRules', 'creditCardId');
    assertForeignRef(rule.categoryId, categoryIds, 'recurringRules', 'categoryId');
  }

  const skipPairKeys = new Set<string>();
  for (const skip of d.recurringSkips) {
    if (!ruleIds.has(skip.recurringRuleId)) {
      throw new BackupRestoreError(
        `Backup inconsistente: recurringSkips.recurringRuleId inexistente (${skip.recurringRuleId}).`
      );
    }
    const pairKey = `${skip.recurringRuleId}\0${skip.recurrencePeriod}`;
    if (skipPairKeys.has(pairKey)) {
      throw new BackupRestoreError(
        `Backup inválido: skip duplicado para regra ${skip.recurringRuleId} (${skip.recurrencePeriod}).`
      );
    }
    skipPairKeys.add(pairKey);
  }

  for (const batch of d.importBatches) {
    assertForeignRef(
      batch.targetAccountId,
      accountIds,
      'importBatches',
      'targetAccountId'
    );
    assertForeignRef(
      batch.targetCreditCardId,
      cardIds,
      'importBatches',
      'targetCreditCardId'
    );
  }

  const txRecurringKeys = new Set<string>();
  for (const t of d.transactions) {
    assertForeignRef(t.accountId, accountIds, 'transactions', 'accountId');
    assertForeignRef(
      t.destinationAccountId,
      accountIds,
      'transactions',
      'destinationAccountId'
    );
    assertForeignRef(t.creditCardId, cardIds, 'transactions', 'creditCardId');
    assertForeignRef(t.categoryId, categoryIds, 'transactions', 'categoryId');
    assertForeignRef(t.recurringRuleId, ruleIds, 'transactions', 'recurringRuleId');
    assertForeignRef(t.importBatchId, batchIds, 'transactions', 'importBatchId');

    if (t.recurringRuleId && t.recurrencePeriod) {
      const pairKey = `${t.recurringRuleId}\0${t.recurrencePeriod}`;
      if (txRecurringKeys.has(pairKey)) {
        throw new BackupRestoreError(
          `Backup inválido: ocorrência recorrente duplicada (${t.recurringRuleId} / ${t.recurrencePeriod}).`
        );
      }
      txRecurringKeys.add(pairKey);
    }
  }

  const budgetKeys = new Set<string>();
  for (const b of d.budgets) {
    if (!categoryIds.has(b.categoryId)) {
      throw new BackupRestoreError(
        `Backup inconsistente: budgets.categoryId inexistente (${b.categoryId}).`
      );
    }
    const pairKey = `${b.categoryId}\0${b.month}`;
    if (budgetKeys.has(pairKey)) {
      throw new BackupRestoreError(
        `Backup inválido: orçamento duplicado para categoria ${b.categoryId} em ${b.month}.`
      );
    }
    budgetKeys.add(pairKey);
  }

  for (const g of d.goals) {
    assertForeignRef(g.linkedAccountId, accountIds, 'goals', 'linkedAccountId');
  }

  for (const c of d.goalContributions) {
    if (!goalIds.has(c.goalId)) {
      throw new BackupRestoreError(
        `Backup inconsistente: goalContributions.goalId inexistente (${c.goalId}).`
      );
    }
    assertForeignRef(c.accountId, accountIds, 'goalContributions', 'accountId');
    assertForeignRef(c.transactionId, txIds, 'goalContributions', 'transactionId');
  }

  const settingKeys = new Set<string>();
  for (const s of d.appSettings) {
    if (settingKeys.has(s.key)) {
      throw new BackupRestoreError(
        `Backup inválido: chave duplicada em appSettings (${s.key}).`
      );
    }
    settingKeys.add(s.key);
    try {
      JSON.parse(s.value);
    } catch {
      throw new BackupRestoreError(
        `Backup inválido: configuração "${s.key}" contém JSON inválido.`
      );
    }
  }

  db.transaction(
    (tx) => {
      const existingObligation = tx
        .select({ id: obligations.id })
        .from(obligations)
        .limit(1)
        .get();
      if (existingObligation) {
        throw new BackupRestoreError(
          'Use a restauração SQLite (.db) para preservar dívidas e quitações.'
        );
      }

      // Limpa na ordem reversa de dependências sem tocar em users/sessions
    tx.delete(goalContributions).run();
    tx.delete(goals).run();
    tx.delete(budgets).run();
    tx.delete(recurringSkips).run();
    tx.delete(transactions).run();
    tx.delete(importBatches).run();
    tx.delete(recurringRules).run();
    tx.delete(categories).run();
    tx.delete(creditCards).run();
    tx.delete(accounts).run();
    tx.delete(appSettings)
      .where(notInArray(appSettings.key, [...REDACTED_APP_SETTING_KEYS]))
      .run();

    for (const acc of d.accounts) {
      tx.insert(accounts)
        .values({
          id: acc.id,
          userId: actorUserId,
          name: acc.name,
          type: acc.type,
          institution: acc.institution ?? null,
          initialBalanceCents: acc.initialBalanceCents,
          color: acc.color,
          icon: acc.icon,
          includeInTotal: acc.includeInTotal,
          includeInFreeBalance: acc.includeInFreeBalance,
          archived: acc.archived,
          createdAt: acc.createdAt,
          updatedAt: acc.updatedAt,
        })
        .run();
    }

    for (const card of d.creditCards) {
      tx.insert(creditCards)
        .values({
          id: card.id,
          userId: actorUserId,
          name: card.name,
          brand: card.brand,
          lastFour: card.lastFour ?? null,
          limitCents: card.limitCents,
          closingDay: card.closingDay,
          dueDay: card.dueDay,
          defaultPaymentAccountId: card.defaultPaymentAccountId ?? null,
          color: card.color,
          archived: card.archived,
          createdAt: card.createdAt,
          updatedAt: card.updatedAt,
        })
        .run();
    }

    for (const cat of orderedCategories) {
      tx.insert(categories)
        .values({
          id: cat.id,
          userId: actorUserId,
          parentId: cat.parentId ?? null,
          name: cat.name,
          type: cat.type,
          color: cat.color,
          icon: cat.icon,
          auvpBucket: cat.auvpBucket ?? null,
          isSystem: cat.isSystem,
          archived: cat.archived,
          createdAt: cat.createdAt,
        })
        .run();
    }

    for (const rule of d.recurringRules) {
      tx.insert(recurringRules)
        .values({
          id: rule.id,
          userId: actorUserId,
          description: rule.description,
          type: rule.type,
          amountCents: rule.amountCents,
          frequency: rule.frequency,
          dayOfMonth: rule.dayOfMonth ?? null,
          monthOfYear: rule.monthOfYear ?? null,
          dayOfWeek: rule.dayOfWeek ?? null,
          startDate: rule.startDate,
          endDate: rule.endDate ?? null,
          accountId: rule.accountId ?? null,
          creditCardId: rule.creditCardId ?? null,
          categoryId: rule.categoryId ?? null,
          active: rule.active,
          notes: rule.notes ?? null,
          createdAt: rule.createdAt,
          updatedAt: rule.updatedAt,
        })
        .run();
    }

    for (const skip of d.recurringSkips) {
      tx.insert(recurringSkips)
        .values({
          id: skip.id,
          recurringRuleId: skip.recurringRuleId,
          recurrencePeriod: skip.recurrencePeriod,
          competenceMonth: skip.competenceMonth,
          skippedAt: skip.skippedAt,
        })
        .run();
    }

    for (const batch of d.importBatches) {
      tx.insert(importBatches)
        .values({
          id: batch.id,
          userId: actorUserId,
          filename: batch.filename,
          format: batch.format,
          targetAccountId: batch.targetAccountId ?? null,
          targetCreditCardId: batch.targetCreditCardId ?? null,
          totalRows: batch.totalRows,
          importedRows: batch.importedRows,
          skippedDuplicates: batch.skippedDuplicates,
          createdAt: batch.createdAt,
        })
        .run();
    }

    for (const t of d.transactions) {
      tx.insert(transactions)
        .values({
          id: t.id,
          userId: actorUserId,
          type: t.type,
          description: t.description,
          amountCents: t.amountCents,
          date: t.date,
          competenceMonth: t.competenceMonth,
          billingMonth: t.billingMonth ?? null,
          status: t.status,
          paidAt: t.paidAt ?? null,
          accountId: t.accountId ?? null,
          destinationAccountId: t.destinationAccountId ?? null,
          creditCardId: t.creditCardId ?? null,
          categoryId: t.categoryId ?? null,
          installmentGroupId: t.installmentGroupId ?? null,
          installmentNumber: t.installmentNumber ?? null,
          installmentTotal: t.installmentTotal ?? null,
          recurringRuleId: t.recurringRuleId ?? null,
          recurrencePeriod: t.recurrencePeriod ?? null,
          importBatchId: t.importBatchId ?? null,
          importHash: t.importHash ?? null,
          notes: t.notes ?? null,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        })
        .run();
    }

    for (const b of d.budgets) {
      tx.insert(budgets)
        .values({
          id: b.id,
          userId: actorUserId,
          categoryId: b.categoryId,
          month: b.month,
          limitCents: b.limitCents,
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
        })
        .run();
    }

    for (const g of d.goals) {
      tx.insert(goals)
        .values({
          id: g.id,
          userId: actorUserId,
          name: g.name,
          description: g.description ?? null,
          targetAmountCents: g.targetAmountCents,
          targetDate: g.targetDate ?? null,
          linkedAccountId: g.linkedAccountId ?? null,
          color: g.color,
          icon: g.icon,
          status: g.status,
          createdAt: g.createdAt,
          updatedAt: g.updatedAt,
        })
        .run();
    }

    for (const c of d.goalContributions) {
      tx.insert(goalContributions)
        .values({
          id: c.id,
          goalId: c.goalId,
          type: c.type,
          amountCents: c.amountCents,
          date: c.date,
          accountId: c.accountId ?? null,
          transactionId: c.transactionId ?? null,
          notes: c.notes ?? null,
          createdAt: c.createdAt,
        })
        .run();
    }

    for (const s of d.appSettings) {
      if (REDACTED_APP_SETTING_KEYS.has(s.key)) continue;
      tx.insert(appSettings)
        .values({
          key: s.key,
          value: s.value,
          updatedAt: s.updatedAt,
        })
        .run();
    }
    },
    { behavior: 'immediate' }
  );

  return {
    accounts: d.accounts.length,
    creditCards: d.creditCards.length,
    categories: orderedCategories.length,
    recurringRules: d.recurringRules.length,
    recurringSkips: d.recurringSkips.length,
    transactions: d.transactions.length,
    budgets: d.budgets.length,
    goals: d.goals.length,
    goalContributions: d.goalContributions.length,
    importBatches: d.importBatches.length,
    appSettings: d.appSettings.length,
  };
}

/**
 * Limpa todos os dados financeiros (contas, cartões, lançamentos, dívidas,
 * recorrências, orçamentos, metas e categorias personalizadas), preservando
 * usuários, sessões, integrações MCP, alertas e configuração de backup.
 * Antes da limpeza, gera automaticamente um snapshot SQLite de segurança.
 */
export function resetFinancialData(
  db: AppDatabase,
  sqlite: Database.Database,
  config: Pick<AppConfig, 'databasePath' | 'backupDir'>,
  adminUserId: string
): ResetFinancialDataResponse {
  let safetySnapshot: ResetFinancialDataResponse['safetySnapshot'] = null;
  if (resolveBackupDir(config)) {
    const snapResult = runAutoBackupSnapshot(db, sqlite, config);
    safetySnapshot = snapResult.snapshot;
  }

  const summary = db.transaction(
    (tx) => {
      const counts = {
        accounts: tx.select({ total: count() }).from(accounts).get()?.total ?? 0,
        creditCards:
          tx.select({ total: count() }).from(creditCards).get()?.total ?? 0,
        transactions:
          tx.select({ total: count() }).from(transactions).get()?.total ?? 0,
        obligations:
          tx.select({ total: count() }).from(obligations).get()?.total ?? 0,
        budgets: tx.select({ total: count() }).from(budgets).get()?.total ?? 0,
        goals: tx.select({ total: count() }).from(goals).get()?.total ?? 0,
        recurringRules:
          tx.select({ total: count() }).from(recurringRules).get()?.total ?? 0,
      };

      // Ordem respeitando todas as chaves estrangeiras
      tx.delete(obligationAllocations).run();
      tx.delete(obligationPayments).run();
      tx.delete(obligationInstallments).run();
      tx.delete(obligations).run();
      tx.delete(goalContributions).run();
      tx.delete(goals).run();
      tx.delete(budgets).run();
      tx.delete(transactions).run();
      tx.delete(importBatches).run();
      tx.delete(recurringSkips).run();
      tx.delete(recurringRules).run();
      tx.delete(creditCards).run();
      tx.delete(accounts).run();
      tx.delete(categories).run();

      // Reseta apenas configurações financeiras (AUVP / reserva), mantendo alertas e auto-backup
      tx.delete(appSettings)
        .where(
          inArray(appSettings.key, [
            AUVP_BUDGET_CONFIG_KEY,
            EMERGENCY_FUND_CONFIG_KEY,
          ])
        )
        .run();

      seedDefaultCategories(tx as unknown as AppDatabase, adminUserId);
      const categoriesSeeded =
        tx.select({ total: count() }).from(categories).get()?.total ?? 0;

      return { removed: counts, categoriesSeeded };
    },
    { behavior: 'immediate' }
  );

  return {
    ok: true,
    safetySnapshot,
    removed: summary.removed,
    categoriesSeeded: summary.categoriesSeeded,
  };
}

/**
 * Gera um snapshot SQLite consistente e consolidado (incluindo WAL) via VACUUM INTO.
 */
export function createSqliteBackupBuffer(sqlite: Database.Database): Buffer {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-backup-'));
  try {
    fs.chmodSync(tmpDir, 0o700);
    const tmpFile = path.join(tmpDir, `backup-${crypto.randomBytes(6).toString('hex')}.db`);
    const escaped = tmpFile.replace(/'/g, "''");
    sqlite.exec(`VACUUM INTO '${escaped}'`);
    fs.chmodSync(tmpFile, 0o600);
    return fs.readFileSync(tmpFile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
