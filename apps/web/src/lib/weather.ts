/**
 * Site weather for the room builder: city + date -> hourly dry-bulb temperature
 * from the Open-Meteo historical archive, proxied by apps/server `/api/weather`.
 * The selected hour's temperature becomes `layout.outdoorTempC`, which drives
 * chiller derate and economizer availability in packages/sim.
 */

export interface City {
  id: string;
  label: string;
  lat: number;
  lon: number;
}

export const CITIES: City[] = [
  { id: 'ashburn', label: 'Ashburn, Virginia', lat: 39.0438, lon: -77.4874 },
  { id: 'aurora', label: 'Aurora, Illinois (Chicago)', lat: 41.7606, lon: -88.3201 },
  { id: 'santaclara', label: 'Santa Clara, California', lat: 37.3541, lon: -121.9552 },
  { id: 'dallas', label: 'Dallas, Texas', lat: 32.7767, lon: -96.797 },
  { id: 'phoenix', label: 'Phoenix, Arizona', lat: 33.4484, lon: -112.074 },
  { id: 'london', label: 'London, United Kingdom', lat: 51.5072, lon: -0.1276 },
  { id: 'dublin', label: 'Dublin, Ireland', lat: 53.3498, lon: -6.2603 },
  { id: 'frankfurt', label: 'Frankfurt, Germany', lat: 50.1102, lon: 8.6821 },
  { id: 'singapore', label: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { id: 'tokyo', label: 'Tokyo, Japan', lat: 35.6762, lon: 139.6503 },
  { id: 'sydney', label: 'Sydney, Australia', lat: -33.8688, lon: 151.2093 },
];

export interface WeatherSnapshot {
  cityId: string;
  cityLabel: string;
  date: string;
  lat: number;
  lon: number;
  /** Hourly dry-bulb temperature, °C, 24 entries (UTC hours). */
  hourlyC: number[];
  time: string[];
  source: string;
  cached?: boolean;
}

/** The server listens on 8787 and enables CORS; override with VITE_API_BASE if deployed elsewhere. */
export function apiBase(): string {
  const configured = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  if (typeof configured === 'string' && configured.trim()) return configured.trim().replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.location.port === '8787') return '';
  return 'http://127.0.0.1:8788';
}

export function weatherRequestUrl(city: City, date: string): string {
  const params = new URLSearchParams({ lat: String(city.lat), lon: String(city.lon), date });
  return `${apiBase()}/api/weather?${params.toString()}`;
}

interface WeatherApiResponse {
  latitude: number;
  longitude: number;
  date: string;
  hourly?: { time?: string[]; temperature_2m?: Array<number | null> };
  source?: string;
  cached?: boolean;
  error?: string;
}

export async function fetchWeather(city: City, date: string, signal?: AbortSignal): Promise<WeatherSnapshot> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a calendar date (YYYY-MM-DD).');
  let response: Response;
  try {
    response = await fetch(weatherRequestUrl(city, date), { signal });
  } catch (reason) {
    if ((reason as Error)?.name === 'AbortError') throw reason;
    throw new Error(`Weather API unreachable at ${apiBase()}/api/weather — start apps/server (npm run dev -w @acdc/server).`);
  }
  let body: WeatherApiResponse;
  try {
    body = (await response.json()) as WeatherApiResponse;
  } catch {
    throw new Error(`Weather API returned HTTP ${response.status} (not JSON).`);
  }
  if (!response.ok) throw new Error(body.error ?? `Weather API HTTP ${response.status}`);
  const times = body.hourly?.time ?? [];
  const temps = body.hourly?.temperature_2m ?? [];
  if (times.length === 0 || times.length !== temps.length) throw new Error('Weather API returned no hourly temperatures.');
  const hourlyC = temps.map((value) => (typeof value === 'number' && Number.isFinite(value) ? value : NaN));
  if (hourlyC.every((value) => Number.isNaN(value))) throw new Error(`No temperature records for ${date} at ${city.label}.`);
  return {
    cityId: city.id,
    cityLabel: city.label,
    date,
    lat: body.latitude ?? city.lat,
    lon: body.longitude ?? city.lon,
    hourlyC,
    time: times,
    source: body.source ?? 'open-meteo-archive',
    cached: body.cached,
  };
}

export function hottestHour(hourlyC: number[]): number {
  let best = 0;
  let bestValue = -Infinity;
  hourlyC.forEach((value, hour) => {
    if (Number.isFinite(value) && value > bestValue) {
      bestValue = value;
      best = hour;
    }
  });
  return best;
}
