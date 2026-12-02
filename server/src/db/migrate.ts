import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { AppDatabase } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveMigrationsFolder(): string {
  const candidates = [
    path.resolve(__dirname, 'migrations'),
    path.resolve(process.cwd(), 'server', 'src', 'db', 'migrations'),
    path.resolve(process.cwd(), 'dist', 'server', 'migrations'),
  ];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'meta', '_journal.json'))) {
      return dir;
    }
  }

  throw new Error(
    `Pasta de migrations não encontrada. Caminhos verificados: ${candidates.join(', ')}`
  );
}

export function runMigrations(db: AppDatabase): void {
  const migrationsFolder = resolveMigrationsFolder();
  migrate(db, { migrationsFolder });
}
