import { and, eq } from 'drizzle-orm';
import type { BudgetProgressItem } from '@shared/types.js';
import type { AppDatabase } from '../db/index.js';
import { budgets, categories, transactions } from '../db/schema.js';

export function classifyBudgetHealth(
  percentUsed: number
): 'healthy' | 'warning' | 'critical' | 'exceeded' {
  if (percentUsed > 100) return 'exceeded';
  if (percentUsed > 95) return 'critical';
  if (percentUsed > 75) return 'warning';
  return 'healthy';
}

export function listBudgetsWithProgress(
  db: AppDatabase,
  month: string
): {
  items: BudgetProgressItem[];
  totalLimitCents: number;
  totalSpentCents: number;
} {
  const monthBudgets = db
    .select()
    .from(budgets)
    .where(eq(budgets.month, month))
    .all();

  if (monthBudgets.length === 0) {
    return { items: [], totalLimitCents: 0, totalSpentCents: 0 };
  }

  const allCategories = db.select().from(categories).all();
  const catMap = new Map(allCategories.map((c) => [c.id, c]));

  // Mapeia parentId -> IDs das filhas
  const childrenByParent = new Map<string, string[]>();
  for (const cat of allCategories) {
    if (cat.parentId) {
      const list = childrenByParent.get(cat.parentId) || [];
      list.push(cat.id);
      childrenByParent.set(cat.parentId, list);
    }
  }

  // Despesas do mês (competenceMonth = month, type = 'expense')
  const monthExpenses = db
    .select({
      categoryId: transactions.categoryId,
      amountCents: transactions.amountCents,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.competenceMonth, month),
        eq(transactions.type, 'expense')
      )
    )
    .all();

  const spentByCategory = new Map<string, number>();
  for (const tx of monthExpenses) {
    if (!tx.categoryId) continue;
    spentByCategory.set(
      tx.categoryId,
      (spentByCategory.get(tx.categoryId) || 0) + tx.amountCents
    );
  }

  const items: BudgetProgressItem[] = monthBudgets
    .map((b) => {
      const cat = catMap.get(b.categoryId);
      if (!cat) return null;

      let spentCents = spentByCategory.get(cat.id) || 0;
      // Se for categoria pai, soma também as despesas das subcategorias
      if (!cat.parentId) {
        const childIds = childrenByParent.get(cat.id) || [];
        for (const cid of childIds) {
          spentCents += spentByCategory.get(cid) || 0;
        }
      }

      const percentUsed =
        b.limitCents > 0
          ? Math.round((spentCents / b.limitCents) * 1000) / 10
          : 0;

      return {
        id: b.id,
        categoryId: cat.id,
        categoryName: cat.name,
        categoryColor: cat.color,
        categoryIcon: cat.icon,
        parentId: cat.parentId,
        month: b.month,
        limitCents: b.limitCents,
        spentCents,
        remainingCents: b.limitCents - spentCents,
        percentUsed,
        health: classifyBudgetHealth(percentUsed),
      };
    })
    .filter((i): i is BudgetProgressItem => i !== null)
    .sort((a, b) => b.percentUsed - a.percentUsed);

  const totalLimitCents = items.reduce((sum, i) => sum + i.limitCents, 0);
  const totalSpentCents = items.reduce((sum, i) => sum + i.spentCents, 0);

  return { items, totalLimitCents, totalSpentCents };
}
