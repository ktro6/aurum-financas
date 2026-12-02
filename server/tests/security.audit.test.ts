import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ALLOWED_ICON_NAMES, iconNameSchema } from '@shared/schemas.js';
import { buildApp } from '../src/app.js';
import { parseTrustProxy, type TrustProxyConfig } from '../src/config.js';
import { categories, sessions } from '../src/db/schema.js';
import {
  buildDueSoonItems,
  computeFreeNowSummary,
} from '../src/services/dashboard.service.js';
import {
  MAX_IMPORT_ROWS,
  parseCsvMatrix,
  parseOfxTransactions,
} from '../src/services/import.service.js';
import { AVAILABLE_ICONS, DynamicIcon } from '../../client/src/lib/icons.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : String(setCookie ?? '');
  return raw.split(';')[0];
}

async function createTestApp() {
  return buildApp(
    {
      port: 0,
      host: '127.0.0.1',
      databasePath: ':memory:',
      appSecret: 'test-security-audit-secret-32-chars-minimum-1234',
      cookieSecure: 'false',
      sessionTtlDays: 7,
      nodeEnv: 'test',
    },
    { serveStatic: false, logger: false }
  );
}

describe('security audit regressions (confirmed findings)', () => {
  it('1. restricts GET /api/data/backup/db to admin while keeping JSON backup accessible to member', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      const adminCookie = extractCookie(setupRes.headers['set-cookie']);

      const createMember = await app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { cookie: adminCookie },
        payload: {
          name: 'Member',
          email: 'member@sec.test',
          password: 'MemberPassword123!',
          role: 'member',
        },
      });
      expect(createMember.statusCode).toBe(201);

      const memberLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'member@sec.test',
          password: 'MemberPassword123!',
        },
      });
      expect(memberLogin.statusCode).toBe(200);
      const memberCookie = extractCookie(memberLogin.headers['set-cookie']);

      // Member MUST be blocked from raw SQLite backup
      const memberDbRes = await app.inject({
        method: 'GET',
        url: '/api/data/backup/db',
        headers: { cookie: memberCookie },
      });
      expect(memberDbRes.statusCode).toBe(403);

      // Member still gets household JSON backup (without users/sessions)
      const memberJsonRes = await app.inject({
        method: 'GET',
        url: '/api/data/backup/json',
        headers: { cookie: memberCookie },
      });
      expect(memberJsonRes.statusCode).toBe(200);
      const jsonBackup = memberJsonRes.json();
      expect(jsonBackup.data.users).toBeUndefined();
      expect(jsonBackup.data.sessions).toBeUndefined();

      // Admin still succeeds on SQLite backup
      const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-sec-'));
      const prevTmp = process.env.TMP;
      const prevTemp = process.env.TEMP;
      process.env.TMP = tmpBackupDir;
      process.env.TEMP = tmpBackupDir;
      try {
        const adminDbRes = await app.inject({
          method: 'GET',
          url: '/api/data/backup/db',
          headers: { cookie: adminCookie },
        });
        expect(adminDbRes.statusCode).toBe(200);
        expect(adminDbRes.rawPayload.subarray(0, 15).toString('utf8')).toBe(
          'SQLite format 3'
        );
      } finally {
        process.env.TMP = prevTmp;
        process.env.TEMP = prevTemp;
        fs.rmSync(tmpBackupDir, { recursive: true, force: true });
      }
    } finally {
      await app.close();
    }
  }, 15_000);

  it('2. blocks concurrent POST /api/auth/setup TOCTOU race so only one initial admin is created', async () => {
    const { app } = await createTestApp();
    try {
      const [resA, resB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/auth/setup',
          payload: {
            name: 'Admin A',
            email: 'admin-a@sec.test',
            password: 'PasswordA123!',
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/auth/setup',
          payload: {
            name: 'Admin B',
            email: 'admin-b@sec.test',
            password: 'PasswordB123!',
          },
        }),
      ]);

      const statuses = [resA.statusCode, resB.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const winner = resA.statusCode === 201 ? resA : resB;
      const adminCookie = extractCookie(winner.headers['set-cookie']);
      const usersRes = await app.inject({
        method: 'GET',
        url: '/api/auth/users',
        headers: { cookie: adminCookie },
      });
      expect(usersRes.statusCode).toBe(200);
      expect(usersRes.json().users).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('3. invalidates all prior sessions and rotates cookie on PUT /api/auth/password', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'OldPassword123!',
        },
      });
      const sessionA = extractCookie(setupRes.headers['set-cookie']);

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'admin@sec.test',
          password: 'OldPassword123!',
        },
      });
      const sessionB = extractCookie(loginRes.headers['set-cookie']);

      const changeRes = await app.inject({
        method: 'PUT',
        url: '/api/auth/password',
        headers: { cookie: sessionA },
        payload: {
          currentPassword: 'OldPassword123!',
          newPassword: 'NewPassword456!',
        },
      });
      expect(changeRes.statusCode).toBe(200);
      const rotatedCookie = extractCookie(changeRes.headers['set-cookie']);
      expect(rotatedCookie).toContain('aurum_session=');
      expect(rotatedCookie).not.toBe(sessionA);

      // Both pre-rotation sessions MUST be rejected
      const meA = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: sessionA },
      });
      const meB = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: sessionB },
      });
      expect(meA.statusCode).toBe(401);
      expect(meB.statusCode).toBe(401);

      // Rotated session continues working seamlessly
      const meRotated = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: rotatedCookie },
      });
      expect(meRotated.statusCode).toBe(200);
      expect(meRotated.json().user.email).toBe('admin@sec.test');
    } finally {
      await app.close();
    }
  }, 15_000);

  it('4 & 5. equalizes login timing on missing emails and caps auth body/password sizes', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'ValidPassword123!',
        },
      });
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      // Password > 128 chars rejected with 400 (not passed to bcrypt)
      const longPwdRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'admin@sec.test',
          password: 'A'.repeat(200),
        },
      });
      expect(longPwdRes.statusCode).toBe(400);

      // Oversized auth body (> 4 KiB) rejected with 413
      const hugeBodyRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          email: 'admin@sec.test',
          password: 'A'.repeat(10_000),
        }),
      });
      expect(hugeBodyRes.statusCode).toBe(413);

      // Sibling PUT /api/auth/password rejects >128 char currentPassword with 400
      const longCurrentPwd = await app.inject({
        method: 'PUT',
        url: '/api/auth/password',
        headers: { cookie },
        payload: {
          currentPassword: 'A'.repeat(200),
          newPassword: 'ValidNewPassword123!',
        },
      });
      expect(longCurrentPwd.statusCode).toBe(400);

      // Unknown email performs dummy bcrypt (no <2ms short-circuit)
      const t0 = performance.now();
      const missingRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'nonexistent@sec.test',
          password: 'WrongPassword123!',
        },
      });
      const missingMs = performance.now() - t0;

      const t1 = performance.now();
      const wrongPwdRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          email: 'admin@sec.test',
          password: 'WrongPassword123!',
        },
      });
      const wrongMs = performance.now() - t1;

      expect(missingRes.statusCode).toBe(401);
      expect(wrongPwdRes.statusCode).toBe(401);
      expect(missingMs).toBeGreaterThan(50);
      expect(Math.max(missingMs, wrongMs) / Math.min(missingMs, wrongMs)).toBeLessThan(3);
    } finally {
      await app.close();
    }
  }, 15_000);

  it('6. validates month query on GET /api/data/export/csv to block Content-Disposition parameter injection', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'AdminPassword123!',
        },
      });
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      const injected = await app.inject({
        method: 'GET',
        url: "/api/data/export/csv?month=2026-11%22%3B%20filename*%3DUTF-8''spoofed.html%3B%20x%3D%22",
        headers: { cookie },
      });
      expect(injected.statusCode).toBe(400);

      const duplicate = await app.inject({
        method: 'GET',
        url: '/api/data/export/csv?month=2026-11&month=2026-12',
        headers: { cookie },
      });
      expect(duplicate.statusCode).toBe(400);

      const validMonth = await app.inject({
        method: 'GET',
        url: '/api/data/export/csv?month=2026-11',
        headers: { cookie },
      });
      expect(validMonth.statusCode).toBe(200);
      expect(validMonth.headers['content-disposition']).toBe(
        'attachment; filename="aurum-transacoes-2026-11.csv"'
      );

      const validAll = await app.inject({
        method: 'GET',
        url: '/api/data/export/csv?month=all',
        headers: { cookie },
      });
      expect(validAll.statusCode).toBe(200);
      expect(validAll.headers['content-disposition']).toBe(
        'attachment; filename="aurum-transacoes-completo.csv"'
      );
    } finally {
      await app.close();
    }
  });

  it('7. keeps GET /api/dashboard and GET /api/transactions read-only and strictly validates recurring materialization months', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'AdminPassword123!',
        },
      });
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      const accRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie },
        payload: {
          name: 'Conta',
          type: 'checking',
          initialBalanceCents: 500000,
        },
      });
      const accId = accRes.json().account.id;

      await app.inject({
        method: 'POST',
        url: '/api/recurring',
        headers: { cookie },
        payload: {
          description: 'Internet Fibra',
          type: 'expense',
          amountCents: 15000,
          frequency: 'monthly',
          dayOfMonth: 10,
          startDate: '2026-01-01',
          accountId: accId,
          active: true,
        },
      });

      // Cross-site GET to dashboard or transactions MUST NOT insert rows for 2026-08
      const getDash = await app.inject({
        method: 'GET',
        url: '/api/dashboard?month=2026-08',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
      });
      expect(getDash.statusCode).toBe(200);

      const getTx = await app.inject({
        method: 'GET',
        url: '/api/transactions?month=2026-08',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
      });
      expect(getTx.statusCode).toBe(200);
      expect(getTx.json().transactions).toHaveLength(0);

      // Malformed months rejected with 400 across GET and POST
      for (const bad of ['2026-11-bypass1', '2026-xx', '2026-13']) {
        const rDash = await app.inject({
          method: 'GET',
          url: `/api/dashboard?month=${encodeURIComponent(bad)}`,
          headers: { cookie },
        });
        expect(rDash.statusCode).toBe(400);

        const rTx = await app.inject({
          method: 'GET',
          url: `/api/transactions?month=${encodeURIComponent(bad)}`,
          headers: { cookie },
        });
        expect(rTx.statusCode).toBe(400);

        const rMat = await app.inject({
          method: 'POST',
          url: '/api/recurring/materialize',
          headers: { cookie },
          payload: { month: bad },
        });
        expect(rMat.statusCode).toBe(400);
      }

      // Far-future month outside allowed window rejected with 400
      const futureMat = await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie },
        payload: { month: '2035-01' },
      });
      expect(futureMat.statusCode).toBe(400);

      // Cross-site POST /api/recurring/materialize rejected with 403
      const crossSiteMat = await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie, 'sec-fetch-site': 'cross-site' },
        payload: { month: '2026-08' },
      });
      expect(crossSiteMat.statusCode).toBe(403);

      // Legitimate same-origin POST /api/recurring/materialize succeeds
      const okMat = await app.inject({
        method: 'POST',
        url: '/api/recurring/materialize',
        headers: { cookie, 'sec-fetch-site': 'same-origin' },
        payload: { month: '2026-08' },
      });
      expect(okMat.statusCode).toBe(200);
      expect(okMat.json().createdCount).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('8. bounds CSV/OFX import preview and commit row counts cleanly with HTTP 400', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'AdminPassword123!',
        },
      });
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      const accRes = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie },
        payload: { name: 'Conta', type: 'checking', initialBalanceCents: 0 },
      });
      const accId = accRes.json().account.id;

      // > MAX_IMPORT_ROWS CSV preview rejected early with 400
      const header = 'Data;Descricao;Valor\n';
      const overLimitCsv =
        header +
        Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `2026-11-01;Item ${i};-10,00`).join(
          '\n'
        );
      expect(() => parseCsvMatrix(overLimitCsv, ';')).toThrow(/Limite máximo/);

      const previewCsvRes = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie },
        payload: { format: 'csv', content: overLimitCsv, targetAccountId: accId },
      });
      expect(previewCsvRes.statusCode).toBe(400);

      // > MAX_IMPORT_ROWS OFX preview rejected early with 400
      const overLimitOfx = Array.from(
        { length: MAX_IMPORT_ROWS + 1 },
        (_, i) =>
          `<STMTTRN><DTPOSTED>20261101</DTPOSTED><TRNAMT>-1.00</TRNAMT><FITID>${i}</FITID><MEMO>x</MEMO></STMTTRN>`
      ).join('');
      expect(() => parseOfxTransactions(overLimitOfx, accId)).toThrow(/Limite máximo/);

      const previewOfxRes = await app.inject({
        method: 'POST',
        url: '/api/data/import/preview',
        headers: { cookie },
        payload: { format: 'ofx', content: overLimitOfx, targetAccountId: accId },
      });
      expect(previewOfxRes.statusCode).toBe(400);

      // > MAX_IMPORT_ROWS commit rejected with 400
      const overLimitRows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => ({
        date: '2026-11-01',
        description: `Row ${i}`,
        amountCents: 100,
        type: 'expense' as const,
        importHash: `hash-${String(i).padStart(8, '0')}`,
        selected: true,
      }));
      const commitRes = await app.inject({
        method: 'POST',
        url: '/api/data/import/commit',
        headers: { cookie },
        payload: {
          filename: 'extrato.csv',
          format: 'csv',
          targetAccountId: accId,
          rows: overLimitRows,
        },
      });
      expect(commitRes.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('9. aggregates dashboard card invoices in O(N) and bounds dueSoon without altering FreeNow cent math', () => {
    const cardId = 'card-1';
    const txs = Array.from({ length: 500 }, (_, i) => {
      const year = 1980 + Math.floor(i / 12);
      const month = String((i % 12) + 1).padStart(2, '0');
      const bm = `${year}-${month}`;
      return {
        id: `tx-${i}`,
        type: 'expense' as const,
        description: `Compra ${i}`,
        amountCents: 1000,
        date: `${bm}-05`,
        competenceMonth: bm,
        billingMonth: bm,
        status: 'paid' as const,
        accountId: null,
        creditCardId: cardId,
        categoryId: null,
      };
    });

    const t0 = performance.now();
    const freeNow = computeFreeNowSummary({
      accounts: [
        {
          id: 'acc-1',
          type: 'checking',
          currentBalanceCents: 1_000_000,
          includeInTotal: true,
          includeInFreeBalance: true,
          archived: false,
        },
      ],
      cards: [{ id: cardId, closingDay: 20, dueDay: 28, archived: false }],
      transactions: txs,
      referenceDateISO: '2026-11-15',
    });
    const dueSoon = buildDueSoonItems({
      cards: [
        {
          id: cardId,
          name: 'Visa',
          color: '#DDB15B',
          closingDay: 20,
          dueDay: 28,
          defaultPaymentAccountId: null,
          archived: false,
        },
      ],
      transactions: txs,
      accountNames: new Map(),
      categoryMap: new Map(),
      referenceDateISO: '2026-11-15',
    });
    const elapsedMs = performance.now() - t0;

    expect(freeNow.closedInvoicesOpenCents).toBe(500 * 1000);
    expect(freeNow.freeNowCents).toBe(1_000_000 - 500 * 1000);
    expect(dueSoon.length).toBeLessThanOrEqual(100);
    expect(elapsedMs).toBeLessThan(200);
  });

  it('10. rejects prototype property names in icon schemas and guards DynamicIcon lookup with Object.hasOwn', async () => {
    const { app } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@sec.test',
          password: 'AdminPassword123!',
        },
      });
      const cookie = extractCookie(setupRes.headers['set-cookie']);

      for (const badIcon of ['constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
        const accRes = await app.inject({
          method: 'POST',
          url: '/api/accounts',
          headers: { cookie },
          payload: {
            name: 'Conta',
            type: 'checking',
            initialBalanceCents: 0,
            icon: badIcon,
          },
        });
        expect(accRes.statusCode).toBe(400);

        const catRes = await app.inject({
          method: 'POST',
          url: '/api/categories',
          headers: { cookie },
          payload: { name: 'Cat', type: 'expense', icon: badIcon },
        });
        expect(catRes.statusCode).toBe(400);

        const goalRes = await app.inject({
          method: 'POST',
          url: '/api/goals',
          headers: { cookie },
          payload: { name: 'Meta', targetAmountCents: 10000, icon: badIcon },
        });
        expect(goalRes.statusCode).toBe(400);

        // Even if pre-existing DB data had a prototype key, DynamicIcon falls back safely to SVG
        const markup = renderToStaticMarkup(
          React.createElement(DynamicIcon, { name: badIcon })
        );
        expect(markup).toContain('<svg');
      }

      // Legitimate icon continues working
      const okAcc = await app.inject({
        method: 'POST',
        url: '/api/accounts',
        headers: { cookie },
        payload: {
          name: 'Conta OK',
          type: 'checking',
          initialBalanceCents: 1000,
          icon: 'wallet',
        },
      });
      expect(okAcc.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('11. WalletPage validates cardId as UUID, encodes API path segments, and prevents oscillation', () => {
    const walletSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/pages/WalletPage.tsx'),
      'utf8'
    );
    expect(walletSrc).toContain(
      '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i'
    );
    expect(walletSrc).toContain(
      'encodeURIComponent(selectedCardId)'
    );
    expect(walletSrc).toContain('cards.some((c) => c.id === selectedCardId)');
    expect(walletSrc).toContain("nextParams.delete('cardId')");
    expect(walletSrc).not.toContain('`/api/cards/${selectedCardId}/invoice');
  });
});

describe('post-audit hardening (TRUST_PROXY, Docker bind, and ALLOWED_ICON_NAMES)', () => {
  async function createProxyTestApp(trustProxy?: TrustProxyConfig) {
    return buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        databasePath: ':memory:',
        appSecret: 'test-security-audit-secret-32-chars-minimum-1234',
        cookieSecure: 'auto',
        trustProxy,
        sessionTtlDays: 7,
        nodeEnv: 'test',
      },
      { serveStatic: false, logger: false }
    );
  }

  it('parses TRUST_PROXY values safely with false as default and fails closed on bare hop counts', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('   ')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('no')).toBe(false);
    expect(parseTrustProxy('off')).toBe(false);
    expect(parseTrustProxy('1')).toBe(false);
    expect(parseTrustProxy('2')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('127.0.0.1')).toBe('127.0.0.1');
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('127.0.0.1, 172.16.0.0/12')).toEqual([
      '127.0.0.1',
      '172.16.0.0/12',
    ]);
  });

  it('ignores spoofed X-Forwarded-For and X-Forwarded-Proto when TRUST_PROXY is false (default)', async () => {
    const { app, dbCtx } = await createProxyTestApp(undefined);
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '203.0.113.77',
        },
        payload: {
          name: 'Admin',
          email: 'admin@proxy.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);

      const rawCookie = String(setupRes.headers['set-cookie'] ?? '');
      expect(rawCookie).toContain('aurum_session=');
      expect(rawCookie).not.toMatch(/;\s*Secure\b/i);

      const savedSessions = dbCtx.db.select().from(sessions).all();
      expect(savedSessions).toHaveLength(1);
      expect(savedSessions[0].ipAddress).toBe('127.0.0.1');
    } finally {
      await app.close();
    }
  });

  it('honors trusted proxy IP/preset and derives Secure cookie from rightmost X-Forwarded-Proto', async () => {
    const { app, dbCtx } = await createProxyTestApp('127.0.0.1');
    try {
      // Spoofed leftmost "http", actual proxy-appended rightmost "https"
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: {
          'x-forwarded-proto': 'http, https',
          'x-forwarded-for': '198.51.100.10, 203.0.113.77',
        },
        payload: {
          name: 'Admin',
          email: 'admin@proxy.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      expect(String(setupRes.headers['set-cookie'] ?? '')).toMatch(/;\s*Secure\b/i);

      // Spoofed leftmost "https", actual proxy-appended rightmost "http" -> MUST NOT set Secure
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: {
          'x-forwarded-proto': 'https, http',
          'x-forwarded-for': '198.51.100.10, 203.0.113.88',
        },
        payload: {
          email: 'admin@proxy.test',
          password: 'AdminPassword123!',
        },
      });
      expect(loginRes.statusCode).toBe(200);
      expect(String(loginRes.headers['set-cookie'] ?? '')).not.toMatch(/;\s*Secure\b/i);

      const savedIps = dbCtx.db
        .select()
        .from(sessions)
        .all()
        .map((s) => s.ipAddress);
      expect(savedIps).toEqual(['203.0.113.77', '203.0.113.88']);
    } finally {
      await app.close();
    }
  });

  it('ignores X-Forwarded-* headers when peer IP does not match configured TRUST_PROXY', async () => {
    const { app, dbCtx } = await createProxyTestApp('10.0.0.1');
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '203.0.113.77',
        },
        payload: {
          name: 'Admin',
          email: 'admin@proxy.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);
      expect(String(setupRes.headers['set-cookie'] ?? '')).not.toMatch(/;\s*Secure\b/i);

      const savedSessions = dbCtx.db.select().from(sessions).all();
      expect(savedSessions).toHaveLength(1);
      expect(savedSessions[0].ipAddress).toBe('127.0.0.1');
    } finally {
      await app.close();
    }
  });

  it('binds Docker Compose port to loopback by default and exposes TRUST_PROXY env with false default', () => {
    const composeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'docker-compose.yml'),
      'utf8'
    );
    expect(composeSrc).toContain('${BIND_HOST:-127.0.0.1}:${PORT:-3000}:3000');
    expect(composeSrc).toContain('TRUST_PROXY: ${TRUST_PROXY:-false}');
  });

  it('keeps ALLOWED_ICON_NAMES fully compatible with seeded categories, DB defaults, and UI icon list', async () => {
    const { app, dbCtx } = await createTestApp();
    try {
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: {
          name: 'Admin',
          email: 'admin@icons.test',
          password: 'AdminPassword123!',
        },
      });
      expect(setupRes.statusCode).toBe(201);

      const seededCategories = dbCtx.db.select().from(categories).all();
      expect(seededCategories.length).toBeGreaterThan(0);

      for (const cat of seededCategories) {
        expect(iconNameSchema.safeParse(cat.icon).success).toBe(true);
      }

      // DB column defaults in schema/migrations
      for (const defaultIcon of ['wallet', 'target']) {
        expect(iconNameSchema.safeParse(defaultIcon).success).toBe(true);
      }

      // Frontend AVAILABLE_ICONS matches ALLOWED_ICON_NAMES 1:1
      expect([...AVAILABLE_ICONS].sort()).toEqual([...ALLOWED_ICON_NAMES].sort());
    } finally {
      await app.close();
    }
  });
});
