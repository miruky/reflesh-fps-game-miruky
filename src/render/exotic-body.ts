import * as THREE from 'three';
import { joinPieces, type BakedMaterials } from './baked-gun';
import { ARROW_X, ARROW_Y, BOW_Z, FAN_RADIUS, FAN_RIBS, fanAngle, layoutBow, layoutFan } from './exotic-layout';
import type { GunModel } from './gun-assets';

/**
 * 作り置きの部品(tools/blender/gun_kit/exotics.py)から特殊武器を組む。
 * 動かす部品の名前は手続きの形と同じにして、溜めや帝王モードの切り替えを共有する。
 */
const SHAPES = ['fists', 'bow-japanese', 'war-fan', 'musket', 'lightning-staff', 'shuriken-hand'] as const;
export type ExoticShape = (typeof SHAPES)[number];
export const isExoticShape = (shape: string | undefined): shape is ExoticShape => (SHAPES as readonly string[]).includes(shape ?? '');

/** 宝珠の中心 */
const ORB_Z = -0.546;

/** つなげた形は全員で使い回す。作り直すと、持ち替えるたびに転送が起きる */
const joined = new WeakMap<GunModel, Map<string, THREE.BufferGeometry>>();
function once(model: GunModel, key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let map = joined.get(model);
  if (!map) joined.set(model, (map = new Map()));
  let geometry = map.get(key);
  if (!geometry) {
    geometry = build();
    geometry.userData.shared = true;
    map.set(key, geometry);
  }
  return geometry;
}

/** 矢は1つの形にまとめる。前後の中央が原点で、鏃は -Z */
const arrowGeometry = (model: GunModel): THREE.BufferGeometry => once(model, 'arrow', () => joinPieces([
  { geometry: model.parts.get('vm:arrowShaft')! },
  { geometry: model.parts.get('vm:arrowTip')!, z: -0.231 },
  { geometry: model.parts.get('vm:arrowFletch')!, z: 0.159 },
]));

/** 手を離れて飛んでいく物の形。手裏剣は回転軸が Y */
export const thrownGeometry = (model: GunModel, kind: 'arrow' | 'star'): THREE.BufferGeometry =>
  kind === 'arrow' ? arrowGeometry(model) : model.parts.get('vm:shurikenBlade')!;

export function assembleExotic(shape: ExoticShape, model: GunModel, mats: BakedMaterials, accent: THREE.MeshStandardMaterial): { gun: THREE.Group; muzzle: THREE.Object3D } {
  const { spec, parts } = model;
  const gun = new THREE.Group();
  gun.userData.baked = true;
  gun.userData.exotic = shape;
  gun.userData.eject = new THREE.Vector3(...spec.eject);
  const part = (name: string): THREE.BufferGeometry => parts.get(name)!;
  const mesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D, material: THREE.Material = mats.surface): THREE.Mesh => {
    const m = new THREE.Mesh(geometry, material);
    if (mats.tick && material === mats.surface) m.onBeforeRender = mats.tick;
    parent.add(m);
    return m;
  };
  const group = (name: string, parent: THREE.Object3D, geometry?: THREE.BufferGeometry): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    parent.add(g);
    if (geometry) mesh(geometry, g);
    return g;
  };
  const moving = (name: string): THREE.Group => {
    const g = group(name, gun, part(name));
    const pivot = spec.pivots[name];
    if (pivot) g.position.set(...pivot);
    return g;
  };
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, spec.muzzle[0], spec.muzzle[1]);

  switch (shape) {
    case 'fists': {
      const kunai = group('vm:kunai', gun, part('body'));
      kunai.position.set(0.02, -0.05, 0);
      kunai.rotation.set(-0.12, 0.06, 0);
      mesh(part('blade'), kunai).userData.kunaiBladeCore = true;
      mesh(part('glow'), kunai, accent).userData.kunaiGlow = true;
      break;
    }
    case 'bow-japanese': {
      for (const name of ['vm:limbT', 'vm:limbB']) moving(name);
      for (const name of ['vm:strT', 'vm:strB']) group(name, gun, part('string'));
      group('vm:bowGrip', gun, part('body'));
      // 矢の形は軸の節だけが持つ。残りの名前は位置の目印
      const arrow = arrowGeometry(model);
      for (const name of ['vm:arrowShaft', 'vm:arrowTip', 'vm:arrowFletch']) {
        group(name, gun, name === 'vm:arrowShaft' ? arrow : undefined).position.set(ARROW_X, ARROW_Y, BOW_Z);
      }
      layoutBow(gun, 0);
      muzzle.position.set(ARROW_X, ARROW_Y, spec.muzzle[1]);
      break;
    }
    case 'war-fan': {
      const fan = group('vm:swing', gun, part('body'));
      group('vm:guard', gun);
      const place = (name: string, angle: number, radius: number, lift: number, depth: number, geometry?: THREE.BufferGeometry): void => {
        const g = group(name, fan, geometry);
        g.userData.fanBaseAngle = angle;
        g.userData.fanRadius = radius;
        g.userData.fanLift = lift;
        // 閉じた時に同じ面が重ならないよう、少しずつ奥へ重ねる
        for (const child of g.children) child.position.z = depth;
      };
      const last = FAN_RIBS - 1;
      const half = FAN_RADIUS / 2;
      for (let i = 0; i <= last; i += 1) {
        const edge = i === 0 || i === last;
        const depth = (last / 2 - i) * 0.0008;
        const rib = once(model, edge ? 'guard' : 'rib', () => joinPieces([{ geometry: part(edge ? 'guard' : 'rib') }, { geometry: part('tip'), y: half }]));
        place('vm:fanRib', fanAngle(i), half, 0, depth, rib);
        if (edge) place('vm:fanTip', fanAngle(i), FAN_RADIUS, 0, 0);
        if (i < last) place('vm:fanLeaf', (fanAngle(i) + fanAngle(i + 1)) / 2, 0, 0.0014, depth, part(`leaf${i}`));
      }
      layoutFan(fan, 0);
      break;
    }
    case 'musket': {
      mesh(part('body'), gun);
      for (const name of ['vm:serpentine', 'vm:panLid', 'vm:ramrod']) moving(name);
      const dot = mesh(once(model, 'dot', () => new THREE.SphereGeometry(0.0019, 8, 6)), gun, mats.iron);
      dot.position.set(0, spec.sight, -0.156);
      dot.userData.aimDot = 0.007;
      break;
    }
    case 'lightning-staff': {
      mesh(part('body'), gun);
      moving('vm:halo');
      group('vm:orbCore', gun, part('core')).position.z = ORB_Z;
      const glass = accent.clone();
      glass.userData = {};
      glass.transparent = true;
      glass.opacity = 0.5;
      glass.roughness = 0.08;
      glass.envMapIntensity = 1;
      const crystal = mesh(once(model, 'orb', () => new THREE.SphereGeometry(0.0262, 24, 16)), gun, glass);
      crystal.name = 'vm:crystal';
      crystal.position.z = ORB_Z;
      break;
    }
    case 'shuriken-hand': {
      mesh(part('body'), gun);
      for (const name of ['vm:shurikenBlade', 'vm:gear', 'vm:magazine']) moving(name);
      break;
    }
  }
  gun.add(muzzle);
  return { gun, muzzle };
}

/** 黒刀の刃文の光。加算の材質で描くので、濃さを色へ焼き込む */
export function darkEdgeGeometry(model: GunModel, gain: number): THREE.BufferGeometry | null {
  const source = model.parts.get('darkEdge');
  if (!source) return null;
  return once(model, `edge${gain}`, () => {
    const base = source.getAttribute('_base');
    const color = new Float32Array(base.count * 3);
    for (let i = 0; i < color.length; i += 1) color[i] = base.getComponent(Math.floor(i / 3), i % 3) ** 2 * gain;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', source.getAttribute('position'));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.setIndex(source.getIndex());
    return g;
  });
}
