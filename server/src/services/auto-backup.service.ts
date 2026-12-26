import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import type {
  AutoBackupConfig,
  AutoBackupSnapshotInfo,
  AutoBackupStatusResponse,
} from '@shared/types.js';
import type { AppConfig } from '../config.js';
import type { AppDatabase } from '../db/index.js';
import { appSettings } from '../db/schema.js';

export const AUTO_BACKUP_CONFIG_KEY = 'auto_backup_config';
export const AUTO_BACKUP_STATE_KEY = 'auto_backup_state';

export const AUTO_BACKUP_FILENAME_RE =
  /^aurum-auto-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d{2})?\.db$/;

export const DEFAULT_AUTO_BACKUP_CONFIG: AutoBackupConfig = {
  enabled: true,
  intervalHours: 24,
  retentionCount: 7,
  staleWarningDays: 7,
};

interface StoredAutoBackupState {
  lastBackupAt: string | null;
  lastAutoBackupAt: string | null;
  lastBackupSource: 'auto' | 'manual_db' | 'manual_json' | null;
  lastBackupFilename: string | null;
  lastBackupSizeBytes: number | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

const DEFAULT_AUTO_BACKUP_STATE: StoredAutoBackupState = {
  lastBackupAt: null,
  lastAutoBackupAt: null,
  lastBackupSource: null,
  lastBackupFilename: null,
  lastBackupSizeBytes: null,
  lastError: null,
  lastErrorAt: null,
};

export class AutoBackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutoBackupError';
  }
}

function readJsonSetting<T>(db: AppDatabase, key: string): Partial<T> | null {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

function writeJsonSetting(db: AppDatabase, key: string, value: unknown): void {
  const now = new Date().toISOString();
  const serialized = JSON.stringify(value);
  db.insert(appSettings)
    .values({ key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: serialized, updatedAt: now },
    })
    .run();
}

export function resolveBackupDir(config: Pick<AppConfig, 'databasePath' | 'backupDir'>): string | null {
  if (config.backupDir && config.backupDir.trim()) {
    return path.resolve(config.backupDir.trim());
  }
  if (!config.databasePath || config.databasePath === ':memory:') {
    return null;
  }
  return path.join(path.dirname(path.resolve(config.databasePath)), 'backups');
}

export function getAutoBackupConfig(db: AppDatabase): AutoBackupConfig {
  const raw = readJsonSetting<AutoBackupConfig>(db, AUTO_BACKUP_CONFIG_KEY);
  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_AUTO_BACKUP_CONFIG.enabled,
    intervalHours:
      typeof raw?.intervalHours === 'number' &&
      raw.intervalHours >= 6 &&
      raw.intervalHours <= 168
        ? Math.round(raw.intervalHours)
        : DEFAULT_AUTO_BACKUP_CONFIG.intervalHours,
    retentionCount:
      typeof raw?.retentionCount === 'number' &&
      raw.retentionCount >= 1 &&
      raw.retentionCount <= 90
        ? Math.round(raw.retentionCount)
        : DEFAULT_AUTO_BACKUP_CONFIG.retentionCount,
    staleWarningDays:
      typeof raw?.staleWarningDays === 'number' &&
      raw.staleWarningDays >= 1 &&
      raw.staleWarningDays <= 90
        ? Math.round(raw.staleWarningDays)
        : DEFAULT_AUTO_BACKUP_CONFIG.staleWarningDays,
  };
}

export function saveAutoBackupConfig(
  db: AppDatabase,
  input: Partial<AutoBackupConfig>
): AutoBackupConfig {
  const current = getAutoBackupConfig(db);
  const next: AutoBackupConfig = {
    enabled: input.enabled ?? current.enabled,
    intervalHours: input.intervalHours ?? current.intervalHours,
    retentionCount: input.retentionCount ?? current.retentionCount,
    staleWarningDays: input.staleWarningDays ?? current.staleWarningDays,
  };
  writeJsonSetting(db, AUTO_BACKUP_CONFIG_KEY, next);
  return next;
}

function getAutoBackupState(db: AppDatabase): StoredAutoBackupState {
  const raw = readJsonSetting<StoredAutoBackupState>(db, AUTO_BACKUP_STATE_KEY);
  return {
    ...DEFAULT_AUTO_BACKUP_STATE,
    ...(raw ?? {}),
  };
}

function saveAutoBackupState(
  db: AppDatabase,
  state: StoredAutoBackupState
): void {
  writeJsonSetting(db, AUTO_BACKUP_STATE_KEY, state);
}

export function recordManualBackup(
  db: AppDatabase,
  source: 'manual_db' | 'manual_json',
  filename: string,
  sizeBytes: number
): void {
  const current = getAutoBackupState(db);
  saveAutoBackupState(db, {
    ...current,
    lastBackupAt: new Date().toISOString(),
    lastBackupSource: source,
    lastBackupFilename: filename,
    lastBackupSizeBytes: sizeBytes,
  });
}

export function listAutoBackupSnapshots(
  backupDir: string | null
): AutoBackupSnapshotInfo[] {
  if (!backupDir || !fs.existsSync(backupDir)) return [];
  const entries = fs.readdirSync(backupDir, { withFileTypes: true });
  const snapshots: AutoBackupSnapshotInfo[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !AUTO_BACKUP_FILENAME_RE.test(entry.name)) continue;
    const fullPath = path.join(backupDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      snapshots.push({
        filename: entry.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {
      // Ignora arquivo removido concorrentemente
    }
  }

  return snapshots.sort((a, b) =>
    a.filename === b.filename ? 0 : a.filename > b.filename ? -1 : 1
  );
}

function formatSnapshotBaseName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  return `aurum-auto-${y}-${m}-${d}-${hh}${mm}${ss}`;
}

function pickUniqueSnapshotFilename(backupDir: string, now: Date): string {
  const base = formatSnapshotBaseName(now);
  const first = `${base}.db`;
  if (!fs.existsSync(path.join(backupDir, first))) return first;
  for (let i = 1; i <= 99; i++) {
    const candidate = `${base}-${String(i).padStart(2, '0')}.db`;
    if (!fs.existsSync(path.join(backupDir, candidate))) return candidate;
  }
  throw new AutoBackupError('Não foi possível gerar nome único de snapshot.');
}

function enforceBackupRetention(
  backupDir: string,
  retentionCount: number
): string[] {
  const snapshots = listAutoBackupSnapshots(backupDir);
  const removed: string[] = [];
  for (const stale of snapshots.slice(retentionCount)) {
    const target = path.join(backupDir, stale.filename);
    try {
      fs.unlinkSync(target);
      removed.push(stale.filename);
    } catch {
      // Melhor esforço
    }
  }
  return removed;
}

export function runAutoBackupSnapshot(
  db: AppDatabase,
  sqlite: Database.Database,
  config: Pick<AppConfig, 'databasePath' | 'backupDir'>,
  options?: { now?: Date }
): {
  snapshot: AutoBackupSnapshotInfo;
  prunedCount: number;
} {
  const backupDir = resolveBackupDir(config);
  if (!backupDir) {
    throw new AutoBackupError(
      'Backup automático em disco não está disponível para banco SQLite em memória.'
    );
  }

  const now = options?.now ?? new Date();
  const autoCfg = getAutoBackupConfig(db);
  const state = getAutoBackupState(db);

  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(backupDir, 0o700);
  } catch {
    // Ignora em sistemas de arquivos sem chmod POSIX (Windows)
  }
  const filename = pickUniqueSnapshotFilename(backupDir, now);
  const finalPath = path.join(backupDir, filename);
  const tmpPath = path.join(
    backupDir,
    `.tmp-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.db`
  );

  try {
    const escaped = tmpPath.replace(/'/g, "''");
    sqlite.exec(`VACUUM INTO '${escaped}'`);
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Ignora em sistemas de arquivos sem chmod POSIX (Windows)
    }
    const stat = fs.statSync(tmpPath);
    if (stat.size <= 0) {
      throw new AutoBackupError('Snapshot gerado está vazio.');
    }
    fs.renameSync(tmpPath, finalPath);

    const removed = enforceBackupRetention(backupDir, autoCfg.retentionCount);
    const createdAt = now.toISOString();

    saveAutoBackupState(db, {
      lastBackupAt: createdAt,
      lastAutoBackupAt: createdAt,
      lastBackupSource: 'auto',
      lastBackupFilename: filename,
      lastBackupSizeBytes: stat.size,
      lastError: null,
      lastErrorAt: null,
    });

    return {
      snapshot: {
        filename,
        sizeBytes: stat.size,
        createdAt,
      },
      prunedCount: removed.length,
    };
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignora
      }
    }
    saveAutoBackupState(db, {
      ...state,
      lastError:
        err instanceof Error ? err.message : 'Falha ao gerar backup automático',
      lastErrorAt: now.toISOString(),
    });
    throw err;
  }
}

export function getAutoBackupStatus(
  db: AppDatabase,
  config: Pick<AppConfig, 'databasePath' | 'backupDir'>,
  options?: { includeSnapshots?: boolean; now?: Date }
): AutoBackupStatusResponse {
  const autoCfg = getAutoBackupConfig(db);
  const state = getAutoBackupState(db);
  const backupDir = resolveBackupDir(config);
  const nowMs = (options?.now ?? new Date()).getTime();
  const snapshots = options?.includeSnapshots
    ? listAutoBackupSnapshots(backupDir)
    : [];

  let daysSinceLastBackup: number | null = null;
  if (state.lastBackupAt) {
    const parsedMs = Date.parse(state.lastBackupAt);
    if (Number.isFinite(parsedMs)) {
      daysSinceLastBackup = Math.max(
        0,
        Math.floor((nowMs - parsedMs) / 86_400_000)
      );
    }
  }

  const isStale =
    daysSinceLastBackup === null ||
    daysSinceLastBackup >= autoCfg.staleWarningDays;

  return {
    config: autoCfg,
    supported: Boolean(backupDir),
    backupDir: options?.includeSnapshots ? backupDir : null,
    lastBackupAt: state.lastBackupAt,
    lastBackupSource: state.lastBackupSource,
    lastBackupFilename: options?.includeSnapshots ? state.lastBackupFilename : null,
    lastBackupSizeBytes: state.lastBackupSizeBytes,
    lastError: options?.includeSnapshots
      ? state.lastError
      : state.lastError
        ? 'Falha ao executar backup automático. Consulte o administrador.'
        : null,
    lastErrorAt: state.lastErrorAt,
    daysSinceLastBackup,
    isStale,
    snapshots,
  };
}

export function readAutoBackupSnapshotFile(
  config: Pick<AppConfig, 'databasePath' | 'backupDir'>,
  filename: string
): Buffer | null {
  if (!AUTO_BACKUP_FILENAME_RE.test(filename)) {
    throw new AutoBackupError('Nome de arquivo de snapshot inválido.');
  }
  const backupDir = resolveBackupDir(config);
  if (!backupDir) return null;

  const target = path.resolve(backupDir, filename);
  if (path.dirname(target) !== path.resolve(backupDir)) {
    throw new AutoBackupError('Caminho de snapshot inválido.');
  }
  if (!fs.existsSync(target)) return null;
  const lst = fs.lstatSync(target);
  if (!lst.isFile()) {
    throw new AutoBackupError('Caminho de snapshot inválido.');
  }
  return fs.readFileSync(target);
}

export function maybeRunScheduledBackup(
  db: AppDatabase,
  sqlite: Database.Database,
  config: Pick<AppConfig, 'databasePath' | 'backupDir'>,
  now = new Date()
): boolean {
  const autoCfg = getAutoBackupConfig(db);
  if (!autoCfg.enabled) return false;
  const backupDir = resolveBackupDir(config);
  if (!backupDir) return false;

  const state = getAutoBackupState(db);
  if (state.lastAutoBackupAt) {
    const elapsedMs = now.getTime() - Date.parse(state.lastAutoBackupAt);
    if (
      Number.isFinite(elapsedMs) &&
      elapsedMs < autoCfg.intervalHours * 3_600_000
    ) {
      return false;
    }
  }

  runAutoBackupSnapshot(db, sqlite, config, { now });
  return true;
}
