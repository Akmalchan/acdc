import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { GizmoHelper, GizmoViewport, OrbitControls } from '@react-three/drei';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import type { SceneView } from '../scene/geometry';
import { RoomShell, FloorTiles } from '../scene/Room';
import { Racks } from '../scene/Racks';
import { Crahs } from '../scene/Crahs';
import { Plant } from '../scene/Plant';
import { SceneLabels } from '../scene/SceneLabels';
import { Streamlines } from '../scene/Streamlines';
import { FieldParticles } from '../scene/FieldParticles';
import { SlicePlane } from '../scene/SlicePlane';
import { CameraRig } from '../scene/CameraRig';
import { VolumeTextures } from '../scene/volume';

export type { SceneView };

export interface SceneLayers {
  particles: boolean;
  streamlines: boolean;
  slice: boolean;
  iso: boolean;
}

export interface TwinSceneProps {
  layout: Layout;
  frame: FieldFrame | null;
  speed: number;
  view?: SceneView;
  layers?: Partial<SceneLayers>;
  /** Legacy alias for layers.streamlines. */
  showFog?: boolean;
}

export function TwinScene({ layout, frame, speed, view = 'overview', layers, showFog }: TwinSceneProps) {
  const activeView: SceneView = view === 'orbit' ? 'overview' : view;
  const showParticles = layers?.particles ?? true;
  const showStreamlines = layers?.streamlines ?? showFog ?? false;
  const showSlice = layers?.slice ?? false;

  const volume = useMemo(() => new VolumeTextures(), []);
  useEffect(() => () => volume.dispose(), [volume]);
  useEffect(() => {
    if (frame) volume.update(frame);
  }, [frame, volume]);

  return (
    <Canvas
      dpr={[1, 1.5]}
      camera={{ fov: 42, position: [25, 18, 27], near: 0.1, far: 400 }}
      gl={{ antialias: false, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => gl.setClearColor('#070c11')}
    >
      <color attach="background" args={['#070c11']} />
      <fog attach="fog" args={['#070c11', 46, 120]} />
      <ambientLight intensity={0.5} />
      <hemisphereLight args={['#cfe8f0', '#141b20', 0.85]} />
      <directionalLight position={[10, 18, 8]} intensity={1.55} color="#e8f4f8" />
      <directionalLight position={[-12, 9, -12]} intensity={0.45} color="#6fb8c8" />

      <RoomShell layout={layout} view={activeView} />
      <FloorTiles layout={layout} frame={frame} />
      <Racks layout={layout} frame={frame} />
      <Crahs layout={layout} frame={frame} />
      <Plant layout={layout} frame={frame} />
      <SceneLabels layout={layout} frame={frame} />

      {frame && showParticles && <FieldParticles layout={layout} frame={frame} volume={volume} speed={speed} />}
      {frame && showStreamlines && <Streamlines layout={layout} frame={frame} volume={volume} speed={speed} />}
      {frame && showSlice && <SlicePlane layout={layout} volume={volume} />}

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={1.5}
        maxDistance={90}
        minPolarAngle={0}
        maxPolarAngle={Math.PI / 2.15}
        screenSpacePanning={false}
        target={[0, 1, 0]}
      />
      <TargetClamp layout={layout} />
      {/* Blender-style navigation gizmo: click an axis to snap the view (Y = top-down). */}
      <GizmoHelper alignment="top-right" margin={[64, 118]} renderPriority={2}>
        <GizmoViewport
          axisColors={['#ff5b6b', '#5b8cff', '#7be07b']}
          labels={['X', 'Z', 'Y']}
          hideNegativeAxes
          labelColor="#0b0d10"
          axisHeadScale={1}
          scale={44}
        />
      </GizmoHelper>
      <CameraRig view={activeView} layout={layout} />

      <EffectComposer multisampling={0}>
        <Bloom intensity={0.62} luminanceThreshold={0.5} luminanceSmoothing={0.4} mipmapBlur />
      </EffectComposer>
    </Canvas>
  );
}

/** Keeps the orbit target on the hall floor area so panning never slides under the floor or off the map. */
function TargetClamp({ layout }: { layout: Layout }) {
  const controls = useThree((state) => state.controls) as unknown as { target: THREE.Vector3; addEventListener?: (t: string, l: () => void) => void; removeEventListener?: (t: string, l: () => void) => void } | null;
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const hw = layout.room.width / 2 + 4;
    const hd = layout.room.depth / 2 + 4;
    const clamp = () => {
      const t = controls.target;
      t.x = Math.min(hw, Math.max(-hw, t.x));
      t.z = Math.min(hd, Math.max(-hd, t.z));
      t.y = Math.min(3, Math.max(0, t.y));
    };
    controls.addEventListener('change', clamp);
    return () => controls.removeEventListener?.('change', clamp);
  }, [controls, layout]);
  return null;
}
