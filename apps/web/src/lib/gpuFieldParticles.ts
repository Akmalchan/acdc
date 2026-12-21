import * as THREE from 'three';
import type { Layout } from '@acdc/sim';
import type { FieldFrame, FloorSource } from './types';
import { sourcesForLayout } from './types';
import { COLORMAP_GLSL } from '../scene/colormap';

const STATE_SIZE = 192;
export const FIELD_PARTICLE_COUNT = STATE_SIZE * STATE_SIZE; // 36,864
const MAX_SOURCES = 256;

const quadVertex = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * One RGBA float texel per particle: xyz = room-local position, w = age.
 * Midpoint RK2 samples only the velocity produced by @acdc/sim; no procedural
 * wind, turbulence or buoyancy is added to the computed field.
 */
const integrateFragment = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec2 vUv;
  out vec4 fragColor;
  uniform sampler2D uPrevious;
  uniform sampler3D uVelocity;
  uniform sampler3D uAir;
  uniform vec3 uRoom;
  uniform vec4 uSources[${MAX_SOURCES}];
  uniform int uSourceCount;
  uniform float uDt;
  uniform float uTime;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec3 velocityAt(vec3 p) {
    vec3 coord = clamp(p / uRoom, vec3(0.001), vec3(0.999));
    float air = texture(uAir, coord).r;
    return air > 0.5 ? texture(uVelocity, coord).xyz : vec3(0.0);
  }

  vec3 spawn(vec2 uv, float tick) {
    float randomChoice = hash(uv * 7.31 + tick * 0.013);
    // A minority respawn throughout the room; the rest enter at supply tiles,
    // rack exhausts and air-unit supply faces.
    if (randomChoice < 0.02 || uSourceCount == 0) {
      return vec3(
        hash(uv + tick + 0.7) * uRoom.x,
        hash(uv + tick + 2.9) * uRoom.y,
        hash(uv + tick + 5.3) * uRoom.z
      );
    }
    float pick = hash(uv * 17.7 + tick * 0.071);
    int index = int(min(float(uSourceCount - 1), floor(pick * float(uSourceCount))));
    vec4 source = uSources[index];
    vec3 jitter = vec3(
      hash(uv + tick + 1.7) - 0.5,
      hash(uv + tick + 4.2) - 0.5,
      hash(uv + tick + 8.9) - 0.5
    );
    vec3 spread = source.w > 0.5 ? vec3(0.6, 0.25, 0.6) : vec3(0.5, 1.6, 0.5);
    return clamp(source.xyz + jitter * spread, vec3(0.03), uRoom - 0.03);
  }

  void main() {
    vec4 previous = texture(uPrevious, vUv);
    vec3 pos = previous.xyz;
    float age = previous.w + uDt;
    vec3 coord = clamp(pos / uRoom, vec3(0.001), vec3(0.999));
    bool inSolid = texture(uAir, coord).r < 0.5;

    // Midpoint RK2: k1 at the current position, k2 at the half-step.
    vec3 k1 = velocityAt(pos);
    vec3 k2 = velocityAt(pos + k1 * (0.5 * uDt));
    pos += k2 * uDt;

    float lifetime = mix(4.0, 9.0, hash(vUv * 19.7));
    bool escaped = any(lessThan(pos, vec3(0.0))) || any(greaterThan(pos, uRoom));
    if (age > lifetime || escaped || inSolid) {
      pos = spawn(vUv, uTime);
      age = 0.0;
    }
    fragColor = vec4(pos, age);
  }
`;

const trailVertex = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec2 aReference;
  in float aTail;
  uniform sampler2D uPositions;
  uniform sampler2D uPreviousPositions;
  uniform sampler3D uVelocity;
  uniform sampler3D uTemp;
  uniform vec3 uRoom;
  out vec3 vColor;
  out float vAlpha;
  ${COLORMAP_GLSL}

  void main() {
    vec4 current = texture(uPositions, aReference);
    vec4 previous = texture(uPreviousPositions, aReference);
    vec3 pos = current.xyz;
    vec3 coord = clamp(pos / uRoom, vec3(0.001), vec3(0.999));
    vec3 velocity = texture(uVelocity, coord).xyz;
    float speed = length(velocity);

    // The previous simulation texture supplies the actual travel direction.
    // Extend that short segment by local speed, never by a fixed screen length.
    vec3 travel = pos - previous.xyz;
    float travelLength = length(travel);
    vec3 direction = travelLength > 1e-5 ? travel / travelLength : velocity / max(speed, 1e-5);
    float trailLength = clamp(speed * 0.3, 0.05, 0.4);
    vec3 tail = pos - direction * trailLength;
    // Do not draw a line across the room when a particle has just respawned.
    if (current.w < previous.w || current.w == 0.0) tail = pos;

    vec3 renderPos = mix(pos, tail, aTail);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(renderPos, 1.0);
    float tempC = 10.0 + 50.0 * texture(uTemp, coord).r;
    vColor = tempColor(tempC) * 0.78;
    float head = 1.0 - aTail;
    vAlpha = head * mix(0.25, 0.8, smoothstep(0.02, 1.2, speed));
    vAlpha *= smoothstep(0.003, 0.03, speed);
  }
`;

const trailFragment = /* glsl */ `
  precision highp float;
  in vec3 vColor;
  in float vAlpha;
  out vec4 fragColor;
  void main() {
    fragColor = vec4(vColor, vAlpha);
  }
`;

/** GPU ping-pong advection and one-draw-call luminous particle trails. */
export class GpuFieldParticles {
  readonly object: THREE.LineSegments;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private currentIndex = 0;
  private hasStepped = false;
  private readonly simScene = new THREE.Scene();
  private readonly simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly simMaterial: THREE.ShaderMaterial;
  private readonly trailMaterial: THREE.ShaderMaterial;
  private readonly initialTexture: THREE.DataTexture;
  private velocityTexture?: THREE.Data3DTexture;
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
    this.targets = [
      new THREE.WebGLRenderTarget(STATE_SIZE, STATE_SIZE, options),
      new THREE.WebGLRenderTarget(STATE_SIZE, STATE_SIZE, options),
    ];

    const room = new THREE.Vector3(layout.room.width, layout.room.height, layout.room.depth);
    const sources = sourcesForLayout(layout).slice(0, MAX_SOURCES);
    const sourceUniforms = Array.from({ length: MAX_SOURCES }, () => new THREE.Vector4());
    sources.forEach((source, index) => sourceUniforms[index].set(source.x, source.y, source.z, source.cold ? 1 : 0));
    this.initialTexture = this.makeInitialTexture(layout, sources);

    this.simMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: quadVertex,
      fragmentShader: integrateFragment,
      uniforms: {
        uPrevious: { value: this.initialTexture },
        uVelocity: { value: null },
        uAir: { value: null },
        uRoom: { value: room },
        uSources: { value: sourceUniforms },
        uSourceCount: { value: sources.length },
        uDt: { value: 0 },
        uTime: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.simScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMaterial));

    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(FIELD_PARTICLE_COUNT * 2 * 3);
    const references = new Float32Array(FIELD_PARTICLE_COUNT * 2 * 2);
    const tails = new Float32Array(FIELD_PARTICLE_COUNT * 2);
    for (let i = 0; i < FIELD_PARTICLE_COUNT; i++) {
      const u = ((i % STATE_SIZE) + 0.5) / STATE_SIZE;
      const v = (Math.floor(i / STATE_SIZE) + 0.5) / STATE_SIZE;
      for (let end = 0; end < 2; end++) {
        const vertex = i * 2 + end;
        references[vertex * 2] = u;
        references[vertex * 2 + 1] = v;
        tails[vertex] = end;
      }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aReference', new THREE.BufferAttribute(references, 2));
    geometry.setAttribute('aTail', new THREE.BufferAttribute(tails, 1));

    this.trailMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: trailVertex,
      fragmentShader: trailFragment,
      uniforms: {
        uPositions: { value: this.initialTexture },
        uPreviousPositions: { value: this.initialTexture },
        uVelocity: { value: null },
        uTemp: { value: null },
        uRoom: { value: room },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending, // additive glare was blinding
      toneMapped: false,
    });
    this.object = new THREE.LineSegments(geometry, this.trailMaterial);
    this.object.position.set(-layout.room.width / 2, 0, -layout.room.depth / 2);
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
    (window as unknown as { __acdcParticles?: unknown }).__acdcParticles = this;
  }

  updateField(frame: FieldFrame, tempTexture: THREE.Data3DTexture, airTexture: THREE.Data3DTexture): void {
    if (this.disposed) return;
    if (!this.velocityTexture || this.velocityTexture.image.width !== frame.nx || this.velocityTexture.image.height !== frame.ny || this.velocityTexture.image.depth !== frame.nz) {
      this.velocityTexture?.dispose();
      const velocity = new THREE.Data3DTexture(frame.field, frame.nx, frame.ny, frame.nz);
      velocity.format = THREE.RGBAFormat;
      velocity.type = THREE.FloatType;
      velocity.minFilter = THREE.LinearFilter;
      velocity.magFilter = THREE.LinearFilter;
      velocity.wrapS = velocity.wrapT = velocity.wrapR = THREE.ClampToEdgeWrapping;
      velocity.unpackAlignment = 1;
      velocity.needsUpdate = true;
      this.velocityTexture = velocity;
    } else {
      this.velocityTexture.image.data = frame.field;
      this.velocityTexture.needsUpdate = true;
    }
    this.simMaterial.uniforms.uVelocity.value = this.velocityTexture;
    this.simMaterial.uniforms.uAir.value = airTexture;
    this.trailMaterial.uniforms.uVelocity.value = this.velocityTexture;
    this.trailMaterial.uniforms.uTemp.value = tempTexture;
  }

  update(delta: number, elapsed: number, speed: number): void {
    if (!this.velocityTexture || this.disposed) return;
    const previous = this.targets[this.currentIndex];
    const previousTexture = this.hasStepped ? previous.texture : this.initialTexture;
    const targetIndex = 1 - this.currentIndex;
    const target = this.targets[targetIndex];
    // Visual time-lapse so slow room air reads as motion (fieldplay style); physics is unaffected.
    const visualSpeed = speed === 1 ? 3.5 : speed === 10 ? 5 : 7;
    this.simMaterial.uniforms.uPrevious.value = previousTexture;
    this.simMaterial.uniforms.uDt.value = Math.min(delta, 0.033) * visualSpeed;
    this.simMaterial.uniforms.uTime.value = elapsed;

    const previousTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.simScene, this.simCamera);
    this.renderer.setRenderTarget(previousTarget);

    this.currentIndex = targetIndex;
    this.hasStepped = true;
    this.trailMaterial.uniforms.uPositions.value = target.texture;
    this.trailMaterial.uniforms.uPreviousPositions.value = previousTexture;
  }

  dispose(): void {
    this.disposed = true;
    this.targets.forEach((target) => target.dispose());
    this.velocityTexture?.dispose();
    this.initialTexture.dispose();
    this.object.geometry.dispose();
    this.trailMaterial.dispose();
    this.simMaterial.dispose();
    this.simScene.children.forEach((child) => {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    });
  }

  private makeInitialTexture(layout: Layout, sources: FloorSource[]): THREE.DataTexture {
    const data = new Float32Array(FIELD_PARTICLE_COUNT * 4);
    for (let i = 0; i < FIELD_PARTICLE_COUNT; i++) {
      const p = i * 4;
      const randomSpawn = i % 7 === 0 || sources.length === 0;
      const source = sources[i % Math.max(1, sources.length)];
      if (randomSpawn || !source) {
        data[p] = Math.random() * layout.room.width;
        data[p + 1] = Math.random() * layout.room.height;
        data[p + 2] = Math.random() * layout.room.depth;
      } else {
        data[p] = THREE.MathUtils.clamp(source.x + (Math.random() - 0.5) * 0.4, 0.03, layout.room.width - 0.03);
        data[p + 1] = THREE.MathUtils.clamp(source.y + (Math.random() - 0.5) * 0.5, 0.03, layout.room.height - 0.03);
        data[p + 2] = THREE.MathUtils.clamp(source.z + (Math.random() - 0.5) * 0.4, 0.03, layout.room.depth - 0.03);
      }
      data[p + 3] = Math.random() * 7;
    }
    const texture = new THREE.DataTexture(data, STATE_SIZE, STATE_SIZE, THREE.RGBAFormat, THREE.FloatType);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }
}
