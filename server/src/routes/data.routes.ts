import { obligations } from "../db/schema.js";
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getTodayISO } from '@shared/formatters.js';
import {
  commitImportSchema,
  jsonBackupRestoreSchema,
  resetFinancialDataSchema,
  updateAutoBackupConfigSchema,
} from '@shared/schemas.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { verifyCredentials } from '../services/auth.service.js';
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
} from '../services/rate-limit.service.js';
import {
  AutoBackupError,
  getAutoBackupStatus,
  readAutoBackupSnapshotFile,
  recordManualBackup,
  runAutoBackupSnapshot,
  saveAutoBackupConfig,
} from '../services/auto-backup.service.js';
import {
  BackupRestoreError,
  createSqliteBackupBuffer,
  exportJsonBackup,
  exportTransactionsCsv,
  resetFinancialData,
  restoreJsonBackup,
} from '../services/backup.service.js';
import {
  commitImportBatch,
  ImportConflictError,
  ImportLimitError,
  ImportNotFoundError,
  ImportValidationError,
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
  sqlite: Database.Database,
  config: AppConfig,
  options?: { loginRateLimiter?: LoginRateLimiter }
): void {
  const loginRateLimiter = options?.loginRateLimiter ?? createLoginRateLimiter();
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

      try {
        const result = commitImportBatch(db, user.id, parsed.data);
        return reply.code(201).send(result);
      } catch (err) {
        if (err instanceof ImportNotFoundError) {
          return reply.code(404).send({ error: err.message });
        }
        if (err instanceof ImportValidationError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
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
      try {
        rollbackImportBatch(db, request.params.id);
        return { ok: true };
      } catch (err) {
        if (err instanceof ImportConflictError) {
          return reply.code(409).send({ error: err.message });
        }
        throw err;
      }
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
    const filename = `aurum-backup-${getTodayISO()}.json`;
    const serialized = JSON.stringify(payload, null, 2);
    if (user.role === 'admin') {
      recordManualBackup(db, 'manual_json', filename, Buffer.byteLength(serialized, 'utf8'));
    }
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(serialized);
  });

  app.get('/api/data/backup/db', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;

    const buffer = createSqliteBackupBuffer(sqlite);
    const filename = `aurum-backup-${getTodayISO()}.db`;
    recordManualBackup(db, 'manual_db', filename, buffer.byteLength);
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(buffer);
  });

  app.get('/api/data/backups/status', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return getAutoBackupStatus(db, config, {
      includeSnapshots: user.role === 'admin',
    });
  });

  app.put('/api/data/backups/config', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;

    const parsed = updateAutoBackupConfigSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error:
          parsed.error.issues[0]?.message ||
          'Configuração de backup automático inválida.',
      });
    }

    saveAutoBackupConfig(db, parsed.data);
    return getAutoBackupStatus(db, config, { includeSnapshots: true });
  });

  app.post('/api/data/backups/run', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;

    try {
      const result = runAutoBackupSnapshot(db, sqlite, config);
      const status = getAutoBackupStatus(db, config, {
        includeSnapshots: true,
      });
      return { ok: true, ...result, status };
    } catch (err) {
      if (err instanceof AutoBackupError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get<{ Params: { filename: string } }>(
    '/api/data/backups/files/:filename',
    async (request, reply) => {
      const admin = requireAdmin(request, reply);
      if (!admin) return;

      try {
        const buffer = readAutoBackupSnapshotFile(
          config,
          request.params.filename
        );
        if (!buffer) {
          return reply.code(404).send({ error: 'Snapshot não encontrado.' });
        }
        return reply
          .header('Content-Type', 'application/octet-stream')
          .header(
            'Content-Disposition',
            `attachment; filename="${request.params.filename}"`
          )
          .send(buffer);
      } catch (err) {
        if (err instanceof AutoBackupError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    '/api/data/reset',
    { bodyLimit: 4 * 1024 },
    async (request, reply) => {
      const admin = requireAdmin(request, reply);
      if (!admin) return;

      const parsed = resetFinancialDataSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error:
            parsed.error.issues[0]?.message ||
            'Confirmação ou senha inválida para limpar dados.',
        });
      }

      const reservation = loginRateLimiter.reserve(request.ip, admin.email);
      if (!reservation.allowed) {
        return reply
          .code(429)
          .header('Retry-After', String(reservation.retryAfterSeconds))
          .send({
            error: `Muitas tentativas de confirmação de senha. Aguarde ${reservation.retryAfterSeconds}s e tente novamente.`,
          });
      }

      let verified;
      try {
        verified = await verifyCredentials(
          db,
          admin.email,
          parsed.data.password
        );
      } finally {
        reservation.release();
      }
      if (!verified) {
        loginRateLimiter.recordFailure(request.ip, admin.email);
        return reply.code(401).send({ error: 'Senha incorreta.' });
      }
      loginRateLimiter.reset(request.ip, admin.email);

      try {
        return resetFinancialData(db, sqlite, config, admin.id);
      } catch (err) {
        if (err instanceof AutoBackupError) {
          return reply.code(500).send({
            error: `Limpeza cancelada: falha ao criar snapshot de segurança (${err.message}).`,
          });
        }
        throw err;
      }
    }
  );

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
          const status = err.message.includes('SQLite (.db)') ? 409 : 400;
          return reply.code(status).send({ error: err.message });
        }
        throw err;
      }
    }
  );
}
