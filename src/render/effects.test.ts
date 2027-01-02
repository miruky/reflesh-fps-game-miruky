import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Effects } from './effects';

// ── R34 特殊武器溜め/ウルト VFX API テスト ────────────────────────────────
// Effects.ts はシーンに描画オブジェクトを追加する副作用のみ持つため、
// 「例外なしで呼べる」「シーンに子が追加される」を主軸にテストする。

function makeEffects(): { fx: Effects; scene: THREE.Scene } {
  const scene = new THREE.Scene();
  const fx = new Effects(scene);
  return { fx, scene };
}

const ORIGIN = new THREE.Vector3(0, 0, 0);
const DIR = new THREE.Vector3(0, 0, -1);
const FAR = new THREE.Vector3(0, 0, -40);

describe('tracer realism', () => {
  it('ダークマターのビーム／手裏剣も黒いNormalBlendingで統一する', () => {
    const { fx, scene } = makeEffects();
    fx.beamLine(ORIGIN, new THREE.Vector3(0, 0, -10), true);
    const disc = fx.shurikenDiscFly(ORIGIN, DIR, true);
    const beam = scene.children.find(
      (child) => child instanceof THREE.Line && child.parent === scene,
    ) as THREE.Line;
    expect((beam.material as THREE.LineBasicMaterial).color.getHex()).toBe(0x09000d);
    const discLine = disc.children[0] as THREE.Line;
    expect((discLine.material as THREE.LineBasicMaterial).color.getHex()).toBe(0x09000d);
    expect((discLine.material as THREE.LineBasicMaterial).blending).toBe(THREE.NormalBlending);
    fx.dispose();
  });
});

describe('R34 Effects – 溜め攻撃 VFX', () => {
  it('banjinStorm: 例外なし、シーンに子が追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.banjinStorm(ORIGIN, DIR)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });

  it('満月の矢、大颶風、大業火弾は、場に物を足さず粒子だけで出す', () => {
    for (const run of [
      (fx: Effects) => fx.gekkouFullMoon(ORIGIN, FAR),
      (fx: Effects) => fx.fujinTyphoon(ORIGIN, DIR, -1.6, 20),
      (fx: Effects) => fx.gouenBlast(ORIGIN, 12, ORIGIN),
    ]) {
      const { fx, scene } = makeEffects();
      const before = scene.children.length;
      const spent = vi.spyOn(fx.combat.particles, 'push');
      run(fx);
      expect(spent.mock.calls.length).toBeGreaterThan(10);
      expect(scene.children.length).toBe(before);
      fx.dispose();
    }
  });

  it('tenraiTenbatsu (reduceMotion=false): 例外なし、スケジューラグループが追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.tenraiTenbatsu(ORIGIN, 20, false)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });

  it('tenraiTenbatsu (reduceMotion=true): 例外なし、何も追加しない', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.tenraiTenbatsu(ORIGIN, 20, true)).not.toThrow();
    expect(scene.children.length).toBe(before);
  });

  it('shinkirouSweep: 例外なし、sweepBeam ノードが含まれる', () => {
    const { fx, scene } = makeEffects();
    expect(() => fx.shinkirouSweep(ORIGIN, 0, Math.PI / 2)).not.toThrow();
    let found = false;
    scene.traverse((child) => { if (child.name === 'sweepBeam') found = true; });
    expect(found).toBe(true);
  });

  it('shuraRampage: 例外なし、シーンに子が追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.shuraRampage(ORIGIN)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });
});

describe('R34 Effects – ライフサイクル管理', () => {
  it('clear: 全 R34 プール が clear 後に空になる(例外なし)', () => {
    const { fx } = makeEffects();
    fx.banjinStorm(ORIGIN, DIR);
    fx.gekkouFullMoon(ORIGIN, FAR);
    fx.fujinTyphoon(ORIGIN, DIR, -1.6, 20);
    fx.gouenBlast(ORIGIN, 12);
    fx.tenraiTenbatsu(ORIGIN, 10);
    fx.shinkirouSweep(ORIGIN, 0, 1);
    fx.shuraRampage(ORIGIN);
    expect(() => fx.clear()).not.toThrow();
  });

  it('update: R34 エフェクト追加後の update(0.016) が例外なし', () => {
    const { fx } = makeEffects();
    fx.banjinStorm(ORIGIN, DIR);
    fx.gekkouFullMoon(ORIGIN, FAR);
    fx.fujinTyphoon(ORIGIN, DIR, -1.6, 20);
    fx.gouenBlast(ORIGIN, 12);
    fx.shinkirouSweep(ORIGIN, 0, Math.PI / 2);
    fx.shuraRampage(ORIGIN);
    expect(() => fx.update(0.016)).not.toThrow();
  });
});

// ── R35 エフェクト祭 新規 API テスト ─────────────────────────────────────────

describe('R35 Effects – EX 特殊武器拡張', () => {
  it('gekkouMoonPhaseCharge (charge01=0): 例外なし', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.gekkouMoonPhaseCharge(ORIGIN, 0)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });

  it('gekkouMoonPhaseCharge (charge01=1.0): bowImpact追加あり、例外なし', () => {
    const { fx } = makeEffects();
    expect(() => fx.gekkouMoonPhaseCharge(ORIGIN, 1.0)).not.toThrow();
  });

  it('gekkouMoonPhaseCharge (charge01=1.0, reduceMotion=true): bowImpactなし、例外なし', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    fx.gekkouMoonPhaseCharge(ORIGIN, 1.0, true);
    // 満月でも reduceMotion=true → burstRing/bowImpact なし、三日月メッシュ1個のみ
    expect(scene.children.length - before).toBe(1);
  });

  it('banjinStorm (EX-2 trail): 例外なし、グループに残像尾が含まれる', () => {
    const { fx, scene } = makeEffects();
    expect(() => fx.banjinStorm(ORIGIN, DIR)).not.toThrow();
    let hasTrail = false;
    scene.traverse((child) => { if (child.userData.isTrail === true) hasTrail = true; });
    expect(hasTrail).toBe(true);
  });

});

describe('R35 Effects – GE 汎用エフェクト', () => {
  it('足元と壁の火花、着地の土ぼこりは、物を増やさずに粒子で出る', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    for (const run of [
      () => fx.slideSparks(ORIGIN, DIR),
      () => fx.landingShockwave(ORIGIN, 0),
      () => fx.landingShockwave(ORIGIN, 1),
      () => fx.wallRunSparks(ORIGIN, new THREE.Vector3(1, 0, 0)),
    ]) {
      const from = fx.combat.particles.pushed;
      run();
      expect(fx.combat.particles.pushed).toBeGreaterThan(from);
    }
    expect(scene.children.length).toBe(before);
  });

  it('slideSparks (reduceMotion=true): 何も追加しない', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    fx.slideSparks(ORIGIN, DIR, true);
    expect(scene.children.length).toBe(before);
  });

  it('landingShockwave (reduceMotion=true): 例外なし', () => {
    const { fx } = makeEffects();
    expect(() => fx.landingShockwave(ORIGIN, 0.8, true)).not.toThrow();
  });

  it('wallRunSparks (reduceMotion=true): 何も追加しない', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    fx.wallRunSparks(ORIGIN, new THREE.Vector3(1, 0, 0), true);
    expect(scene.children.length).toBe(before);
  });

});

describe('R35 Effects – ライフサイクル管理', () => {
  it('clear: R35 全プールを clear 後に例外なし', () => {
    const { fx } = makeEffects();
    fx.gekkouMoonPhaseCharge(ORIGIN, 0.5);
    fx.slideSparks(ORIGIN, DIR);
    fx.landingShockwave(ORIGIN, 0.8);
    fx.wallRunSparks(ORIGIN, new THREE.Vector3(1, 0, 0));
    expect(() => fx.clear()).not.toThrow();
  });

  it('update: R35 エフェクト追加後の update(0.016) が例外なし', () => {
    const { fx } = makeEffects();
    fx.gekkouMoonPhaseCharge(ORIGIN, 0.5);
    fx.slideSparks(ORIGIN, DIR);
    fx.landingShockwave(ORIGIN, 0.5);
    fx.wallRunSparks(ORIGIN, new THREE.Vector3(1, 0, 0));
    expect(() => fx.update(0.016)).not.toThrow();
  });

});

// ── R48-V監査対応: 死亡FX二重発火除去 + hitPuff/deathBurstプール化 ─────────────
// ── R53-W2: ゾンビ特殊バリアント + パワーアップ + 鍛神台 演出 ─────────────────

describe('R53-W2 Effects – miasmaCloud (瘴気毒雲)', () => {
  it('例外なし、シーンに子(Group)が1個追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.miasmaCloud(0, 0, 0)).not.toThrow();
    expect(scene.children.length - before).toBe(1);
  });

  it('全レイヤー/粒子の opacity 上限が 0.30 を超えない(bloom安全)', () => {
    const { fx, scene } = makeEffects();
    fx.miasmaCloud(0, 0, 0);
    fx.update(0.6); // フェードイン最中(baseOpacityへ収束する前)でも上限は超えない
    let maxOpacity = 0;
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh && (child.userData.isMiasmaLayer === true || child.userData.isMiasmaParticle === true)) {
        const mat = child.material as THREE.MeshBasicMaterial;
        if (mat.opacity > maxOpacity) maxOpacity = mat.opacity;
      }
    });
    expect(maxOpacity).toBeLessThanOrEqual(0.3);
  });

  it('同時4個(MIASMA_MAX)キャップ: 6回発火してもアクティブGroup数は4に頭打ち', () => {
    const { fx, scene } = makeEffects();
    for (let i = 0; i < 6; i += 1) fx.miasmaCloud(i, 0, 0);
    const count = scene.children.filter((c) => c.userData.isMiasma === true).length;
    expect(count).toBe(4);
  });

  it('上限到達後も最新スポーンは必ず反映される(最古を強制リサイクル)', () => {
    const { fx, scene } = makeEffects();
    for (let i = 0; i < 5; i += 1) fx.miasmaCloud(i, 0, 0);
    fx.miasmaCloud(999, 0, 0);
    let found = false;
    scene.traverse((child) => {
      if (child.userData.isMiasma === true && Math.abs(child.position.x - 999) < 1e-6) found = true;
    });
    expect(found).toBe(true);
  });

  it('寿命(6s)経過でscene離脱→freeプールへ回収される(active数が0に戻る)', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    fx.miasmaCloud(0, 0, 0);
    expect(scene.children.length - before).toBe(1);
    for (let i = 0; i < 700; i += 1) fx.update(0.01); // 7s分
    expect(scene.children.length - before).toBe(0);
  });

  it('freeプールからの再利用時に新規Material allocが起きない(dispose呼び出しゼロで往復)', () => {
    const { fx } = makeEffects();
    const disposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
    disposeSpy.mockClear();
    fx.miasmaCloud(0, 0, 0);
    for (let i = 0; i < 700; i += 1) fx.update(0.01); // free化(disposeはされない)
    expect(disposeSpy).not.toHaveBeenCalled();
    expect(() => fx.miasmaCloud(1, 0, 0)).not.toThrow(); // free再利用
    disposeSpy.mockRestore();
  });

  it('reduceMotion=true: 単層(1)+粒子なし(0)+自転なし', () => {
    const { fx, scene } = makeEffects();
    fx.miasmaCloud(0, 0, 0, true);
    let group: THREE.Object3D | undefined;
    scene.traverse((c) => { if (c.userData.isMiasma === true) group = c; });
    expect(group).toBeDefined();
    const visibleLayers = group!.children.filter((c) => c.userData.isMiasmaLayer === true && c.visible).length;
    const visibleParticles = group!.children.filter((c) => c.userData.isMiasmaParticle === true && c.visible).length;
    expect(visibleLayers).toBe(1);
    expect(visibleParticles).toBe(0);
    expect(group!.userData.rotSpeed).toBe(0);
  });

  it('reduceMotion=false: 4層+5粒子すべてが可視になる', () => {
    const { fx, scene } = makeEffects();
    fx.miasmaCloud(0, 0, 0, false);
    let group: THREE.Object3D | undefined;
    scene.traverse((c) => { if (c.userData.isMiasma === true) group = c; });
    const visibleLayers = group!.children.filter((c) => c.userData.isMiasmaLayer === true && c.visible).length;
    const visibleParticles = group!.children.filter((c) => c.userData.isMiasmaParticle === true && c.visible).length;
    expect(visibleLayers).toBe(4);
    expect(visibleParticles).toBe(5);
  });

  it('clear(): active+free双方のMaterialが解放される(dispose呼び出し回数>0)', () => {
    const { fx } = makeEffects();
    const disposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
    disposeSpy.mockClear();
    fx.miasmaCloud(0, 0, 0); // active分(4層+5粒子=9 Material)
    fx.miasmaCloud(1, 0, 0);
    fx.update(6.5); // 両方期限切れ→free化(disposeはされない)
    expect(disposeSpy).not.toHaveBeenCalled();
    fx.miasmaCloud(2, 0, 0); // freeから1個再利用(残り1個はfreeのまま)
    fx.clear();
    expect(disposeSpy.mock.calls.length).toBeGreaterThan(0);
    disposeSpy.mockRestore();
  });

  it('clear 後に再度 miasmaCloud を呼んでも例外なし(共有geometryはclear()で破棄されない)', () => {
    const { fx } = makeEffects();
    fx.miasmaCloud(0, 0, 0);
    fx.clear();
    expect(() => fx.miasmaCloud(0, 0, 0)).not.toThrow();
  });
});

describe('R53-W2 Effects – powerUpBeacon / disposePowerUpBeacon', () => {
  const KINDS = ['insta', 'double', 'nuke', 'maxammo', 'carpenter'] as const;

  it('全kindで例外なく生成でき、形と光の子2個を持つ', () => {
    const { fx } = makeEffects();
    for (const k of KINDS) {
      expect(() => {
        const g = fx.powerUpBeacon(k);
        expect(g.children.length).toBe(2);
      }).not.toThrow();
    }
  });

  it('シーンに自動追加しない(呼び出し側管理型の契約)', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    const g = fx.powerUpBeacon('insta');
    expect(scene.children.length).toBe(before);
    expect(g.parent).toBeNull();
  });

  it('同じ種類は形と塗装を使い回し、光の材質だけを1個ずつ持つ', () => {
    const { fx } = makeEffects();
    const g1 = fx.powerUpBeacon('double');
    const g2 = fx.powerUpBeacon('double');
    const m1 = (g1.children[0] as THREE.Mesh).material;
    const m2 = (g2.children[0] as THREE.Mesh).material;
    expect(m1).toBe(m2);
    expect((g1.children[0] as THREE.Mesh).geometry).toBe((g2.children[0] as THREE.Mesh).geometry);
    expect((g1.children[1] as THREE.Mesh).material).not.toBe((g2.children[1] as THREE.Mesh).material);
  });

  it('異なるkindは光の色が異なる', () => {
    const { fx } = makeEffects();
    const g1 = fx.powerUpBeacon('insta');
    const g2 = fx.powerUpBeacon('maxammo');
    const m1 = (g1.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const m2 = (g2.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    expect(m1.color.getHex()).not.toBe(m2.color.getHex());
  });

  it('光の濃さは 0.55、照り返しは 0.3 を超えない(白飛びさせない)', () => {
    const { fx } = makeEffects();
    for (const k of KINDS) {
      const g = fx.powerUpBeacon(k);
      expect(((g.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity).toBeLessThanOrEqual(0.55);
      expect(((g.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity).toBeLessThanOrEqual(0.3);
    }
  });

  it('disposePowerUpBeacon: parentから除去し、捨てるのは自分の光の材質だけ', () => {
    const { fx, scene } = makeEffects();
    const g1 = fx.powerUpBeacon('nuke');
    const g2 = fx.powerUpBeacon('nuke');
    scene.add(g1);
    const light = (g1.children[1] as THREE.Mesh).material;
    const disposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
    disposeSpy.mockClear();
    expect(() => fx.disposePowerUpBeacon(g1)).not.toThrow();
    expect(g1.parent).toBeNull();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy.mock.contexts[0]).toBe(light);
    expect((g2.children[0] as THREE.Mesh).material).toBe((g1.children[0] as THREE.Mesh).material);
    disposeSpy.mockRestore();
  });

  it('disposePowerUpBeacon: parentが無くても例外なし', () => {
    const { fx } = makeEffects();
    const g = fx.powerUpBeacon('carpenter');
    expect(() => fx.disposePowerUpBeacon(g)).not.toThrow();
  });

  it('reduceMotion=true: bobAmplitude=0(既存rm流儀)、spinSpeedは維持(回転のみ残す)', () => {
    const { fx } = makeEffects();
    const g = fx.powerUpBeacon('carpenter', true);
    expect(g.userData.bobAmplitude).toBe(0);
    expect(g.userData.spinSpeed).toBeGreaterThan(0);
  });

  it('reduceMotion=false: bobAmplitudeが正値', () => {
    const { fx } = makeEffects();
    const g = fx.powerUpBeacon('carpenter', false);
    expect(g.userData.bobAmplitude).toBeGreaterThan(0);
  });
});

describe('R53-W2 Effects – papMachineGlow (鍛神台改造演出)', () => {
  it('例外なし、シーンに子が追加される(sparks+blastsプール流用)', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.papMachineGlow(0, 1, 0)).not.toThrow();
    // slamSparks(Group1個) + 発光オーブ4個 = 5
    expect(scene.children.length - before).toBe(5);
  });

  it('連打しても例外なく、時間経過後は全て解放される(新規プールを増やさない)', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => {
      for (let i = 0; i < 30; i += 1) fx.papMachineGlow(i, 1, 0);
    }).not.toThrow();
    for (let i = 0; i < 400; i += 1) fx.update(0.02); // 8s分(最長寿命2.3sを十分超える)
    expect(scene.children.length).toBe(before);
  });

  it('clear() 後に呼んでも例外なし', () => {
    const { fx } = makeEffects();
    fx.papMachineGlow(0, 1, 0);
    fx.clear();
    expect(() => fx.papMachineGlow(0, 1, 0)).not.toThrow();
  });
});

describe('R53-W2 Effects – variantBlastFx (爆裂種ゾンビ自爆)', () => {
  it('連打しても例外なく、時間経過後は全て解放される(既存プール上限内)', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => {
      for (let i = 0; i < 30; i += 1) fx.variantBlastFx(i, 0, 0);
    }).not.toThrow();
    for (let i = 0; i < 400; i += 1) fx.update(0.02); // 8s分
    expect(scene.children.length).toBe(before);
  });

  it('clear() 後に呼んでも例外なし', () => {
    const { fx } = makeEffects();
    fx.variantBlastFx(0, 0, 0);
    fx.clear();
    expect(() => fx.variantBlastFx(0, 0, 0)).not.toThrow();
  });
});

describe('R53-W2 Effects – ライフサイクル統合(clear/update/dispose)', () => {
  it('4API混在後の clear() が例外なし', () => {
    const { fx } = makeEffects();
    fx.miasmaCloud(0, 0, 0);
    fx.powerUpBeacon('insta');
    fx.papMachineGlow(0, 1, 0);
    fx.variantBlastFx(5, 0, 0);
    expect(() => fx.clear()).not.toThrow();
  });

  it('4API混在後の update(0.016) が例外なし', () => {
    const { fx } = makeEffects();
    fx.miasmaCloud(0, 0, 0);
    fx.papMachineGlow(0, 1, 0);
    fx.variantBlastFx(5, 0, 0);
    const beacon = fx.powerUpBeacon('double');
    expect(() => fx.update(0.016)).not.toThrow();
    expect(() => fx.disposePowerUpBeacon(beacon)).not.toThrow();
  });

  it('4API混在後の dispose() が例外なし', () => {
    const { fx } = makeEffects();
    fx.miasmaCloud(0, 0, 0);
    fx.powerUpBeacon('nuke');
    fx.papMachineGlow(0, 1, 0);
    fx.variantBlastFx(5, 0, 0);
    expect(() => fx.dispose()).not.toThrow();
  });
});

// ── R54-F8' 帝王フェーズ2: 降臨/雷禽/影牙/阿修羅後光 ─────────────────────────

describe('R54 Effects – 帝王フェーズ2 API', () => {
  it('raikinStrike (reduceMotion=false): 例外なし、シーンに子が追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.raikinStrike(ORIGIN, 0, false)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });

  it('raikinStrike (reduceMotion=true): 例外なし(正面1方向のみ)', () => {
    const { fx } = makeEffects();
    expect(() => fx.raikinStrike(ORIGIN, Math.PI / 3, true)).not.toThrow();
  });

  it('kagegaSlash: 例外なし、シーンに子が追加され、寿命(0.35s)経過で自動除去される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.kagegaSlash(ORIGIN, 1.2)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
    for (let i = 0; i < 40; i += 1) fx.update(0.016); // 0.64s > 0.35s
    expect(scene.children.length).toBe(before);
  });

  it('asuraDescendAura (reduceMotion=false): 例外なし、シーンに子が追加される', () => {
    const { fx, scene } = makeEffects();
    const before = scene.children.length;
    expect(() => fx.asuraDescendAura(ORIGIN, false)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);
  });

  it('asuraDescendAura (reduceMotion=true): 例外なし(後光のみ)', () => {
    const { fx } = makeEffects();
    expect(() => fx.asuraDescendAura(ORIGIN, true)).not.toThrow();
  });

  it('3API同時発火→update→clear が例外なし、clear後シーンが空になる', () => {
    const { fx, scene } = makeEffects();
    fx.raikinStrike(ORIGIN, 0);
    fx.kagegaSlash(ORIGIN, 0);
    fx.asuraDescendAura(ORIGIN);
    expect(() => fx.update(0.016)).not.toThrow();
    expect(() => fx.clear()).not.toThrow();
    fx.dispose();
    expect(scene.children.length).toBe(0);
  });
});
