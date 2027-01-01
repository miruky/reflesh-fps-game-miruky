import type { BoxSpec, StageDef } from './stage';

// ステージ GLB の装飾のうち、遊べる範囲に背丈の高さで置かれる物。位置と大きさは
// tools/blender/build_all_stages.py の add_stage_dressing(LOD1)に合わせる。
// 当たり判定が無いと、見えているのに歩いても撃っても通り抜ける。

/** [cx, cz] はステージ半径に対する比 */
const VEHICLES: Readonly<Record<string, readonly [number, number, number, number, number]>> = {
  // [cx, cz, 長さ, 幅, 高さ]
  kunren: [-0.12, -0.44, 6.4, 3.0, 2.1],
  renshujo: [-0.12, -0.44, 6.4, 3.0, 2.1],
  sakyuu: [0.18, -0.44, 6.5, 3.2, 2.2],
  setsugen: [0.18, -0.44, 6.5, 3.2, 2.2],
  misaki: [0.18, -0.44, 6.5, 3.2, 2.2],
  kuko: [0.18, -0.44, 8.5, 3.2, 2.2],
};

const TRAIN_CARS: Readonly<Record<string, ReadonlyArray<readonly [number, number, number]>>> = {
  // [cx, cz, 長さ]
  haieki: [[-0.24, -0.35, 26], [0.22, -0.29, 22]],
};

const LANTERN_ROW_STAGES: ReadonlySet<string> = new Set(['chikurin', 'tanada', 'onsengai']);

interface Part {
  x: number;
  z: number;
  bottom: number;
  w: number;
  h: number;
  d: number;
}

function lantern(x: number, z: number, height: number): Part {
  return { x, z, bottom: 0, w: 0.82, h: height * 0.97 + 0.32, d: 0.82 };
}

function dressingParts(stageId: string, half: number): Part[] {
  const parts: Part[] = [];
  const vehicle = VEHICLES[stageId];
  if (vehicle) {
    const [fx, fz, length, width, height] = vehicle;
    const x = fx * half;
    const z = fz * half;
    parts.push({ x, z, bottom: 0, w: length, h: height * 0.69, d: width + 0.1 });
    parts.push({
      x: x - length * 0.12, z, bottom: height * 0.69, w: length * 0.46, h: height * 0.32, d: width * 0.82,
    });
  }
  for (const [fx, fz, length] of TRAIN_CARS[stageId] ?? []) {
    parts.push({ x: fx * half, z: fz * half, bottom: 0, w: length, h: 3.66, d: 3.24 });
  }
  if (LANTERN_ROW_STAGES.has(stageId)) {
    for (let i = 0; i < 6; i += 1) {
      parts.push(lantern(-half * 0.42 + (i * half * 0.84) / 5, -half * 0.38, 2.0 + (i % 3) * 0.18));
    }
  }
  // 城下町の面は灯籠、廃墟の面は墓標の列
  if (stageId === 'takadai' || stageId === 'z04') {
    for (let i = 0; i < 10; i += 1) {
      const x = -half * 0.43 + (i * half * 0.86) / 9;
      const z = -half * 0.34 - (i % 3) * 2;
      if (stageId === 'takadai') {
        parts.push(lantern(x, z, 1.8 + (i % 2) * 0.25));
      } else {
        parts.push({ x, z, bottom: 0, w: 0.42, h: 1.44, d: 0.18 });
        parts.push({ x, z, bottom: 1.09, w: 0.86, h: 0.18, d: 0.2 });
      }
    }
  }
  return parts;
}

const SPAWN_MARGIN = 1.5;

function gapTo(box: BoxSpec, x: number, z: number): number {
  return Math.hypot(
    Math.max(0, Math.abs(box.x - x) - box.w / 2),
    Math.max(0, Math.abs(box.z - z) - box.d / 2),
  );
}

// 装飾に重なる湧き位置だけを、いちばん近い空き地へずらす
function moveSpawnsClear(
  spawns: ReadonlyArray<[number, number, number]>,
  added: readonly BoxSpec[],
  boxes: readonly BoxSpec[],
  half: number,
): void {
  const solid = boxes.filter((box) => !box.ghost && !box.decor);
  for (const spawn of spawns) {
    const [sx, , sz] = spawn;
    if (!added.some((box) => gapTo(box, sx, sz) <= SPAWN_MARGIN)) continue;
    search: for (let radius = 1; radius <= 24; radius += 1) {
      for (let step = 0; step < 16; step += 1) {
        const angle = (step / 16) * Math.PI * 2;
        const x = sx + Math.round(Math.cos(angle) * radius);
        const z = sz + Math.round(Math.sin(angle) * radius);
        if (Math.abs(x) > half - 3 || Math.abs(z) > half - 3) continue;
        if (solid.some((box) => gapTo(box, x, z) <= SPAWN_MARGIN)) continue;
        spawn[0] = x;
        spawn[2] = z;
        break search;
      }
    }
  }
}

/** 装飾の当たり判定を boxes の末尾へ足し、重なる湧き位置をずらす。乱数は使わない。 */
export function addStageDressing(
  def: Pick<StageDef, 'id' | 'size' | 'palette'>,
  boxes: BoxSpec[],
  spawns: ReadonlyArray<[number, number, number]>,
): void {
  const half = def.size / 2;
  const added = dressingParts(def.id, half).map((part): BoxSpec => ({
    x: part.x,
    y: part.bottom + part.h / 2,
    z: part.z,
    w: part.w,
    h: part.h,
    d: part.d,
    color: def.palette.obstacle,
    emissive: false,
    structural: true,
    glbDressing: true,
  }));
  if (added.length === 0) return;
  boxes.push(...added);
  moveSpawnsClear(spawns, added, boxes, half);
}
