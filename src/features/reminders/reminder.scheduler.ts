import type { ReminderRepository } from './reminder.repository.ts';
import type { Reminder } from './reminder.types.ts';

export class ReminderScheduler {
  private running = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private current: Promise<void> | undefined;
  private readonly repo: ReminderRepository;
  private readonly send: (reminder: Reminder) => Promise<void>;
  private readonly now: () => Date;
  private readonly onError: () => void;
  constructor(repo: ReminderRepository, send: (reminder: Reminder) => Promise<void>, now: () => Date = () => new Date(), onError: () => void = () => {}) { this.repo = repo; this.send = send; this.now = now; this.onError = onError; }
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const item of this.repo.due(this.now())) {
        const current = this.repo.get(item.supplierId);
        if (!current?.enabled || current.revision !== item.revision) continue;
        try { await this.send(item); this.repo.advance(item, this.now()); } catch { this.onError(); /* Retry on a later tick. */ }
      }
    } finally { this.running = false; }
  }
  private run(): void { if (this.current) return; this.current = this.tick().catch(() => this.onError()).finally(() => { this.current = undefined; }); }
  start(): void { if (this.timer) return; this.run(); this.timer = setInterval(() => this.run(), 60000); }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  async drain(): Promise<void> { await this.current; }
}
