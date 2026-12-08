// Three-day farm weather for a district headquarters from Open-Meteo (free, no key).

import { districtByKey } from './places.js';
import type { FetchFn } from './prices.js';

export interface WeatherDay {
  date: string;
  rainMm: number;
  rainChance: number;
  maxC: number;
  minC: number;
  windKmh: number;
}

export interface WeatherAnswer {
  district: string;
  days: WeatherDay[];
  rainLikelyOn: string[];
  source: 'Open-Meteo';
}

export class WeatherService {
  private cache = new Map<string, { at: number; value: WeatherAnswer }>();

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async forecast(districtKey: string, days = 3): Promise<WeatherAnswer> {
    const d = districtByKey(districtKey);
    if (!d) throw new Error(`unknown district ${districtKey}`);
    const hit = this.cache.get(d.key);
    let full: WeatherAnswer;
    if (hit && this.now() - hit.at < 3_600_000) {
      full = hit.value;
    } else {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', String(d.lat));
      url.searchParams.set('longitude', String(d.lon));
      url.searchParams.set(
        'daily',
        'precipitation_sum,precipitation_probability_max,temperature_2m_max,temperature_2m_min,wind_speed_10m_max',
      );
      url.searchParams.set('timezone', 'Asia/Kolkata');
      url.searchParams.set('forecast_days', '3');
      const res = await this.fetchFn(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
      const body = (await res.json()) as { daily?: Record<string, (number | string | null)[]> };
      const daily = body.daily ?? {};
      const time = (daily.time ?? []) as string[];
      const n = (k: string, i: number) => Math.round(Number(daily[k]?.[i] ?? 0) * 10) / 10;
      const list = time.map((date, i) => ({
        date,
        rainMm: n('precipitation_sum', i),
        rainChance: n('precipitation_probability_max', i),
        maxC: n('temperature_2m_max', i),
        minC: n('temperature_2m_min', i),
        windKmh: n('wind_speed_10m_max', i),
      }));
      full = { district: d.key, days: list, rainLikelyOn: [], source: 'Open-Meteo' };
      this.cache.set(d.key, { at: this.now(), value: full });
    }
    const picked = full.days.slice(0, Math.min(3, Math.max(1, days)));
    return {
      ...full,
      days: picked,
      rainLikelyOn: picked.filter((x) => x.rainChance >= 50 || x.rainMm >= 2).map((x) => x.date),
    };
  }
}
