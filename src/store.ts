import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isLang, type LangCode } from './languages.js';

export interface CallerProfile {
  /** HMAC of the phone number, never the number itself. */
  id: string;
  language: LangCode;
  district: string | null;
  crops: string[];
  updatedAt: number;
}

export interface PriceRow {
  date: string; // YYYY-MM-DD
  district: string; // district key
  market: string;
  commodity: string; // commodity key
  variety: string;
  min: number;
  max: number;
  modal: number;
}

export type CallbackStatus = 'pending' | 'calling' | 'done' | 'failed' | 'cancelled';

export interface Callback {
  id: number;
  phone: string;
  callerId: string;
  dueAt: number;
  language: LangCode;
  commodity: string;
  district: string;
  status: CallbackStatus;
  attempts: number;
  callSid: string | null;
  createdAt: number;
}

export interface CallLog {
  callSid: string;
  direction: string;
  startedAt: number;
  endedAt: number;
  language: string;
  turns: number;
  toolCalls: number;
  firstTokenMs: number[];
  outcome: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS callers (
  id TEXT PRIMARY KEY, language TEXT NOT NULL, district TEXT, crops TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS prices (
  date TEXT NOT NULL, district TEXT NOT NULL, market TEXT NOT NULL, commodity TEXT NOT NULL, variety TEXT NOT NULL,
  min REAL NOT NULL, max REAL NOT NULL, modal REAL NOT NULL,
  PRIMARY KEY (date, market, commodity, variety));
CREATE INDEX IF NOT EXISTS prices_by_commodity ON prices (commodity, date);
CREATE TABLE IF NOT EXISTS callbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, caller_id TEXT NOT NULL, due_at INTEGER NOT NULL,
  language TEXT NOT NULL, commodity TEXT NOT NULL, district TEXT NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, call_sid TEXT, created_at INTEGER NOT NULL, placed_at INTEGER);
CREATE INDEX IF NOT EXISTS callbacks_due ON callbacks (status, due_at);
CREATE TABLE IF NOT EXISTS calls (
  call_sid TEXT PRIMARY KEY, direction TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL,
  language TEXT NOT NULL, turns INTEGER NOT NULL, tool_calls INTEGER NOT NULL, first_token_ms TEXT NOT NULL,
  outcome TEXT NOT NULL);
`;

type Row = Record<string, unknown>;
const DAY = 86_400_000;

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  getCaller(id: string): CallerProfile | null {
    const r = this.db.prepare('SELECT * FROM callers WHERE id = ?').get(id) as Row | undefined;
    if (!r) return null;
    const language = isLang(r.language) ? r.language : 'hi-IN';
    return {
      id,
      language,
      district: (r.district as string | null) ?? null,
      crops: JSON.parse(String(r.crops)) as string[],
      updatedAt: Number(r.updated_at),
    };
  }

  saveCaller(p: CallerProfile): void {
    this.db
      .prepare(
        `INSERT INTO callers (id, language, district, crops, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET language = excluded.language, district = excluded.district,
         crops = excluded.crops, updated_at = excluded.updated_at`,
      )
      .run(p.id, p.language, p.district, JSON.stringify(p.crops), p.updatedAt);
  }

  /** Forgets a caller: their profile and any callbacks not yet placed. */
  forgetCaller(id: string): void {
    this.db.prepare('DELETE FROM callers WHERE id = ?').run(id);
    this.db.prepare(`UPDATE callbacks SET status = 'cancelled', phone = '' WHERE caller_id = ? AND status = 'pending'`).run(id);
  }

  addPrices(rows: PriceRow[]): number {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO prices (date, district, market, commodity, variety, min, max, modal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.exec('BEGIN');
    try {
      for (const r of rows) stmt.run(r.date, r.district, r.market, r.commodity, r.variety, r.min, r.max, r.modal);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return rows.length;
  }

  pricesFor(commodity: string, sinceDate: string): PriceRow[] {
    return (this.db
      .prepare('SELECT * FROM prices WHERE commodity = ? AND date >= ? ORDER BY date')
      .all(commodity, sinceDate) as Row[]).map((r) => ({
      date: String(r.date),
      district: String(r.district),
      market: String(r.market),
      commodity: String(r.commodity),
      variety: String(r.variety),
      min: Number(r.min),
      max: Number(r.max),
      modal: Number(r.modal),
    }));
  }

  priceSummary(): { latestDate: string | null; rows: number } {
    const r = this.db.prepare('SELECT MAX(date) AS d, COUNT(*) AS n FROM prices').get() as Row;
    return { latestDate: (r.d as string | null) ?? null, rows: Number(r.n) };
  }

  addCallback(c: Omit<Callback, 'id' | 'status' | 'attempts' | 'callSid'>): number {
    const res = this.db
      .prepare(
        `INSERT INTO callbacks (phone, caller_id, due_at, language, commodity, district, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(c.phone, c.callerId, c.dueAt, c.language, c.commodity, c.district, c.createdAt);
    return Number(res.lastInsertRowid);
  }

  getCallback(id: number): Callback | null {
    const r = this.db.prepare('SELECT * FROM callbacks WHERE id = ?').get(id) as Row | undefined;
    return r ? toCallback(r) : null;
  }

  pendingCallbacksFor(callerId: string): Callback[] {
    return (this.db
      .prepare(`SELECT * FROM callbacks WHERE caller_id = ? AND status = 'pending' ORDER BY due_at`)
      .all(callerId) as Row[]).map(toCallback);
  }

  dueCallbacks(now: number): Callback[] {
    return (this.db
      .prepare(`SELECT * FROM callbacks WHERE status = 'pending' AND due_at <= ? ORDER BY due_at LIMIT 10`)
      .all(now) as Row[]).map(toCallback);
  }

  callbacksPlacedSince(since: number): number {
    // Only calls Twilio accepted count; a rejected attempt placed no call.
    const r = this.db.prepare(`SELECT COUNT(*) AS n FROM callbacks WHERE placed_at >= ? AND status IN ('calling', 'done')`).get(since) as Row;
    return Number(r.n);
  }

  markCallback(id: number, status: CallbackStatus, patch: { callSid?: string; placedAt?: number; dueAt?: number } = {}): void {
    this.db
      .prepare(
        `UPDATE callbacks SET status = ?, call_sid = COALESCE(?, call_sid), placed_at = COALESCE(?, placed_at),
         due_at = COALESCE(?, due_at), attempts = attempts + (CASE WHEN ? IS NULL THEN 0 ELSE 1 END) WHERE id = ?`,
      )
      .run(status, patch.callSid ?? null, patch.placedAt ?? null, patch.dueAt ?? null, patch.placedAt ?? null, id);
  }

  logCall(c: CallLog): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO calls (call_sid, direction, started_at, ended_at, language, turns, tool_calls, first_token_ms, outcome)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(c.callSid, c.direction, c.startedAt, c.endedAt, c.language, c.turns, c.toolCalls, JSON.stringify(c.firstTokenMs), c.outcome);
  }

  /** First-token latency across recorded calls, for the health page. */
  latencyStats(): { calls: number; turns: number; p50: number | null; p90: number | null } {
    const rows = this.db.prepare('SELECT first_token_ms FROM calls').all() as Row[];
    const all = rows.flatMap((r) => JSON.parse(String(r.first_token_ms)) as number[]).sort((a, b) => a - b);
    const pick = (q: number) => (all.length ? all[Math.min(all.length - 1, Math.floor(q * all.length))]! : null);
    return { calls: rows.length, turns: all.length, p50: pick(0.5), p90: pick(0.9) };
  }

  /** Retention: phone numbers of finished callbacks after 7 days, quiet callers after 180 days, prices after 60 days. */
  prune(now: number): void {
    this.db.prepare(`UPDATE callbacks SET phone = '' WHERE status != 'pending' AND status != 'calling' AND created_at < ?`).run(now - 7 * DAY);
    this.db.prepare('DELETE FROM callers WHERE updated_at < ?').run(now - 180 * DAY);
    const cutoff = new Date(now - 60 * DAY).toISOString().slice(0, 10);
    this.db.prepare('DELETE FROM prices WHERE date < ?').run(cutoff);
  }

  close(): void {
    this.db.close();
  }
}

function toCallback(r: Row): Callback {
  return {
    id: Number(r.id),
    phone: String(r.phone),
    callerId: String(r.caller_id),
    dueAt: Number(r.due_at),
    language: isLang(r.language) ? r.language : 'hi-IN',
    commodity: String(r.commodity),
    district: String(r.district),
    status: r.status as CallbackStatus,
    attempts: Number(r.attempts),
    callSid: (r.call_sid as string | null) ?? null,
    createdAt: Number(r.created_at),
  };
}
