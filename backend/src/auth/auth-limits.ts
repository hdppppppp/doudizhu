import { HttpException, HttpStatus } from '@nestjs/common';

// Keep one minute of counters per server. Bound both pending scrypt jobs and
// the map itself so a large burst cannot turn into unbounded work or memory.
export class AuthLimits {
  private readonly windows = new Map<string, { count: number; until: number }>();
  private pending = 0;

  async run<T>(ip: string, username: string, work: () => Promise<T>): Promise<T> {
    const now = Date.now();
    for (const [key, entry] of this.windows) {
      if (entry.until > now) break;
      this.windows.delete(key);
    }
    this.count(ip, 60, now);
    if (this.pending >= 8) this.reject();
    const key = `${ip}/${username.toLowerCase()}`;
    this.count(key, 6, now);
    this.pending++;
    try {
      const result = await work();
      this.windows.delete(key);
      return result;
    } finally {
      this.pending--;
    }
  }

  private count(key: string, limit: number, now: number): void {
    let entry = this.windows.get(key);
    if (!entry) {
      if (this.windows.size >= 10_000) this.reject();
      entry = { count: 0, until: now + 60_000 };
      this.windows.set(key, entry);
    }
    if (++entry.count > limit) this.reject();
  }

  private reject(): never {
    throw new HttpException({ error: 'TOO_MANY_REQUESTS' }, HttpStatus.TOO_MANY_REQUESTS);
  }
}
