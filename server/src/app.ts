import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import { createDatabase, type DbContext } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { requireAuth, resolveSessionUser } from './middleware/auth.js';
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
} from './services/rate-limit.service.js';
import { registerAccountRoutes } from './routes/accounts.routes.js';
import { registerAlertRoutes } from './routes/alerts.routes.js';
import { registerObligationRoutes } from './routes/obligations.routes.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerBudgetRoutes } from './routes/budgets.routes.js';
import { registerCardRoutes } from './routes/cards.routes.js';
import { registerCategoryRoutes } from './routes/categories.routes.js';
import { registerDashboardRoutes } from './routes/dashboard.routes.js';
import { registerDataRoutes } from './routes/data.routes.js';
import { registerGoalRoutes } from './routes/goals.routes.js';
import { registerMcpManagementRoutes } from './routes/mcp.routes.js';
import { registerRecurringRoutes } from './routes/recurring.routes.js';
import { registerTransactionRoutes } from './routes/transactions.routes.js';
import { registerMcpHttpRoutes } from './mcp/http.routes.js';
import {
  maybeRunScheduledDueAlerts,
  type FetchLike,
} from './services/alerts.service.js';
import { maybeRunScheduledBackup } from './services/auto-backup.service.js';
import { getSystemVersionInfo } from './services/version.service.js';

export interface BuildAppResult {
  app: FastifyInstance;
  dbCtx: DbContext;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export async function buildApp(
  config: AppConfig,
  options?: {
    serveStatic?: boolean;
    logger?: boolean;
    loginRateLimiter?: LoginRateLimiter;
    alertsFetch?: FetchLike;
  }
): Promise<BuildAppResult> {
  const dbCtx = createDatabase(config.databasePath);
  runMigrations(dbCtx.db);

  const app = Fastify({
    logger: options?.logger ?? config.nodeEnv !== 'test',
    trustProxy: config.trustProxy ?? false,
    bodyLimit: 256 * 1024, // 256 KiB global; 15 MiB aplicado apenas nas rotas /api/data/import/*
  });

  // Handler global para sanitizar erros internos 5xx sem vazar caminhos/detalhes SQLite
  app.setErrorHandler((err, _request, reply) => {
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      app.log.error({ err }, 'Erro interno não tratado');
      return reply.code(500).send({ error: 'Erro interno do servidor.' });
    }
    const safeMessage =
      err instanceof Error && err.message
        ? err.message
        : 'Requisição inválida.';
    return reply.code(statusCode).send({ error: safeMessage });
  });

  const sharedLoginRateLimiter =
    options?.loginRateLimiter ?? createLoginRateLimiter();

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024 } });

  // Cabeçalhos de segurança HTTP e proteção de cache para endpoints financeiros
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (!reply.hasHeader('Content-Security-Policy')) {
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    }

    if (
      (request.url.startsWith('/api/') ||
        request.url.startsWith('/mcp') ||
        request.url.startsWith('/oauth/')) &&
      !reply.hasHeader('Cache-Control')
    ) {
      reply.header('Cache-Control', 'no-store');
    }

    return payload;
  });

  // Guarda global anti-CSRF em mutações /api para navegadores modernos
  app.addHook('onRequest', async (request, reply) => {
    if (
      request.url.startsWith('/api/') &&
      MUTATING_METHODS.has(request.method)
    ) {
      const fetchSite = request.headers['sec-fetch-site'];
      if (typeof fetchSite === 'string') {
        const normalizedSite = fetchSite.toLowerCase();
        if (normalizedSite === 'cross-site' || normalizedSite === 'same-site') {
          return reply
            .code(403)
            .send({ error: 'Requisição cross-origin bloqueada.' });
        }
      }
      const originHeader = request.headers.origin;
      const hostHeader = request.headers.host;
      if (
        typeof originHeader === 'string' &&
        originHeader.trim() &&
        typeof hostHeader === 'string' &&
        hostHeader.trim()
      ) {
        try {
          const originHost = new URL(originHeader).host.toLowerCase();
          if (originHost !== hostHeader.trim().toLowerCase()) {
            return reply
              .code(403)
              .send({ error: 'Origem da requisição não corresponde ao host.' });
          }
        } catch {
          return reply.code(403).send({ error: 'Cabeçalho Origin inválido.' });
        }
      }
    }
  });

  // Resolve sessão HttpOnly para todas as rotas /api
  app.decorateRequest('authUser', null);
  app.addHook('preHandler', async (request) => {
    if (request.url.startsWith('/api/')) {
      request.authUser = resolveSessionUser(request, dbCtx.db, config);
    }
  });

  // Healthcheck público para Docker / Reverse Proxy
  app.get('/api/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }));

  // Versão e commit em execução (autenticado para evitar fingerprinting público)
  app.get('/api/system/version', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return getSystemVersionInfo(config.nodeEnv);
  });

  // Rotas de domínio
  registerAuthRoutes(app, dbCtx.db, config, {
    loginRateLimiter: sharedLoginRateLimiter,
  });
  registerAccountRoutes(app, dbCtx.db);
  registerAlertRoutes(app, dbCtx.db, { fetchImpl: options?.alertsFetch });
  registerObligationRoutes(app, dbCtx.db);
  registerCardRoutes(app, dbCtx.db);
  registerCategoryRoutes(app, dbCtx.db);
  registerTransactionRoutes(app, dbCtx.db);
  registerRecurringRoutes(app, dbCtx.db);
  registerBudgetRoutes(app, dbCtx.db);
  registerGoalRoutes(app, dbCtx.db);
  registerDashboardRoutes(app, dbCtx.db);
  registerDataRoutes(app, dbCtx.db, dbCtx.sqlite, config, {
    loginRateLimiter: sharedLoginRateLimiter,
  });
  registerMcpManagementRoutes(app, dbCtx.db, config);
  registerMcpHttpRoutes(app, dbCtx.db, config, {
    loginRateLimiter: sharedLoginRateLimiter,
  });

  // Servir build estático do frontend (SPA/PWA) em produção
  const serveStatic = options?.serveStatic ?? true;
  if (serveStatic) {
    const clientDistDir = path.resolve(process.cwd(), 'dist', 'client');
    if (fs.existsSync(clientDistDir)) {
      await app.register(fastifyStatic, {
        root: clientDistDir,
        prefix: '/',
      });

      app.setNotFoundHandler(async (request, reply) => {
        if (
          request.url.startsWith('/api/') ||
          request.url === '/mcp' ||
          request.url.startsWith('/oauth/') ||
          request.url.startsWith('/.well-known/')
        ) {
          return reply.code(404).send({ error: 'Endpoint não encontrado.' });
        }
        return reply.sendFile('index.html');
      });
    }
  }

  // Verificadores proativos em segundo plano (alertas + backup automático SQLite)
  let alertsTimer: ReturnType<typeof setInterval> | null = null;
  let backupTimer: ReturnType<typeof setInterval> | null = null;
  let backupWarmupTimer: ReturnType<typeof setTimeout> | null = null;

  if (config.nodeEnv !== 'test') {
    alertsTimer = setInterval(() => {
      maybeRunScheduledDueAlerts(dbCtx.db, options?.alertsFetch).catch((err) => {
        app.log.warn({ err }, 'Falha na verificação automática de alertas de vencimento');
      });
    }, 5 * 60 * 1000);
    alertsTimer.unref();

    const runBackupTick = () => {
      try {
        const ran = maybeRunScheduledBackup(dbCtx.db, dbCtx.sqlite, config);
        if (ran) {
          app.log.info('Snapshot automático SQLite (VACUUM INTO) concluído com sucesso.');
        }
      } catch (err) {
        app.log.warn({ err }, 'Falha ao executar backup automático SQLite');
      }
    };

    backupWarmupTimer = setTimeout(runBackupTick, 30 * 1000);
    backupWarmupTimer.unref();
    backupTimer = setInterval(runBackupTick, 15 * 60 * 1000);
    backupTimer.unref();
  }

  app.addHook('onClose', async () => {
    if (alertsTimer) {
      clearInterval(alertsTimer);
      alertsTimer = null;
    }
    if (backupWarmupTimer) {
      clearTimeout(backupWarmupTimer);
      backupWarmupTimer = null;
    }
    if (backupTimer) {
      clearInterval(backupTimer);
      backupTimer = null;
    }
    dbCtx.sqlite.close();
  });

  return { app, dbCtx };
}
