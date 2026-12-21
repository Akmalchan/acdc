import { describe, expect, it } from 'vitest';
import { WeatherService } from '../src/weather';

describe('weather proxy', () => {
  it('validates and caches upstream responses', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return new Response(JSON.stringify({
        latitude: 41.8, longitude: -88.4,
        hourly: { time: ['2025-11-27T00:00'], temperature_2m: [4.2] },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const service = new WeatherService(fetchImpl as typeof fetch);
    const first = await service.get(41.8, -88.4, '2025-11-27');
    const second = await service.get(41.8, -88.4, '2025-11-27');
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.data.hourly.temperature_2m).toEqual([4.2]);
    expect(calls).toBe(1);
  });

  it('rejects malformed upstream payloads', async () => {
    const service = new WeatherService((async () => new Response('{}', { status: 200 })) as typeof fetch);
    await expect(service.get(0, 0, '2025-01-01')).rejects.toThrow(/invalid response/);
  });
});
