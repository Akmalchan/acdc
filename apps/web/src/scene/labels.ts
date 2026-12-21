import * as THREE from 'three';

export interface LabelItem {
  text: string;
  /** CSS colour for text and border. */
  color: string;
  /** World position of the billboard centre. */
  position: [number, number, number];
  /** World-space width and height in metres. */
  size?: [number, number];
}

const CAPACITY = 96;
const COLS = 3;
const CELL_W = 340;
const CELL_H = 46;

const vertexShader = /* glsl */ `
  precision highp float;
  in vec3 aOffset;
  in vec2 aSize;
  in vec4 aUvRect;
  in float aOpacity;
  out vec2 vUv;
  out float vOpacity;
  void main() {
    vec4 mv = viewMatrix * vec4(aOffset, 1.0);
    mv.xy += position.xy * aSize;
    gl_Position = projectionMatrix * mv;
    vUv = aUvRect.xy + (position.xy + 0.5) * aUvRect.zw;
    // Fade tags that are almost touching the camera so they never wall off the view.
    vOpacity = aOpacity * smoothstep(0.9, 2.4, distance(cameraPosition, aOffset));
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  in vec2 vUv;
  in float vOpacity;
  uniform sampler2D uMap;
  out vec4 fragColor;
  void main() {
    vec4 t = texture(uMap, vUv);
    fragColor = vec4(t.rgb, t.a * vOpacity);
  }
`;

/**
 * One instanced billboard mesh for every name tag in the scene (racks, CRAHs,
 * chillers). All labels are drawn into a single canvas atlas and uploaded only
 * when their text changes, so a 32-rack hall costs one draw call.
 */
export class LabelAtlas {
  readonly mesh: THREE.Mesh;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private geometry: THREE.InstancedBufferGeometry;
  private material: THREE.ShaderMaterial;
  private aOffset: THREE.InstancedBufferAttribute;
  private aSize: THREE.InstancedBufferAttribute;
  private aUvRect: THREE.InstancedBufferAttribute;
  private aOpacity: THREE.InstancedBufferAttribute;
  private lastKey = '';
  private disposed = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    // Fixed-size atlas: resizing a canvas after its WebGL texture is allocated
    // garbles the labels, and the label count now changes from frame to frame.
    this.canvas.width = COLS * CELL_W;
    this.canvas.height = Math.ceil(CAPACITY / COLS) * CELL_H;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    const plane = new THREE.PlaneGeometry(1, 1);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = plane.index;
    this.geometry.setAttribute('position', plane.attributes.position);
    this.aOffset = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
    this.aUvRect = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
    this.aOpacity = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
    this.geometry.setAttribute('aOffset', this.aOffset);
    this.geometry.setAttribute('aSize', this.aSize);
    this.geometry.setAttribute('aUvRect', this.aUvRect);
    this.geometry.setAttribute('aOpacity', this.aOpacity);
    this.geometry.instanceCount = 0;

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { uMap: { value: this.texture } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  setItems(items: LabelItem[]): void {
    // StrictMode may dispose then reuse this instance; three.js re-uploads on demand.
    if (this.disposed) { this.disposed = false; this.lastKey = ''; }
    const list = items.slice(0, CAPACITY);
    const key = list.map((i) => `${i.text}|${i.color}|${i.position[0].toFixed(2)},${i.position[1].toFixed(2)},${i.position[2].toFixed(2)}`).join(';');
    if (key === this.lastKey) return;
    this.lastKey = key;

    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 19px "JetBrains Mono", "SFMono-Regular", Consolas, monospace';

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const cx = (i % COLS) * CELL_W;
      const cy = Math.floor(i / COLS) * CELL_H;
      const u0 = (cx + 1) / cw;
      const vBottom = 1 - (cy + CELL_H - 1) / ch;
      const du = (CELL_W - 2) / cw;
      const dv = (CELL_H - 2) / ch;

      this.aOffset.setXYZ(i, item.position[0], item.position[1], item.position[2]);
      const [w, h] = item.size ?? [1.5, 0.21];
      this.aSize.setXY(i, w, h);
      this.aUvRect.setXYZW(i, u0, vBottom, du, dv);
      this.aOpacity.setX(i, 1);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cx + 2, cy + 2, CELL_W - 4, CELL_H - 4, 9);
      ctx.fillStyle = 'rgba(6, 12, 17, 0.66)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = item.color;
      ctx.globalAlpha = 0.55;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, cx + CELL_W / 2, cy + CELL_H / 2 + 1);
      ctx.restore();
    }

    this.geometry.instanceCount = list.length;
    this.aOffset.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aUvRect.needsUpdate = true;
    this.aOpacity.needsUpdate = true;
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.disposed = true;
    this.texture.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
