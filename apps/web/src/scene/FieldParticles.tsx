import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { GpuFieldParticles } from '../lib/gpuFieldParticles';
import type { VolumeTextures } from './volume';

interface FieldParticlesProps {
  layout: Layout;
  frame: FieldFrame;
  volume: VolumeTextures;
  speed: number;
}

/** Fieldplay-style dense airflow: 36,864 GPU particles with fading line trails. */
export function FieldParticles({ layout, frame, volume, speed }: FieldParticlesProps) {
  const gl = useThree((state) => state.gl);
  // Created inside the effect (not useMemo) so React StrictMode's mount →
  // unmount → mount cycle builds a fresh engine instead of reusing a disposed one.
  const [particles, setParticles] = useState<GpuFieldParticles | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const frameRef = useRef(frame);
  frameRef.current = frame;

  useEffect(() => {
    const engine = new GpuFieldParticles(gl, layout);
    engine.updateField(frameRef.current, volume.tempTex, volume.airTex);
    setParticles(engine);
    return () => {
      engine.dispose();
      setParticles((current) => (current === engine ? null : current));
    };
  }, [gl, layout, volume]);

  useEffect(() => {
    particles?.updateField(frame, volume.tempTex, volume.airTex);
  }, [frame, particles, volume]);

  useFrame(({ clock }, delta) => {
    particles?.update(delta, clock.elapsedTime, speedRef.current);
  });

  return particles ? <primitive object={particles.object} /> : null;
}
