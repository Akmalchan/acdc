import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { makeFanBladeTexture, makeGrilleTexture } from './textures';

const CHILLER_X = 3.7; // distance outside the +x wall
const HEADER_X = 1.45;
const PIPE_Y = 0.34;

interface ChillerSlot {
  id: string;
  status: 'running' | 'standby' | 'failed';
  capacityKw: number;
  z: number;
}

const STATUS_COLOR: Record<string, string> = {
  running: '#3fd4c8',
  standby: '#56656d',
  failed: '#ff5b4d',
};

function Pipe({
  from,
  to,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  color: string;
}) {
  const { position, quaternion, length } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return { position: a.clone().add(b).multiplyScalar(0.5), quaternion: q, length: len };
  }, [from, to]);
  return (
    <mesh position={position} quaternion={quaternion} raycast={() => null}>
      <cylinderGeometry args={[0.065, 0.065, length, 10]} />
      <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.88} />
    </mesh>
  );
}

export function Plant({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const W = layout.room.width;
  const D = layout.room.depth;
  const wallX = W / 2;
  const bladeTex = useMemo(() => makeFanBladeTexture(), []);
  const grilleTex = useMemo(() => makeGrilleTexture(), []);
  useEffect(() => () => { bladeTex.dispose(); grilleTex.dispose(); }, [bladeTex, grilleTex]);
  const bladeRefs = useRef<Array<THREE.Mesh | null>>([]);

  const chillers = useMemo<ChillerSlot[]>(() => {
    const source = layout.chillers && layout.chillers.length > 0
      ? layout.chillers
      : [{ id: 'CH-01', capacityKw: 1000, status: 'running' as const }];
    const n = source.length;
    const spacing = 2.9;
    return source.map((c, i) => {
      const live = frame?.summary.chillers.find((item) => item.id === c.id);
      return {
        id: c.id,
        status: (live?.status as ChillerSlot['status']) ?? c.status ?? 'running',
        capacityKw: live?.capacityKw ?? c.capacityKw ?? 1000,
        z: (i - (n - 1) / 2) * spacing,
      };
    });
  }, [layout.chillers, frame?.summary.chillers]);

  const loops = layout.cduLoops ?? [];
  const zMin = Math.min(-D * 0.32, (chillers[0]?.z ?? 0) - 1.6);
  const zMax = Math.max(D * 0.32, (chillers[chillers.length - 1]?.z ?? 0) + 1.6);
  const headerColor = chillers.some((c) => c.status === 'running') ? STATUS_COLOR.running : STATUS_COLOR.standby;

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    chillers.forEach((c, i) => {
      const blade = bladeRefs.current[i];
      if (blade && c.status === 'running') blade.rotation.z -= dt * 6.5;
    });
  });

  const padW = 5.8;
  const padD = zMax - zMin + 2.4;
  const padZ = (zMin + zMax) / 2;

  return (
    <group>
      {/* plant pad */}
      <mesh position={[wallX + padW / 2 + 0.3, 0.008, padZ]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <planeGeometry args={[padW, padD]} />
        <meshBasicMaterial color="#0b1318" />
      </mesh>
      {/* chillers */}
      {chillers.map((c, i) => {
        const x = wallX + CHILLER_X;
        const color = STATUS_COLOR[c.status] ?? STATUS_COLOR.standby;
        return (
          <group key={c.id} position={[x, 0, c.z]}>
            <mesh position={[0, 0.09, 0]} raycast={() => null}>
              <boxGeometry args={[2.8, 0.18, 2.0]} />
              <meshStandardMaterial color="#283137" roughness={0.8} metalness={0.2} />
            </mesh>
            <mesh position={[0, 0.9, 0]} raycast={() => null}>
              <boxGeometry args={[2.6, 1.45, 1.8]} />
              <meshStandardMaterial color="#9aa6ab" roughness={0.55} metalness={0.35} />
            </mesh>
            {/* top fan */}
            <mesh position={[0, 1.635, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
              <torusGeometry args={[0.58, 0.045, 8, 26]} />
              <meshStandardMaterial color="#39444a" roughness={0.5} metalness={0.5} />
            </mesh>
            <mesh
              ref={(mesh) => { bladeRefs.current[i] = mesh; }}
              position={[0, 1.66, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              raycast={() => null}
            >
              <planeGeometry args={[1.12, 1.12]} />
              <meshBasicMaterial map={bladeTex} transparent alphaTest={0.08} depthWrite={false} color="#aeb9be" />
            </mesh>
            {/* status bar facing the hall */}
            <mesh position={[-1.315, 0.95, 0.55]} raycast={() => null}>
              <boxGeometry args={[0.03, 0.8, 0.09]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
            {/* stub to header */}
            <Pipe from={[-1.3, PIPE_Y, 0]} to={[HEADER_X - CHILLER_X, PIPE_Y, 0]} color={color} />
          </group>
        );
      })}
      {/* header and wall feed */}
      {chillers.length > 0 && (
        <>
          <Pipe from={[wallX + HEADER_X, PIPE_Y, chillers[0].z]} to={[wallX + HEADER_X, PIPE_Y, chillers[chillers.length - 1].z]} color={headerColor} />
          <Pipe from={[wallX + HEADER_X, PIPE_Y, 0]} to={[wallX, PIPE_Y, 0]} color={headerColor} />
        </>
      )}
      {/* CDUs */}
      {loops.map((loop, i) => {
        const x = wallX + 1.95;
        const z = (chillers[chillers.length - 1]?.z ?? 0) + 1.9 + i * 2.0;
        const live = frame?.summary.loops.find((l) => l.id === loop.id);
        const color = live && live.pumpPercent <= 0 ? '#ff5b4d' : '#58e1d4';
        return (
          <group key={loop.id} position={[x, 0, z]}>
            <mesh position={[0, 0.78, 0]} raycast={() => null}>
              <boxGeometry args={[1.25, 1.45, 1.5]} />
              <meshStandardMaterial color="#3d5d66" roughness={0.55} metalness={0.35} />
            </mesh>
            <mesh position={[0, 1.52, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
              <planeGeometry args={[0.95, 1.15]} />
              <meshBasicMaterial map={grilleTex} color="#9aa6ab" />
            </mesh>
            <mesh position={[-0.635, 0.9, 0.45]} raycast={() => null}>
              <boxGeometry args={[0.03, 0.7, 0.09]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
            <Pipe from={[-0.6, PIPE_Y, 0]} to={[wallX - x, PIPE_Y, 0]} color={color} />
          </group>
        );
      })}
    </group>
  );
}

export { CHILLER_X, HEADER_X };
