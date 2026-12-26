import type { FastifyInstance } from 'fastify';
import {
  changePasswordSchema,
  createUserSchema,
  loginSchema,
  setupSchema,
} from '@shared/schemas.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import {
  clearSessionCookie,
  requireAdmin,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from '../middleware/auth.js';
import {
  changeUserPassword,
  createFamilyUser,
  createInitialAdmin,
  createSession,
  deleteFamilyUser,
  listUsers,
  needsInitialSetup,
  revokeSession,
  verifyCredentials,
} from '../services/auth.service.js';
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
} from '../services/rate-limit.service.js';

function formatRetryWait(seconds: number): string {
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
  }
  return seconds === 1 ? '1 segundo' : `${seconds} segundos`;
}

export function registerAuthRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  config: AppConfig,
  options?: { loginRateLimiter?: LoginRateLimiter }
): void {
  const loginRateLimiter = options?.loginRateLimiter ?? createLoginRateLimiter();
  app.get('/api/auth/status', async (request) => {
    const setupNeeded = needsInitialSetup(db);
    return {
      needsSetup: setupNeeded,
      authenticated: !setupNeeded && Boolean(request.authUser),
      user: setupNeeded ? null : request.authUser,
    };
  });

  app.post('/api/auth/setup', { bodyLimit: 4 * 1024 }, async (request, reply) => {
    const parsed = setupSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    try {
      const user = await createInitialAdmin(db, parsed.data);
      const { rawToken, expiresAt } = createSession(db, {
        userId: user.id,
        appSecret: config.appSecret,
        ttlDays: config.sessionTtlDays,
        userAgent: request.headers['user-agent'],
        ipAddress: request.ip,
      });

      setSessionCookie(reply, request, config, rawToken, expiresAt);
      return reply.code(201).send({ user });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : 'Erro ao concluir setup',
      });
    }
  });

  app.post('/api/auth/login', { bodyLimit: 4 * 1024 }, async (request, reply) => {
    if (needsInitialSetup(db)) {
      return reply
        .code(409)
        .send({ error: 'Realize o cadastro inicial do administrador primeiro.' });
    }

    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    const reservation = loginRateLimiter.reserve(request.ip, parsed.data.email);
    if (!reservation.allowed) {
      return reply
        .code(429)
        .header('Retry-After', String(reservation.retryAfterSeconds))
        .send({
          error: `Muitas tentativas de login. Aguarde ${formatRetryWait(reservation.retryAfterSeconds)} e tente novamente.`,
        });
    }

    let user;
    try {
      user = await verifyCredentials(
        db,
        parsed.data.email,
        parsed.data.password
      );
    } finally {
      reservation.release();
    }
    if (!user) {
      loginRateLimiter.recordFailure(request.ip, parsed.data.email);
      return reply.code(401).send({ error: 'E-mail ou senha incorretos.' });
    }

    loginRateLimiter.reset(request.ip, parsed.data.email);

    const { rawToken, expiresAt } = createSession(db, {
      userId: user.id,
      appSecret: config.appSecret,
      ttlDays: config.sessionTtlDays,
      userAgent: request.headers['user-agent'],
      ipAddress: request.ip,
    });

    setSessionCookie(reply, request, config, rawToken, expiresAt);
    return { user };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (rawToken) {
      revokeSession(db, rawToken, config.appSecret);
    }
    clearSessionCookie(reply, request, config);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return { user };
  });

  app.put('/api/auth/password', { bodyLimit: 4 * 1024 }, async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = changePasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    try {
      await changeUserPassword(
        db,
        user.id,
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      const { rawToken, expiresAt } = createSession(db, {
        userId: user.id,
        appSecret: config.appSecret,
        ttlDays: config.sessionTtlDays,
        userAgent: request.headers['user-agent'],
        ipAddress: request.ip,
      });
      setSessionCookie(reply, request, config, rawToken, expiresAt);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Erro ao alterar senha',
      });
    }
  });

  // Gerenciamento de usuários familiares (somente admin)
  app.get('/api/auth/users', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;
    return { users: listUsers(db) };
  });

  app.post('/api/auth/users', async (request, reply) => {
    const admin = requireAdmin(request, reply);
    if (!admin) return;

    const parsed = createUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    }

    try {
      const created = await createFamilyUser(db, parsed.data);
      return reply.code(201).send({ user: created });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : 'Erro ao criar usuário',
      });
    }
  });

  app.delete<{ Params: { id: string } }>(
    '/api/auth/users/:id',
    async (request, reply) => {
      const admin = requireAdmin(request, reply);
      if (!admin) return;

      try {
        deleteFamilyUser(db, request.params.id, admin.id);
        return { ok: true };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Erro ao remover usuário',
        });
      }
    }
  );
}
