import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import type { VolumeTextures } from './volume';

const ISO_TEMP_C = 32;

const vertexShader = /* glsl */ `
  precision highp float;
  out vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec3 vWorld;
  uniform sampler3D uTemp;
  uniform sampler3D uAir;
  uniform vec3 uRoom;
  uniform vec3 uBoxMin;
  uniform vec3 uBoxMax;
  uniform float uIso;
  out vec4 fragColor;

  float sampleT(vec3 world) {
    vec3 coord = (world - uBoxMin) / uRoom;
    if (any(lessThan(coord, vec3(0.0))) || any(greaterThan(coord, vec3(1.0)))) return -100.0;
    vec3 c = clamp(coord, vec3(0.001), vec3(0.999));
    if (texture(uAir, c).r < 0.5) return -100.0;
    return 10.0 + 50.0 * texture(uTemp, c).r;
  }

  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorld - cameraPosition);
    vec3 inv = 1.0 / rd;
    vec3 t0s = (uBoxMin - ro) * inv;
    vec3 t1s = (uBoxMax - ro) * inv;
    vec3 tmin = min(t0s, t1s);
    vec3 tmax = max(t0s, t1s);
    float tNear = max(max(tmin.x, tmin.y), tmin.z);
    float tFar = min(min(tmax.x, tmax.y), tmax.z);
    tNear = max(tNear, 0.0);
    if (tFar <= tNear) discard;

    float stepLen = 0.17;
    float t = tNear;
    float prev = sampleT(ro + rd * t);
    float hitT = -1.0;
    for (int i = 0; i < 180; i++) {
      t += stepLen;
      if (t > tFar) break;
      float cur = sampleT(ro + rd * t);
      if (cur >= uIso && prev < uIso && prev > -50.0) {
        float f = (uIso - prev) / max(cur - prev, 1e-4);
        hitT = t - stepLen + f * stepLen;
        break;
      }
      prev = cur;
    }
    if (hitT < 0.0) discard;

    vec3 p = ro + rd * hitT;
    float e = 0.28;
    float gx = sampleT(p + vec3(e, 0.0, 0.0)) - sampleT(p - vec3(e, 0.0, 0.0));
    float gy = sampleT(p + vec3(0.0, e, 0.0)) - sampleT(p - vec3(0.0, e, 0.0));
    float gz = sampleT(p + vec3(0.0, 0.0, e)) - sampleT(p - vec3(0.0, 0.0, e));
    vec3 n = normalize(vec3(gx, gy, gz) + vec3(1e-5));
    float diff = 0.42 + 0.58 * max(dot(n, normalize(vec3(0.35, 0.85, 0.35))), 0.0);
    float rim = pow(1.0 - abs(dot(n, -rd)), 2.0);
    vec3 col = vec3(1.0, 0.3, 0.13) * diff + vec3(1.0, 0.62, 0.3) * rim * 0.55;
    fragColor = vec4(col, 0.34 + 0.26 * rim);
  }
`;

/** Ray-marched 32 °C hot-air iso-surface over the solver temperature volume. */
export function IsoSurface({ layout, volume }: { layout: Layout; volume: VolumeTextures }) {
  const { width, height, depth } = layout.room;
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: {
          uTemp: { value: volume.tempTex },
          uAir: { value: volume.airTex },
          uRoom: { value: new THREE.Vector3(width, height, depth) },
          uBoxMin: { value: new THREE.Vector3(-width / 2, 0, -depth / 2) },
          uBoxMax: { value: new THREE.Vector3(width / 2, height, depth / 2) },
          uIso: { value: ISO_TEMP_C },
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.BackSide,
        toneMapped: false,
      }),
    [width, height, depth, volume],
  );

  useEffect(() => () => material.dispose(), [material]);
  useFrame(() => {
    material.uniforms.uTemp.value = volume.tempTex;
    material.uniforms.uAir.value = volume.airTex;
  });

  return (
    <mesh position={[0, height / 2, 0]} material={material} renderOrder={5} raycast={() => null}>
      <boxGeometry args={[width, height, depth]} />
    </mesh>
  );
}
