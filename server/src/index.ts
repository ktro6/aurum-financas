import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { getSystemVersionInfo } from './services/version.service.js';

async function main() {
  const config = loadConfig();
  const versionInfo = getSystemVersionInfo(config.nodeEnv);
  const { app } = await buildApp(config, {
    serveStatic: true,
    logger: true,
  });

  const shutdown = async (signal: string) => {
    app.log.info(`Recebido ${signal}. Encerrando servidor com segurança...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    `Aurum Finanças v${versionInfo.version} (commit ${versionInfo.shortCommit}, branch ${versionInfo.branch}${versionInfo.builtAt ? `, build ${versionInfo.builtAt}` : ''}) rodando em http://${config.host}:${config.port} (SQLite: ${config.databasePath})`
  );
}

main().catch((err) => {
  console.error('Falha crítica ao iniciar o servidor:', err);
  process.exit(1);
});
