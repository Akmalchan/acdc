import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { facingVec, scenePos, unitCenter } from './geometry';
import { makeFanBladeTexture, makeGrilleTexture } from './textures';

interface UnitSlot {
  id: string;
  center: [number, number, number];
  rotY: number;
  localW: number;
  localD: number;
  sy: number;
  top: [number, number, number];
}

export function Crahs({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const units = layout.airUnits;
  const slots = useMemo<UnitSlot[]>(
    () =>
      units.map((unit) => {
        const c = unitCenter(unit);
        const [fx, fz] = facingVec(unit.facing);
        const localW = Math.abs(fx) > 0.5 ? unit.size[2] : unit.size[0];
        const localD = Math.abs(fx) > 0.5 ? unit.size[0] : unit.size[2];
        return {
          id: unit.id,
          center: scenePos(layout, c[0], c[1], c[2]),
          rotY: Math.atan2(fx, fz),
          localW,
          localD,
          sy: unit.size[1],
          top: scenePos(layout, c[0], unit.pos[1] + unit.size[1] + 0.36, c[2]),
        };
      }),
    [units, layout],
  );

  const bladeTex = useMemo(() => makeFanBladeTexture(), []);
  const grilleTex = useMemo(() => makeGrilleTexture(), []);
  useEffect(() => () => { bladeTex.dispose(); grilleTex.dispose(); }, [bladeTex, grilleTex]);

  const bladeRefs = useRef<Array<THREE.Mesh | null>>([]);
  const airUnits = frame?.summary.airUnits ?? [];
  const airUnitsRef = useRef(airUnits);
  airUnitsRef.current = airUnits;
  const [hovered, setHovered] = useState<number | null>(null);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const summary = airUnitsRef.current;
    for (let i = 0; i < units.length; i++) {
      const reading = summary[i];
      const fanPercent = reading?.fanPercent ?? units[i].fanPercent ?? 100;
      const airflow = reading?.airflowM3s;
      const failed = fanPercent <= 0 || (airflow !== undefined && airflow <= 0.001);
      const speed = failed ? 0 : (fanPercent / 100) * 10;
      for (let f = 0; f < 4; f++) {
        const blade = bladeRefs.current[i * 4 + f];
        if (blade) blade.rotation.z -= dt * speed * (f % 2 === 0 ? 1 : -1);
      }
    }
  });

  const onMove = (event: ThreeEvent<PointerEvent>, index: number) => {
    event.stopPropagation();
    if (hovered !== index) setHovered(index);
    document.body.style.cursor = 'pointer';
  };
  const onOut = () => {
    setHovered(null);
    document.body.style.cursor = '';
  };

  const hoveredSlot = hovered !== null ? slots[hovered] : undefined;
  const hoveredReading = hovered !== null ? airUnits[hovered] : undefined;
  const hoveredLayout = hovered !== null ? units[hovered] : undefined;
  const failed = hoveredReading
    ? hoveredReading.fanPercent <= 0 || hoveredReading.airflowM3s <= 0.001
    : false;
  const capUsed = hoveredReading && hoveredReading.capacityKw > 0
    ? (hoveredReading.removedKw / hoveredReading.capacityKw) * 100
    : 0;

  return (
    <group>
      {units.map((unit, i) => {
        const s = slots[i];
        // 2 x 2 grid of large EC plug fans filling the supply face.
        const fanR = Math.min(s.localW * 0.2, s.sy * 0.14);
        const fanY = s.sy * 0.09;
        const fanX = s.localW * 0.22;
        const fanDy = fanR * 1.12;
        return (
          <group key={unit.id} position={s.center} rotation={[0, s.rotY, 0]}>
            <mesh onPointerMove={(e) => onMove(e, i)} onPointerOut={onOut}>
              <boxGeometry args={[s.localW, s.sy, s.localD]} />
              <meshStandardMaterial color="#7f8b90" roughness={0.6} metalness={0.3} />
            </mesh>
            {/* plinth */}
            <mesh position={[0, -s.sy / 2 + 0.08, 0]} raycast={() => null}>
              <boxGeometry args={[s.localW + 0.06, 0.16, s.localD + 0.06]} />
              <meshStandardMaterial color="#283137" roughness={0.8} metalness={0.2} />
            </mesh>
            {/* top cap + return grille */}
            <mesh position={[0, s.sy / 2 + 0.015, 0]} raycast={() => null}>
              <boxGeometry args={[s.localW + 0.04, 0.06, s.localD + 0.04]} />
              <meshStandardMaterial color="#d4dde0" roughness={0.5} metalness={0.3} />
            </mesh>
            <mesh position={[0, s.sy / 2 + 0.052, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
              <planeGeometry args={[s.localW * 0.8, s.localD * 0.78]} />
              <meshBasicMaterial map={grilleTex} color="#9aa6ab" />
            </mesh>
            {/* dark supply-face recess */}
            <mesh position={[0, fanY, s.localD / 2 + 0.004]} raycast={() => null}>
              <planeGeometry args={[s.localW * 0.86, s.sy * 0.62]} />
              <meshBasicMaterial color="#141b1f" />
            </mesh>
            {/* four spinning supply fans */}
            {[0, 1, 2, 3].map((f) => {
              const x = f % 2 === 0 ? -fanX : fanX;
              const y = fanY + (f < 2 ? fanDy : -fanDy);
              return (
                <group key={f} position={[x, y, s.localD / 2 + 0.03]}>
                  <mesh raycast={() => null}>
                    <torusGeometry args={[fanR, 0.035, 8, 28]} />
                    <meshStandardMaterial color="#39444a" roughness={0.5} metalness={0.5} />
                  </mesh>
                  <mesh
                    ref={(mesh) => { bladeRefs.current[i * 4 + f] = mesh; }}
                    raycast={() => null}
                  >
                    <planeGeometry args={[fanR * 2, fanR * 2]} />
                    <meshBasicMaterial map={bladeTex} transparent alphaTest={0.08} depthWrite={false} />
                  </mesh>
                </group>
              );
            })}
            {/* front status light bar */}
            <mesh position={[0, -s.sy / 2 + 0.24, s.localD / 2 + 0.012]} raycast={() => null}>
              <boxGeometry args={[s.localW * 0.86, 0.045, 0.012]} />
              <meshBasicMaterial
                color={
                  hovered === i
                    ? '#58e1d4'
                    : (airUnits[i] && (airUnits[i].fanPercent <= 0 || airUnits[i].airflowM3s <= 0.001))
                      ? '#ff5b4d'
                      : '#3fb6ae'
                }
                toneMapped={false}
              />
            </mesh>
          </group>
        );
      })}
      {hoveredSlot && hoveredLayout && (
        <Html position={hoveredSlot.top} center style={{ pointerEvents: 'none' }}>
          <div className="scene-card">
            <span className="scene-card-title">
              {hoveredSlot.id}
              <em className={`scene-state ${failed ? 'tripped' : 'ok'}`}>{failed ? 'fan failed' : 'running'}</em>
            </span>
            <div className="scene-card-row"><span>Airflow</span><b>{(hoveredReading?.airflowM3s ?? hoveredLayout.airflow ?? 0).toFixed(1)} m³/s</b></div>
            <div className="scene-card-row"><span>Supply temp</span><b>{(hoveredReading?.supplyTempC ?? hoveredLayout.supplySetpointC ?? 18).toFixed(1)} °C</b></div>
            <div className="scene-card-row"><span>Return temp</span><b>{hoveredReading ? `${hoveredReading.returnTempC.toFixed(1)} °C` : '—'}</b></div>
            <div className="scene-card-row"><span>Capacity used</span><b>{capUsed.toFixed(0)}%</b></div>
            <div className="scene-card-row"><span>Fan speed</span><b>{(hoveredReading?.fanPercent ?? hoveredLayout.fanPercent ?? 100).toFixed(0)}%</b></div>
            <small>{(hoveredLayout.capacityKw ?? hoveredReading?.capacityKw ?? 0).toFixed(0)} kW cooling capacity</small>
          </div>
        </Html>
      )}
    </group>
  );
}
