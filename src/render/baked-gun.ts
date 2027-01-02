import * as THREE from 'three';
import type { WeaponDef } from '../game/weapons';
import type { GunModel } from './gun-assets';

/** 作り置きの部品から1挺を組む。形は共有のまま使い、付属品がある時だけ1つにまとめ直す */
export interface BakedMaterials {
  readonly surface: THREE.Material;
  readonly lens: THREE.Material;
  readonly window: THREE.Material;
  readonly dot: THREE.Material;
  readonly iron: THREE.Material;
  readonly tick: (() => void) | null;
}

export interface BakedOptic {
  /** 付属品の形の名前 */
  readonly part: string;
  /** 素通しの窓と点。窓は半径か、四角なら [横, 縦] の半分。halo は点を囲む輪 */
  readonly dot?: { readonly z: number; readonly reach: number; readonly window: number | readonly [number, number]; readonly lensZ: number; readonly halo?: boolean };
  /** 倍率のある筒のガラス [z, 半径] */
  readonly tube?: readonly (readonly [number, number])[];
}

interface Piece {
  readonly geometry: THREE.BufferGeometry;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  /** 高さの伸び(照準器の台) */
  readonly sy?: number;
}

/** 反射照準器の点の大きさ */
const DOT_M = 0.0046;

const ATTRS = ['position', 'normal', '_base', '_surf'] as const;

/** 平行移動と高さの伸びだけで、部品を1つの形にまとめる */
export function joinPieces(pieces: readonly Piece[]): THREE.BufferGeometry {
  let points = 0;
  let corners = 0;
  for (const { geometry } of pieces) {
    points += geometry.getAttribute('position').count;
    corners += geometry.getIndex()!.count;
  }
  const pos = new Float32Array(points * 3);
  const rest = { normal: new Int8Array(points * 4), _base: new Uint8Array(points * 4), _surf: new Uint8Array(points * 4) };
  const index = points < 65535 ? new Uint16Array(corners) : new Uint32Array(corners);
  let at = 0;
  let tri = 0;
  for (const { geometry, x = 0, y = 0, z = 0, sy = 1 } of pieces) {
    const src = geometry.getAttribute('position').array as Float32Array;
    pos.set(src, at * 3);
    if (x !== 0 || y !== 0 || z !== 0 || sy !== 1) {
      for (let i = at * 3; i < at * 3 + src.length; i += 3) {
        pos[i] = pos[i]! + x;
        pos[i + 1] = pos[i + 1]! * sy + y;
        pos[i + 2] = pos[i + 2]! + z;
      }
    }
    rest.normal.set(geometry.getAttribute('normal').array as Int8Array, at * 4);
    rest._base.set(geometry.getAttribute('_base').array as Uint8Array, at * 4);
    rest._surf.set(geometry.getAttribute('_surf').array as Uint8Array, at * 4);
    const idx = geometry.getIndex()!.array;
    for (let i = 0; i < idx.length; i += 1) index[tri + i] = idx[i]! + at;
    tri += idx.length;
    at += src.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  for (const name of ATTRS) if (name !== 'position') out.setAttribute(name, new THREE.BufferAttribute(rest[name], 4, true));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/** 弾倉を長くしたり短くしたりする。口の側は動かさず、下だけを伸ばす */
function stretchMagazine(source: THREE.BufferGeometry, k: number): THREE.BufferGeometry {
  const g = source.clone();
  g.userData = {};
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const box = source.boundingBox!;
  // 上に載る皿は、平たい向きに広げる
  if (box.min.y > 0.02) {
    const cz = (box.min.z + box.max.z) / 2;
    const s = k > 1 ? 1.1 : 0.9;
    for (let i = 0; i < p.count; i += 1) p.setXYZ(i, p.getX(i) * s, p.getY(i), cz + (p.getZ(i) - cz) * s);
    return g;
  }
  const edge = box.min.y + (box.max.y - box.min.y) * 0.55;
  // 底板の厚みは伸ばさない
  const foot = box.min.y + 0.02;
  const drop = (edge - foot) * (k - 1);
  for (let i = 0; i < p.count; i += 1) {
    const y = p.getY(i);
    if (y >= edge) continue;
    const t = y <= foot ? 1 : (edge - y) / (edge - foot);
    p.setY(i, y - drop * t);
    p.setZ(i, p.getZ(i) - 0.012 * (k - 1) * 2 * t);
  }
  return g;
}

export function assembleBakedGun(
  def: WeaponDef,
  model: GunModel,
  extras: GunModel | null,
  mats: BakedMaterials,
  sightY: number,
  optic: BakedOptic | null,
  iron: boolean,
): { gun: THREE.Group; muzzle: THREE.Object3D } {
  const { spec, parts } = model;
  const ids = def.attachmentIds ?? [];
  const gun = new THREE.Group();
  gun.userData.baked = true;
  const mesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D, material = mats.surface): THREE.Mesh => {
    const m = new THREE.Mesh(geometry, material);
    if (mats.tick) m.onBeforeRender = mats.tick;
    parent.add(m);
    return m;
  };
  const extra = (name: string): THREE.BufferGeometry | null => extras?.parts.get(name) ?? null;

  const pieces: Piece[] = [{ geometry: parts.get('body')! }];
  const suppressor = !spec.fixed && ids.includes('suppressor') ? extra('suppressor') : null;
  const compensator = suppressor || spec.fixed || !ids.includes('compensator') ? null : extra('compensator');
  const muzzleY = spec.muzzle[0];
  let muzzleZ = spec.muzzle[1];
  if (parts.has('muzzle')) {
    if (suppressor) { pieces.push({ geometry: suppressor, y: muzzleY, z: spec.bare }); muzzleZ = spec.bare - 0.19; }
    else if (compensator) { pieces.push({ geometry: compensator, y: muzzleY, z: spec.bare }); muzzleZ = spec.bare - 0.062; }
    else pieces.push({ geometry: parts.get('muzzle')! });
  }
  const housing = optic ? extra(optic.part) : null;
  if (housing) {
    const z = spec.rail[1];
    pieces.push({ geometry: housing, y: sightY, z });
    // 載せる面から照準器の底までを、伸び縮みする台でつなぐ
    const riser = extra('riser');
    const gap = sightY - 0.03 - spec.rail[0];
    if (riser && gap > 0.0005) pieces.push({ geometry: riser, y: spec.rail[0] - 0.002, z, sy: gap + 0.004 });
  } else if (parts.has('irons')) {
    pieces.push({ geometry: parts.get('irons')! });
  }
  const grip = spec.under && (ids.includes('vertical') ? extra('grip-vertical') : ids.includes('angled') ? extra('grip-angled') : null);
  if (grip && spec.under) {
    pieces.push({ geometry: grip, y: spec.under[0], z: spec.under[1] });
    gun.userData.foregripPost = new THREE.Vector3(0, spec.under[0] - 0.052, spec.under[1]);
  }
  mesh(pieces.length === 1 ? pieces[0]!.geometry : joinPieces(pieces), gun);

  for (const [name, geometry] of parts) {
    if (!name.startsWith('vm:')) continue;
    const group = new THREE.Group();
    group.name = name;
    const pivot = spec.pivots[name];
    if (pivot) group.position.set(pivot[0], pivot[1], pivot[2]);
    const k = name === 'vm:magazine' ? (ids.includes('extended') ? 1.45 : ids.includes('quick') ? 0.72 : 1) : 1;
    mesh(k === 1 ? geometry : stretchMagazine(geometry, k), group);
    if (spec.grab && (name === 'vm:bolt' || name === 'vm:charging')) {
      group.userData.grab = new THREE.Box3(new THREE.Vector3(...spec.grab[0]), new THREE.Vector3(...spec.grab[1]));
    }
    gun.add(group);
  }

  const glass = (geometry: THREE.BufferGeometry, material: THREE.Material, z: number, order: number): THREE.Mesh => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(0, sightY, z);
    m.renderOrder = order;
    gun.add(m);
    return m;
  };
  if (optic) {
    const at = spec.rail[1];
    for (const [z, r] of optic.tube ?? []) glass(new THREE.CircleGeometry(r, 22), mats.lens, at + z, 2);
    if (optic.dot) {
      const { window: pane, lensZ, z, reach, halo } = optic.dot;
      glass(typeof pane === 'number' ? new THREE.CircleGeometry(pane, 22) : new THREE.PlaneGeometry(pane[0] * 2, pane[1] * 2), mats.window, at + lensZ, 2);
      const dot = glass(new THREE.PlaneGeometry(DOT_M, DOT_M), mats.dot, at + z, 3);
      dot.userData.aimDot = reach;
      if (halo) {
        // 絵は点と同じ材質を使い、芯の色だけを拾わせる
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.0092, 0.0101, 40), mats.dot);
        (ring.geometry.getAttribute('uv') as THREE.BufferAttribute).array.fill(0.5);
        ring.renderOrder = 3;
        dot.add(ring);
      }
    }
  } else if (iron) {
    glass(new THREE.SphereGeometry(0.0021, 8, 6), mats.iron, 0.14, 0).userData.aimDot = 0.007;
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, muzzleY, muzzleZ);
  gun.add(muzzle);
  gun.userData.eject = new THREE.Vector3(...spec.eject);
  return { gun, muzzle };
}
