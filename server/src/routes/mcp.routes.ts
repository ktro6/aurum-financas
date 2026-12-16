import type { FastifyInstance } from 'fastify';
import {
  createMcpTokenSchema,
  MCP_SCOPES,
  type McpStatusInfo,
} from '@shared/mcp.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import {
  listOAuthConnections,
  revokeOAuthConnection,
} from '../mcp/oauth.service.js';
import {
  createMcpToken,
  listMcpAuditLogs,
  listMcpTokens,
  recordMcpAudit,
  resolvePublicOrigin,
  revokeAllMcpAccessForUser,
  revokeMcpToken,
} from '../mcp/security.js';

export function registerMcpManagementRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  config: AppConfig
): void {
  app.get('/api/mcp/status', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const origin = resolvePublicOrigin(request, config);
    const info: McpStatusInfo = {
      enabled: config.mcpEnabled ?? true,
      oauthEnabled: config.mcpOauthEnabled ?? true,
      endpointUrl: `${origin}/mcp`,
      protectedResourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource`,
      authorizationServerMetadataUrl: `${origin}/.well-known/oauth-authorization-server`,
      availableScopes: [...MCP_SCOPES],
    };
    return info;
  });

  app.get('/api/mcp/tokens', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return {
      tokens: listMcpTokens(db, user.id, user.role === 'admin'),
    };
  });

  app.post('/api/mcp/tokens', { bodyLimit: 8 * 1024 }, async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const parsed = createMcpTokenSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    }

    const created = createMcpToken(db, config.appSecret, {
      userId: user.id,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      expiresInDays: parsed.data.expiresInDays ?? null,
    });

    recordMcpAudit(db, {
      userId: user.id,
      tokenId: created.token.id,
      actorLabel: `Web: ${user.email}`,
      transport: 'http',
      method: 'token/create',
      status: 'ok',
      summary: `Token "${created.token.name}" criado (${created.token.scopes.join(', ')})`,
      ipAddress: request.ip,
    });

    return reply.code(201).send(created);
  });

  app.delete<{ Params: { id: string } }>(
    '/api/mcp/tokens/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const revoked = revokeMcpToken(
        db,
        request.params.id,
        user.id,
        user.role === 'admin'
      );
      if (!revoked) {
        return reply.code(404).send({ error: 'Token MCP não encontrado.' });
      }

      recordMcpAudit(db, {
        userId: user.id,
        tokenId: request.params.id,
        actorLabel: `Web: ${user.email}`,
        transport: 'http',
        method: 'token/revoke',
        status: 'ok',
        summary: `Token ${request.params.id} revogado`,
        ipAddress: request.ip,
      });

      return { ok: true };
    }
  );

  app.post('/api/mcp/tokens/revoke-all', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    const result = revokeAllMcpAccessForUser(db, user.id);
    recordMcpAudit(db, {
      userId: user.id,
      actorLabel: `Web: ${user.email}`,
      transport: 'http',
      method: 'token/revoke-all',
      status: 'ok',
      summary: `Revogados ${result.revokedTokens} PAT(s) e ${result.revokedOauthTokens} sessão(ões) OAuth`,
      ipAddress: request.ip,
    });

    return { ok: true, ...result };
  });

  app.get('/api/mcp/oauth/connections', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;

    return {
      connections: listOAuthConnections(db, user.id, user.role === 'admin'),
    };
  });

  app.delete<{ Params: { id: string } }>(
    '/api/mcp/oauth/connections/:id',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const revoked = revokeOAuthConnection(
        db,
        request.params.id,
        user.id,
        user.role === 'admin'
      );
      if (!revoked) {
        return reply.code(404).send({ error: 'Conexão OAuth não encontrada.' });
      }

      recordMcpAudit(db, {
        userId: user.id,
        actorLabel: `Web: ${user.email}`,
        transport: 'http',
        method: 'oauth/revoke',
        status: 'ok',
        summary: `Conexão OAuth ${request.params.id} revogada`,
        ipAddress: request.ip,
      });

      return { ok: true };
    }
  );

  app.get<{ Querystring: { limit?: string } }>(
    '/api/mcp/audit',
    async (request, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return;

      const rawLimit = Number(request.query.limit);
      const limit =
        Number.isFinite(rawLimit) && rawLimit > 0
          ? Math.min(200, Math.round(rawLimit))
          : 50;

      return {
        logs: listMcpAuditLogs(db, {
          userId: user.id,
          isAdmin: user.role === 'admin',
          limit,
        }),
      };
    }
  );
}
