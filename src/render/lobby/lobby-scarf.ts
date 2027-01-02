import * as THREE from 'three';

const ROWS = 30;
const COLS = 5;
/** 帯ごとの、長さ、根元の幅、先の幅、風への遅れ、付け根(首からのずれ) */
const BANDS = [
  { length: 1.02, from: 0.075, to: 0.2, lag: 0, at: [-0.03, 0.01, -0.075], rise: 0.1 },
  { length: 0.74, from: 0.06, to: 0.15, lag: 1.7, at: [-0.055, -0.015, -0.06], rise: -0.16 },
] as const;

/** 首に巻いた赤い布の端。扉から入る風になびく。布の点は少ないので、毎コマ計算で動かす */
export class LobbyScarf {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly at = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly across = new THREE.Vector3();

  constructor() {
    const geometry = new THREE.BufferGeometry();
    const count = ROWS * COLS * BANDS.length;
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const color = new Float32Array(count * 3);
    const index: number[] = [];
    BANDS.forEach((_, b) => {
      const base = b * ROWS * COLS;
      for (let i = 0; i < ROWS; i += 1) {
        for (let j = 0; j < COLS; j += 1) {
          // 縁と先ほど、日に焼けて黒ずむ
          const worn = 0.72 + 0.28 * Math.sin((j / (COLS - 1)) * Math.PI) - 0.3 * (i / (ROWS - 1)) ** 2;
          color.set([worn, worn, worn], (base + i * COLS + j) * 3);
          if (i === ROWS - 1 || j === COLS - 1) continue;
          const a = base + i * COLS + j;
          index.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1);
        }
      }
    });
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      name: 'lobby:scarf', color: 0x9a2114, roughness: 0.86, metalness: 0, side: THREE.DoubleSide, vertexColors: true,
    }));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** neck=首の今の位置と、休めからの回転 */
  update(t: number, neck: { readonly p: THREE.Vector3; readonly d: THREE.Quaternion }): void {
    const position = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const { at, along, across } = this;
    const gust = 0.5 + 0.5 * Math.sin(t * 0.47) * Math.sin(t * 0.31 + 1);
    BANDS.forEach((band, b) => {
      at.fromArray(band.at).applyQuaternion(neck.d).add(neck.p);
      const step = band.length / (ROWS - 1);
      for (let i = 0; i < ROWS; i += 1) {
        const k = i / (ROWS - 1);
        const w = t * 4.1 - k * 5.4 + band.lag;
        const loose = Math.min(1, k * 1.9);
        // 風は扉から吹き込み、画面の左の奥へ流れる。付け根ほど重く垂れる
        along.set(
          -0.98,
          0.1 + band.rise + gust * 0.2 - 0.62 * (1 - loose) + Math.sin(w) * 0.5 * loose + Math.sin(w * 1.7 + 0.6) * 0.16 * loose,
          -0.34 + Math.cos(w * 0.72 + 0.4) * 0.5 * loose,
        ).normalize();
        across.set(0.1, 1, 0.34 + Math.sin(w * 0.8 + k * 2) * 0.75 * loose);
        across.addScaledVector(along, -across.dot(along)).normalize();
        const half = (band.from + (band.to - band.from) * Math.sqrt(k)) / 2;
        for (let j = 0; j < COLS; j += 1) {
          const u = (j / (COLS - 1)) * 2 - 1;
          // 先はまっすぐ切らず、斜めに裂けた形にする
          const notch = i === ROWS - 1 ? (Math.abs(u + 0.25) - 0.9) * 0.1 : 0;
          const cup = (1 - u * u) * 0.014 * Math.sin(w * 0.9 + 1.2);
          position.setXYZ(
            b * ROWS * COLS + i * COLS + j,
            at.x + across.x * half * u + along.x * notch,
            at.y + across.y * half * u + along.y * notch + cup,
            at.z + across.z * half * u + along.z * notch + cup,
          );
        }
        at.addScaledVector(along, step);
      }
    });
    position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
