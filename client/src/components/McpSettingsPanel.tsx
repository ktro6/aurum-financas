import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Copy,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import {
  MCP_SCOPES,
  MCP_SCOPE_META,
  type McpAuditLogItem,
  type McpOauthConnectionItem,
  type McpScope,
  type McpStatusInfo,
  type McpTokenItem,
} from '@shared/mcp';
import { api } from '@/lib/api';
import { Button, Card, Input, Label, Select } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';

type ClientPreset = 'meta_muse' | 'muse_code' | 'stdio' | 'claude_cursor';

function formatDateTimeBR(iso: string | null): string {
  if (!iso) return 'Nunca';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function McpSettingsPanel() {
  const { notify } = useToast();
  const { confirm } = useConfirm();

  const [status, setStatus] = useState<McpStatusInfo | null>(null);
  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [connections, setConnections] = useState<McpOauthConnectionItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<McpAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [tokenName, setTokenName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<McpScope[]>(['mcp:read']);
  const [expiresInDays, setExpiresInDays] = useState<string>('90');
  const [creating, setCreating] = useState(false);
  const [newlyCreatedToken, setNewlyCreatedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [preset, setPreset] = useState<ClientPreset>('meta_muse');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, tokRes, connRes, auditRes] = await Promise.all([
        api.get<McpStatusInfo>('/api/mcp/status'),
        api.get<{ tokens: McpTokenItem[] }>('/api/mcp/tokens'),
        api.get<{ connections: McpOauthConnectionItem[] }>(
          '/api/mcp/oauth/connections'
        ),
        api.get<{ logs: McpAuditLogItem[] }>('/api/mcp/audit?limit=30'),
      ]);
      setStatus(statusRes);
      setTokens(tokRes.tokens);
      setConnections(connRes.connections);
      setAuditLogs(auditRes.logs);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao carregar dados MCP.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify('Copiado para a área de transferência.');
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      notify('Não foi possível copiar automaticamente.', 'error');
    }
  };

  const toggleScope = (scope: McpScope, checked: boolean) => {
    setSelectedScopes((prev) => {
      if (checked) return Array.from(new Set([...prev, scope]));
      const next = prev.filter((s) => s !== scope);
      return next.length > 0 ? next : ['mcp:read'];
    });
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenName.trim()) {
      notify('Informe um nome para o token.', 'error');
      return;
    }
    setCreating(true);
    try {
      const days = expiresInDays === 'never' ? null : Number(expiresInDays);
      const res = await api.post<{ rawToken: string; token: McpTokenItem }>(
        '/api/mcp/tokens',
        {
          name: tokenName.trim(),
          scopes: selectedScopes,
          expiresInDays: days,
        }
      );
      setNewlyCreatedToken(res.rawToken);
      setTokenName('');
      notify('Token MCP criado! Copie agora — ele não será exibido novamente.');
      await loadAll();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erro ao gerar token MCP.',
        'error'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeToken = async (tok: McpTokenItem) => {
    const ok = await confirm({
      title: `Revogar token "${tok.name}"?`,
      description:
        'Qualquer agente usando este token perderá acesso imediatamente ao servidor MCP.',
      actionLabel: 'Revogar token',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/mcp/tokens/${tok.id}`);
      notify('Token MCP revogado.');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao revogar', 'error');
    }
  };

  const handleRevokeOAuth = async (conn: McpOauthConnectionItem) => {
    const ok = await confirm({
      title: `Desconectar "${conn.clientName}"?`,
      description:
        'Os tokens OAuth deste agente serão revogados imediatamente e ele precisará autorizar novamente.',
      actionLabel: 'Revogar acesso',
    });
    if (!ok) return;
    try {
      await api.delete(`/api/mcp/oauth/connections/${conn.id}`);
      notify('Conexão OAuth revogada.');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao revogar', 'error');
    }
  };

  const handleRevokeAll = async () => {
    const ok = await confirm({
      title: 'Revogar todos os seus acessos MCP?',
      description:
        'Todos os seus tokens Bearer e sessões OAuth (Meta Muse, Muse Code, Claude, etc.) serão encerrados imediatamente.',
      actionLabel: 'Revogar tudo',
    });
    if (!ok) return;
    try {
      await api.post('/api/mcp/tokens/revoke-all');
      setNewlyCreatedToken(null);
      notify('Todos os acessos MCP foram revogados.');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao revogar', 'error');
    }
  };

  const endpointUrl =
    status?.endpointUrl ||
    `${window.location.origin}/mcp`;
  const sampleToken = newlyCreatedToken || 'SEU_TOKEN_AURUM_MCP';

  const snippetByPreset: Record<ClientPreset, { title: string; subtitle: string; code: string }> = {
    meta_muse: {
      title: 'Meta Muse (App / Web) — Conector Remoto com OAuth 2.1',
      subtitle:
        'Requer o Aurum publicado em HTTPS (Caddy, Nginx, Cloudflare Tunnel ou Tailscale Funnel). Cole no chat do Meta Muse para autenticar via tela de consentimento OAuth 2.1:',
      code: `Build a custom MCP connector to my Aurum Finanças server at ${endpointUrl}. Connect to it, sign in when prompted, and save it as a reusable skill.`,
    },
    muse_code: {
      title: 'Muse Code (~/.config/muse/settings.json) — Streamable HTTP',
      subtitle:
        'Adicione ao arquivo de configuração do Muse Code usando um Token MCP gerado abaixo:',
      code: JSON.stringify(
        {
          schema_version: 1,
          mcp_servers: {
            aurum_financas: {
              enabled: true,
              mode: 'default',
              transport: 'streamable_http',
              url: endpointUrl,
              headers: {
                Authorization: `Bearer ${sampleToken}`,
              },
            },
          },
        },
        null,
        2
      ),
    },
    stdio: {
      title: 'Muse Code / Claude Desktop / Cursor — Stdio Local',
      subtitle:
        'Para uso local sem expor porta HTTP, apontando diretamente para o SQLite com token validado:',
      code: JSON.stringify(
        {
          mcpServers: {
            aurum_financas: {
              command: 'node',
              args: ['dist/server/mcp-stdio.js'],
              env: {
                DATABASE_PATH: '/caminho/para/aurum-financas/data/aurum.db',
                APP_SECRET: 'MESMO_APP_SECRET_DO_SERVIDOR',
                AURUM_MCP_TOKEN: sampleToken,
              },
            },
          },
        },
        null,
        2
      ),
    },
    claude_cursor: {
      title: 'Claude / Cursor / Antigravity — Streamable HTTP',
      subtitle:
        'Compatível com qualquer cliente MCP 2025-03-26+ (OAuth 2.1 automático ou Bearer token):',
      code: JSON.stringify(
        {
          mcpServers: {
            aurum_financas: {
              type: 'streamable-http',
              url: endpointUrl,
              headers: {
                Authorization: `Bearer ${sampleToken}`,
              },
            },
          },
        },
        null,
        2
      ),
    },
  };

  const activeSnippet = snippetByPreset[preset];

  return (
    <div className="space-y-6" data-tour="settings-mcp-panel">
      {/* Status & Endpoint */}
      <Card data-tour="settings-mcp-endpoint">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-[var(--accent-gold)]" />
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                Servidor MCP — Agentes &amp; Modelos de IA
              </h2>
              {status && (
                <Badge
                  label={status.enabled ? 'Ativo' : 'Desabilitado'}
                  variant={status.enabled ? 'success' : 'error'}
                />
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Conecte Meta Muse, Muse Code, Claude, Cursor ou agentes próprios via{' '}
              <strong>Streamable HTTP</strong> (OAuth 2.1 + PKCE ou Token Bearer) e{' '}
              <strong>Stdio local</strong>, com escopos granulares e auditoria completa.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void loadAll()}
              disabled={loading}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Atualizar
            </Button>
            <Button size="sm" variant="danger" onClick={handleRevokeAll}>
              <ShieldAlert className="w-3.5 h-3.5" /> Revogar tudo
            </Button>
          </div>
        </div>

        <div className="mt-5 p-3.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] block">
              Endpoint Streamable HTTP (MCP)
            </span>
            <code className="text-sm font-mono text-[var(--accent-gold)] break-all">
              {endpointUrl}
            </code>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void copyText('endpoint', endpointUrl)}
          >
            {copiedKey === 'endpoint' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            Copiar URL
          </Button>
        </div>

        {/* Snippets por cliente */}
        <div className="mt-5 space-y-3">
          <SegmentedControl
            label="Escolha o cliente MCP"
            value={preset}
            layout="fill"
            size="sm"
            onChange={(val) => setPreset(val as ClientPreset)}
          >
            <SegmentedControlItem value="meta_muse" label="Meta Muse" />
            <SegmentedControlItem value="muse_code" label="Muse Code" />
            <SegmentedControlItem value="claude_cursor" label="Claude / Cursor" />
            <SegmentedControlItem value="stdio" label="Stdio Local" />
          </SegmentedControl>

          <div className="rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {activeSnippet.title}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {activeSnippet.subtitle}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyText('snippet', activeSnippet.code)}
              >
                {copiedKey === 'snippet' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copiar
              </Button>
            </div>
            <pre className="text-xs font-mono bg-[var(--bg-base)] border border-[var(--border-subtle)] rounded-md p-3 overflow-x-auto text-[var(--text-secondary)]">
              {activeSnippet.code}
            </pre>
          </div>
        </div>
      </Card>

      {/* Criar e gerenciar Tokens Bearer */}
      <div data-tour="settings-mcp-tokens" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center gap-2 mb-1">
            <KeyRound className="w-4 h-4 text-[var(--accent-gold)]" />
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Gerar Token de Acesso MCP (Bearer)
            </h3>
          </div>
          <p className="text-xs text-[var(--text-muted)] mb-4">
            Recomendado começar com <strong>Somente Leitura (mcp:read)</strong>.
            Tokens são armazenados apenas como hash HMAC-SHA256.
          </p>

          {newlyCreatedToken && (
            <div className="mb-4 space-y-2">
              <Banner
                status="warning"
                title="Copie seu novo token agora"
                description="Por segurança, este segredo completo não poderá ser visualizado novamente depois que você sair desta tela."
              />
              <div className="flex items-center gap-2 p-2.5 rounded-md bg-[var(--bg-base)] border border-[var(--accent-gold)]">
                <code className="text-xs font-mono text-[var(--accent-gold)] break-all flex-1">
                  {newlyCreatedToken}
                </code>
                <Button
                  size="sm"
                  onClick={() => void copyText('newtok', newlyCreatedToken)}
                >
                  {copiedKey === 'newtok' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copiar
                </Button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateToken} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Nome do cliente / agente</Label>
                <Input
                  placeholder="Ex: Meta Muse, Muse Code..."
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  maxLength={80}
                  required
                />
              </div>
              <div>
                <Label>Validade</Label>
                <Select
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                >
                  <option value="30">30 dias</option>
                  <option value="90">90 dias (recomendado)</option>
                  <option value="365">1 ano</option>
                  <option value="never">Sem expiração</option>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Escopos de permissão</Label>
              {MCP_SCOPES.map((scope) => {
                const meta = MCP_SCOPE_META[scope];
                const checked = selectedScopes.includes(scope);
                return (
                  <div
                    key={scope}
                    className="flex items-start gap-2.5 p-2.5 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]"
                  >
                    <CheckboxInput
                      label={`${meta.label} (${scope})`}
                      value={checked}
                      onChange={(next) => toggleScope(scope, next)}
                    />
                  </div>
                );
              })}
            </div>

            <Button type="submit" size="sm" disabled={creating}>
              <Plus className="w-4 h-4" />
              {creating ? 'Gerando...' : 'Gerar Token MCP'}
            </Button>
          </form>
        </Card>

        {/* Lista de Tokens e Conexões OAuth */}
        <Card>
          <div className="flex items-center gap-2 mb-1">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-gold)]" />
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              Tokens Ativos &amp; Conexões OAuth 2.1
            </h3>
          </div>
          <p className="text-xs text-[var(--text-muted)] mb-4">
            Acompanhe último uso e revogue qualquer agente instantaneamente.
          </p>

          <div className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Tokens Pessoais (Bearer) — {tokens.length}
            </p>
            {tokens.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-2">
                Nenhum token MCP criado ainda.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {tokens.map((tok) => (
                  <div
                    key={tok.id}
                    className="p-3 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {tok.name}
                        </span>
                        <Badge
                          label={
                            tok.status === 'active'
                              ? 'Ativo'
                              : tok.status === 'expired'
                                ? 'Expirado'
                                : 'Revogado'
                          }
                          variant={
                            tok.status === 'active'
                              ? 'success'
                              : tok.status === 'expired'
                                ? 'warning'
                                : 'error'
                          }
                        />
                      </div>
                      <p className="text-[11px] font-mono text-[var(--text-muted)]">
                        {tok.tokenPrefix}… · {tok.scopes.join(', ')}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Último uso: {formatDateTimeBR(tok.lastUsedAt)}
                        {tok.lastUsedIp ? ` (${tok.lastUsedIp})` : ''}
                        {tok.expiresAt
                          ? ` · Expira: ${formatDateTimeBR(tok.expiresAt)}`
                          : ''}
                      </p>
                    </div>
                    {tok.status === 'active' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleRevokeToken(tok)}
                        title="Revogar token"
                      >
                        <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Conexões OAuth 2.1 (Meta Muse / Conectores) — {connections.length}
                </p>
              </div>
              {connections.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-1">
                  Nenhum agente autenticado via OAuth 2.1 ainda.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {connections.map((conn) => (
                    <div
                      key={conn.id}
                      className="p-3 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {conn.clientName}
                          </span>
                          <Badge
                            label={
                              conn.status === 'active'
                                ? 'Ativo'
                                : conn.status === 'expired'
                                  ? 'Expirado'
                                  : 'Revogado'
                            }
                            variant={conn.status === 'active' ? 'success' : 'error'}
                          />
                        </div>
                        <p className="text-[11px] font-mono text-[var(--text-muted)]">
                          Escopos: {conn.scopes.join(', ')}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Último uso: {formatDateTimeBR(conn.lastUsedAt)}
                          {conn.lastUsedIp ? ` (${conn.lastUsedIp})` : ''}
                        </p>
                      </div>
                      {conn.status === 'active' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleRevokeOAuth(conn)}
                          title="Revogar conexão OAuth"
                        >
                          <Trash2 className="w-4 h-4 text-[var(--accent-danger)]" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* Auditoria MCP */}
      <Card data-tour="settings-mcp-audit">
        <div className="flex items-center gap-2 mb-1">
          <Activity className="w-4 h-4 text-[var(--accent-gold)]" />
          <h3 className="text-base font-bold text-[var(--text-primary)]">
            Log de Auditoria MCP (Últimas 30 ações)
          </h3>
        </div>
        <p className="text-xs text-[var(--text-muted)] mb-4">
          Registro automático de cada ferramenta, leitura de recurso ou tentativa negada pelos agentes conectados.
        </p>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)] py-3">
            Nenhuma atividade MCP registrada ainda.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-semibold">Data/Hora</th>
                  <th className="py-2 pr-3 font-semibold">Agente</th>
                  <th className="py-2 pr-3 font-semibold">Ação / Ferramenta</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Detalhes</th>
                  <th className="py-2 font-semibold text-right">Tempo</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-[var(--border-subtle)]/60 text-[var(--text-secondary)]"
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {formatDateTimeBR(log.createdAt)}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap font-medium">
                      {log.actorLabel}{' '}
                      <span className="text-[var(--text-muted)]">({log.transport})</span>
                    </td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">
                      {log.toolName || log.method}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge
                        label={log.status}
                        variant={
                          log.status === 'ok'
                            ? 'success'
                            : log.status === 'denied'
                              ? 'warning'
                              : 'error'
                        }
                      />
                    </td>
                    <td className="py-2 pr-3 max-w-xs truncate" title={log.summary || ''}>
                      {log.summary || '—'}
                    </td>
                    <td className="py-2 text-right font-mono whitespace-nowrap">
                      {log.durationMs}ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
