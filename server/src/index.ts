import { buildApp } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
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
    `Aurum Finanças rodando em http://${config.host}:${config.port} (SQLite: ${config.databasePath})`
  );
}

main().catch((err) => {
  console.error('Falha crítica ao iniciar o servidor:', err);
  process.exit(1);
});
