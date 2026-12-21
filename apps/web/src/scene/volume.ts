import * as THREE from 'three';
import type { FieldFrame } from '../lib/types';

/**
 * 3D textures shared by every volume-aware shader in the scene:
 *   - temp: air temperature in °C as an 8-bit R32 texture (10 + 50·(r/255)),
 *           filterable everywhere and re-uploaded from the solver frame each tick.
 *   - air:  1 on air cells, 0 on solids (racks, air units, containment), so the
 *           slice plane and iso-surface cut around physical objects.
 */
export class VolumeTextures {
  nx = 1;
  ny = 1;
  nz = 1;
  cell = 0.5;
  width = 1;
  height = 1;
  depth = 1;
  tempData = new Uint8Array(1);
  airData = new Uint8Array([255]);
  tempTex: THREE.Data3DTexture;
  airTex: THREE.Data3DTexture;
  private airSignature = -1;

  constructor() {
    this.tempTex = this.makeTexture(this.tempData, 1, 1, 1);
    this.airTex = this.makeTexture(this.airData, 1, 1, 1);
  }

  private makeTexture(data: Uint8Array, nx: number, ny: number, nz: number): THREE.Data3DTexture {
    const tex = new THREE.Data3DTexture(data, nx, ny, nz);
    tex.format = THREE.RedFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
  }

  update(frame: FieldFrame): void {
    const { nx, ny, nz, cell, field, air } = frame;
    if (nx !== this.nx || ny !== this.ny || nz !== this.nz) {
      this.nx = nx;
      this.ny = ny;
      this.nz = nz;
      this.cell = cell;
      this.tempTex.dispose();
      this.airTex.dispose();
      this.tempData = new Uint8Array(nx * ny * nz);
      this.airData = new Uint8Array(nx * ny * nz);
      this.tempTex = this.makeTexture(this.tempData, nx, ny, nz);
      this.airTex = this.makeTexture(this.airData, nx, ny, nz);
      this.airSignature = -1;
    }
    this.cell = cell;
    const n = nx * ny * nz;
    const temp = this.tempData;
    for (let i = 0; i < n; i++) {
      // field alpha packs (T - 10) / 50
      const a = field[i * 4 + 3];
      const b = Math.round(a * 255);
      temp[i] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
    this.tempTex.needsUpdate = true;

    // Solids only change when the layout changes; detect cheaply with a checksum.
    let sig = 0;
    for (let i = 0; i < n; i++) sig = (sig * 31 + air[i]) | 0;
    if (sig !== this.airSignature) {
      this.airSignature = sig;
      for (let i = 0; i < n; i++) this.airData[i] = air[i] ? 255 : 0;
      this.airTex.needsUpdate = true;
    }
  }

  dispose(): void {
    this.tempTex.dispose();
    this.airTex.dispose();
  }
}
