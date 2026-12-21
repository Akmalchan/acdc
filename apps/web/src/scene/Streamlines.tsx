import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import type { VolumeTextures } from './volume';
import { buildStreamlines, createStreamlineMaterial, flowSignature } from './streamlineMath';

interface StreamlinesProps {
  layout: Layout;
  frame: FieldFrame;
  volume: VolumeTextures;
  speed: number;
}

/**
 * RK4 streamlines through the solver velocity field. Rebuilt only when the
 * layout or the flow field (fan change / failure) changes; colours are sampled
 * from the live temperature volume every frame.
 */
export function Streamlines({ layout, frame, volume, speed }: StreamlinesProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const material = useMemo(() => createStreamlineMaterial(volume, layout), [volume, layout]);
  const emptyGeometry = useMemo(() => new THREE.BufferGeometry(), []);
  const stateRef = useRef<{ sig: number; layout: Layout | null; geometry: THREE.BufferGeometry | null }>({
    sig: NaN,
    layout: null,
    geometry: null,
  });
  const timeRef = useRef(0);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    const sig = flowSignature(frame);
    const state = stateRef.current;
    if (state.layout === layout && state.geometry && Math.abs(sig - state.sig) < 1e-4) return;
    const built = buildStreamlines(layout, frame);
    state.geometry?.dispose();
    state.geometry = built.geometry;
    state.sig = sig;
    state.layout = layout;
    if (meshRef.current) meshRef.current.geometry = built.geometry;
  }, [frame, layout]);

  useEffect(() => {
    return () => {
      stateRef.current.geometry?.dispose();
      material.dispose();
      emptyGeometry.dispose();
    };
  }, [material, emptyGeometry]);

  useFrame((_, delta) => {
    const factor = speedRef.current === 1 ? 1 : speedRef.current === 10 ? 1.45 : 2.1;
    timeRef.current += Math.min(delta, 0.05) * factor;
    material.uniforms.uTime.value = timeRef.current;
    material.uniforms.uTemp.value = volume.tempTex;
    material.uniforms.uRoom.value.set(layout.room.width, layout.room.height, layout.room.depth);
  });

  return (
    <group position={[-layout.room.width / 2, 0, -layout.room.depth / 2]}>
      <mesh ref={meshRef} geometry={emptyGeometry} material={material} frustumCulled={false} renderOrder={6} />
    </group>
  );
}
