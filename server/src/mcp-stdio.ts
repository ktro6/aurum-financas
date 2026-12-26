import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { recordMcpAudit, resolveBearerPrincipal } from './mcp/security.js';
import { createAurumMcpServer } from './mcp/server.js';

async function main() {
  const rawToken = process.env.AURUM_MCP_TOKEN?.trim();
  if (!rawToken) {
    console.error(
      '[aurum-mcp-stdio] Erro: defina a variável de ambiente AURUM_MCP_TOKEN com um token MCP válido gerado em Ferramentas -> MCP & Agentes.'
    );
    process.exit(1);
  }

  const config = loadConfig();
  if (!config.mcpEnabled) {
    console.error(
      '[aurum-mcp-stdio] Erro: servidor MCP desabilitado (MCP_ENABLED=false).'
    );
    process.exit(1);
  }

  const dbCtx = createDatabase(config.databasePath);
  runMigrations(dbCtx.db);

  const resolveOptions = {
    ipAddress: 'stdio:local',
    userAgent: 'aurum-mcp-stdio',
    allowOauth: config.mcpOauthEnabled ?? true,
    expectedResource: config.mcpPublicUrl ? `${config.mcpPublicUrl}/mcp` : undefined,
  };

  const principal = resolveBearerPrincipal(
    dbCtx.db,
    config.appSecret,
    rawToken,
    resolveOptions
  );

  if (!principal) {
    recordMcpAudit(dbCtx.db, {
      actorLabel: 'Stdio token inválido',
      transport: 'stdio',
      method: 'auth',
      status: 'denied',
      summary: 'AURUM_MCP_TOKEN inválido, expirado ou revogado',
      ipAddress: 'stdio:local',
    });
    dbCtx.sqlite.close();
    console.error(
      '[aurum-mcp-stdio] Erro: AURUM_MCP_TOKEN inválido, expirado ou revogado.'
    );
    process.exit(1);
  }

  const server = createAurumMcpServer(dbCtx.db, principal, {
    transport: 'stdio',
    ipAddress: 'stdio:local',
    revalidatePrincipal: () =>
      Boolean(
        resolveBearerPrincipal(
          dbCtx.db,
          config.appSecret,
          rawToken,
          resolveOptions
        )
      ),
  });
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    await server.close().catch(() => {});
    dbCtx.sqlite.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await server.connect(transport);
  console.error(
    `[aurum-mcp-stdio] Conectado (${principal.actorLabel} | escopos: ${Array.from(principal.scopes).join(', ')})`
  );
}

main().catch((err) => {
  console.error('[aurum-mcp-stdio] Falha crítica:', err);
  process.exit(1);
});
