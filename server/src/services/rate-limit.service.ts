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
  private readonly ipInFlight = new Map<string, number>();
  private readonly ipEmailInFlight = new Map<string, number>();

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
    cutoff: number,
    maxForBucket: number
  ): void {
    const active = this.pruneBucket(buckets, key, cutoff);
    if (!buckets.has(key) && buckets.size >= this.maxTrackedKeys) {
      for (const existingKey of buckets.keys()) {
        this.pruneBucket(buckets, existingKey, cutoff);
      }
      if (buckets.size >= this.maxTrackedKeys) {
        let evictKey: string | undefined;
        for (const [k, list] of buckets.entries()) {
          if (list.length < maxForBucket) {
            evictKey = k;
            break;
          }
        }
        const fallbackKey = evictKey ?? buckets.keys().next().value;
        if (fallbackKey !== undefined) {
          buckets.delete(fallbackKey);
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
    const ipPending = this.ipInFlight.get(ipKey) ?? 0;
    const ipEmailPending = this.ipEmailInFlight.get(ipEmailKey) ?? 0;

    const retryCandidates: number[] = [];
    if (ipAttempts.length + ipPending >= this.maxAttemptsPerIp) {
      retryCandidates.push(
        ipAttempts.length > 0
          ? ipAttempts[0] + this.windowMs - current
          : 1000
      );
    }
    if (ipEmailAttempts.length + ipEmailPending >= this.maxAttemptsPerIpEmail) {
      retryCandidates.push(
        ipEmailAttempts.length > 0
          ? ipEmailAttempts[0] + this.windowMs - current
          : 1000
      );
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

  reserve(
    ip: string,
    email: string
  ):
    | { allowed: true; release: () => void }
    | { allowed: false; retryAfterSeconds: number } {
    const decision = this.check(ip, email);
    if (!decision.allowed) return decision;

    const ipKey = this.normalizeIp(ip);
    const ipEmailKey = this.buildIpEmailKey(ip, email);
    this.ipInFlight.set(ipKey, (this.ipInFlight.get(ipKey) ?? 0) + 1);
    this.ipEmailInFlight.set(
      ipEmailKey,
      (this.ipEmailInFlight.get(ipEmailKey) ?? 0) + 1
    );

    let released = false;
    return {
      allowed: true,
      release: () => {
        if (released) return;
        released = true;
        const nextIp = (this.ipInFlight.get(ipKey) ?? 1) - 1;
        if (nextIp <= 0) this.ipInFlight.delete(ipKey);
        else this.ipInFlight.set(ipKey, nextIp);

        const nextIpEmail = (this.ipEmailInFlight.get(ipEmailKey) ?? 1) - 1;
        if (nextIpEmail <= 0) this.ipEmailInFlight.delete(ipEmailKey);
        else this.ipEmailInFlight.set(ipEmailKey, nextIpEmail);
      },
    };
  }

  recordFailure(ip: string, email: string): void {
    const current = this.now();
    const cutoff = current - this.windowMs;
    this.pushAttempt(
      this.ipBuckets,
      this.normalizeIp(ip),
      current,
      cutoff,
      this.maxAttemptsPerIp
    );
    this.pushAttempt(
      this.ipEmailBuckets,
      this.buildIpEmailKey(ip, email),
      current,
      cutoff,
      this.maxAttemptsPerIpEmail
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
