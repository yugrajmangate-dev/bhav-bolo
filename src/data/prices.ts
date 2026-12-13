// Mandi prices: fetching the daily Agmarknet data from data.gov.in into SQLite, and answering
// "what is the price, and where should I sell" from what is stored. Calls never wait on
// data.gov.in: a background refresh keeps the store current, so answers come from local data.

import { commodityFromDataset, normName } from './commodities.js';
import { districtByKey, districtFromDataset, roadKm } from './places.js';
import type { PriceRow, Store } from '../store.js';

const RESOURCE = 'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070';
const DAY = 86_400_000;

/** Some markets report leafy vegetables per bunch (₹5 to ₹10), not per quintal. No covered crop sells below ₹1 a kg. */
const MIN_PER_QUINTAL = 100;

export type FetchFn = typeof fetch;

/** Turns one data.gov.in record into a stored row; undefined for crops or districts we don't cover. */
export function normaliseRecord(raw: Record<string, unknown>): PriceRow | undefined {
  const r: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    r[k.toLowerCase().replace(/_x0020_/g, '_').replace(/[^a-z]/g, '')] = String(v ?? '').trim();
  }
  const commodity = commodityFromDataset(r.commodity ?? '');
  const district = districtFromDataset(r.district ?? '');
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(r.arrivaldate ?? '');
  const min = Number(r.minprice);
  const max = Number(r.maxprice);
  const modal = Number(r.modalprice);
  if (!commodity || !district || !m || !r.market || !(modal >= MIN_PER_QUINTAL)) return undefined;
  return {
    date: `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`,
    district: district.key,
    market: r.market.replace(/^APMC\s+|\s+APMC$/gi, '').trim(),
    commodity: commodity.key,
    variety: r.variety || 'Other',
    min: min > 0 ? min : modal,
    max: max > 0 ? max : modal,
    modal,
  };
}

export interface RefreshResult {
  fetched: number;
  stored: number;
  latestDate: string | null;
}

/** Downloads today's Maharashtra records (paged) and stores the crops we cover. */
export async function refreshFromDataGov(
  apiKey: string,
  store: Store,
  fetchFn: FetchFn = fetch,
  state = 'Maharashtra',
): Promise<RefreshResult> {
  const rows: PriceRow[] = [];
  let fetched = 0;
  // The platform has accepted both filter spellings over time; use whichever returns records.
  for (const filter of ['filters[state.keyword]', 'filters[state]']) {
    for (let page = 0; page < 10; page++) {
      const url = new URL(RESOURCE);
      url.searchParams.set('api-key', apiKey);
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '1000');
      url.searchParams.set('offset', String(page * 1000));
      url.searchParams.set(filter, state);
      const res = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`data.gov.in ${res.status}`);
      const body = (await res.json()) as { records?: Record<string, unknown>[] };
      const records = body.records ?? [];
      fetched += records.length;
      for (const rec of records) {
        const row = normaliseRecord(rec);
        if (row) rows.push(row);
      }
      if (records.length < 1000) break;
    }
    if (fetched > 0) break;
  }
  const stored = store.addPrices(rows);
  return { fetched, stored, latestDate: rows.reduce<string | null>((a, r) => (a && a > r.date ? a : r.date), null) };
}

export interface MarketPrice {
  market: string;
  district: string;
  date: string;
  modal: number;
  min: number;
  max: number;
}

export interface RankedMarket extends MarketPrice {
  roadKm: number;
  transportPerQuintal: number;
  priceAfterTransport: number;
}

export interface PriceAnswer {
  commodity: string;
  unit: 'rupees per quintal';
  sample: boolean;
  found: boolean;
  latestDate: string | null;
  daysOld: number | null;
  market?: MarketPrice;
  home?: { district: string; markets: MarketPrice[] };
  bestNearby?: RankedMarket[];
  statewide?: { markets: number; lowestModal: number; highestModal: number; top: MarketPrice[] };
  trend?: { market: string; fromDate: string; toDate: string; fromModal: number; toModal: number; change: number };
  note?: string;
}

export interface PriceQuery {
  commodity: string;
  district?: string;
  market?: string;
}

export interface PriceOptions {
  today: string; // YYYY-MM-DD in IST
  transportRsPerQuintalKm: number;
  radiusKm?: number;
  sample: boolean;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY);
}

/** One price per market and date: the average modal across varieties, with the widest range. */
function perMarket(rows: PriceRow[]): Map<string, MarketPrice[]> {
  const groups = new Map<string, PriceRow[]>();
  for (const r of rows) {
    const k = `${r.district}|${r.market}|${r.date}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const byMarket = new Map<string, MarketPrice[]>();
  for (const g of groups.values()) {
    const f = g[0]!;
    const p: MarketPrice = {
      market: f.market,
      district: f.district,
      date: f.date,
      modal: Math.round(g.reduce((s, r) => s + r.modal, 0) / g.length),
      min: Math.min(...g.map((r) => r.min)),
      max: Math.max(...g.map((r) => r.max)),
    };
    const mk = `${f.district}|${f.market}`;
    byMarket.set(mk, [...(byMarket.get(mk) ?? []), p].sort((a, b) => a.date.localeCompare(b.date)));
  }
  return byMarket;
}

export function answerPrices(rows: PriceRow[], q: PriceQuery, opts: PriceOptions): PriceAnswer {
  const base: PriceAnswer = { commodity: q.commodity, unit: 'rupees per quintal', sample: opts.sample, found: false, latestDate: null, daysOld: null };
  const mine = rows.filter((r) => r.commodity === q.commodity);
  if (mine.length === 0) return { ...base, note: 'No recent prices for this crop in Maharashtra markets.' };

  const history = perMarket(mine);
  const latestDate = mine.reduce((a, r) => (r.date > a ? r.date : a), '0000-00-00');
  // Each market's latest report, if it is within 3 days of the newest report for this crop.
  const current = [...history.values()]
    .map((h) => h[h.length - 1]!)
    .filter((p) => daysBetween(p.date, latestDate) <= 3);
  const answer: PriceAnswer = { ...base, found: true, latestDate, daysOld: Math.max(0, daysBetween(latestDate, opts.today)) };

  if (q.market) {
    const want = normName(q.market);
    const hit = current.find((p) => normName(p.market).includes(want) || want.includes(normName(p.market)));
    if (hit) answer.market = hit;
    else answer.note = `No recent report from a market called ${q.market}.`;
  }

  const home = q.district ? districtByKey(q.district) : undefined;
  if (home) {
    answer.home = {
      district: home.key,
      markets: current.filter((p) => p.district === home.key).sort((a, b) => b.modal - a.modal).slice(0, 4),
    };
    const radius = opts.radiusKm ?? 250;
    const ranked: RankedMarket[] = [];
    for (const p of current) {
      const d = districtByKey(p.district);
      if (!d) continue;
      const km = roadKm(home, d);
      if (km > radius) continue;
      const transport = Math.round(km * opts.transportRsPerQuintalKm);
      ranked.push({ ...p, roadKm: km, transportPerQuintal: transport, priceAfterTransport: p.modal - transport });
    }
    answer.bestNearby = ranked.sort((a, b) => b.priceAfterTransport - a.priceAfterTransport).slice(0, 3);
    answer.note =
      `Transport is estimated at ${opts.transportRsPerQuintalKm} rupee per quintal per km between district headquarters; ` +
      'market fees and commission are not included.';
  }

  const top = [...current].sort((a, b) => b.modal - a.modal);
  answer.statewide = {
    markets: current.length,
    lowestModal: Math.min(...current.map((p) => p.modal)),
    highestModal: Math.max(...current.map((p) => p.modal)),
    top: home ? [] : top.slice(0, 3),
  };

  // Trend: how the market we lead with has moved over its reports in the last 8 days.
  const lead = answer.market ?? answer.home?.markets[0] ?? answer.bestNearby?.[0] ?? top[0];
  const past = lead ? (history.get(`${lead.district}|${lead.market}`) ?? []).filter((p) => daysBetween(p.date, lead.date) <= 7) : [];
  if (lead && past.length >= 2) {
    const from = past[0]!;
    answer.trend = { market: lead.market, fromDate: from.date, toDate: lead.date, fromModal: from.modal, toModal: lead.modal, change: lead.modal - from.modal };
  }
  return answer;
}
