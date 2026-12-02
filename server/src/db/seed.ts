import crypto from 'node:crypto';
import { count } from 'drizzle-orm';
import type { AuvpBucketKey } from '@shared/types.js';
import type { AppDatabase } from './index.js';
import { categories } from './schema.js';

interface DefaultChildDef {
  name: string;
  auvpBucket?: AuvpBucketKey | null;
}

interface DefaultCategoryDef {
  name: string;
  type: 'income' | 'expense';
  color: string;
  icon: string;
  auvpBucket?: AuvpBucketKey | null;
  children?: Array<string | DefaultChildDef>;
}

const DEFAULT_CATEGORIES: DefaultCategoryDef[] = [
  // Despesas
  {
    name: 'Alimentação',
    type: 'expense',
    color: '#F59E0B',
    icon: 'utensils',
    auvpBucket: 'fixed_costs',
    children: [
      'Supermercado',
      { name: 'Restaurantes', auvpBucket: 'pleasures' },
      { name: 'Delivery', auvpBucket: 'comfort' },
    ],
  },
  {
    name: 'Moradia',
    type: 'expense',
    color: '#3B82F6',
    icon: 'home',
    auvpBucket: 'fixed_costs',
    children: ['Aluguel / Financiamento', 'Condomínio', 'Energia & Água', 'Internet'],
  },
  {
    name: 'Transporte',
    type: 'expense',
    color: '#8B5CF6',
    icon: 'car',
    auvpBucket: 'fixed_costs',
    children: ['Combustível', 'Apps / Uber', 'Transporte Público', 'Manutenção'],
  },
  {
    name: 'Saúde',
    type: 'expense',
    color: '#EF4444',
    icon: 'heart-pulse',
    auvpBucket: 'fixed_costs',
    children: ['Farmácia', 'Plano de Saúde', 'Consultas & Exames', 'Academia'],
  },
  {
    name: 'Lazer',
    type: 'expense',
    color: '#EC4899',
    icon: 'gamepad-2',
    auvpBucket: 'pleasures',
    children: [
      { name: 'Viagens', auvpBucket: 'goals' },
      'Cinema & Eventos',
      'Bares & Passeios',
    ],
  },
  {
    name: 'Assinaturas',
    type: 'expense',
    color: '#DDB15B',
    icon: 'repeat',
    auvpBucket: 'comfort',
    children: ['Streaming', 'Software & Nuvem', 'Serviços'],
  },
  {
    name: 'Educação',
    type: 'expense',
    color: '#06B6D4',
    icon: 'graduation-cap',
    auvpBucket: 'knowledge',
    children: ['Cursos', 'Livros', 'Mensalidades'],
  },
  {
    name: 'Compras',
    type: 'expense',
    color: '#F97316',
    icon: 'shopping-bag',
    auvpBucket: 'comfort',
    children: ['Roupas', 'Eletrônicos', 'Casa'],
  },
  {
    name: 'Financeiro',
    type: 'expense',
    color: '#64748B',
    icon: 'landmark',
    auvpBucket: 'fixed_costs',
    children: ['Impostos', 'Seguros', 'Tarifas Bancárias'],
  },
  {
    name: 'Outras Despesas',
    type: 'expense',
    color: '#94A3B8',
    icon: 'tag',
    auvpBucket: null,
  },

  // Receitas
  {
    name: 'Salário',
    type: 'income',
    color: '#52C785',
    icon: 'briefcase',
  },
  {
    name: 'Freelance & Serviços',
    type: 'income',
    color: '#10B981',
    icon: 'laptop',
  },
  {
    name: 'Rendimentos & Dividendos',
    type: 'income',
    color: '#DDB15B',
    icon: 'trending-up',
  },
  {
    name: 'Reembolsos',
    type: 'income',
    color: '#14B8A6',
    icon: 'rotate-ccw',
  },
  {
    name: 'Outras Receitas',
    type: 'income',
    color: '#22C55E',
    icon: 'plus-circle',
  },
];

export function seedDefaultCategories(db: AppDatabase, userId: string): void {
  const existing = db.select({ total: count() }).from(categories).get();
  if (existing && existing.total > 0) {
    return;
  }

  const now = new Date().toISOString();

  for (const cat of DEFAULT_CATEGORIES) {
    const parentId = crypto.randomUUID();
    db.insert(categories)
      .values({
        id: parentId,
        userId,
        parentId: null,
        name: cat.name,
        type: cat.type,
        color: cat.color,
        icon: cat.icon,
        auvpBucket: cat.auvpBucket ?? null,
        isSystem: true,
        archived: false,
        createdAt: now,
      })
      .run();

    if (cat.children) {
      for (const child of cat.children) {
        const childName = typeof child === 'string' ? child : child.name;
        const childBucket = typeof child === 'string' ? null : (child.auvpBucket ?? null);
        db.insert(categories)
          .values({
            id: crypto.randomUUID(),
            userId,
            parentId,
            name: childName,
            type: cat.type,
            color: cat.color,
            icon: cat.icon,
            auvpBucket: childBucket,
            isSystem: true,
            archived: false,
            createdAt: now,
          })
          .run();
      }
    }
  }
}
