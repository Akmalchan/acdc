import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import { analyzeLayout, cameraGoalFor } from './geometry';
import type { SceneView } from './geometry';

interface ControlsLike {
  target: THREE.Vector3;
  update: () => void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

/** Smoothly moves the camera to the selected preset and lets the operator orbit from there. */
export function CameraRig({ view, layout }: { view: SceneView; layout: Layout }) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as unknown as ControlsLike | null;
  const geo = useMemo(() => analyzeLayout(layout), [layout]);
  const goal = useMemo(() => cameraGoalFor(view, layout, geo), [view, layout, geo]);
  const anim = useRef({ active: false, pos: new THREE.Vector3(), target: new THREE.Vector3() });
  const initialized = useRef(false);

  useEffect(() => {
    anim.current.pos.set(...goal.position);
    anim.current.target.set(...goal.target);
    // Top-down uses a map-style frame (north = -z up the screen).
    // Always y-up: a map-style up vector made drags feel inverted in top-down.
    camera.up.set(0, 1, 0);
    if (!initialized.current && controls) {
      camera.position.copy(anim.current.pos);
      controls.target.copy(anim.current.target);
      camera.lookAt(anim.current.target);
      controls.update();
      initialized.current = true;
      anim.current.active = false;
    } else {
      anim.current.active = true;
    }
  }, [goal, view, camera, controls]);

  useEffect(() => {
    if (!controls?.addEventListener) return;
    const cancel = () => { anim.current.active = false; };
    controls.addEventListener('start', cancel);
    return () => controls.removeEventListener?.('start', cancel);
  }, [controls]);

  useFrame((_, delta) => {
    if (!anim.current.active || !controls) return;
    const k = 1 - Math.exp(-Math.min(delta, 0.05) * 5.5);
    camera.position.lerp(anim.current.pos, k);
    controls.target.lerp(anim.current.target, k);
    camera.lookAt(controls.target);
    controls.update();
    if (camera.position.distanceTo(anim.current.pos) < 0.05 && controls.target.distanceTo(anim.current.target) < 0.05) {
      anim.current.active = false;
    }
  });

  return null;
}
