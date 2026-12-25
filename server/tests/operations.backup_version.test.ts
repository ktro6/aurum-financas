import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppResult } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import {
  getAutoBackupStatus,
  maybeRunScheduledBackup,
  runAutoBackupSnapshot,
} from '../src/services/auto-backup.service.js';

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  return list.map((c) => String(c).split(';')[0]).join('; ');
}

describe('Operations — Version endpoint & Integrated Auto-Backup (VACUUM INTO)', () => {
  const built: BuildAppResult[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (built.length > 0) {
      const ctx = built.pop();
      if (ctx) await ctx.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function makeDiskConfig(): { config: AppConfig; tempDir: string } {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-ops-test-'));
    tempDirs.push(tempDir);
    const config: AppConfig = {
      port: 0,
      host: '127.0.0.1',
      databasePath: path.join(tempDir, 'aurum.db'),
      backupDir: path.join(tempDir, 'backups'),
      appSecret: 'test-ops-secret-0123456789abcdef0123456789abcdef',
      cookieSecure: 'false',
      trustProxy: false,
      sessionTtlDays: 7,
      nodeEnv: 'test',
    };
    return { config, tempDir };
  }

  it('exposes /api/system/version only to authenticated users with version and commit metadata', async () => {
    const { config } = makeDiskConfig();
    const res = await buildApp(config, { serveStatic: false, logger: false });
    built.push(res);

    // Anônimo deve receber 401
    const anon = await res.app.inject({
      method: 'GET',
      url: '/api/system/version',
    });
    expect(anon.statusCode).toBe(401);

    const setup = await res.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin Ops',
        email: 'ops@aurum.local',
        password: 'Password123!',
      },
    });
    expect(setup.statusCode).toBe(201);
    const cookie = cookieFrom(setup);

    const versionRes = await res.app.inject({
      method: 'GET',
      url: '/api/system/version',
      headers: { cookie },
    });
    expect(versionRes.statusCode).toBe(200);
    const body = versionRes.json();
    expect(body.name).toBe('aurum-financas');
    expect(typeof body.version).toBe('string');
    expect(body.version.length).toBeGreaterThan(0);
    expect(typeof body.commit).toBe('string');
    expect(typeof body.shortCommit).toBe('string');
    expect(typeof body.startedAt).toBe('string');
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(body.environment).toBe('test');
  });

  it('runs VACUUM INTO auto-backups, enforces retention, tracks staleness, and blocks path traversal/non-admin', async () => {
    const { config } = makeDiskConfig();
    const res = await buildApp(config, { serveStatic: false, logger: false });
    built.push(res);

    const setup = await res.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        name: 'Admin Ops',
        email: 'ops@aurum.local',
        password: 'Password123!',
      },
    });
    const adminCookie = cookieFrom(setup);

    // Antes do primeiro backup, status deve indicar isStale = true e lastBackupAt = null
    const initialStatus = await res.app.inject({
      method: 'GET',
      url: '/api/data/backups/status',
      headers: { cookie: adminCookie },
    });
    expect(initialStatus.statusCode).toBe(200);
    expect(initialStatus.json().lastBackupAt).toBeNull();
    expect(initialStatus.json().isStale).toBe(true);
    expect(initialStatus.json().supported).toBe(true);

    // Configura retenção de 2 arquivos e alerta após 5 dias
    const cfgRes = await res.app.inject({
      method: 'PUT',
      url: '/api/data/backups/config',
      headers: { cookie: adminCookie },
      payload: {
        enabled: true,
        intervalHours: 24,
        retentionCount: 2,
        staleWarningDays: 5,
      },
    });
    expect(cfgRes.statusCode).toBe(200);
    expect(cfgRes.json().config.retentionCount).toBe(2);
    expect(cfgRes.json().config.staleWarningDays).toBe(5);

    // Executa 3 snapshots em timestamps distintos e verifica retenção (mantém apenas 2 mais recentes)
    const t1 = new Date('2026-06-01T08:00:00.000Z');
    const t2 = new Date('2026-06-02T08:00:00.000Z');
    const t3 = new Date('2026-06-03T08:00:00.000Z');

    const s1 = runAutoBackupSnapshot(res.dbCtx.db, res.dbCtx.sqlite, config, { now: t1 });
    const s2 = runAutoBackupSnapshot(res.dbCtx.db, res.dbCtx.sqlite, config, { now: t2 });
    const s3 = runAutoBackupSnapshot(res.dbCtx.db, res.dbCtx.sqlite, config, { now: t3 });
    expect(s3.prunedCount).toBe(1);

    const statusAfter = getAutoBackupStatus(res.dbCtx.db, config, {
      includeSnapshots: true,
      now: new Date('2026-06-04T08:00:00.000Z'),
    });
    expect(statusAfter.snapshots).toHaveLength(2);
    expect(statusAfter.snapshots.map((s) => s.filename)).toEqual([
      s3.snapshot.filename,
      s2.snapshot.filename,
    ]);
    expect(statusAfter.snapshots.some((s) => s.filename === s1.snapshot.filename)).toBe(false);
    expect(statusAfter.daysSinceLastBackup).toBe(1);
    expect(statusAfter.isStale).toBe(false);

    // Verifica que 6 dias depois isStale fica true
    const staleCheck = getAutoBackupStatus(res.dbCtx.db, config, {
      includeSnapshots: false,
      now: new Date('2026-06-09T09:00:00.000Z'),
    });
    expect(staleCheck.daysSinceLastBackup).toBe(6);
    expect(staleCheck.isStale).toBe(true);

    // maybeRunScheduledBackup respeita intervalHours (24h)
    expect(
      maybeRunScheduledBackup(
        res.dbCtx.db,
        res.dbCtx.sqlite,
        config,
        new Date('2026-06-03T12:00:00.000Z')
      )
    ).toBe(false);
    expect(
      maybeRunScheduledBackup(
        res.dbCtx.db,
        res.dbCtx.sqlite,
        config,
        new Date('2026-06-04T09:00:00.000Z')
      )
    ).toBe(true);

    // Download via API retorna um banco SQLite íntegro
    const runApi = await res.app.inject({
      method: 'POST',
      url: '/api/data/backups/run',
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(runApi.statusCode).toBe(200);
    const latestFilename = runApi.json().snapshot.filename as string;

    const dlRes = await res.app.inject({
      method: 'GET',
      url: `/api/data/backups/files/${encodeURIComponent(latestFilename)}`,
      headers: { cookie: adminCookie },
    });
    expect(dlRes.statusCode).toBe(200);
    const downloadedPath = path.join(config.backupDir!, 'verify-download.db');
    fs.writeFileSync(downloadedPath, dlRes.rawPayload);
    const verifyDb = new Database(downloadedPath, { readonly: true });
    expect(verifyDb.pragma('integrity_check')).toEqual([
      { integrity_check: 'ok' },
    ]);
    verifyDb.close();

    // Path traversal bloqueado
    const traversal = await res.app.inject({
      method: 'GET',
      url: '/api/data/backups/files/..%2Faurum.db',
      headers: { cookie: adminCookie },
    });
    expect(traversal.statusCode).toBe(400);

    // Cria usuário member e verifica isolamento de permissão
    await res.app.inject({
      method: 'POST',
      url: '/api/auth/users',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Member Ops',
        email: 'member-ops@aurum.local',
        password: 'MemberPass123!',
        role: 'member',
      },
    });
    const memberLogin = await res.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'member-ops@aurum.local',
        password: 'MemberPass123!',
      },
    });
    const memberCookie = cookieFrom(memberLogin);

    const memberStatus = await res.app.inject({
      method: 'GET',
      url: '/api/data/backups/status',
      headers: { cookie: memberCookie },
    });
    expect(memberStatus.statusCode).toBe(200);
    expect(memberStatus.json().backupDir).toBeNull();
    expect(memberStatus.json().snapshots).toEqual([]);

    const memberRun = await res.app.inject({
      method: 'POST',
      url: '/api/data/backups/run',
      headers: { cookie: memberCookie },
      payload: {},
    });
    expect(memberRun.statusCode).toBe(403);
  });
});
