import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { count, eq, lt } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  budgets,
  categories,
  creditCards,
  goals,
  importBatches,
  mcpOauthCodes,
  mcpOauthTokens,
  mcpTokens,
  obligations,
  recurringRules,
  sessions,
  transactions,
  users,
} from '../db/schema.js';
import { isNull, and } from 'drizzle-orm';
import { seedDefaultCategories } from '../db/seed.js';
import type { AuthUser, UserRole } from '@shared/types.js';

const BCRYPT_ROUNDS = 12;
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('aurum-dummy-timing-guard', BCRYPT_ROUNDS);

export function hashSessionToken(rawToken: string, appSecret: string): string {
  return crypto
    .createHmac('sha256', appSecret)
    .update(rawToken)
    .digest('hex');
}

export function needsInitialSetup(db: AppDatabase): boolean {
  const row = db.select({ total: count() }).from(users).get();
  return !row || row.total === 0;
}

export async function createInitialAdmin(
  db: AppDatabase,
  input: { name: string; email: string; password: string }
): Promise<AuthUser> {
  if (!needsInitialSetup(db)) {
    throw new Error('O setup inicial já foi concluído.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const email = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  db.transaction(
    (tx) => {
      const row = tx.select({ total: count() }).from(users).get();
      if (row && row.total > 0) {
        throw new Error('O setup inicial já foi concluído.');
      }

      tx.insert(users)
        .values({
          id,
          name: input.name.trim(),
          email,
          passwordHash,
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      seedDefaultCategories(tx as unknown as AppDatabase, id);
    },
    { behavior: 'immediate' }
  );

  return {
    id,
    name: input.name.trim(),
    email,
    role: 'admin',
    createdAt: now,
  };
}

export async function verifyCredentials(
  db: AppDatabase,
  email: string,
  password: string
): Promise<AuthUser | null> {
  const normalized = email.trim().toLowerCase();
  const user = db.select().from(users).where(eq(users.email, normalized)).get();
  const hashToCheck = user ? user.passwordHash : DUMMY_BCRYPT_HASH;
  const ok = await bcrypt.compare(password, hashToCheck);
  if (!user || !ok) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export function createSession(
  db: AppDatabase,
  params: {
    userId: string;
    appSecret: string;
    ttlDays: number;
    userAgent?: string;
    ipAddress?: string;
  }
): { rawToken: string; expiresAt: Date } {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + params.ttlDays * 24 * 60 * 60 * 1000);
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken, params.appSecret);

  // Limpa sessões expiradas periodicamente
  db.delete(sessions).where(lt(sessions.expiresAt, now.toISOString())).run();

  db.insert(sessions)
    .values({
      id: crypto.randomUUID(),
      userId: params.userId,
      tokenHash,
      userAgent: params.userAgent?.slice(0, 250) ?? null,
      ipAddress: params.ipAddress?.slice(0, 80) ?? null,
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
    })
    .run();

  return { rawToken, expiresAt };
}

export function getUserBySessionToken(
  db: AppDatabase,
  rawToken: string,
  appSecret: string
): AuthUser | null {
  const tokenHash = hashSessionToken(rawToken, appSecret);
  const sessionRow = db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .get();

  if (!sessionRow) return null;

  if (sessionRow.expiresAt < new Date().toISOString()) {
    db.delete(sessions).where(eq(sessions.id, sessionRow.id)).run();
    return null;
  }

  const user = db
    .select()
    .from(users)
    .where(eq(users.id, sessionRow.userId))
    .get();

  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export function revokeSession(
  db: AppDatabase,
  rawToken: string,
  appSecret: string
): void {
  const tokenHash = hashSessionToken(rawToken, appSecret);
  db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
}

export function listUsers(db: AppDatabase): AuthUser[] {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .all();
}

export async function createFamilyUser(
  db: AppDatabase,
  input: { name: string; email: string; password: string; role: UserRole }
): Promise<AuthUser> {
  const normalized = input.email.trim().toLowerCase();
  const existing = db.select().from(users).where(eq(users.email, normalized)).get();
  if (existing) {
    throw new Error('Já existe um usuário com este e-mail.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  db.insert(users)
    .values({
      id,
      name: input.name.trim(),
      email: normalized,
      passwordHash,
      role: input.role,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return {
    id,
    name: input.name.trim(),
    email: normalized,
    role: input.role,
    createdAt: now,
  };
}

export async function changeUserPassword(
  db: AppDatabase,
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) {
    throw new Error('Usuário não encontrado.');
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw new Error('Senha atual incorreta.');
  }

  const nextHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  const nowIso = new Date().toISOString();
  db.transaction((tx) => {
    tx.update(users)
      .set({ passwordHash: nextHash, updatedAt: nowIso })
      .where(eq(users.id, userId))
      .run();
    tx.delete(sessions).where(eq(sessions.userId, userId)).run();
    tx.update(mcpTokens)
      .set({ revokedAt: nowIso })
      .where(and(eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
      .run();
    tx.update(mcpOauthTokens)
      .set({ revokedAt: nowIso })
      .where(and(eq(mcpOauthTokens.userId, userId), isNull(mcpOauthTokens.revokedAt)))
      .run();
    tx.delete(mcpOauthCodes).where(eq(mcpOauthCodes.userId, userId)).run();
  });
}

export function deleteFamilyUser(
  db: AppDatabase,
  targetUserId: string,
  actorUserId: string
): void {
  if (targetUserId === actorUserId) {
    throw new Error('Você não pode excluir a própria conta logada.');
  }

  db.transaction((tx) => {
    const target = tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, targetUserId))
      .get();
    if (!target) {
      throw new Error('Usuário não encontrado.');
    }

    const actor = tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, actorUserId))
      .get();
    if (!actor) {
      throw new Error('Administrador executor não encontrado.');
    }

    // O livro financeiro é compartilhado pela família: preserva todos os registros
    // financeiros criados pelo usuário removido reatribuindo a propriedade ao admin.
    const householdTables = [
      accounts,
      creditCards,
      categories,
      recurringRules,
      importBatches,
      transactions,
      budgets,
      goals,
      obligations,
    ] as const;

    for (const table of householdTables) {
      tx.update(table)
        .set({ userId: actorUserId })
        .where(eq(table.userId, targetUserId))
        .run();
    }

    tx.delete(sessions).where(eq(sessions.userId, targetUserId)).run();
    tx.delete(users).where(eq(users.id, targetUserId)).run();
  });
}
