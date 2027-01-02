import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BulletCam, bulletTravel, settleSpeed } from './bullet-cam';
import type { Bot } from './bot';
import { KillcamController, type KillcamDeps } from './killcam';
import type { Player } from './player';

const victim = new THREE.Vector3(0, 0.9, -40);

/** 40m先の相手を、貫通する銃で倒した録画。線は「銃口→相手」と「相手の先→遠く」の2本に分かれる */
function replay(reduceMotion = false): { cam: KillcamController; camera: THREE.PerspectiveCamera; hits: THREE.Vector3[] } {
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 800);
  const hits: THREE.Vector3[] = [];
  const bot = { getPositionInto: (v: THREE.Vector3) => v.copy(victim), headOffsetY: 0.7, aimDir: new THREE.Vector3(0, 0, 1), alive: true, group: new THREE.Group(), uid: 1, fkApplyLivePose: () => undefined, fkApplyDeathPose: () => undefined };
  const deps: KillcamDeps = {
    getScene: () => new THREE.Scene(), getCamera: () => camera, getAllyColor: () => 0xffffff,
    getPlayer: () => ({ eyePosition: new THREE.Vector3(0, 1.6, 0), yaw: 0, pitch: 0, alive: true }) as unknown as Player,
    getBots: () => [bot as unknown as Bot], getAdsProgress: () => 1, isZombie: () => false, playHit: () => undefined,
    reduceMotion: () => reduceMotion, updateEffects: () => undefined, updateAtmosphere: () => undefined, tracer: () => undefined,
    blockedToMid: () => false, setViewmodelVisible: () => undefined, killHit: (at) => hits.push(at.clone()),
  };
  const cam = new KillcamController(deps);
  cam.attach();
  for (let t = 0; t <= 5; t += 0.05) cam.recordFrame(t);
  cam.recordShot(new THREE.Vector3(0.2, 1.4, -0.7), new THREE.Vector3(0, 1.1, -39.7), 0, 5, true);
  cam.recordShot(new THREE.Vector3(0, 1.1, -39.8), new THREE.Vector3(0, -9, -900), 0, 5, true);
  cam.noteKill(true, -1, 0, 5, '銃', 40);
  cam.begin();
  return { cam, camera, hits };
}

describe('弾を追うカメラ', () => {
  it('弾は銃口から相手まで、戻らずに進む', () => {
    let before = bulletTravel(0, 40);
    expect(before).toBe(0);
    for (let u = 0.01; u <= 1; u += 0.01) {
      const now = bulletTravel(u, 40);
      expect(now).toBeGreaterThanOrEqual(before);
      before = now;
    }
    expect(bulletTravel(1, 40)).toBeCloseTo(1, 6);
  });

  it('近い決着では使わず、倒れる所は遅く始めて普通の速さへ戻す', () => {
    expect(BulletCam.wants(new THREE.Vector3(), new THREE.Vector3(0, 0, -8))).toBe(false);
    expect(BulletCam.wants(new THREE.Vector3(), victim)).toBe(true);
    expect(settleSpeed(0)).toBeLessThan(0.3);
    expect(settleSpeed(2)).toBe(1);
  });

  it('貫通した先ではなく、相手に当たった所で止まる', () => {
    const { cam, camera, hits } = replay();
    let nearest = Infinity;
    for (let i = 0; i < 1200 && !cam.advance(1 / 60); i += 1) nearest = Math.min(nearest, camera.position.distanceTo(victim));
    expect(cam.playing).toBe(false);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.z).toBeCloseTo(-39.7, 1);
    expect(nearest).toBeLessThan(4);
    expect(camera.position.z).toBeGreaterThan(-45);
  });

  it('動きを減らす設定では、弾を追わない', () => {
    const { cam, hits } = replay(true);
    for (let i = 0; i < 1200 && !cam.advance(1 / 60); i += 1);
    expect(hits).toHaveLength(0);
  });
});
