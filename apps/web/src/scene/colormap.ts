/**
 * One temperature colormap everywhere in the twin: blue → cyan → green → yellow → red,
 * fixed range 16–45 °C. The same stops drive GLSL, canvas textures, the legend and DOM.
 */
export const TEMP_MIN_C = 16;
export const TEMP_MAX_C = 45;
/** The solver worker packs temperature as (T - FIELD_T0) / FIELD_TSPAN into the field alpha. */
export const FIELD_T0 = 10;
export const FIELD_TSPAN = 50;

type Stop = [number, [number, number, number]];

const STOPS: Stop[] = [
  [0.0, [0.09, 0.27, 0.86]],
  [0.24, [0.04, 0.7, 0.92]],
  [0.44, [0.17, 0.8, 0.44]],
  [0.62, [0.98, 0.85, 0.18]],
  [0.8, [1.0, 0.5, 0.1]],
  [1.0, [0.94, 0.14, 0.1]],
];

export function tempToUnit(tempC: number): number {
  return Math.min(1, Math.max(0, (tempC - TEMP_MIN_C) / (TEMP_MAX_C - TEMP_MIN_C)));
}

export function tempToRgb(tempC: number): [number, number, number] {
  const x = tempToUnit(tempC);
  for (let i = 0; i < STOPS.length - 1; i++) {
    const [a, ca] = STOPS[i];
    const [b, cb] = STOPS[i + 1];
    if (x <= b || i === STOPS.length - 2) {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t];
    }
  }
  return [0.94, 0.14, 0.1];
}

export function rgbToCss([r, g, b]: [number, number, number], alpha = 1): string {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}

export function tempToCss(tempC: number, alpha = 1): string {
  return rgbToCss(tempToRgb(tempC), alpha);
}

export function colormapGradientCss(): string {
  const parts = STOPS.map(([t, c]) => `${rgbToCss(c)} ${(t * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/** GLSL twin of tempToRgb. Input in °C, output linear-ish RGB 0..1. */
export const COLORMAP_GLSL = /* glsl */ `
vec3 tempColor(float tempC) {
  float x = clamp((tempC - ${TEMP_MIN_C.toFixed(1)}) / ${(TEMP_MAX_C - TEMP_MIN_C).toFixed(1)}, 0.0, 1.0);
  vec3 c0 = vec3(0.09, 0.27, 0.86);
  vec3 c1 = vec3(0.04, 0.70, 0.92);
  vec3 c2 = vec3(0.17, 0.80, 0.44);
  vec3 c3 = vec3(0.98, 0.85, 0.18);
  vec3 c4 = vec3(1.00, 0.50, 0.10);
  vec3 c5 = vec3(0.94, 0.14, 0.10);
  vec3 col = mix(c0, c1, smoothstep(0.0, 0.24, x));
  col = mix(col, c2, smoothstep(0.24, 0.44, x));
  col = mix(col, c3, smoothstep(0.44, 0.62, x));
  col = mix(col, c4, smoothstep(0.62, 0.80, x));
  col = mix(col, c5, smoothstep(0.80, 1.0, x));
  return col;
}
`;
