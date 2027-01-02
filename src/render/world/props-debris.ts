import * as THREE from 'three';

/** 同時に残す破片の数。足りなくなったら古い物から使い回す */
const PIECES = 128;
const VERTS = 24;
const LIFE_S = 5;
const FADE_S = 0.6;

type Shape = 'plank' | 'sheet' | 'lump' | 'plate';

/** 破片1つの元になる、壊れた物の表面の1点 */
export interface DebrisSample {
  readonly uv: readonly [number, number];
  readonly tint: readonly [number, number, number, number];
  readonly fx: readonly [number, number, number, number];
  readonly layer: string;
}

interface Piece {
  life: number;
  rest: boolean;
  floor: number;
  readonly size: THREE.Vector3;
  /** 8つの角のずれ。揃った直方体に見せない */
  readonly chip: Float32Array;
  readonly at: THREE.Vector3;
  readonly speed: THREE.Vector3;
  readonly turn: THREE.Quaternion;
  readonly axis: THREE.Vector3;
  spin: number;
}

function shapeOf(layer: string): Shape {
  if (/wood|timber|plank|bark|plywood|wineBarrel|bench|stump|crate/i.test(layer)) return 'plank';
  if (/card|canvas|cloth|burlap/i.test(layer)) return 'sheet';
  if (/rock|brick|concrete|plaster|sand|masonry|soil|jersey/i.test(layer)) return 'lump';
  return 'plate';
}

/**
 * 壊れた物の破片。壊れた物と同じ材質で描くので、木箱からは同じ木の板が飛ぶ。
 * 物理は通さず、床の高さだけで跳ね返す。動いている間だけ頂点を書き換える。
 */
export class PropDebris {
  readonly mesh: THREE.Mesh;
  private readonly pieces: Piece[] = [];
  private readonly corners = new Float32Array(VERTS * 3);
  private readonly faces = new Float32Array(VERTS * 3);
  private next = 0;
  private alive = 0;
  private readonly m = new THREE.Matrix3();
  private readonly v = new THREE.Vector3();
  private readonly step = new THREE.Quaternion();
  private readonly m4 = new THREE.Matrix4();

  constructor(material: THREE.Material) {
    const cube = new THREE.BoxGeometry(1, 1, 1);
    this.corners.set(cube.getAttribute('position').array as Float32Array);
    this.faces.set(cube.getAttribute('normal').array as Float32Array);
    const from = cube.index!.array;
    const index = new Uint16Array(PIECES * from.length);
    for (let p = 0; p < PIECES; p += 1) for (let i = 0; i < from.length; i += 1) index[p * from.length + i] = from[i]! + p * VERTS;
    cube.dispose();
    const g = new THREE.BufferGeometry();
    const add = (name: string, array: Float32Array | Int8Array | Uint8Array | Int16Array, size: number, normalized: boolean): void => {
      g.setAttribute(name, new THREE.BufferAttribute(array, size, normalized).setUsage(THREE.DynamicDrawUsage));
    };
    add('position', new Float32Array(PIECES * VERTS * 3), 3, false);
    add('normal', new Int8Array(PIECES * VERTS * 4), 4, true);
    add('uv', new Int16Array(PIECES * VERTS * 2), 2, false);
    add('aTint', new Uint8Array(PIECES * VERTS * 4), 4, true);
    add('aFx', new Uint8Array(PIECES * VERTS * 4), 4, false);
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'world:prop-debris';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    for (let i = 0; i < PIECES; i += 1) {
      this.pieces.push({
        life: 0, rest: false, floor: 0, size: new THREE.Vector3(), chip: new Float32Array(24), at: new THREE.Vector3(), speed: new THREE.Vector3(),
        turn: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), spin: 0,
      });
    }
  }

  burst(center: THREE.Vector3Like, size: THREE.Vector3Like, samples: readonly DebrisSample[]): void {
    const rand = Math.random;
    for (const s of samples) {
      const i = this.next;
      this.next = (this.next + 1) % PIECES;
      const p = this.pieces[i]!;
      if (p.life <= 0) this.alive += 1;
      const k = Math.min(1.5, Math.max(size.x, size.y, size.z));
      const shape = shapeOf(s.layer);
      if (shape === 'plank') p.size.set((0.25 + rand() * 0.5) * k, 0.022, 0.06 + rand() * 0.08);
      else if (shape === 'sheet') p.size.set((0.18 + rand() * 0.3) * k, 0.008, (0.14 + rand() * 0.22) * k);
      else if (shape === 'lump') p.size.set(0.07 + rand() * 0.16, 0.06 + rand() * 0.1, 0.07 + rand() * 0.14).multiplyScalar(0.7 + k * 0.3);
      else p.size.set(0.1 + rand() * 0.22, 0.014, 0.08 + rand() * 0.16);
      const rough = shape === 'lump' ? 0.66 : shape === 'plank' ? 0.16 : 0.34;
      for (let c = 0; c < 24; c += 1) p.chip[c] = 1 - rand() * rough;
      const dx = rand() - 0.5;
      const dy = rand() - 0.35;
      const dz = rand() - 0.5;
      p.at.set(center.x + dx * size.x * 0.8, center.y + dy * size.y * 0.7, center.z + dz * size.z * 0.8);
      p.speed.set(dx * 7 + (rand() - 0.5) * 1.5, 1.6 + rand() * 3.4, dz * 7 + (rand() - 0.5) * 1.5);
      p.turn.set(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      p.axis.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      p.spin = 4 + rand() * 11;
      p.floor = center.y - size.y / 2;
      p.life = LIFE_S + rand();
      p.rest = false;
      this.paint(i, s);
      this.write(i);
    }
    this.flush();
    this.mesh.visible = this.alive > 0;
  }

  update(dt: number): void {
    if (this.alive === 0) return;
    let moved = false;
    for (let i = 0; i < PIECES; i += 1) {
      const p = this.pieces[i]!;
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) this.alive -= 1;
      else if (p.rest && p.life > FADE_S) continue;
      moved = true;
      if (!p.rest) this.fly(p, dt);
      this.write(i);
    }
    if (moved) this.flush();
    this.mesh.visible = this.alive > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }

  private fly(p: Piece, dt: number): void {
    p.speed.y -= 15 * dt;
    p.at.addScaledVector(p.speed, dt);
    this.step.setFromAxisAngle(p.axis, p.spin * dt);
    p.turn.premultiply(this.step);
    const low = p.floor + p.size.y / 2 + 0.005;
    if (p.at.y > low) return;
    p.at.y = low;
    if (p.speed.y > -1.1) {
      p.rest = true;
      // 寝かせる。薄い物が斜めに立ったまま止まらない
      const yaw = Math.atan2(2 * (p.turn.w * p.turn.y + p.turn.x * p.turn.z), 1 - 2 * (p.turn.y * p.turn.y + p.turn.x * p.turn.x));
      p.turn.setFromAxisAngle(this.v.set(0, 1, 0), yaw);
      return;
    }
    p.speed.set(p.speed.x * 0.55, -p.speed.y * 0.32, p.speed.z * 0.55);
    p.spin *= 0.5;
  }

  /** 模様と色は出す時に1回だけ入れる */
  private paint(i: number, s: DebrisSample): void {
    const g = this.mesh.geometry;
    const uv = g.getAttribute('uv').array;
    const tint = g.getAttribute('aTint').array;
    const fx = g.getAttribute('aFx').array;
    const p = this.pieces[i]!;
    for (let k = 0; k < VERTS; k += 1) {
      const at = i * VERTS + k;
      const c = k * 3;
      uv[at * 2] = s.uv[0] + Math.round(this.corners[c]! * p.size.x * 420);
      uv[at * 2 + 1] = s.uv[1] + Math.round((this.corners[c + 2]! * p.size.z + this.corners[c + 1]! * p.size.y) * 420);
      for (let j = 0; j < 4; j += 1) {
        tint[at * 4 + j] = s.tint[j]!;
        fx[at * 4 + j] = s.fx[j]!;
      }
      tint[at * 4 + 3] = 225;
      fx[at * 4 + 3] = 0;
    }
    for (const name of ['uv', 'aTint', 'aFx']) g.getAttribute(name).needsUpdate = true;
  }

  private write(i: number): void {
    const p = this.pieces[i]!;
    const g = this.mesh.geometry;
    const position = g.getAttribute('position').array;
    const normal = g.getAttribute('normal').array;
    const scale = p.life <= 0 ? 0 : Math.min(1, p.life / FADE_S);
    this.m.setFromMatrix4(this.m4.makeRotationFromQuaternion(p.turn));
    for (let k = 0; k < VERTS; k += 1) {
      const at = i * VERTS + k;
      const c = k * 3;
      const x = this.corners[c]!;
      const y = this.corners[c + 1]!;
      const z = this.corners[c + 2]!;
      const q = ((x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0)) * 3;
      this.v.set(x * p.chip[q]! * p.size.x * scale, y * p.chip[q + 1]! * p.size.y * scale, z * p.chip[q + 2]! * p.size.z * scale).applyMatrix3(this.m);
      position[at * 3] = p.at.x + this.v.x;
      position[at * 3 + 1] = p.at.y + this.v.y;
      position[at * 3 + 2] = p.at.z + this.v.z;
      this.v.set(this.faces[c]!, this.faces[c + 1]!, this.faces[c + 2]!).applyMatrix3(this.m);
      normal[at * 4] = this.v.x * 127;
      normal[at * 4 + 1] = this.v.y * 127;
      normal[at * 4 + 2] = this.v.z * 127;
    }
  }

  private flush(): void {
    this.mesh.geometry.getAttribute('position').needsUpdate = true;
    this.mesh.geometry.getAttribute('normal').needsUpdate = true;
  }
}
