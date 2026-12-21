import * as THREE from 'three';
import type { Layout } from '@acdc/sim';
import type { FieldFrame, FloorSource } from './types';
import { sourcesForLayout } from './types';

const TEXTURE_WIDTH = 256;
const TEXTURE_HEIGHT = 160;
export const PARTICLE_COUNT = TEXTURE_WIDTH * TEXTURE_HEIGHT; // 40,960
const MAX_SOURCES = 128;

const simulationVertex = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const simulationFragment = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec2 vUv;
  out vec4 fragColor;
  uniform sampler2D uPrevious;
  uniform sampler3D uField;
  uniform sampler3D uAir;
  uniform vec3 uRoom;
  uniform vec4 uSources[${MAX_SOURCES}];
  uniform int uSourceCount;
  uniform float uDt;
  uniform float uTime;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec3 spawn(vec2 uv, float tick) {
    float r = hash(uv + tick * 0.017);
    int index = int(min(float(uSourceCount - 1), floor(r * float(uSourceCount))));
    vec4 source = uSources[index];
    vec3 jitter = vec3(
      hash(uv + 1.7 + tick) - 0.5,
      hash(uv + 4.2 + tick) - 0.5,
      hash(uv + 8.9 + tick) - 0.5
    );
    vec3 spread = source.w > 0.5 ? vec3(0.65, 0.25, 0.65) : vec3(0.34, 1.15, 0.34);
    return clamp(source.xyz + jitter * spread, vec3(0.06), uRoom - 0.06);
  }

  void main() {
    vec4 particle = texture(uPrevious, vUv);
    vec3 pos = particle.xyz;
    float age = particle.w + uDt;
    vec3 coord = clamp(pos / uRoom, vec3(0.001), vec3(0.999));
    vec4 field = texture(uField, coord);
    float air = texture(uAir, coord).r;
    float heat = clamp(field.a, 0.0, 1.0);

    // The x/y/z velocity comes directly from @acdc/sim. A small temperature-
    // dependent buoyancy term makes hot exhaust plumes rise between grid cells.
    vec3 velocity = field.rgb;
    velocity.y += smoothstep(0.22, 0.72, heat) * 0.72;
    float turbulence = 0.025 + heat * 0.055;
    velocity += turbulence * vec3(
      sin(pos.y * 3.1 + uTime * 1.3 + pos.z),
      sin(pos.z * 2.7 + uTime * 1.7),
      cos(pos.x * 2.9 + uTime * 1.1 + pos.y)
    );
    pos += velocity * uDt;

    float lifetime = mix(7.0, 16.0, hash(vUv * 19.7));
    bool escaped = any(lessThan(pos, vec3(0.0))) || any(greaterThan(pos, uRoom));
    if (age > lifetime || escaped || air < 0.5) {
      pos = spawn(vUv, uTime);
      age = 0.0;
    }
    fragColor = vec4(pos, age);
  }
`;

const pointsVertex = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec2 aReference;
  uniform sampler2D uPositions;
  uniform sampler3D uField;
  uniform vec3 uRoom;
  uniform float uPixelRatio;
  out float vHeat;
  out float vOpacity;
  out float vSeed;

  void main() {
    vec3 pos = texture(uPositions, aReference).xyz;
    float temperature = texture(uField, clamp(pos / uRoom, vec3(0.001), vec3(0.999))).a;
    vHeat = smoothstep(0.12, 0.82, temperature);
    vSeed = fract(sin(dot(aReference, vec2(12.9898, 78.233))) * 43758.5453);
    vOpacity = mix(0.16, 0.72, vHeat) * mix(0.55, 1.0, vSeed);
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float size = mix(4.4, 9.5, vHeat) * mix(0.7, 1.25, vSeed);
    gl_PointSize = clamp(size * uPixelRatio * (20.0 / max(4.0, -mvPosition.z)), 1.4, 13.0);
  }
`;

const pointsFragment = /* glsl */ `
  precision highp float;
  in float vHeat;
  in float vOpacity;
  in float vSeed;
  out vec4 fragColor;

  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float radius = length(centered) * 2.0;
    if (radius > 1.0) discard;
    float soft = pow(1.0 - smoothstep(0.0, 1.0, radius), 1.7);
    vec3 cold = vec3(0.055, 0.28, 1.0);
    vec3 cool = vec3(0.08, 0.72, 1.0);
    vec3 warm = vec3(1.0, 0.39, 0.055);
    vec3 hot = vec3(1.0, 0.055, 0.025);
    vec3 color = mix(cold, cool, smoothstep(0.0, 0.28, vHeat));
    color = mix(color, warm, smoothstep(0.28, 0.68, vHeat));
    color = mix(color, hot, smoothstep(0.68, 1.0, vHeat));
    color *= 1.15 + vHeat * 0.85;
    fragColor = vec4(color, soft * vOpacity);
  }
`;

/** GPU ping-pong position integration; no per-particle CPU work per frame. */
export class GpuHeatFog {
  readonly points: THREE.Points;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly read: THREE.WebGLRenderTarget;
  private readonly write: THREE.WebGLRenderTarget;
  private current: THREE.WebGLRenderTarget;
  private readonly simScene = new THREE.Scene();
  private readonly simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly simMaterial: THREE.ShaderMaterial;
  private readonly pointsMaterial: THREE.ShaderMaterial;
  private fieldTexture?: THREE.Data3DTexture;
  private airTexture?: THREE.Data3DTexture;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer, layout: Layout) {
    this.renderer = renderer;
    const options: THREE.RenderTargetOptions = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.FloatType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.read = new THREE.WebGLRenderTarget(TEXTURE_WIDTH, TEXTURE_HEIGHT, options);
    this.write = new THREE.WebGLRenderTarget(TEXTURE_WIDTH, TEXTURE_HEIGHT, options);
    this.current = this.read;

    const room = new THREE.Vector3(layout.room.width, layout.room.height, layout.room.depth);
    const sources = sourcesForLayout(layout).slice(0, MAX_SOURCES);
    const sourceUniforms = Array.from({ length: MAX_SOURCES }, () => new THREE.Vector4());
    sources.forEach((source, index) => sourceUniforms[index].set(source.x, source.y, source.z, source.cold ? 1 : 0));
    const initial = this.initialPositions(layout, sources);

    this.simMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: simulationVertex,
      fragmentShader: simulationFragment,
      uniforms: {
        uPrevious: { value: initial },
        uField: { value: null },
        uAir: { value: null },
        uRoom: { value: room },
        uSources: { value: sourceUniforms },
        uSourceCount: { value: Math.max(1, sources.length) },
        uDt: { value: 0 },
        uTime: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.simScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMaterial));

    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const references = new Float32Array(PARTICLE_COUNT * 2);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      references[i * 2] = (i % TEXTURE_WIDTH) / TEXTURE_WIDTH;
      references[i * 2 + 1] = Math.floor(i / TEXTURE_WIDTH) / TEXTURE_HEIGHT;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aReference', new THREE.BufferAttribute(references, 2));
    this.pointsMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: pointsVertex,
      fragmentShader: pointsFragment,
      uniforms: {
        uPositions: { value: initial },
        uField: { value: null },
        uRoom: { value: room },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.points = new THREE.Points(geometry, this.pointsMaterial);
    this.points.position.set(-layout.room.width / 2, 0, -layout.room.depth / 2);
    this.points.frustumCulled = false;
  }

  updateField(frame: FieldFrame): void {
    if (this.disposed) return;
    this.fieldTexture?.dispose();
    this.airTexture?.dispose();
    const field = new THREE.Data3DTexture(frame.field, frame.nx, frame.ny, frame.nz);
    field.format = THREE.RGBAFormat;
    field.type = THREE.FloatType;
    field.minFilter = THREE.LinearFilter;
    field.magFilter = THREE.LinearFilter;
    field.wrapS = field.wrapT = field.wrapR = THREE.ClampToEdgeWrapping;
    field.unpackAlignment = 1;
    field.needsUpdate = true;
    const air = new THREE.Data3DTexture(frame.air, frame.nx, frame.ny, frame.nz);
    air.format = THREE.RedFormat;
    air.type = THREE.FloatType;
    air.minFilter = THREE.LinearFilter;
    air.magFilter = THREE.LinearFilter;
    air.wrapS = air.wrapT = air.wrapR = THREE.ClampToEdgeWrapping;
    air.unpackAlignment = 1;
    air.needsUpdate = true;
    this.fieldTexture = field;
    this.airTexture = air;
    this.simMaterial.uniforms.uField.value = field;
    this.simMaterial.uniforms.uAir.value = air;
    this.pointsMaterial.uniforms.uField.value = field;
  }

  update(delta: number, elapsed: number, speed: number): void {
    if (!this.fieldTexture || this.disposed) return;
    const visualSpeed = speed === 1 ? 1 : speed === 10 ? 1.8 : 2.8;
    this.simMaterial.uniforms.uPrevious.value = this.current.texture;
    this.simMaterial.uniforms.uDt.value = Math.min(delta, 0.04) * visualSpeed;
    this.simMaterial.uniforms.uTime.value = elapsed;
    const target = this.current === this.read ? this.write : this.read;
    const previousTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.simScene, this.simCamera);
    this.renderer.setRenderTarget(previousTarget);
    this.current = target;
    this.pointsMaterial.uniforms.uPositions.value = this.current.texture;
  }

  dispose(): void {
    this.disposed = true;
    this.read.dispose();
    this.write.dispose();
    this.fieldTexture?.dispose();
    this.airTexture?.dispose();
    this.simMaterial.uniforms.uPrevious.value?.dispose();
    this.points.geometry.dispose();
    this.pointsMaterial.dispose();
    this.simMaterial.dispose();
    this.simScene.children.forEach((child) => {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    });
  }

  private initialPositions(layout: Layout, sources: FloorSource[]): THREE.DataTexture {
    const data = new Float32Array(PARTICLE_COUNT * 4);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const source = sources[i % Math.max(1, sources.length)];
      const p = i * 4;
      if (source) {
        data[p] = THREE.MathUtils.clamp(source.x + (Math.random() - 0.5) * 0.5, 0.05, layout.room.width - 0.05);
        data[p + 1] = THREE.MathUtils.clamp(source.y + (Math.random() - 0.5) * 0.8, 0.05, layout.room.height - 0.05);
        data[p + 2] = THREE.MathUtils.clamp(source.z + (Math.random() - 0.5) * 0.5, 0.05, layout.room.depth - 0.05);
      } else {
        data[p] = Math.random() * layout.room.width;
        data[p + 1] = Math.random() * layout.room.height;
        data[p + 2] = Math.random() * layout.room.depth;
      }
      data[p + 3] = Math.random() * 8;
    }
    const texture = new THREE.DataTexture(data, TEXTURE_WIDTH, TEXTURE_HEIGHT, THREE.RGBAFormat, THREE.FloatType);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }
}
