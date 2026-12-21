import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { analyzeLayout, scenePos } from './geometry';
import { makeAisleLabelTexture, makeTileTexture } from './textures';
import type { SceneView } from './geometry';

const FLOOR_TILE_M = 0.6;

const floorVertex = /* glsl */ `
  precision highp float;
  uniform vec2 uHalf;
  out vec3 vRoom;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vRoom = vec3(wp.x + uHalf.x, wp.y, wp.z + uHalf.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const floorFragment = /* glsl */ `
  precision highp float;
  in vec3 vRoom;
  uniform vec3 uRoom;
  uniform float uTile;
  out vec4 fragColor;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  void main() {
    vec2 p = vRoom.xz / uTile;
    vec2 f = fract(p);
    vec2 id = floor(p);
    float seam = smoothstep(0.0, 0.045, f.x) * smoothstep(0.0, 0.045, 1.0 - f.x)
               * smoothstep(0.0, 0.045, f.y) * smoothstep(0.0, 0.045, 1.0 - f.y);
    float tone = 0.82 + 0.36 * hash(id);
    // subtle brushed streak inside each tile
    float streak = 0.94 + 0.12 * hash(vec2(id.y, floor(f.x * 9.0)));
    vec3 tileCol = vec3(0.048, 0.070, 0.086) * tone * streak;
    vec3 grout = vec3(0.014, 0.021, 0.027);
    vec3 col = mix(grout, tileCol, seam);
    // cool ambient pool in the centre of the hall
    vec2 q = vRoom.xz / uRoom.xz - 0.5;
    col += vec3(0.020, 0.036, 0.046) * smoothstep(0.62, 0.0, length(q));
    fragColor = vec4(col, 1.0);
  }
`;

function Floor({ layout }: { layout: Layout }) {
  const { width, depth } = layout.room;
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: floorVertex,
        fragmentShader: floorFragment,
        uniforms: {
          uHalf: { value: new THREE.Vector2(width / 2, depth / 2) },
          uRoom: { value: new THREE.Vector3(width, layout.room.height, depth) },
          uTile: { value: FLOOR_TILE_M },
        },
      }),
    [width, depth, layout.room.height],
  );
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} material={material} raycast={() => null}>
      <planeGeometry args={[width, depth]} />
    </mesh>
  );
}

/** Open room: no walls, no ceiling. Only a thin floor outline marks the hall boundary. */
function Walls({ layout }: { layout: Layout }) {
  const { width, depth } = layout.room;
  const outline = useMemo(() => {
    const w = width / 2;
    const d = depth / 2;
    const pts = [
      new THREE.Vector3(-w, 0.02, -d), new THREE.Vector3(w, 0.02, -d),
      new THREE.Vector3(w, 0.02, -d), new THREE.Vector3(w, 0.02, d),
      new THREE.Vector3(w, 0.02, d), new THREE.Vector3(-w, 0.02, d),
      new THREE.Vector3(-w, 0.02, d), new THREE.Vector3(-w, 0.02, -d),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [width, depth]);
  return (
    <lineSegments geometry={outline} raycast={() => null}>
      <lineBasicMaterial color="#3e6b78" transparent opacity={0.7} />
    </lineSegments>
  );
}

function AisleMarkings({ layout }: { layout: Layout }) {
  const geo = useMemo(() => analyzeLayout(layout), [layout]);
  const textures = useMemo(() => {
    const cold = makeAisleLabelTexture('COLD AISLE', '#9bdcf2');
    const hot = makeAisleLabelTexture('HOT AISLE', '#f2ac82');
    return { cold, hot };
  }, []);
  const W = layout.room.width;
  const D = layout.room.depth;
  const aisles = [...geo.coldAisles, ...geo.hotAisles];
  return (
    <group>
      {aisles.map((aisle, i) => {
        const len = Math.max(1.6, aisle.end - aisle.start - 0.5);
        const xMid = (aisle.start + aisle.end) / 2 - W / 2;
        const z = aisle.center - D / 2;
        const cold = aisle.kind === 'cold';
        return (
          <group key={i}>
            <mesh position={[xMid, 0.006, z]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
              <planeGeometry args={[len, Math.min(aisle.width * 0.82, 3.2)]} />
              <meshBasicMaterial
                color={cold ? '#2f7fd0' : '#d0763a'}
                transparent
                opacity={cold ? 0.11 : 0.085}
                depthWrite={false}
              />
            </mesh>
            <mesh position={[xMid, 0.014, z]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
              <planeGeometry args={[Math.min(3.2, len), 0.8]} />
              <meshBasicMaterial
                map={cold ? textures.cold : textures.hot}
                transparent
                opacity={0.62}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function sampleTemp(frame: FieldFrame | null, x: number, y: number, z: number): number | null {
  if (!frame) return null;
  const ix = Math.min(frame.nx - 1, Math.max(0, Math.floor(x / frame.cell)));
  const iy = Math.min(frame.ny - 1, Math.max(0, Math.floor(y / frame.cell)));
  const iz = Math.min(frame.nz - 1, Math.max(0, Math.floor(z / frame.cell)));
  const idx = ix + frame.nx * (iy + frame.ny * iz);
  if (!frame.air[idx]) return null;
  return 10 + 50 * frame.field[idx * 4 + 3];
}

function FloorTiles({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const supply = useMemo(() => (layout.vents ?? []).filter((v) => v.kind === 'supply'), [layout]);
  const returns = useMemo(() => (layout.vents ?? []).filter((v) => v.kind === 'return'), [layout]);
  const supplyTex = useMemo(() => makeTileTexture('supply'), []);
  const returnTex = useMemo(() => makeTileTexture('return'), []);
  const tileMesh = useRef<THREE.InstancedMesh>(null);
  const returnMesh = useRef<THREE.InstancedMesh>(null);
  const shaftMesh = useRef<THREE.InstancedMesh>(null);
  const headMesh = useRef<THREE.InstancedMesh>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const W = layout.room.width;
  const D = layout.room.depth;

  const arrowVents = useMemo(() => supply.filter((v) => (v.airflow ?? 0) > 0), [supply]);

  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    const scale = new THREE.Vector3();
    if (tileMesh.current) {
      supply.forEach((v, i) => {
        pos.set(v.pos[0] + v.size[0] / 2 - W / 2, 0.02, v.pos[2] + v.size[2] / 2 - D / 2);
        scale.set(v.size[0] * 0.98, v.size[2] * 0.98, 1);
        matrix.compose(pos, quat, scale);
        tileMesh.current!.setMatrixAt(i, matrix);
      });
      tileMesh.current.instanceMatrix.needsUpdate = true;
    }
    if (returnMesh.current) {
      returns.forEach((v, i) => {
        pos.set(v.pos[0] + v.size[0] / 2 - W / 2, 0.02, v.pos[2] + v.size[2] / 2 - D / 2);
        scale.set(v.size[0] * 0.98, v.size[2] * 0.98, 1);
        matrix.compose(pos, quat, scale);
        returnMesh.current!.setMatrixAt(i, matrix);
      });
      returnMesh.current.instanceMatrix.needsUpdate = true;
    }
  }, [supply, returns, W, D]);

  useFrame((state) => {
    if (!shaftMesh.current || !headMesh.current) return;
    const t = state.clock.elapsedTime;
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    arrowVents.forEach((v, i) => {
      const flow = v.airflow ?? 0;
      const base = Math.min(1.35, 0.2 + flow * 0.85);
      const len = base * (0.93 + 0.07 * Math.sin(t * 2.2 + i * 1.3));
      const cx = v.pos[0] + v.size[0] / 2 - W / 2;
      const cz = v.pos[2] + v.size[2] / 2 - D / 2;
      pos.set(cx, 0.1 + len / 2, cz);
      scale.set(1, len, 1);
      matrix.compose(pos, quat, scale);
      shaftMesh.current!.setMatrixAt(i, matrix);
      pos.set(cx, 0.1 + len + 0.06, cz);
      scale.set(1, 1, 1);
      matrix.compose(pos, quat, scale);
      headMesh.current!.setMatrixAt(i, matrix);
    });
    shaftMesh.current.instanceMatrix.needsUpdate = true;
    headMesh.current.instanceMatrix.needsUpdate = true;
  });

  const hover = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (event.instanceId !== undefined) {
      setHovered(event.instanceId);
      document.body.style.cursor = 'pointer';
    }
  };
  const hoveredVent = hovered === null ? undefined : supply[hovered];
  const hoveredTemp = hoveredVent
    ? sampleTemp(frame, hoveredVent.pos[0] + hoveredVent.size[0] / 2, 0.3, hoveredVent.pos[2] + hoveredVent.size[2] / 2)
    : null;

  return (
    <group>
      {supply.length > 0 && (
        <instancedMesh
          ref={tileMesh}
          args={[undefined, undefined, supply.length]}
          onPointerMove={hover}
          onPointerOut={() => { setHovered(null); document.body.style.cursor = ''; }}
        >
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={supplyTex} color="#e9f6fa" />
        </instancedMesh>
      )}
      {returns.length > 0 && (
        <instancedMesh ref={returnMesh} args={[undefined, undefined, returns.length]} raycast={() => null}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={returnTex} color="#cfd8dc" />
        </instancedMesh>
      )}
      {arrowVents.length > 0 && (
        <group>
          <instancedMesh ref={shaftMesh} args={[undefined, undefined, arrowVents.length]} raycast={() => null}>
            <cylinderGeometry args={[0.013, 0.013, 1, 6]} />
            <meshBasicMaterial color="#63dcff" transparent opacity={0.85} toneMapped={false} />
          </instancedMesh>
          <instancedMesh ref={headMesh} args={[undefined, undefined, arrowVents.length]} raycast={() => null}>
            <coneGeometry args={[0.05, 0.14, 10]} />
            <meshBasicMaterial color="#7ce6ff" transparent opacity={0.9} toneMapped={false} />
          </instancedMesh>
        </group>
      )}
      {hoveredVent && (
        <Html position={scenePos(layout, hoveredVent.pos[0] + hoveredVent.size[0] / 2, 0.75, hoveredVent.pos[2] + hoveredVent.size[2] / 2)} center style={{ pointerEvents: 'none' }}>
          <div className="scene-card">
            <span className="scene-card-title">{hoveredVent.id}</span>
            <div className="scene-card-row"><span>Supply flow</span><b>{(hoveredVent.airflow ?? 0).toFixed(2)} m³/s</b></div>
            <div className="scene-card-row"><span>Air above tile</span><b>{hoveredTemp !== null ? `${hoveredTemp.toFixed(1)} °C` : '—'}</b></div>
            <small>Perforated supply tile</small>
          </div>
        </Html>
      )}
    </group>
  );
}

function Containment({ layout }: { layout: Layout }) {
  const boxes = layout.containment ?? [];
  const { width, depth } = layout.room;
  if (boxes.length === 0) return null;
  return (
    <group>
      {boxes.map((box, i) => {
        const [sx, sy, sz] = box.size;
        const cx = box.pos[0] + sx / 2 - width / 2;
        const cy = box.pos[1] + sy / 2;
        const cz = box.pos[2] + sz / 2 - depth / 2;
        return (
          <mesh key={i} position={[cx, cy, cz]} raycast={() => null}>
            <boxGeometry args={[sx, sy, sz]} />
            <meshBasicMaterial color="#6fd8f0" transparent opacity={0.1} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        );
      })}
    </group>
  );
}

export function RoomShell({ layout, view }: { layout: Layout; view: SceneView }) {
  return (
    <group>
      <Floor layout={layout} />
      <Walls layout={layout} />
      
      <AisleMarkings layout={layout} />
      <Containment layout={layout} />
    </group>
  );
}

export { FloorTiles, sampleTemp };
