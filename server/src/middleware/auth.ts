import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthUser } from '@shared/types.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import { getUserBySessionToken } from '../services/auth.service.js';

export const SESSION_COOKIE_NAME = 'aurum_session';

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
  }
}

export function shouldUseSecureCookie(
  request: FastifyRequest,
  config: AppConfig
): boolean {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;

  // Modo auto: delega ao request.protocol do Fastify, que só confia em
  // X-Forwarded-Proto (valor mais à direita) quando o peer atende a TRUST_PROXY.
  return request.protocol === 'https';
}

export function setSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  config: AppConfig,
  rawToken: string,
  expiresAt: Date
): void {
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(request, config),
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  config: AppConfig
): void {
  reply.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(request, config),
    path: '/',
  });
}

export function resolveSessionUser(
  request: FastifyRequest,
  db: AppDatabase,
  config: AppConfig
): AuthUser | null {
  const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  return getUserBySessionToken(db, rawToken, config.appSecret);
}

export function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): AuthUser | null {
  if (!request.authUser) {
    reply.code(401).send({ error: 'Não autenticado. Faça login para continuar.' });
    return null;
  }
  return request.authUser;
}

export function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): AuthUser | null {
  const user = requireAuth(request, reply);
  if (!user) return null;
  if (user.role !== 'admin') {
    reply.code(403).send({ error: 'Acesso restrito ao administrador.' });
    return null;
  }
  return user;
}
