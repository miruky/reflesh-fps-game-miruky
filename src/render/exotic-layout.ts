import * as THREE from 'three';

/** 弓と扇の可動部の置き方。組み立て時と溜め中で同じ式を使い、部品どうしが離れないようにする。 */

// ── 和弓 ──────────────────────────────────────────────────────────────
export const BOW_Z = -0.125;
export const BOW_STRING_Z = -0.036;
export const BOW_DRAW = 0.16; // 満引きで弦と矢が手前へ下がる量(m)
/** 矢は握りの上、弓の右側を通る */
export const ARROW_X = 0.015;
export const ARROW_Y = 0.046;
const LIMB_FLEX = 0.11;
export const SHAFT_Z = -0.259;
const TIP_Z = -0.49;
const FLETCH_Z = -0.1;

/** 握りから弭までの弓身の中心線。握りの中心が原点で、+Zが射手側。末端が弦の掛かる弭。tools/blender/gun_kit/exotics.py と同じ値 */
export const BOW_LIMBS: Record<'vm:limbT' | 'vm:limbB', readonly (readonly [number, number, number])[]> = {
  'vm:limbT': [[0, 0, 0], [0, 0.12, 0.006], [0, 0.26, 0.026], [0, 0.39, 0.06], [0, 0.49, 0.083], [0, 0.56, BOW_STRING_Z - BOW_Z]],
  'vm:limbB': [[0, 0, 0], [0, -0.11, 0.007], [0, -0.21, 0.03], [0, -0.3, 0.062], [0, -0.365, 0.082], [0, -0.41, BOW_STRING_Z - BOW_Z]],
};

/** 先へ向けて細くなる弓身。 */
export function bowLimbGeometry(name: keyof typeof BOW_LIMBS): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(BOW_LIMBS[name].map((p) => new THREE.Vector3(...p)));
  const steps = 18;
  const sides = 8;
  const geometry = new THREE.TubeGeometry(curve, steps, 0.0105, sides);
  const position = geometry.getAttribute('position');
  const center = new THREE.Vector3();
  for (let i = 0; i <= steps; i += 1) {
    curve.getPointAt(i / steps, center);
    const k = 1 - 0.5 * (i / steps);
    for (let j = 0; j <= sides; j += 1) {
      const n = i * (sides + 1) + j;
      position.setXYZ(
        n,
        center.x + (position.getX(n) - center.x) * k * 0.8,
        center.y + (position.getY(n) - center.y) * k,
        center.z + (position.getZ(n) - center.z) * k,
      );
    }
  }
  return geometry;
}

const _tip = new THREE.Vector3();
const _nock = new THREE.Vector3();
const _span = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** pull(0..1)だけ引いた形にする。弦は長さ1で作っておき、弭と矢筈の間へ伸ばす。 */
export function layoutBow(gun: THREE.Object3D, pull: number): void {
  const back = pull * BOW_DRAW;
  _nock.set(ARROW_X, ARROW_Y, BOW_STRING_Z + back);
  for (const [limbName, stringName, sign] of [['vm:limbT', 'vm:strT', 1], ['vm:limbB', 'vm:strB', -1]] as const) {
    const limb = gun.getObjectByName(limbName);
    const string = gun.getObjectByName(stringName);
    if (!limb || !string) continue;
    limb.position.set(0, 0, BOW_Z);
    limb.rotation.x = sign * pull * LIMB_FLEX;
    limb.updateMatrix();
    const points = BOW_LIMBS[limbName];
    _tip.set(...points[points.length - 1]!).applyMatrix4(limb.matrix);
    _span.subVectors(_tip, _nock);
    string.scale.y = _span.length();
    string.position.copy(_nock).addScaledVector(_span, 0.5);
    string.quaternion.setFromUnitVectors(UP, _span.normalize());
  }
  for (const child of gun.children) {
    if (child.name === 'vm:arrowShaft') child.position.z = SHAFT_Z + back;
    else if (child.name === 'vm:arrowTip') child.position.z = TIP_Z + back;
    else if (child.name === 'vm:arrowFletch') child.position.z = FLETCH_Z + back;
  }
}

// ── 鉄扇 ──────────────────────────────────────────────────────────────
export const FAN_RIBS = 9;
export const FAN_RADIUS = 0.235;
const FAN_ANGLE = (Math.PI * 2) / 3;
const FAN_PIVOT = new THREE.Vector3(0, -0.02, 0.022);

export const fanAngle = (i: number): number => (i / (FAN_RIBS - 1) - 0.5) * FAN_ANGLE;

/** 骨と骨の間を張る1枚。要が原点で、+Yが外側。 */
export function fanLeafGeometry(): THREE.BufferGeometry {
  const inner = 0.088;
  const outer = FAN_RADIUS * 0.975;
  const half = FAN_ANGLE / (FAN_RIBS - 1) / 2;
  const geometry = new THREE.BoxGeometry(2, outer - inner, 0.0016, 1, 4);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    const r = position.getY(i) + (outer + inner) / 2;
    const side = position.getX(i);
    // 折り目: 片側だけ手前へ出して、隣の1枚と段になるようにする
    position.setXYZ(i, side * r * Math.tan(half), r, position.getZ(i) + side * 0.0028);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 開き具合で扇を広げる。0=構え、1=溜め切り、-1=閉じる。骨・面・先端の玉は fanBaseAngle と要からの距離だけを持つ。 */
export function layoutFan(fan: THREE.Object3D, spread: number): void {
  const k = spread >= 0 ? 1 + spread * 0.35 : 1 + spread * 0.95;
  for (const child of fan.children) {
    const base = child.userData.fanBaseAngle as number | undefined;
    if (base === undefined) continue;
    const angle = base * k;
    const radius = child.userData.fanRadius as number;
    child.position.set(
      FAN_PIVOT.x + Math.sin(angle) * radius,
      FAN_PIVOT.y + Math.cos(angle) * radius,
      FAN_PIVOT.z + (child.userData.fanLift as number),
    );
    child.rotation.z = -angle;
    if (child.name === 'vm:fanLeaf') child.scale.x = k;
  }
}
