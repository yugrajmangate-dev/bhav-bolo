// Maharashtra districts with the approximate position of each district headquarters.
// Distances between headquarters stand in for road distance (x1.3), so they are estimates.

export interface District {
  key: string;
  /** Names used in the price data, old and new. */
  names: string[];
  lat: number;
  lon: number;
}

export const DISTRICTS: readonly District[] = [
  { key: 'ahilyanagar', names: ['Ahmednagar', 'Ahilyanagar'], lat: 19.09, lon: 74.74 },
  { key: 'akola', names: ['Akola'], lat: 20.7, lon: 77.0 },
  { key: 'amravati', names: ['Amravati', 'Amarawati'], lat: 20.93, lon: 77.75 },
  { key: 'chhatrapati_sambhajinagar', names: ['Aurangabad', 'Chhatrapati Sambhajinagar', 'Chattrapati Sambhajinagar'], lat: 19.88, lon: 75.34 },
  { key: 'beed', names: ['Beed', 'Bid'], lat: 18.99, lon: 75.76 },
  { key: 'bhandara', names: ['Bhandara'], lat: 21.17, lon: 79.65 },
  { key: 'buldhana', names: ['Buldhana', 'Buldana'], lat: 20.53, lon: 76.18 },
  { key: 'chandrapur', names: ['Chandrapur'], lat: 19.96, lon: 79.3 },
  { key: 'dhule', names: ['Dhule'], lat: 20.9, lon: 74.77 },
  { key: 'gadchiroli', names: ['Gadchiroli'], lat: 20.18, lon: 80.0 },
  { key: 'gondia', names: ['Gondia', 'Gondiya'], lat: 21.46, lon: 80.2 },
  { key: 'hingoli', names: ['Hingoli'], lat: 19.72, lon: 77.15 },
  { key: 'jalgaon', names: ['Jalgaon'], lat: 21.01, lon: 75.56 },
  { key: 'jalna', names: ['Jalna'], lat: 19.84, lon: 75.89 },
  { key: 'kolhapur', names: ['Kolhapur'], lat: 16.7, lon: 74.24 },
  { key: 'latur', names: ['Latur'], lat: 18.4, lon: 76.56 },
  { key: 'mumbai', names: ['Mumbai', 'Mumbai Suburban'], lat: 19.02, lon: 72.85 },
  { key: 'nagpur', names: ['Nagpur'], lat: 21.15, lon: 79.09 },
  { key: 'nanded', names: ['Nanded'], lat: 19.15, lon: 77.31 },
  { key: 'nandurbar', names: ['Nandurbar'], lat: 21.37, lon: 74.24 },
  { key: 'nashik', names: ['Nashik', 'Nasik'], lat: 20.0, lon: 73.79 },
  { key: 'dharashiv', names: ['Osmanabad', 'Dharashiv'], lat: 18.19, lon: 76.04 },
  { key: 'palghar', names: ['Palghar'], lat: 19.7, lon: 72.77 },
  { key: 'parbhani', names: ['Parbhani'], lat: 19.27, lon: 76.77 },
  { key: 'pune', names: ['Pune'], lat: 18.52, lon: 73.86 },
  { key: 'raigad', names: ['Raigad', 'Raigarh'], lat: 18.64, lon: 72.87 },
  { key: 'ratnagiri', names: ['Ratnagiri'], lat: 16.99, lon: 73.3 },
  { key: 'sangli', names: ['Sangli'], lat: 16.85, lon: 74.58 },
  { key: 'satara', names: ['Satara'], lat: 17.68, lon: 74.02 },
  { key: 'sindhudurg', names: ['Sindhudurg'], lat: 16.11, lon: 73.68 },
  { key: 'solapur', names: ['Solapur', 'Sholapur'], lat: 17.66, lon: 75.91 },
  { key: 'thane', names: ['Thane'], lat: 19.22, lon: 72.98 },
  { key: 'wardha', names: ['Wardha'], lat: 20.74, lon: 78.6 },
  { key: 'washim', names: ['Washim'], lat: 20.11, lon: 77.13 },
  { key: 'yavatmal', names: ['Yavatmal'], lat: 20.39, lon: 78.12 },
];

export const DISTRICT_KEYS = DISTRICTS.map((d) => d.key);

const byName = new Map<string, District>();
for (const d of DISTRICTS) {
  byName.set(d.key, d);
  for (const n of d.names) byName.set(n.toLowerCase().replace(/[^a-z]+/g, ''), d);
}

export function districtByKey(key: string): District | undefined {
  return DISTRICTS.find((d) => d.key === key);
}

export function districtFromDataset(name: string): District | undefined {
  return byName.get(name.toLowerCase().replace(/[^a-z]+/g, ''));
}

/** Estimated road distance in km between two district headquarters. */
export function roadKm(a: District, b: District): number {
  if (a.key === b.key) return 0;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  const straight = 2 * 6371 * Math.asin(Math.sqrt(h));
  return Math.round(straight * 1.3);
}
