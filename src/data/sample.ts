// Sample prices for running without a data.gov.in key. Every answer built from these is marked
// sample: true, and the agent tells the caller they are demo prices.

import type { PriceRow } from '../store.js';

const MARKETS: [string, string][] = [
  ['Lasalgaon', 'nashik'], ['Pimpalgaon', 'nashik'], ['Nashik', 'nashik'], ['Pune', 'pune'],
  ['Ahilyanagar', 'ahilyanagar'], ['Rahuri', 'ahilyanagar'], ['Solapur', 'solapur'], ['Latur', 'latur'],
  ['Udgir', 'latur'], ['Jalna', 'jalna'], ['Akola', 'akola'], ['Amravati', 'amravati'], ['Nagpur', 'nagpur'],
  ['Chhatrapati Sambhajinagar', 'chhatrapati_sambhajinagar'],
];

const CROPS: Record<string, { base: number; markets: string[] }> = {
  onion: { base: 2200, markets: ['Lasalgaon', 'Pimpalgaon', 'Nashik', 'Pune', 'Ahilyanagar', 'Rahuri', 'Solapur', 'Chhatrapati Sambhajinagar'] },
  tomato: { base: 1500, markets: ['Nashik', 'Pune', 'Pimpalgaon', 'Ahilyanagar', 'Nagpur'] },
  soybean: { base: 4350, markets: ['Latur', 'Udgir', 'Jalna', 'Akola', 'Amravati', 'Nagpur', 'Chhatrapati Sambhajinagar'] },
  cotton: { base: 7250, markets: ['Akola', 'Amravati', 'Jalna', 'Nagpur', 'Chhatrapati Sambhajinagar'] },
  tur: { base: 7100, markets: ['Latur', 'Udgir', 'Akola', 'Amravati', 'Solapur', 'Jalna'] },
  chana: { base: 5650, markets: ['Latur', 'Akola', 'Jalna', 'Amravati', 'Ahilyanagar'] },
  wheat: { base: 2750, markets: ['Pune', 'Nagpur', 'Ahilyanagar', 'Jalna', 'Solapur'] },
  maize: { base: 2150, markets: ['Jalna', 'Chhatrapati Sambhajinagar', 'Ahilyanagar', 'Nashik', 'Amravati'] },
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/** Six days of sample reports ending on `today` (YYYY-MM-DD). */
export function sampleRows(today: string): PriceRow[] {
  const rows: PriceRow[] = [];
  const end = Date.parse(today);
  for (const [crop, { base, markets }] of Object.entries(CROPS)) {
    const drift = (hash(crop) - 0.5) * 0.02; // up to +/-1% a day
    for (const market of markets) {
      const district = MARKETS.find(([m]) => m === market)?.[1];
      if (!district) continue;
      const offset = (hash(crop + market) - 0.5) * 0.12;
      for (let back = 5; back >= 0; back--) {
        const date = new Date(end - back * 86_400_000).toISOString().slice(0, 10);
        if (hash(crop + market + date) < 0.15 && back > 0) continue; // markets skip some days
        const modal = Math.round((base * (1 + offset) * (1 + drift * (5 - back))) / 10) * 10;
        rows.push({
          date,
          district,
          market,
          commodity: crop,
          variety: 'Other',
          min: Math.round((modal * 0.85) / 10) * 10,
          max: Math.round((modal * 1.12) / 10) * 10,
          modal,
        });
      }
    }
  }
  return rows;
}
