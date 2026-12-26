import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { createCategorySchema, updateCategorySchema } from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { categories } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

function validateCategoryParent(
  db: AppDatabase,
  params: {
    parentId: string;
    categoryType: 'income' | 'expense';
    selfId?: string;
  }
): { status: number; error: string } | null {
  if (params.selfId && params.parentId === params.selfId) {
    return {
      status: 400,
      error: 'Uma categoria não pode ser pai dela mesma.',
    };
  }
  const parent = db
    .select()
    .from(categories)
    .where(eq(categories.id, params.parentId))
    .get();
  if (!parent) {
    return { status: 404, error: 'Categoria pai não encontrada.' };
  }
  if (parent.parentId) {
    return {
      status: 400,
      error: 'Subcategorias suportam apenas 1 nível de hierarquia.',
    };
  }
  if (parent.type !== params.categoryType) {
    return {
      status: 400,
      error: 'A subcategoria deve ter o mesmo tipo da categoria pai.',
    };
  }
  if (params.selfId) {
    const child = db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.parentId, params.selfId))
      .limit(1)
      .get();
    if (child) {
      return {
        status: 400,
        error:
          'Categorias com subcategorias não podem se tornar subcategorias (máximo 1 nível).',
      };
    }
  }
  return null;
}

export function registerCategoryRoutes(
  app: FastifyInstance,
  db: AppDatabase
): void {
  app.get<{ Querystring: { type?: string } }>(
    '/api/categories',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const rows = db
        .select()
        .from(categories)
        .orderBy(asc(categories.name))
        .all();

      const filtered =
        request.query.type === 'income' || request.query.type === 'expense'
          ? rows.filter((c) => c.type === request.query.type)
          : rows;

      return { categories: filtered };
    }
  );

  app.post('/api/categories', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createCategorySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    if (parsed.data.parentId) {
      const parentErr = validateCategoryParent(db, {
        parentId: parsed.data.parentId,
        categoryType: parsed.data.type,
      });
      if (parentErr) {
        return reply.code(parentErr.status).send({ error: parentErr.error });
      }
    }

    const id = crypto.randomUUID();
    db.insert(categories)
      .values({
        id,
        userId: user.id,
        parentId: parsed.data.parentId || null,
        name: parsed.data.name,
        type: parsed.data.type,
        color: parsed.data.color,
        icon: parsed.data.icon,
        auvpBucket:
          parsed.data.type === 'expense'
            ? (parsed.data.auvpBucket ?? null)
            : null,
        isSystem: false,
        archived: false,
        createdAt: new Date().toISOString(),
      })
      .run();

    const created = db
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .get();

    return reply.code(201).send({ category: created });
  });

  app.put<{ Params: { id: string } }>(
    '/api/categories/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const existing = db
        .select()
        .from(categories)
        .where(eq(categories.id, request.params.id))
        .get();
      if (!existing) {
        return reply.code(404).send({ error: 'Categoria não encontrada.' });
      }

      const parsed = updateCategorySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      if (parsed.data.parentId) {
        const parentErr = validateCategoryParent(db, {
          parentId: parsed.data.parentId,
          categoryType: existing.type,
          selfId: existing.id,
        });
        if (parentErr) {
          return reply.code(parentErr.status).send({ error: parentErr.error });
        }
      }

      db.update(categories)
        .set({
          ...parsed.data,
          parentId:
            parsed.data.parentId !== undefined
              ? parsed.data.parentId || null
              : existing.parentId,
          auvpBucket:
            existing.type === 'income'
              ? null
              : parsed.data.auvpBucket !== undefined
                ? parsed.data.auvpBucket
                : existing.auvpBucket,
        })
        .where(eq(categories.id, request.params.id))
        .run();

      const updated = db
        .select()
        .from(categories)
        .where(eq(categories.id, request.params.id))
        .get();
      return { category: updated };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/categories/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      db.delete(categories).where(eq(categories.id, request.params.id)).run();
      return { ok: true };
    }
  );
}
