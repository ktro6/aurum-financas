import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type {
  CallToolResult,
  ToolAnnotations,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { McpScope } from '@shared/mcp.js';
import type { AppDatabase } from '../../db/index.js';
import {
  RecurringValidationError,
  STRICT_YEAR_MONTH_RE,
} from '../../services/recurring.service.js';
import {
  hasScope,
  recordMcpAudit,
  type McpPrincipal,
} from '../security.js';

export interface McpExecutionContext {
  transport: 'http' | 'stdio';
  ipAddress?: string | null;
  revalidatePrincipal?: () => boolean;
}

export class ToolUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolUserError';
  }
}

export const yearMonthField = z
  .string()
  .regex(STRICT_YEAR_MONTH_RE, 'Mês inválido (esperado AAAA-MM, ex: 2026-12)');

export const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const WRITE_IDEMPOTENT_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const DELETE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export function okResult(payload: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function errResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}

export type DefineScopedToolFn = <TShape extends z.ZodRawShape>(
  name: string,
  requiredScope: McpScope,
  meta: {
    title: string;
    description: string;
    inputSchema?: TShape;
    annotations: ToolAnnotations;
  },
  handler: (args: z.infer<z.ZodObject<TShape>>) => unknown | Promise<unknown>
) => void;

export interface McpToolRegistrationContext {
  server: McpServer;
  db: AppDatabase;
  principal: McpPrincipal;
  execCtx: McpExecutionContext;
  defineScopedTool: DefineScopedToolFn;
}

export function createMcpToolRegistrationContext(
  server: McpServer,
  db: AppDatabase,
  principal: McpPrincipal,
  execCtx: McpExecutionContext
): McpToolRegistrationContext {
  // Helper que aplica princípio do menor privilégio (oculta tools fora do escopo)
  // e garante auditoria + validação de escopo em profundidade na execução.
  const defineScopedTool: DefineScopedToolFn = (
    name,
    requiredScope,
    meta,
    handler
  ) => {
    if (!hasScope(principal, requiredScope)) {
      return;
    }

    const execute = async (rawArgs: unknown): Promise<CallToolResult> => {
      const startedAt = Date.now();
      if (execCtx.revalidatePrincipal && !execCtx.revalidatePrincipal()) {
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'denied',
          summary: 'Credencial revogada, expirada ou desabilitada',
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return errResult('Credencial MCP inválida, expirada ou revogada.');
      }
      if (!hasScope(principal, requiredScope)) {
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'denied',
          summary: `Escopo insuficiente (requer ${requiredScope})`,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return errResult(
          `Permissão negada: esta ferramenta exige o escopo '${requiredScope}'.`
        );
      }

      try {
        const result = await handler(
          (rawArgs ?? {}) as Parameters<typeof handler>[0]
        );
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'ok',
          summary: `Executado com sucesso (${requiredScope})`,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return okResult(result);
      } catch (err) {
        const safeMessage =
          err instanceof ToolUserError || err instanceof RecurringValidationError
            ? err.message
            : err instanceof z.ZodError
              ? err.issues[0]?.message || 'Parâmetros inválidos.'
              : 'Erro interno ao executar a operação solicitada.';
        recordMcpAudit(db, {
          userId: principal.user.id,
          tokenId: principal.tokenId,
          oauthClientId: principal.oauthClientId,
          actorLabel: principal.actorLabel,
          transport: execCtx.transport,
          method: 'tools/call',
          toolName: name,
          status: 'error',
          summary: safeMessage,
          ipAddress: execCtx.ipAddress,
          durationMs: Date.now() - startedAt,
        });
        return errResult(safeMessage);
      }
    };

    if (meta.inputSchema) {
      const schemaShape: z.ZodRawShape = meta.inputSchema;
      server.registerTool(
        name,
        {
          title: meta.title,
          description: meta.description,
          inputSchema: schemaShape,
          annotations: meta.annotations,
        },
        async (args) => execute(args)
      );
    } else {
      server.registerTool(
        name,
        {
          title: meta.title,
          description: meta.description,
          annotations: meta.annotations,
        },
        async () => execute({})
      );
    }
  };

  return {
    server,
    db,
    principal,
    execCtx,
    defineScopedTool,
  };
}
