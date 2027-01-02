import type * as THREE from 'three';

/**
 * ステージの見た目を作る3つの部品(材質、建物、小物)の取り決め。
 *
 * 形を作る側は、次の属性を持つ頂点を出す。材質の側は、これだけを見て塗る。
 *   position  ワールド座標(m)
 *   normal
 *   uv        表面に沿った距離(m)。1.0 が 1m。拡大縮小した箱でも模様が伸びない
 *   color     色の掛け算 × 接触の陰(AO)。白が「材質そのままの色」
 *   surf      SurfaceId の番号(SURFACE_INDEX)。float 1つ
 * インスタンス描画では、instanceColor が色の掛け算になり、instanceSurf(float 1つ)が surf の代わりになる。
 */
export const SURFACE_IDS = [
  'concrete', 'concrete_worn', 'plaster', 'brick', 'stone_block', 'rock',
  'asphalt', 'pavement', 'cobble', 'dirt', 'grass', 'sand', 'snow', 'gravel',
  'wood_plank', 'wood_beam', 'metal_plate', 'metal_painted', 'metal_rust', 'corrugated',
  'roof_tile', 'roof_slate', 'floor_tile', 'fabric', 'bark', 'foliage',
] as const;
export type SurfaceId = (typeof SURFACE_IDS)[number];
export const SURFACE_INDEX = Object.fromEntries(
  SURFACE_IDS.map((id, i) => [id, i]),
) as Readonly<Record<SurfaceId, number>>;

/** 面1つの塗り方。tint は材質の色に掛ける(#ffffff でそのまま) */
export interface SurfaceSlot {
  readonly surface: SurfaceId;
  readonly tint: string;
}

/** 1ステージの美術の決めごと。全31ステージ分を stage-art.ts に持つ */
export interface StageArt {
  readonly stageId: string;
  /** 完成予想図から読み取った、この場所を一言で */
  readonly concept: string;
  readonly wall: SurfaceSlot;
  readonly wallAlt: SurfaceSlot;
  readonly trim: SurfaceSlot;
  readonly roof: SurfaceSlot;
  readonly floorInside: SurfaceSlot;
  readonly ground: SurfaceSlot;
  readonly groundAlt: SurfaceSlot;
  readonly road: SurfaceSlot;
  /** 遮蔽物の基本(コンテナ、木箱、石など) */
  readonly cover: SurfaceSlot;
  readonly accent: string;
  /** 建物の様式。窓、柱、軒、屋根の形を選ぶ */
  readonly style: 'industrial' | 'concrete' | 'brick' | 'european' | 'japanese' | 'desert' | 'alpine' | 'ruin' | 'infernal';
  /** 夜に窓の灯りがつく割合 0..1 */
  readonly litWindows: number;
  readonly windowGlow: string;
}

/** 材質の入口。surface 担当が実装し、建物と小物の担当が使う */
export interface WorldMaterials {
  /** 不透明な物すべてに使う1つの材質(まとめて描くため、材質は1つに寄せる) */
  readonly opaque: THREE.MeshStandardMaterial;
  /** 同じ見た目で、InstancedMesh に使う方 */
  readonly opaqueInstanced: THREE.MeshStandardMaterial;
  /** 葉や金網。アルファで抜く */
  readonly cutout: THREE.MeshStandardMaterial;
  readonly cutoutInstanced: THREE.MeshStandardMaterial;
  /** 窓ガラス。半透明ではなく、反射と部屋の奥行きを描いた不透明(重ね塗りを避ける) */
  readonly window: THREE.MeshStandardMaterial;
  dispose(): void;
}
