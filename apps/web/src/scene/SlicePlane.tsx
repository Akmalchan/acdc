import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import { COLORMAP_GLSL } from './colormap';
import type { VolumeTextures } from './volume';

// Sampled at server-inlet height (1.2 m) but drawn on the floor as a heat map,
// so it never cuts through the middle of the racks.
const SLICE_HEIGHT_M = 1.2;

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
  uniform vec2 uHalf;
  uniform float uHeight;
  out vec4 fragColor;
  ${COLORMAP_GLSL}
  void main() {
    vec3 room = vec3(vWorld.x + uHalf.x, uHeight, vWorld.z + uHalf.y);
    vec3 coord = clamp(room / uRoom, vec3(0.001), vec3(0.999));
    if (texture(uAir, coord).r < 0.5) discard;
    float tempC = 10.0 + 50.0 * texture(uTemp, coord).r;
    vec3 col = tempColor(tempC);
    // isotherm every 2 °C, anti-aliased with screen-space derivatives
    float v = tempC / 2.0;
    float fw = max(fwidth(v), 1e-4);
    float d = abs(fract(v - 0.5) - 0.5) / fw;
    float line = 1.0 - smoothstep(0.0, 1.25, d);
    col = mix(col, vec3(0.96, 0.99, 1.0), line * 0.85);
    fragColor = vec4(col, 0.82);
  }
`;

export function SlicePlane({ layout, volume }: { layout: Layout; volume: VolumeTextures }) {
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
          uHalf: { value: new THREE.Vector2(width / 2, depth / 2) },
          uHeight: { value: SLICE_HEIGHT_M },
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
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
    <mesh position={[0, 0.035, 0]} rotation={[-Math.PI / 2, 0, 0]} material={material} renderOrder={4} raycast={() => null}>
      <planeGeometry args={[width, depth]} />
    </mesh>
  );
}
