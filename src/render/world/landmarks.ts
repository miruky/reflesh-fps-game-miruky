import type { StageDef } from '../../game/stage';
import type { SolidField } from './architecture-boxes';
import type { Cell, Kit } from './architecture-kit';
import { frameAt } from './architecture-mesh';
import type { StageArt } from './contract';
import { LANDMARKS, LANDMARKS_BY_STYLE } from './landmarks-catalog';
import { Builder } from './landmarks-kit';

export interface LandmarkSite {
  readonly x: number;
  readonly z: number;
  /** 敷地の高さ。場外の地面の上に置く */
  readonly y: number;
  readonly height: number;
  /** 周りに町並みを置かない半径 */
  readonly radius: number;
}

export interface LandmarkInput {
  readonly stage: Pick<StageDef, 'id' | 'size' | 'seed'>;
  readonly kit: Kit;
  readonly art: StageArt;
  readonly field: SolidField;
}

// 部品は人の大きさで書き、置く時にまとめて大きくする。反対側の湧き位置からは300m離れるため
const SCALE = 1.8;

/** 場外の大型建築2つ。北と西に分け、どの湧き位置からも片方は視界に入る向きに置く */
export function dressLandmarks(input: LandmarkInput): { sinks: Cell[]; sites: LandmarkSite[] } {
  const { stage, kit, art } = input;
  const half = stage.size / 2;
  const recipes = LANDMARKS[stage.id] ?? LANDMARKS[LANDMARKS_BY_STYLE[art.style]]!;
  const sinks: Cell[] = [];
  const sites: LandmarkSite[] = [];
  const places = [
    { x: -half * 0.42, z: -(half + 46), nx: 0, nz: 1 },
    { x: -(half + 46), z: half * 0.3, nx: 1, nz: 0 },
  ] as const;
  recipes.forEach((recipe, i) => {
    const at = places[i]!;
    const b = new Builder(kit, frameAt(at.x, at.z, at.nx, at.nz), (stage.seed + i * 131) >>> 0);
    b.rich = true;
    recipe.build(b);
    for (const sink of Object.values(b.cell)) sink.scale(at.x, at.z, SCALE);
    sinks.push(b.cell);
    sites.push({ x: at.x - at.nx * 40, z: at.z - at.nz * 40, y: 0, height: recipe.height * SCALE, radius: 106 });
  });
  return { sinks, sites };
}
