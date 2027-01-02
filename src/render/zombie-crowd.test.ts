import RAPIER from '../sim';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Bot,
  DIFFICULTY,
  buildZombieCrowdGeometries,
  buildZombieCrowdLodGeometries,
  type BotContext,
  type ZombieCrowdPose,
} from '../game/bot';
import {
  ZOMBIE_CROWD_CAPACITY,
  ZOMBIE_CROWD_FAR_ENTER_RANK,
  ZOMBIE_CROWD_FAR_EXIT_RANK,
  ZombieCrowdRenderer,
  composeZombieCrowdMatrices,
  crowdGeometries,
  makeCrowdMatrices,
} from './zombie-crowd';

// R53-W3 ゾンビ群InstancedMesh化の受け入れゲート:
// 「実Bot(Object3D経路: syncMesh/updateDying)の各部位メッシュの matrixWorld」と
// 「composeZombieCrowdMatrices(行列合成経路)の出力」が全要素 1e-5(5桁)で一致すること。
// 歩行(walkPhase各位相)/よろめき/死亡buckle/転倒/visualLift(allGiant)/rigLiftYを網羅する。

beforeAll(async () => {
  await RAPIER.init();
});

function makeFlatWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const floorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0), floorBody);
  return world;
}

function makeZombie(world: RAPIER.World, scale = 1): Bot {
  return new Bot(
    world,
    'ゾンビ',
    new THREE.Vector3(0, 0, 0),
    0x39d465,
    { ...DIFFICULTY.normal, scale },
    2,
    'normal',
    'zombie',
  );
}

function walkCtx(): BotContext {
  return {
    targetEye: new THREE.Vector3(0, 1.5, -30),
    objective: null,
    tuning: DIFFICULTY.normal,
    rand: () => 0.5,
    onShoot: () => {},
    onMelee: () => {},
  };
}

const emptyPose = (): ZombieCrowdPose => ({
  x: 0,
  y: 0,
  z: 0,
  visualLift: 0,
  rigLiftY: 0,
  scale: 1,
  heading: 0,
  walkPhase: 0,
  walkAmp: 0,
  anim: 0,
  bobPhase: 0,
  dying01: 0,
  deathTilt: 0,
  visible: true,
  elite: false,
  lean: 0,
  arms: 0,
  crawl: 0,
});

// 実Botのマージ済み部位メッシュを「親ノードの同一性」で分類する
// (body=rig直下 / arm=armRig直下 / thigh=legL・legR直下 / shin=kneeL・kneeR直下。
//  頂点数は家族間で一意でないため識別に使えない — 構造で分類するのが唯一確実)
interface BotRigInternals {
  rig: THREE.Group;
  armRig: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
}

interface FamilyWorld {
  body: THREE.Matrix4[]; // bodyArmor/bodyDark/bodyGlow(全てrig直下=同一行列のはず)
  arm: THREE.Matrix4[];
  thighL: THREE.Matrix4[];
  thighR: THREE.Matrix4[];
  shinL: THREE.Matrix4[];
  shinR: THREE.Matrix4[];
}

function collectFamilies(bot: Bot): FamilyWorld {
  const r = bot as unknown as BotRigInternals;
  const out: FamilyWorld = { body: [], arm: [], thighL: [], thighR: [], shinL: [], shinR: [] };
  bot.group.updateMatrixWorld(true);
  bot.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.parent === r.rig) out.body.push(o.matrixWorld.clone());
    else if (o.parent === r.armRig) out.arm.push(o.matrixWorld.clone());
    else if (o.parent === r.legL) out.thighL.push(o.matrixWorld.clone());
    else if (o.parent === r.legR) out.thighR.push(o.matrixWorld.clone());
    else if (o.parent === r.kneeL) out.shinL.push(o.matrixWorld.clone());
    else if (o.parent === r.kneeR) out.shinR.push(o.matrixWorld.clone());
  });
  return out;
}

function expectMatrixClose(actual: THREE.Matrix4, expected: THREE.Matrix4, label: string): void {
  for (let i = 0; i < 16; i += 1) {
    expect(Math.abs(actual.elements[i]! - expected.elements[i]!), `${label}[${i}]`).toBeLessThan(1e-5);
  }
}

// 実Botの現在姿勢に対して compose を実行し、Object3D側の matrixWorld と比較する
function assertEquivalence(bot: Bot, label: string): void {
  const pose = emptyPose();
  bot.getCrowdPose(pose);
  expect(pose.visible, `${label}: visible`).toBe(true);
  const m = makeCrowdMatrices();
  composeZombieCrowdMatrices(pose, m);
  const fam = collectFamilies(bot);
  expect(fam.body.length, `${label}: body家族数`).toBe(3);
  expect(fam.arm.length, `${label}: arm家族数`).toBe(2);
  expect(fam.thighL.length, `${label}: thighL家族数`).toBe(1);
  expect(fam.thighR.length, `${label}: thighR家族数`).toBe(1);
  expect(fam.shinL.length, `${label}: shinL家族数`).toBe(1);
  expect(fam.shinR.length, `${label}: shinR家族数`).toBe(1);
  for (const bm of fam.body) expectMatrixClose(bm, m.body, `${label}:body`);
  for (const am of fam.arm) expectMatrixClose(am, m.arm, `${label}:arm`);
  expectMatrixClose(fam.thighL[0]!, m.thighL, `${label}:thighL`);
  expectMatrixClose(fam.thighR[0]!, m.thighR, `${label}:thighR`);
  expectMatrixClose(fam.shinL[0]!, m.shinL, `${label}:shinL`);
  expectMatrixClose(fam.shinR[0]!, m.shinR, `${label}:shinR`);
}

describe('身のこなしの見た目', () => {
  const pose = (bot: Bot, lean: number, arms: number, crawl01: number): void => {
    bot.shamble = { lean, arms, crawl01, reset: () => {} } as unknown as Bot['shamble'];
    bot.syncMesh();
  };

  it('前傾、腕の突き出し、這いでも、1体ずつの描画とまとめ描きが一致する', () => {
    const bot = makeZombie(makeFlatWorld());
    bot.update(1 / 60, walkCtx());
    for (const [lean, arms, crawl] of [[0.4, 1, 0], [0, 0.5, 0.5], [0, 0, 1]] as const) {
      pose(bot, lean, arms, crawl);
      assertEquivalence(bot, `${lean}/${arms}/${crawl}`);
    }
  });

  it('這っていた個体は、立ち上がらずに伏せて倒れる', () => {
    const bot = makeZombie(makeFlatWorld());
    bot.update(1 / 60, walkCtx());
    pose(bot, 0, 0, 1);
    bot.takeDamage(9999);
    for (let i = 0; i < 20; i += 1) {
      bot.update(1 / 60, walkCtx());
      assertEquivalence(bot, `伏せる ${i}`);
    }
  });
});

describe('buildZombieCrowdGeometries(正準ジオメトリ)', () => {
  it('7家族すべて非空で、属性構成が統一(position/normal/uv/color itemSize3)', () => {
    const g = buildZombieCrowdGeometries();
    const all = [g.bodyArmor, g.bodyDark, g.bodyGlow, g.armArmor, g.armDark, g.thigh, g.shin];
    for (const geo of all) {
      expect(geo.getAttribute('position').count).toBeGreaterThan(0);
      expect(geo.getAttribute('normal')).toBeDefined();
      expect(geo.getAttribute('uv')).toBeDefined();
      const color = geo.getAttribute('color') as THREE.BufferAttribute;
      expect(color).toBeDefined();
      expect(color.itemSize).toBe(3);
      expect(geo.index).toBeNull(); // mergeByMaterialはnon-indexedへ正規化する
    }
  });

  it('7家族の頂点数合計が個体経路の総頂点数と整合する(thigh/shinは左右で2回使用)', () => {
    const g = buildZombieCrowdGeometries();
    const countOf = (geo: THREE.BufferGeometry): number => geo.getAttribute('position').count;
    const canonicalTotal =
      countOf(g.bodyArmor) +
      countOf(g.bodyDark) +
      countOf(g.bodyGlow) +
      countOf(g.armArmor) +
      countOf(g.armDark) +
      countOf(g.thigh) * 2 +
      countOf(g.shin) * 2;
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    let botTotal = 0;
    bot.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        botTotal += (o.geometry as THREE.BufferGeometry).getAttribute('position').count;
      }
    });
    expect(botTotal).toBe(canonicalTotal);
  });

  it('決定論: 2回ビルドで頂点数と先頭要素が一致する', () => {
    const a = buildZombieCrowdGeometries();
    const b = buildZombieCrowdGeometries();
    const pa = a.bodyArmor.getAttribute('position') as THREE.BufferAttribute;
    const pb = b.bodyArmor.getAttribute('position') as THREE.BufferAttribute;
    expect(pa.count).toBe(pb.count);
    for (let i = 0; i < 30; i += 1) {
      expect(pa.array[i]).toBeCloseTo(pb.array[i] as number, 10);
    }
  });

  it('個体Object3D経路(buildZombieMesh)の部位メッシュ頂点数が正準と一致する(抽出の等価性)', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    const canon = crowdGeometries();
    const countOf = (g: THREE.BufferGeometry): number => g.getAttribute('position').count;
    const expected = [
      countOf(canon.bodyArmor),
      countOf(canon.bodyDark),
      countOf(canon.bodyGlow),
      countOf(canon.armArmor),
      countOf(canon.armDark),
      countOf(canon.thigh),
      countOf(canon.thigh),
      countOf(canon.shin),
      countOf(canon.shin),
    ].sort((x, y) => x - y);
    const actual: number[] = [];
    bot.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        actual.push((o.geometry as THREE.BufferGeometry).getAttribute('position').count);
      }
    });
    expect(actual.sort((x, y) => x - y)).toEqual(expected);
  });

  it('ボスゾンビは従来経路のまま(裂け目3枚が追加され、rig.scale=2.3が維持される)', () => {
    const world = makeFlatWorld();
    const boss = new Bot(
      world,
      'ボス',
      new THREE.Vector3(0, 0, 0),
      0xff2200,
      { ...DIFFICULTY.normal, maxHp: 3000 },
      1,
      'boss',
      'zombie',
    );
    let meshCount = 0;
    boss.group.traverse((o) => {
      if (o instanceof THREE.Mesh) meshCount += 1;
    });
    expect(meshCount).toBe(9 + 3); // 部位9 + 裂け目3
    const rig = (boss as unknown as { rig: THREE.Group }).rig;
    expect(rig.scale.x).toBeCloseTo(2.3, 10);
  });
});

describe('buildZombieCrowdLodGeometries(R100後方LOD)', () => {
  const families = (g: ReturnType<typeof buildZombieCrowdGeometries>) => [
    g.bodyArmor,
    g.bodyDark,
    g.bodyGlow,
    g.armArmor,
    g.armDark,
    g.thigh,
    g.shin,
  ];
  const renderedVertexCount = (g: ReturnType<typeof buildZombieCrowdGeometries>): number => {
    const count = (geo: THREE.BufferGeometry): number => geo.getAttribute('position').count;
    return (
      count(g.bodyArmor) +
      count(g.bodyDark) +
      count(g.bodyGlow) +
      count(g.armArmor) +
      count(g.armDark) +
      count(g.thigh) * 2 +
      count(g.shin) * 2
    );
  };

  it('7家族・頂点属性・眼光を保ったまま描画頂点数を完全形状の35%未満へ削減する', () => {
    const full = buildZombieCrowdGeometries();
    const lod = buildZombieCrowdLodGeometries();
    for (const geo of families(lod)) {
      expect(geo.getAttribute('position').count).toBeGreaterThan(0);
      expect(geo.getAttribute('normal')).toBeDefined();
      expect(geo.getAttribute('uv')).toBeDefined();
      expect((geo.getAttribute('color') as THREE.BufferAttribute).itemSize).toBe(3);
    }
    expect(lod.bodyGlow.getAttribute('position').count).toBeGreaterThan(0);
    expect(renderedVertexCount(lod)).toBeLessThan(renderedVertexCount(full) * 0.35);
  });

  it('完全形状↔後方形状の切替は十分なヒステリシスを持つ', () => {
    expect(ZOMBIE_CROWD_FAR_ENTER_RANK).toBeGreaterThan(ZOMBIE_CROWD_FAR_EXIT_RANK);
    expect(ZOMBIE_CROWD_FAR_EXIT_RANK).toBeGreaterThan(8);
  });
});

describe('行列等価性(Object3D syncMesh/updateDying vs composeZombieCrowdMatrices)', () => {
  const dt = 1 / 60;

  it('歩行中の各位相で全部位が一致する(5桁精度)', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    bot.hordeRank = 0; // KCC/アニメを毎フレームフル解決(決定論)
    world.step();
    const ctx = walkCtx();
    for (let frame = 1; frame <= 60; frame += 1) {
      bot.update(dt, ctx);
      world.step();
      bot.syncMesh();
      if (frame % 12 === 0) assertEquivalence(bot, `walk-f${frame}`);
    }
  });

  it('死亡演出(膝崩れ→前傾横倒し)の各段階で一致する', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    bot.hordeRank = 0;
    world.step();
    const ctx = walkCtx();
    for (let frame = 0; frame < 30; frame += 1) {
      bot.update(dt, ctx);
      world.step();
      bot.syncMesh();
    }
    bot.takeDamage(99999);
    expect(bot.alive).toBe(false);
    // KIND_DEATH_S.zombie=0.6s=36フレーム。buckle段階(t≈0.22)と転倒段階(t≈0.83)を採点
    for (let frame = 1; frame <= 34; frame += 1) {
      bot.update(dt, ctx);
      bot.syncMesh();
      if (frame === 8 || frame === 20 || frame === 30) {
        assertEquivalence(bot, `dying-f${frame}`);
      }
    }
    // 演出終了後は非表示(pose.visible=false → 呼び出し側がスケール0行列にする)
    for (let frame = 0; frame < 6; frame += 1) bot.update(dt, ctx);
    const pose = emptyPose();
    bot.getCrowdPose(pose);
    expect(pose.visible).toBe(false);
  });

  it('allGiant(scale=1.35 + visualLift)でも一致する', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world, 1.35);
    bot.hordeRank = 0;
    world.step();
    const ctx = walkCtx();
    for (let frame = 1; frame <= 36; frame += 1) {
      bot.update(dt, ctx);
      world.step();
      bot.syncMesh();
      if (frame % 12 === 0) assertEquivalence(bot, `giant-f${frame}`);
    }
  });

  it('静止(walkAmp≈0)+初期姿勢でも一致する', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    world.step();
    bot.syncMesh();
    assertEquivalence(bot, 'rest');
  });
});

describe('Bot.setCrowdSlot(描画経路の切替)', () => {
  it('slot>=0でrig非表示、-1で復帰する', () => {
    const world = makeFlatWorld();
    const bot = makeZombie(world);
    const rig = (bot as unknown as { rig: THREE.Group }).rig;
    expect(bot.crowdSlot).toBe(-1);
    expect(rig.visible).toBe(true);
    bot.setCrowdSlot(5);
    expect(bot.crowdSlot).toBe(5);
    expect(rig.visible).toBe(false);
    bot.setCrowdSlot(-1);
    expect(rig.visible).toBe(true);
  });
});

describe('ZombieCrowdRenderer(スロット管理とGPUバッファ)', () => {
  /** 最初の1回は準備用の見えない1体が混ざるので、先に済ませておく。 */
  function makeCrowd(scene: THREE.Scene): ZombieCrowdRenderer {
    const crowd = new ZombieCrowdRenderer(scene);
    crowd.prepareDraw();
    return crowd;
  }

  it('acquire/releaseとcapacity満杯時の-1', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const slots: number[] = [];
    for (let i = 0; i < ZOMBIE_CROWD_CAPACITY; i += 1) {
      const s = crowd.acquire();
      expect(s).toBeGreaterThanOrEqual(0);
      slots.push(s);
    }
    expect(new Set(slots).size).toBe(ZOMBIE_CROWD_CAPACITY);
    expect(crowd.acquire()).toBe(-1); // 満杯
    crowd.release(slots[3]!);
    expect(crowd.acquire()).toBe(slots[3]); // 解放スロットの再利用
    expect(crowd.activeCount()).toBe(ZOMBIE_CROWD_CAPACITY);
    crowd.dispose(scene);
  });

  it('poseが正しいインスタンス位置へ行列を書き、commitがcount/needsUpdateを立てる', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const slot = crowd.acquire();
    const p = emptyPose();
    p.x = 3;
    p.y = 1;
    p.z = -2;
    crowd.pose(slot, p);
    crowd.commit();
    crowd.prepareDraw();
    const internal = crowd as unknown as {
      full: { bodyArmor: THREE.InstancedMesh; thigh: THREE.InstancedMesh };
    };
    const m = new THREE.Matrix4();
    internal.full.bodyArmor.getMatrixAt(slot, m);
    // 位置成分(elements[12..14])がgroup位置+rig(ボブ0で rigY≈0)に一致
    expect(m.elements[12]).toBeCloseTo(3, 5);
    expect(m.elements[14]).toBeCloseTo(-2, 5);
    expect(internal.full.bodyArmor.count).toBe(slot + 1);
    expect(internal.full.thigh.count).toBe((slot + 1) * 2);
    // needsUpdate は書き込み専用セッター(versionをインクリメント)— version>0 で転送予約を確認
    expect(internal.full.bodyArmor.instanceMatrix.version).toBeGreaterThan(0);
    crowd.dispose(scene);
  });

  it('release/非visible個体はcompact後のdraw countへ含まれない', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const slot = crowd.acquire();
    const p = emptyPose();
    crowd.pose(slot, p);
    crowd.commit();
    crowd.prepareDraw();
    const internal = crowd as unknown as {
      full: { bodyArmor: THREE.InstancedMesh };
    };
    expect(internal.full.bodyArmor.count).toBe(1);

    crowd.beginFrame();
    p.visible = false;
    crowd.pose(slot, p);
    crowd.commit();
    crowd.prepareDraw();
    expect(internal.full.bodyArmor.count).toBe(0);

    crowd.beginFrame();
    p.visible = true;
    crowd.pose(slot, p);
    crowd.commit();
    crowd.prepareDraw();
    expect(internal.full.bodyArmor.count).toBe(1);

    crowd.release(slot);
    crowd.beginFrame();
    crowd.pose(slot, p);
    crowd.commit();
    crowd.prepareDraw();
    expect(internal.full.bodyArmor.count).toBe(0);
    crowd.dispose(scene);
  });

  it('elite色がinstanceColorへ反映される(通常=蛍光緑/精鋭=明緑)', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const a = crowd.acquire();
    const b = crowd.acquire();
    const pn = emptyPose();
    const pe = emptyPose();
    pe.elite = true;
    crowd.pose(a, pn);
    crowd.pose(b, pe);
    crowd.commit();
    crowd.prepareDraw();
    const internal = crowd as unknown as {
      full: { bodyArmor: THREE.InstancedMesh };
    };
    const cn = new THREE.Color();
    const ce = new THREE.Color();
    internal.full.bodyArmor.getColorAt(a, cn);
    internal.full.bodyArmor.getColorAt(b, ce);
    expect(cn.getHex()).toBe(0x39d465);
    expect(ce.getHex()).toBe(0x5cffa8);
    crowd.dispose(scene);
  });

  it('後方LODスロットはencoded IDで完全形状と衝突せず、専用GPUバンクへ書く', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const fullSlot = crowd.acquire();
    const farSlot = crowd.acquire(true);
    expect(crowd.isFarSlot(fullSlot)).toBe(false);
    expect(crowd.isFarSlot(farSlot)).toBe(true);
    expect(farSlot).toBeGreaterThanOrEqual(ZOMBIE_CROWD_CAPACITY);
    const pose = emptyPose();
    pose.x = 9;
    pose.z = -4;
    crowd.pose(farSlot, pose);
    crowd.commit();
    crowd.prepareDraw();
    const internal = crowd as unknown as {
      full: { bodyArmor: THREE.InstancedMesh };
      far: { bodyArmor: THREE.InstancedMesh };
    };
    const farMatrix = new THREE.Matrix4();
    const fullMatrix = new THREE.Matrix4();
    internal.far.bodyArmor.getMatrixAt(0, farMatrix);
    internal.full.bodyArmor.getMatrixAt(fullSlot, fullMatrix);
    expect(farMatrix.elements[12]).toBeCloseTo(9, 5);
    expect(farMatrix.elements[14]).toBeCloseTo(-4, 5);
    expect(fullMatrix.elements[0]).toBe(0);
    expect(internal.far.bodyArmor.count).toBe(1);
    crowd.release(fullSlot);
    crowd.release(farSlot);
    expect(crowd.activeCount()).toBe(0);
    crowd.dispose(scene);
  });

  it('カメラ外個体を除外し、可視個体だけを連続instanceへcompactする', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
    camera.position.set(0, 1.6, 0);
    camera.lookAt(0, 1.2, -10);
    const hiddenSlot = crowd.acquire(true);
    const visibleSlot = crowd.acquire(true);
    const hidden = emptyPose();
    hidden.x = 0;
    hidden.z = 12;
    const visible = emptyPose();
    visible.x = 2;
    visible.z = -12;

    crowd.beginFrame();
    crowd.pose(hiddenSlot, hidden);
    crowd.pose(visibleSlot, visible);
    crowd.commit();
    crowd.prepareDraw(camera);

    const internal = crowd as unknown as {
      far: { bodyArmor: THREE.InstancedMesh; thigh: THREE.InstancedMesh };
    };
    expect(internal.far.bodyArmor.count).toBe(1);
    expect(internal.far.thigh.count).toBe(2);
    const matrix = new THREE.Matrix4();
    internal.far.bodyArmor.getMatrixAt(0, matrix);
    expect(matrix.elements[12]).toBeCloseTo(2, 5);
    expect(matrix.elements[14]).toBeCloseTo(-12, 5);
    crowd.dispose(scene);
  });

  it('完全形状7本+後方LOD7本をdisposeでシーンからすべて外す', () => {
    const scene = new THREE.Scene();
    const before = scene.children.length;
    const crowd = new ZombieCrowdRenderer(scene);
    expect(scene.children.length).toBe(before + 14);
    crowd.dispose(scene);
    expect(scene.children.length).toBe(before);
  });

  it('stage audit visibilityはactive slotを保持したまま14本の群メッシュだけ隠す', () => {
    const scene = new THREE.Scene();
    const crowd = makeCrowd(scene);
    crowd.acquire();
    const before = crowd.activeCount();
    crowd.setVisible(false);
    expect(scene.children.filter((child) => child instanceof THREE.InstancedMesh))
      .toHaveLength(14);
    expect(scene.children.every((child) => child.visible === false)).toBe(true);
    expect(crowd.activeCount()).toBe(before);
    crowd.setVisible(true);
    expect(scene.children.every((child) => child.visible === true)).toBe(true);
    crowd.dispose(scene);
  });
});

// ★HF(R54): シャンブルポーズの前方性回帰テスト。R53以前から「前=+Z」前提で
// ポーズが作られており、実際の前方(-Z=顔/移動方向)と反転していた(後傾+腕が背後
// =「地面を滑っている」「腕が後ろ向き」のユーザー報告の根本原因)。
// 腕ジオメトリが -Z 側へ伸び、前傾が -Z へ倒れることを恒久固定する。
describe('シャンブルポーズの前方性(HF回帰)', () => {
  it('腕ジオメトリは前方(-Z)へ伸びる', () => {
    const geo = buildZombieCrowdGeometries();
    geo.armDark.computeBoundingBox();
    const bb = geo.armDark.boundingBox!;
    // 前腕+手はarmDark家族。手先が体の前(-Z)へ届いていること
    expect(bb.min.z).toBeLessThan(-0.3);
    // 背後(+Z)へは肩幅程度しかはみ出さない
    expect(bb.max.z).toBeLessThan(0.15);
  });

  it('生存時の前傾(rigRotX)は前方(-Z=負)へ倒れる', () => {
    const p = emptyPose();
    p.anim = 0;
    p.dying01 = 0;
    const m = makeCrowdMatrices();
    composeZombieCrowdMatrices(p, m);
    const e = new THREE.Euler().setFromRotationMatrix(m.body);
    expect(e.x).toBeLessThan(-0.15); // -(0.26±0.045)域
  });
});
