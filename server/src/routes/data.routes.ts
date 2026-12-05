import { obligations } from "../db/schema.js";
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getTodayISO } from '@shared/formatters.js';
import {
  commitImportSchema,
  jsonBackupRestoreSchema,
} from '@shared/schemas.js';
import type { AppDatabase } from '../db/index.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  BackupRestoreError,
  createSqliteBackupBuffer,
  exportJsonBackup,
  exportTransactionsCsv,
  restoreJsonBackup,
} from '../services/backup.service.js';
import {
  commitImportBatch,
  ImportLimitError,
  listImportBatches,
  previewCsvImport,
  previewOfxImport,
  rollbackImportBatch,
} from '../services/import.service.js';

const previewRequestSchema = z.object({
  format: z.enum(['csv', 'ofx']),
  content: z
    .string()
    .min(1, 'Arquivo vazio')
    .max(5 * 1024 * 1024, 'Arquivo excede o limite de 5 MB'),
  targetAccountId: z.string().nullable().optional(),
  targetCreditCardId: z.string().nullable().optional(),
  mapping: z
    .object({
      dateColumn: z.string().optional(),
      descriptionColumn: z.string().optional(),
      amountColumn: z.string().optional(),
      typeColumn: z.string().optional(),
      invertSign: z.boolean().optional(),
    })
    .optional(),
});

const csvMonthQuerySchema = z.object({
  month: z
    .union([
      z.literal('all'),
      z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido (esperado AAAA-MM ou all)'),
    ])
    .optional(),
});

export function registerDataRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  sqlite: Database.Database
): void {
  app.post(
    '/api/data/import/preview',
    { bodyLimit: 15 * 1024 * 1024 },
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = previewRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      const { format, content, mapping, targetAccountId, targetCreditCardId } =
        parsed.data;

      try {
        if (format === 'csv') {
          return previewCsvImport(db, {
            content,
            mapping,
            targetAccountId,
            targetCreditCardId,
          });
        }

        return previewOfxImport(db, {
          content,
          targetAccountId,
          targetCreditCardId,
          invertSign: mapping?.invertSign,
        });
      } catch (err) {
        if (err instanceof ImportLimitError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    '/api/data/import/commit',
    { bodyLimit: 15 * 1024 * 1024 },
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = commitImportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
      }

      if (!parsed.data.targetAccountId && !parsed.data.targetCreditCardId) {
        return reply
          .code(400)
          .send({ error: 'Selecione uma conta ou cartão de destino.' });
      }

      const result = commitImportBatch(db, user.id, parsed.data);
      return reply.code(201).send(result);
    }
  );

  app.get('/api/data/imports', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return { batches: listImportBatches(db) };
  });

  app.delete<{ Params: { id: string } }>(
    '/api/data/imports/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;
      rollbackImportBatch(db, request.params.id);
      return { ok: true };
    }
  );

  app.get<{ Querystring: { month?: string } }>(
    '/api/data/export/csv',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const parsed = csvMonthQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message || 'Parâmetro month inválido.' });
      }

      const month = parsed.data.month;
      const csv = exportTransactionsCsv(db, month);
      const suffix = month && month !== 'all' ? month : 'completo';

      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="aurum-transacoes-${suffix}.csv"`
        )
        .send(csv);
    }
  );

  app.get('/api/data/backup/json', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    if (db.select({ id: obligations.id }).from(obligations).limit(1).get()) {
      return reply.code(409).send({ error: "Use o backup SQLite (.db) para preservar dívidas e quitações." });
    }
    const payload = exportJsonBackup(db);
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header(
        'Content-Disposition',
        `attachment; filename="aurum-backup-${getTodayISO()}.json"`
      )
      .send(JSON.stringify(payload, null, 2));
  });

  app.get('/api/data/backup/db', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;

    const buffer = createSqliteBackupBuffer(sqlite);
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header(
        'Content-Disposition',
        `attachment; filename="aurum-backup-${getTodayISO()}.db"`
      )
      .send(buffer);
  });

  app.post(
    '/api/data/restore/json',
    { bodyLimit: 20 * 1024 * 1024 },
    async (request, reply) => {
      const admin = requireAdmin(request, reply);
      if (!admin) return;

      if (db.select({ id: obligations.id }).from(obligations).limit(1).get()) {
        return reply.code(409).send({ error: "Use a restauração SQLite (.db) para preservar dívidas e quitações." });
      }
      const parsed = jsonBackupRestoreSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({
            error:
              parsed.error.issues[0]?.message ||
              'Arquivo de backup JSON inválido.',
          });
      }

      try {
        const restored = restoreJsonBackup(db, parsed.data, admin.id);
        return { ok: true, restored };
      } catch (err) {
        if (err instanceof BackupRestoreError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    }
  );
}
