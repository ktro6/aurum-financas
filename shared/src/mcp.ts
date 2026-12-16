import { z } from 'zod';

export const MCP_SCOPES = ['mcp:read', 'mcp:write', 'mcp:delete'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_SCOPE_META: Record<
  McpScope,
  { label: string; description: string; risk: 'low' | 'medium' | 'high' }
> = {
  'mcp:read': {
    label: 'Leitura',
    description:
      'Consultar saldo, contas, cartões, faturas, lançamentos, orçamentos AUVP, metas, reserva de emergência e compromissos.',
    risk: 'low',
  },
  'mcp:write': {
    label: 'Escrita',
    description:
      'Criar e atualizar lançamentos, contas, cartões, categorias, orçamentos, metas, recorrências, compromissos e registrar pagamentos.',
    risk: 'medium',
  },
  'mcp:delete': {
    label: 'Exclusão e Estorno',
    description:
      'Excluir registros financeiros e estornar pagamentos de compromissos (sempre exige confirmação explícita).',
    risk: 'high',
  },
};

export const mcpScopeSchema = z.enum(MCP_SCOPES);

export const createMcpTokenSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Informe um nome para identificar o agente ou cliente')
    .max(80, 'Nome muito longo'),
  scopes: z
    .array(mcpScopeSchema)
    .min(1, 'Selecione pelo menos um escopo')
    .max(MCP_SCOPES.length)
    .transform((list) => Array.from(new Set(list))),
  expiresInDays: z
    .number()
    .int()
    .min(1, 'Validade mínima de 1 dia')
    .max(3650, 'Validade máxima de 10 anos')
    .nullable()
    .optional(),
});

export type CreateMcpTokenInput = z.infer<typeof createMcpTokenSchema>;

export interface McpTokenItem {
  id: string;
  userId: string;
  name: string;
  tokenPrefix: string;
  scopes: McpScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  lastUsedAgent: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: 'active' | 'expired' | 'revoked';
}

export interface McpOauthConnectionItem {
  id: string;
  clientId: string;
  clientName: string;
  scopes: McpScope[];
  accessExpiresAt: string;
  refreshExpiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: 'active' | 'expired' | 'revoked';
}

export interface McpAuditLogItem {
  id: string;
  userId: string | null;
  actorLabel: string;
  transport: 'http' | 'stdio';
  method: string;
  toolName: string | null;
  status: 'ok' | 'denied' | 'error';
  summary: string | null;
  ipAddress: string | null;
  durationMs: number;
  createdAt: string;
}

export interface McpStatusInfo {
  enabled: boolean;
  oauthEnabled: boolean;
  endpointUrl: string;
  protectedResourceMetadataUrl: string;
  authorizationServerMetadataUrl: string;
  availableScopes: McpScope[];
}
