/** One temperature colormap for every landing-page graphic (16-45 C, like the twin). */
const STOPS: [number, [number, number, number]][] = [
  [16, [38, 92, 255]],
  [22, [40, 190, 255]],
  [27, [96, 232, 196]],
  [32, [255, 206, 84]],
  [38, [255, 120, 52]],
  [45, [255, 52, 72]],
];

export function tempRGB(t: number): [number, number, number] {
  if (t <= STOPS[0][0]) return STOPS[0][1];
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    if (t <= t1) {
      const [t0, c0] = STOPS[i - 1];
      const f = (t - t0) / (t1 - t0);
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export function tempColor(t: number, a = 1): string {
  const [r, g, b] = tempRGB(t);
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}

export const THERMAL_GRADIENT = `linear-gradient(90deg, ${STOPS.map(([t, c]) => `rgb(${c.join(',')}) ${(((t - 16) / 29) * 100).toFixed(1)}%`).join(', ')})`;
