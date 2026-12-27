/**
 * Writes that couldn't reach the server, kept until they can. Gyms are often
 * basements: a set logged with no signal must never be lost.
 *
 * Only idempotent writes go in (a set's PUT/DELETE, completing a workout, a habit's tick), so
 * a newer write to the same method and path replaces the older one and
 * re-sending is harmless. Kept per person: a different account signing in on
 * this phone drops them. No phone APIs here, so it can be tested on its own.
 */
export type Write = { method: string; path: string; body?: unknown };
type Stored = { userId: string | null; writes: Write[] };
export type Sender = (w: Write) => Promise<void>;
export type Store = { read: () => string | null; write: (text: string) => void };

/** What a failed send means: try later, or the server will never take it. */
export const willNeverWork = (status: number | null) => status !== null && status >= 400 && status < 500 && ![401, 408, 429].includes(status);

export class OutboxCore {
  private userId: string | null = null;
  private list: Write[] = [];
  private running: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  /** Set when the server refused a queued write, so it was dropped. */
  lastError: string | null = null;

  constructor(private store: Store, private send: Sender) {
    try {
      const saved = JSON.parse(store.read() ?? 'null') as Stored | null;
      if (saved && Array.isArray(saved.writes)) { this.userId = saved.userId; this.list = saved.writes; }
    } catch { /* unreadable: start empty */ }
  }

  get writes(): readonly Write[] { return this.list; }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  count = () => this.list.length;

  enqueue(w: Write) {
    // A replaced write moves to the end, so PUT, DELETE, PUT on one set ends logged.
    this.list = [...this.list.filter(x => !(x.method === w.method && x.path === w.path)), w];
    this.save();
  }

  /** A person is signed in. Writes left by someone else on this phone go. */
  adopt(userId: string) {
    if (this.userId === userId) return;
    if (this.userId !== null) this.list = [];
    this.userId = userId;
    this.save();
  }

  clearError() { this.lastError = null; this.changed(); }

  /** Send everything, oldest first. Stops at the first network or server failure and keeps the rest. */
  flush(): Promise<void> {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run() {
    while (this.list.length) {
      const next = this.list[0];
      try {
        await this.send(next);
      } catch (e) {
        const status = (e as { status?: number }).status ?? null;
        if (!willNeverWork(status)) return;
        this.lastError = `A change made offline couldn't be saved: ${(e as Error).message}`;
      }
      // Only this write: a newer one to the same place may have been queued meanwhile.
      this.list = this.list.filter(x => x !== next);
      this.save();
    }
  }

  private save() { this.store.write(JSON.stringify({ userId: this.userId, writes: this.list } satisfies Stored)); this.changed(); }
  private changed() { this.listeners.forEach(fn => fn()); }
}
