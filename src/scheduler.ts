// Places booked callbacks when they fall due. A daily cap protects the account's credit.

import type { Callback, Store } from './store.js';

export interface SchedulerOptions {
  perDay: number;
  now: () => number;
  log: (event: string, data?: Record<string, unknown>) => void;
}

const DAY = 86_400_000;

export class CallbackScheduler {
  private running = false;

  constructor(
    private readonly store: Store,
    /** Places the call and returns its Call SID; null when Twilio is not configured. */
    private readonly placeCall: ((cb: Callback) => Promise<string>) | null,
    private readonly o: SchedulerOptions,
  ) {}

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const now = this.o.now();
      for (const cb of this.store.dueCallbacks(now)) {
        if (!this.placeCall) {
          this.store.markCallback(cb.id, 'failed');
          this.o.log('callback-skipped', { id: cb.id, reason: 'twilio not configured' });
          continue;
        }
        if (now - cb.dueAt > 30 * 60_000) {
          this.store.markCallback(cb.id, 'failed');
          this.o.log('callback-missed', { id: cb.id });
          continue;
        }
        if (this.store.callbacksPlacedSince(now - DAY) >= this.o.perDay) {
          this.o.log('callback-cap-reached', { perDay: this.o.perDay });
          break;
        }
        try {
          const sid = await this.placeCall(cb);
          this.store.markCallback(cb.id, 'calling', { callSid: sid, placedAt: now });
          this.o.log('callback-placed', { id: cb.id, callSid: sid });
        } catch (e) {
          const retry = cb.attempts < 1;
          this.store.markCallback(cb.id, retry ? 'pending' : 'failed', { placedAt: now, ...(retry ? { dueAt: now + 5 * 60_000 } : {}) });
          this.o.log('callback-error', { id: cb.id, retry, error: String(e) });
        }
      }
    } finally {
      this.running = false;
    }
  }
}
