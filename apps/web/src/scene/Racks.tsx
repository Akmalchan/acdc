import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Layout } from '@acdc/sim';
import type { FieldFrame, RackTelemetry } from '../lib/types';
import { tempToRgb } from './colormap';
import { rackFaces, rackSize, scenePos } from './geometry';
import { makeRackBackTexture, makeRackFrontTexture } from './textures';
import { sampleTemp } from './Room';

const LEDS_PER_RACK = 6;
const LED_SIZE = 0.034;

interface RackSlot {
  index: number;
  id: string;
  size: [number, number, number];
  center: [number, number, number];
  front: [number, number, number];
  back: [number, number, number];
  frontRotY: number;
  backRotY: number;
  frontW: number;
  backW: number;
  backRoom: [number, number, number];
  backNormal: [number, number];
  top: [number, number, number];
}

function buildSlots(layout: Layout): RackSlot[] {
  return layout.racks.map((rack, index) => {
    const size = rackSize(rack);
    const faces = rackFaces(rack);
    const [fx, fz] = faces.frontNormal;
    const [bx, bz] = faces.backNormal;
    const frontW = Math.abs(fz) > 0.5 ? size[0] : size[2];
    const backW = frontW;
    const c = scenePos(layout, rack.pos[0] + size[0] / 2, rack.pos[1] + size[1] / 2, rack.pos[2] + size[2] / 2);
    return {
      index,
      id: rack.id,
      size,
      center: c,
      front: scenePos(layout, faces.front[0] + fx * 0.014, faces.front[1], faces.front[2] + fz * 0.014),
      back: scenePos(layout, faces.back[0] + bx * 0.014, faces.back[1], faces.back[2] + bz * 0.014),
      frontRotY: Math.atan2(fx, fz),
      backRotY: Math.atan2(bx, bz),
      frontW,
      backW,
      backRoom: faces.back,
      backNormal: faces.backNormal,
      top: scenePos(layout, rack.pos[0] + size[0] / 2, rack.pos[1] + size[1] + 0.34, rack.pos[2] + size[2] / 2),
    };
  });
}

const STATUS_LED: Record<string, { color: [number, number, number]; rate: number }> = {
  ok: { color: [0.25, 0.95, 0.84], rate: 2.2 },
  warning: { color: [1.0, 0.72, 0.26], rate: 4.5 },
  throttling: { color: [1.0, 0.48, 0.16], rate: 8.0 },
  tripped: { color: [1.0, 0.16, 0.12], rate: 11.0 },
};

export function Racks({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const slots = useMemo(() => buildSlots(layout), [layout]);
  const n = slots.length;
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const frontRef = useRef<THREE.InstancedMesh>(null);
  const backRef = useRef<THREE.InstancedMesh>(null);
  const ledRef = useRef<THREE.InstancedMesh>(null);
  const [hovered, setHovered] = useState<number | null>(null);

  const frontTex = useMemo(() => makeRackFrontTexture(), []);
  const backTex = useMemo(() => makeRackBackTexture(), []);
  useEffect(() => () => { frontTex.dispose(); backTex.dispose(); }, [frontTex, backTex]);

  const edges = useMemo(() => {
    const verts: number[] = [];
    const corners = (s: RackSlot) => {
      const [sx, sy, sz] = s.size;
      const [cx, cy, cz] = s.center;
      const x0 = cx - sx / 2, x1 = cx + sx / 2;
      const y0 = cy - sy / 2, y1 = cy + sy / 2;
      const z0 = cz - sz / 2, z1 = cz + sz / 2;
      return [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    };
    const pairs = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (const s of slots) {
      const pts = corners(s);
      for (const [a, b] of pairs) verts.push(...pts[a], ...pts[b]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return g;
  }, [slots]);
  useEffect(() => () => edges.dispose(), [edges]);

  // Static instance matrices.
  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    const ledOffset = new THREE.Vector3();
    slots.forEach((s, i) => {
      if (bodyRef.current) {
        pos.set(...s.center);
        quat.identity();
        scale.set(...s.size);
        matrix.compose(pos, quat, scale);
        bodyRef.current.setMatrixAt(i, matrix);
      }
      if (frontRef.current) {
        pos.set(...s.front);
        euler.set(0, s.frontRotY, 0);
        quat.setFromEuler(euler);
        scale.set(s.frontW * 0.94, s.size[1] * 0.96, 1);
        matrix.compose(pos, quat, scale);
        frontRef.current.setMatrixAt(i, matrix);
      }
      if (backRef.current) {
        pos.set(...s.back);
        euler.set(0, s.backRotY, 0);
        quat.setFromEuler(euler);
        scale.set(s.backW * 0.94, s.size[1] * 0.96, 1);
        matrix.compose(pos, quat, scale);
        backRef.current.setMatrixAt(i, matrix);
      }
      if (ledRef.current) {
        euler.set(0, s.frontRotY, 0);
        quat.setFromEuler(euler);
        for (let k = 0; k < LEDS_PER_RACK; k++) {
          const lx = 0.397 * s.frontW;
          const ly = (0.36 - k * 0.14) * s.size[1];
          ledOffset.set(lx, ly, 0.01).applyQuaternion(quat);
          pos.set(s.front[0] + ledOffset.x, s.front[1] + ledOffset.y, s.front[2] + ledOffset.z);
          scale.set(LED_SIZE, LED_SIZE, 1);
          matrix.compose(pos, quat, scale);
          ledRef.current.setMatrixAt(i * LEDS_PER_RACK + k, matrix);
        }
      }
    });
    for (const ref of [bodyRef, frontRef, backRef, ledRef]) {
      if (ref.current) ref.current.instanceMatrix.needsUpdate = true;
    }
  }, [slots]);

  const telemetry = frame?.racks ?? [];
  const telemetryRef = useRef<RackTelemetry[]>(telemetry);
  telemetryRef.current = telemetry;
  const summaryRacks = frame?.summary.racks ?? [];
  const summaryRef = useRef(summaryRacks);
  summaryRef.current = summaryRacks;
  const frameRef = useRef<FieldFrame | null>(frame);
  frameRef.current = frame;

  // Colours: front tinted by inlet temperature, back by exhaust temperature.
  useEffect(() => {
    if (!frontRef.current || !backRef.current) return;
    const map = new Map(telemetry.map((t) => [t.id, t]));
    const color = new THREE.Color();
    slots.forEach((s, i) => {
      const reading = map.get(s.id);
      const inlet = reading?.inletTempC ?? 22;
      const [fr, fg, fb] = tempToRgb(inlet);
      // Half hardware grey, half temperature colour: the servers stay readable.
      color.setRGB(Math.min(1, 0.45 + fr * 0.6), Math.min(1, 0.45 + fg * 0.6), Math.min(1, 0.45 + fb * 0.6));
      frontRef.current!.setColorAt(i, color);
      let exhaust = inlet + 10;
      if (frameRef.current) {
        const sampled = sampleTemp(frameRef.current, s.backRoom[0] + s.backNormal[0] * 0.32, 1.35, s.backRoom[2] + s.backNormal[1] * 0.32);
        if (sampled !== null) exhaust = sampled;
      }
      const [br, bg, bb] = tempToRgb(exhaust);
      color.setRGB(0.4 + br * 0.6, 0.4 + bg * 0.6, 0.4 + bb * 0.6);
      backRef.current!.setColorAt(i, color);
    });
    if (frontRef.current.instanceColor) frontRef.current.instanceColor.needsUpdate = true;
    if (backRef.current.instanceColor) backRef.current.instanceColor.needsUpdate = true;
  }, [slots, telemetry]);

  // Blinking status LEDs.
  useFrame((state) => {
    if (!ledRef.current) return;
    const t = state.clock.elapsedTime;
    const map = new Map(telemetryRef.current.map((item) => [item.id, item]));
    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const s = slots[i];
      const reading = map.get(s.id);
      const status = reading?.status ?? 'ok';
      const led = STATUS_LED[status] ?? STATUS_LED.ok;
      for (let k = 0; k < LEDS_PER_RACK; k++) {
        const phase = i * 0.83 + k * 1.91;
        const wave = 0.5 + 0.5 * Math.sin(t * led.rate + phase);
        const b = status === 'ok' ? (k === 0 ? 0.95 : 0.3 + 0.7 * wave * wave) : 0.35 + 0.65 * wave;
        color.setRGB(led.color[0] * b, led.color[1] * b, led.color[2] * b);
        ledRef.current.setColorAt(i * LEDS_PER_RACK + k, color);
      }
    }
    if (ledRef.current.instanceColor) ledRef.current.instanceColor.needsUpdate = true;
  });

  const onMove = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (event.instanceId === undefined) return;
    if (hovered !== event.instanceId) setHovered(event.instanceId);
    document.body.style.cursor = 'pointer';
  };
  const onOut = () => {
    setHovered(null);
    document.body.style.cursor = '';
  };

  const hoveredSlot = hovered !== null ? slots[hovered] : undefined;
  const hoveredReading = hoveredSlot ? telemetry.find((t) => t.id === hoveredSlot.id) : undefined;
  const hoveredSummary = hoveredSlot ? summaryRacks.find((r) => r.id === hoveredSlot.id) : undefined;
  const hoveredLayout = hoveredSlot ? layout.racks[hoveredSlot.index] : undefined;
  const hoveredExhaust = hoveredSlot && frame
    ? sampleTemp(frame, hoveredSlot.backRoom[0] + hoveredSlot.backNormal[0] * 0.32, 1.35, hoveredSlot.backRoom[2] + hoveredSlot.backNormal[1] * 0.32)
    : null;
  const hoveredInlet = hoveredReading?.inletTempC ?? hoveredSummary?.inletC ?? 22;
  const hoveredState = hoveredReading?.status ?? hoveredSummary?.status ?? 'ok';
  const ratedKw = hoveredSummary?.ratedKw ?? hoveredLayout?.kw ?? 0;
  const powerKw = hoveredReading?.powerKw ?? hoveredSummary?.kw ?? 0;
  const util = ratedKw > 0 ? (powerKw / ratedKw) * 100 : 0;

  return (
    <group>
      {n > 0 && (
        <>
          <lineSegments geometry={edges} raycast={() => null}>
            <lineBasicMaterial color="#4a6270" transparent opacity={0.38} />
          </lineSegments>
          <instancedMesh ref={bodyRef} args={[undefined, undefined, n]} onPointerMove={onMove} onPointerOut={onOut}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#30383f" roughness={0.78} metalness={0.18} />
          </instancedMesh>
          <instancedMesh ref={frontRef} args={[undefined, undefined, n]} onPointerMove={onMove} onPointerOut={onOut}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial map={frontTex} toneMapped={false} />
          </instancedMesh>
          <instancedMesh ref={backRef} args={[undefined, undefined, n]} raycast={() => null}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial map={backTex} toneMapped={false} />
          </instancedMesh>
          <instancedMesh ref={ledRef} args={[undefined, undefined, n * LEDS_PER_RACK]} raycast={() => null}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial toneMapped={false} />
          </instancedMesh>
        </>
      )}
      {hoveredSlot && hoveredLayout && (
        <Html position={hoveredSlot.top} center style={{ pointerEvents: 'none' }}>
          <div className="scene-card">
            <span className="scene-card-title">{hoveredSlot.id}<em className={`scene-state ${hoveredState}`}>{hoveredState}</em></span>
            <div className="scene-card-row"><span>Inlet</span><b>{hoveredInlet.toFixed(1)} °C</b></div>
            <div className="scene-card-row"><span>Exhaust</span><b>{hoveredExhaust !== null ? `${hoveredExhaust.toFixed(1)} °C` : '—'}</b></div>
            <div className="scene-card-row"><span>Power</span><b>{powerKw.toFixed(1)} kW</b></div>
            <div className="scene-card-row"><span>Utilization</span><b>{util.toFixed(0)}%</b></div>
            <small>{hoveredSummary?.gpus ?? hoveredLayout.gpus ?? 8} GPUs · {hoveredLayout.priority ?? hoveredSummary?.priority ?? 'training'} · {hoveredLayout.preset ?? 'rack'}</small>
          </div>
        </Html>
      )}
    </group>
  );
}
