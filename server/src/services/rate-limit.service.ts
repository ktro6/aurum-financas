export interface LoginRateLimitOptions {
  windowMs?: number;
  maxAttemptsPerIpEmail?: number;
  maxAttemptsPerIp?: number;
  maxTrackedKeys?: number;
  now?: () => number;
}

export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_IP_EMAIL = 5;
const DEFAULT_MAX_IP = 20;
const DEFAULT_MAX_KEYS = 10_000;

export class LoginRateLimiter {
  private readonly windowMs: number;
  private readonly maxAttemptsPerIpEmail: number;
  private readonly maxAttemptsPerIp: number;
  private readonly maxTrackedKeys: number;
  private readonly now: () => number;
  private readonly ipBuckets = new Map<string, number[]>();
  private readonly ipEmailBuckets = new Map<string, number[]>();

  constructor(options: LoginRateLimitOptions = {}) {
    this.windowMs = Math.max(1000, options.windowMs ?? DEFAULT_WINDOW_MS);
    this.maxAttemptsPerIpEmail = Math.max(
      1,
      options.maxAttemptsPerIpEmail ?? DEFAULT_MAX_IP_EMAIL
    );
    this.maxAttemptsPerIp = Math.max(
      1,
      options.maxAttemptsPerIp ?? DEFAULT_MAX_IP
    );
    this.maxTrackedKeys = Math.max(
      100,
      options.maxTrackedKeys ?? DEFAULT_MAX_KEYS
    );
    this.now = options.now ?? (() => Date.now());
  }

  private normalizeIp(ip: string): string {
    return (ip || 'unknown').trim() || 'unknown';
  }

  private buildIpEmailKey(ip: string, email: string): string {
    const normalizedEmail = (email || '').trim().toLowerCase();
    return `${this.normalizeIp(ip)}\0${normalizedEmail}`;
  }

  private pruneBucket(
    buckets: Map<string, number[]>,
    key: string,
    cutoff: number
  ): number[] {
    const existing = buckets.get(key);
    if (!existing || existing.length === 0) return [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      buckets.delete(key);
      return [];
    }
    if (active.length !== existing.length) {
      buckets.set(key, active);
    }
    return active;
  }

  private pushAttempt(
    buckets: Map<string, number[]>,
    key: string,
    timestamp: number,
    cutoff: number
  ): void {
    const active = this.pruneBucket(buckets, key, cutoff);
    if (!buckets.has(key) && buckets.size >= this.maxTrackedKeys) {
      for (const existingKey of buckets.keys()) {
        this.pruneBucket(buckets, existingKey, cutoff);
      }
      if (buckets.size >= this.maxTrackedKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
    }
    active.push(timestamp);
    buckets.set(key, active);
  }

  check(ip: string, email: string): RateLimitDecision {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const ipKey = this.normalizeIp(ip);
    const ipEmailKey = this.buildIpEmailKey(ip, email);

    const ipAttempts = this.pruneBucket(this.ipBuckets, ipKey, cutoff);
    const ipEmailAttempts = this.pruneBucket(
      this.ipEmailBuckets,
      ipEmailKey,
      cutoff
    );

    const retryCandidates: number[] = [];
    if (ipAttempts.length >= this.maxAttemptsPerIp) {
      retryCandidates.push(ipAttempts[0] + this.windowMs - current);
    }
    if (ipEmailAttempts.length >= this.maxAttemptsPerIpEmail) {
      retryCandidates.push(ipEmailAttempts[0] + this.windowMs - current);
    }

    if (retryCandidates.length > 0) {
      const waitMs = Math.max(...retryCandidates);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
      };
    }

    return { allowed: true };
  }

  recordFailure(ip: string, email: string): void {
    const current = this.now();
    const cutoff = current - this.windowMs;
    this.pushAttempt(this.ipBuckets, this.normalizeIp(ip), current, cutoff);
    this.pushAttempt(
      this.ipEmailBuckets,
      this.buildIpEmailKey(ip, email),
      current,
      cutoff
    );
  }

  reset(ip: string, email: string): void {
    this.ipEmailBuckets.delete(this.buildIpEmailKey(ip, email));
  }
}

export function createLoginRateLimiter(
  options?: LoginRateLimitOptions
): LoginRateLimiter {
  return new LoginRateLimiter(options);
}
