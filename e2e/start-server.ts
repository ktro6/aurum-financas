import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../server/src/app.js';
import type { AppConfig } from '../server/src/config.js';

async function main() {
  const port = Number(process.env.E2E_PORT || 4173);
  const host = '127.0.0.1';
  const clientIndex = path.resolve(process.cwd(), 'dist', 'client', 'index.html');

  if (!fs.existsSync(clientIndex)) {
    console.error(
      `Build do cliente não encontrado em ${clientIndex}. Execute "npm run build:client" antes dos testes E2E.`
    );
    process.exit(1);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-e2e-'));
  const databasePath = path.join(tempDir, 'aurum-e2e.db');

  const config: AppConfig = {
    port,
    host,
    databasePath,
    appSecret: 'e2e-test-secret-0123456789abcdef0123456789abcdef',
    cookieSecure: 'false',
    trustProxy: false,
    sessionTtlDays: 7,
    nodeEnv: 'test',
    mcpEnabled: true,
    mcpOauthEnabled: true,
    mcpPublicUrl: `http://${host}:${port}`,
    mcpAllowedOrigins: [],
    mcpAllowedHosts: [],
  };

  const { app } = await buildApp(config, {
    serveStatic: true,
    logger: false,
  });

  const cleanup = () => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Melhor esforço no encerramento no Windows
    }
  };

  const shutdown = async () => {
    try {
      await app.close();
    } finally {
      cleanup();
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  process.on('exit', cleanup);

  await app.listen({ port, host });
  console.log(`[e2e-server] Aurum rodando em http://${host}:${port} (DB isolado: ${databasePath})`);
}

main().catch((err) => {
  console.error('[e2e-server] Falha ao iniciar servidor E2E:', err);
  process.exit(1);
});
