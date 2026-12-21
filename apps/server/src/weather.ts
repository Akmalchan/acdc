import { z } from 'zod';

const weatherSchema = z.object({
  latitude: z.number(), longitude: z.number(),
  hourly: z.object({
    time: z.array(z.string()),
    temperature_2m: z.array(z.number().nullable()),
  }),
}).passthrough();

interface CacheEntry { expires: number; value: WeatherResult }
export interface WeatherResult {
  latitude: number;
  longitude: number;
  date: string;
  hourly: { time: string[]; temperature_2m: Array<number | null> };
  source: 'open-meteo-archive';
}

/** Bounded 24-hour cache; historical observations do not need repeated upstream calls. */
export class WeatherService {
  private readonly cache = new Map<string, CacheEntry>();
  constructor(private readonly fetchImpl: typeof fetch = fetch, private readonly ttlMs = 86_400_000) {}

  async get(lat: number, lon: number, date: string): Promise<{ data: WeatherResult; cached: boolean }> {
    const key = `${lat},${lon},${date}`;
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return { data: hit.value, cached: true };
    }
    const url = new URL('https://archive-api.open-meteo.com/v1/archive');
    url.search = new URLSearchParams({
      latitude: String(lat), longitude: String(lon), start_date: date, end_date: date,
      hourly: 'temperature_2m', timezone: 'UTC',
    }).toString();
    const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`);
    const parsed = weatherSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error('Open-Meteo returned an invalid response');
    if (parsed.data.hourly.time.length !== parsed.data.hourly.temperature_2m.length) {
      throw new Error('Open-Meteo returned mismatched hourly arrays');
    }
    const value: WeatherResult = {
      latitude: parsed.data.latitude, longitude: parsed.data.longitude, date,
      hourly: parsed.data.hourly, source: 'open-meteo-archive',
    };
    this.cache.set(key, { value, expires: Date.now() + this.ttlMs });
    if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
    return { data: value, cached: false };
  }
}
