import { useEffect, useRef, type RefObject } from 'react';

/*
 * Raw WebGL2 electric storm behind the hero wordmark. Bolt geometry is built
 * in JS (midpoint displacement + branches) and handed to one fragment shader
 * as up to 96 line segments; the shader draws a hot white core, a cyan/violet
 * glow and flash-lit fbm storm clouds. Strikes come in fast bursts.
 */

const MAX_SEG = 96;

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uFlash;
uniform vec2 uOrigin;
uniform vec4 uSeg[${MAX_SEG}];
uniform float uSegI[${MAX_SEG}];
uniform int uCount;
out vec4 o;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 uv = p / uRes.y;
  float t = uTime;

  // storm clouds, lit by flashes and by the logo
  float n = fbm(uv * 2.2 + vec2(t * 0.025, -t * 0.012));
  float n2 = fbm(uv * 5.0 - vec2(t * 0.05, 0.0) + n);
  float cloud = smoothstep(0.38, 0.95, n * 0.7 + n2 * 0.45);
  float dO = length(p - uOrigin) / uRes.y;
  float halo = exp(-dO * 3.2);
  vec3 col = vec3(0.05, 0.10, 0.16) * cloud * (0.35 + halo * 1.4);
  col += vec3(0.35, 0.55, 1.0) * cloud * uFlash * (0.5 + halo);

  // bolts
  float core = 0.0;
  float glow = 0.0;
  for (int i = 0; i < ${MAX_SEG}; i++) {
    if (i >= uCount) break;
    float I = uSegI[i];
    if (I <= 0.001) continue;
    float d = sdSeg(p, uSeg[i].xy, uSeg[i].zw);
    core += I * smoothstep(2.2, 0.0, d);
    glow += I * (exp(-d * 0.09) * 0.55 + 14.0 / (d * d * 0.02 + 14.0) * 0.18);
  }
  col += vec3(1.0, 1.0, 1.0) * min(core, 1.6);
  col += mix(vec3(0.25, 0.85, 1.0), vec3(0.55, 0.45, 1.0), 0.35) * glow * 0.9;

  // logo bolt charge
  col += vec3(0.2, 0.7, 1.0) * exp(-dO * 9.0) * (0.12 + uFlash * 0.6);
  // screen flash
  col += vec3(0.55, 0.7, 1.0) * uFlash * 0.07;

  col = 1.0 - exp(-col * 1.4);
  float a = clamp(max(col.r, max(col.g, col.b)) * 1.15, 0.0, 1.0);
  o = vec4(col, a);
}`;

interface Strike { segs: number[]; born: number; life: number; seed: number }

function bolt(ax: number, ay: number, bx: number, by: number, rough: number, depth: number, out: number[]) {
  // midpoint displacement
  let pts = [[ax, ay], [bx, by]];
  let disp = rough;
  for (let d = 0; d < depth; d++) {
    const next: number[][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const nx = -(y2 - y1);
      const ny = x2 - x1;
      const len = Math.hypot(nx, ny) || 1;
      const off = (Math.random() * 2 - 1) * disp;
      next.push([(x1 + x2) / 2 + (nx / len) * off, (y1 + y2) / 2 + (ny / len) * off]);
      next.push(pts[i + 1]);
    }
    pts = next;
    disp *= 0.52;
  }
  for (let i = 0; i < pts.length - 1; i++) out.push(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  return pts;
}

function makeStrike(ox: number, oy: number, W: number, H: number, now: number): Strike {
  const ang = Math.random() * Math.PI * 2;
  const reach = (0.35 + Math.random() * 0.45) * Math.max(W, H) * 0.55;
  let tx = ox + Math.cos(ang) * reach * 1.6;
  let ty = oy + Math.sin(ang) * reach * 0.8;
  tx = Math.max(-40, Math.min(W + 40, tx));
  ty = Math.max(-40, Math.min(H + 40, ty));
  const segs: number[] = [];
  const main = bolt(ox, oy, tx, ty, reach * 0.22, 5, segs);
  // branches
  const nb = 1 + ((Math.random() * 3) | 0);
  for (let b = 0; b < nb; b++) {
    const k = 3 + ((Math.random() * (main.length - 6)) | 0);
    const [sx, sy] = main[k];
    const ba = Math.atan2(ty - oy, tx - ox) + (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.7);
    const bl = reach * (0.18 + Math.random() * 0.3);
    bolt(sx, sy, sx + Math.cos(ba) * bl, sy + Math.sin(ba) * bl, bl * 0.25, 3, segs);
  }
  return { segs, born: now, life: 0.16 + Math.random() * 0.22, seed: Math.random() * 100 };
}

export function HeroStorm({ anchorRef }: { anchorRef: RefObject<HTMLElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true });
    if (!gl) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = U('uRes');
    const uTime = U('uTime');
    const uFlash = U('uFlash');
    const uOrigin = U('uOrigin');
    const uSeg = U('uSeg');
    const uSegI = U('uSegI');
    const uCount = U('uCount');
    const segData = new Float32Array(MAX_SEG * 4);
    const segI = new Float32Array(MAX_SEG);

    let W = 1;
    let H = 1;
    let scale = 1;
    let ox = 0;
    let oy = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      scale = Math.min(1.25, window.devicePixelRatio || 1);
      W = Math.max(1, Math.round(r.width * scale));
      H = Math.max(1, Math.round(r.height * scale));
      canvas.width = W;
      canvas.height = H;
      gl.viewport(0, 0, W, H);
      const a = anchorRef.current?.getBoundingClientRect();
      if (a) {
        ox = (a.left + a.width / 2 - r.left) * scale;
        oy = (a.top + a.height / 2 - r.top) * scale;
      } else { ox = W / 2; oy = H * 0.4; }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    if (anchorRef.current) ro.observe(anchorRef.current);
    const fontsReady = (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
    fontsReady?.then(resize);

    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(canvas);

    let strikes: Strike[] = [];
    let flash = 0;
    let nextBurst = 0.6;
    let burstLeft = 0;
    let nextStrike = 0;

    const render = (t: number) => {
      // flicker each strike: trr-trr
      let n = 0;
      for (const s of strikes) {
        const age = t - s.born;
        const k = age / s.life;
        const flick = (Math.sin(age * 95 + s.seed) > -0.2 ? 1 : 0.25) * Math.max(0, 1 - k * k);
        for (let i = 0; i < s.segs.length / 4 && n < MAX_SEG; i++, n++) {
          segData.set(s.segs.slice(i * 4, i * 4 + 4), n * 4);
          segI[n] = flick * (i < 32 ? 1 : 0.6);
        }
      }
      // shader y is bottom-up
      for (let i = 0; i < n; i++) { segData[i * 4 + 1] = H - segData[i * 4 + 1]; segData[i * 4 + 3] = H - segData[i * 4 + 3]; }
      gl.uniform2f(uRes, W, H);
      gl.uniform1f(uTime, t);
      gl.uniform1f(uFlash, flash);
      gl.uniform2f(uOrigin, ox, H - oy);
      gl.uniform4fv(uSeg, segData);
      gl.uniform1fv(uSegI, segI);
      gl.uniform1i(uCount, n);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    if (reduce) { render(0); return () => { ro.disconnect(); io.disconnect(); }; }

    let raf = 0;
    const t0 = performance.now();
    let last = t0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      const t = (now - t0) / 1000;
      // burst scheduler: 3-6 rapid strikes, then a pause
      if (burstLeft === 0 && t > nextBurst) { burstLeft = 3 + ((Math.random() * 4) | 0); nextStrike = t; }
      if (burstLeft > 0 && t >= nextStrike) {
        strikes.push(makeStrike(ox, oy, W, H, t));
        if (Math.random() < 0.35) strikes.push(makeStrike(ox, oy, W, H, t));
        flash = Math.min(1, flash + 0.55 + Math.random() * 0.35);
        burstLeft--;
        nextStrike = t + 0.05 + Math.random() * 0.09;
        if (burstLeft === 0) nextBurst = t + 0.7 + Math.random() * 1.3;
      }
      strikes = strikes.filter((s) => t - s.born < s.life);
      // keep segment budget
      let total = 0;
      strikes = strikes.reverse().filter((s) => (total += s.segs.length / 4) <= MAX_SEG).reverse();
      flash *= Math.exp(-dt * 9);
      render(t);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, [anchorRef]);

  return <canvas ref={canvasRef} className="hero-storm" aria-hidden="true" />;
}
