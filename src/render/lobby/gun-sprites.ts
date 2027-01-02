// 武器一覧の横向きの絵。試合と同じ形から1挺ずつ描き、画素を手元に残す。銃の形が変わっても絵が古くならない。
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { buildLobbyGun, fetchLobbyGun } from './lobby-weapon';

export const SPRITE_W = 480;
export const SPRITE_H = 168;
/** 絵の横幅に収める銃の長さ(m)。これより短い銃は小さく見せ、拳銃と小銃の差を残す */
const FULL_LENGTH = 1.15;

export class GunSprites {
  private readonly done = new Map<string, HTMLCanvasElement>();
  private readonly waiting = new Map<string, Promise<HTMLCanvasElement | null>>();
  private queue: Promise<unknown> = Promise.resolve();
  private studio: Studio | null = null;
  private idle = 0;
  private batch = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** もう描いてある絵 */
  peek(weaponId: string): HTMLCanvasElement | undefined {
    return this.done.get(weaponId);
  }

  get(weaponId: string): Promise<HTMLCanvasElement | null> {
    const ready = this.done.get(weaponId);
    if (ready) return Promise.resolve(ready);
    let job = this.waiting.get(weaponId);
    if (!job) {
      const model = fetchLobbyGun({ weaponId, attachments: [] });
      // 1コマに1挺ずつ。まとめて描くと一覧を開いた時に止まる
      const { batch } = this;
      job = this.queue
        .then(() => model)
        .then(() => new Promise<void>((r) => requestAnimationFrame(() => r())))
        .then(() => (batch === this.batch ? this.draw(weaponId) : null))
        // 描画先を失うと読み出しが失敗する。次に頼まれた時に描き直せるよう、絵なしで終える
        .catch(() => null)
        .finally(() => {
          if (this.waiting.get(weaponId) === job) this.waiting.delete(weaponId);
        });
      this.waiting.set(weaponId, job);
      this.queue = job;
    }
    return job;
  }

  private async draw(weaponId: string): Promise<HTMLCanvasElement | null> {
    window.clearTimeout(this.idle);
    this.studio ??= new Studio(this.renderer);
    const pixels = await this.studio.shoot(weaponId).finally(() => {
      this.idle = window.setTimeout(() => this.release(), 4000);
    });
    if (!pixels) return null;
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_W;
    canvas.height = SPRITE_H;
    canvas.getContext('2d')?.putImageData(new ImageData(pixels, SPRITE_W, SPRITE_H), 0, 0);
    this.done.set(weaponId, canvas);
    return canvas;
  }

  /** 出撃の前に呼ぶ。順番待ちの銃も描かない */
  stop(): void {
    this.batch += 1;
    this.waiting.clear();
    this.release();
  }

  /** GPU に置いた物だけを片付ける。描いた絵は残る */
  release(): void {
    window.clearTimeout(this.idle);
    this.studio?.dispose();
    this.studio = null;
  }
}

class Studio {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private readonly big = new THREE.WebGLRenderTarget(SPRITE_W, SPRITE_H, { type: THREE.HalfFloatType, samples: 4 });
  private readonly small = new THREE.WebGLRenderTarget(SPRITE_W, SPRITE_H, { depthBuffer: false });
  private readonly env: THREE.WebGLRenderTarget;
  private readonly key = new THREE.DirectionalLight(0xfff0dc, 5);
  private readonly encode = new THREE.ShaderMaterial({
    name: 'lobby:sprite',
    uniforms: { tSrc: { value: this.big.texture } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tSrc;
varying vec2 vUv;
void main() {
  // 読み出した画素は上下が逆なので、ここで返す
  vec4 c = texture2D(tSrc, vec2(vUv.x, 1.0 - vUv.y));
  vec3 rgb = clamp(c.rgb / max(c.a, 1e-4), 0.0, 1.0);
  gl_FragColor = vec4(mix(1.055 * pow(rgb, vec3(0.41666)) - 0.055, rgb * 12.92, step(rgb, vec3(0.0031308))), c.a);
}`,
    depthTest: false,
    depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.encode);
  private closed = false;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const half = FULL_LENGTH / 2;
    const tall = (half * SPRITE_H) / SPRITE_W;
    Object.assign(this.camera, { left: -half, right: half, top: tall, bottom: -tall, near: 0.1, far: 6 });
    this.camera.position.set(0, 0, 3);
    this.camera.updateProjectionMatrix();
    // 格納庫と同じ数と種類の明かりにして、作ったプログラムを使い回す
    this.key.position.set(0.6, 1.6, 2.2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(256);
    const rim = new THREE.DirectionalLight(0xbcd6ff, 4);
    rim.position.set(-1.4, 1.2, -1);
    this.scene.add(this.key, rim, new THREE.HemisphereLight(0xbfd0e6, 0x4a4038, 1.6));
    const room = new THREE.Scene();
    const g = new THREE.PlaneGeometry(1, 1);
    const cards: THREE.MeshBasicMaterial[] = [];
    for (const [color, x, y, z, w, h] of [[5, 0, 4, 1.5, 5, 1.6], [2.2, -3, 1, 2, 1, 3], [0.9, 3, 0.5, 3, 2, 2]] as const) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color, color, color), side: THREE.DoubleSide });
      const card = new THREE.Mesh(g, m);
      card.position.set(x, y, z);
      card.scale.set(w, h, 1);
      card.lookAt(0, 0, 0);
      room.add(card);
      cards.push(m);
    }
    room.background = new THREE.Color(0.1, 0.11, 0.13);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.env = pmrem.fromScene(room, 0.03);
    pmrem.dispose();
    g.dispose();
    for (const m of cards) m.dispose();
    this.scene.environment = this.env.texture;
  }

  async shoot(weaponId: string): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
    const gun = buildLobbyGun({ weaponId, attachments: [], camo: null }, true);
    if (!gun) return null;
    const turn = new THREE.Group();
    turn.rotation.y = -Math.PI / 2;
    const tall = ((FULL_LENGTH * SPRITE_H) / SPRITE_W) * (0.94 / gun.size.y);
    const fit = Math.min(1, (FULL_LENGTH * 0.96) / gun.size.z, tall);
    // 短い銃が小さくなりすぎない所まで寄せる
    const scale = Math.min(tall, fit * (gun.size.z * fit < 0.5 ? Math.min(1.7, 0.56 / (gun.size.z * fit)) : 1));
    gun.root.scale.setScalar(scale);
    gun.root.position.copy(gun.center).multiplyScalar(-scale);
    turn.add(gun.root);
    this.scene.add(turn);
    const { renderer } = this;
    const auto = renderer.shadowMap.autoUpdate;
    const clear = renderer.getClearAlpha();
    renderer.shadowMap.autoUpdate = true;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.big);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(this.small);
    renderer.clear();
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(clear);
    renderer.shadowMap.autoUpdate = auto;
    turn.removeFromParent();
    gun.dispose();
    const out = new Uint8ClampedArray(SPRITE_W * SPRITE_H * 4);
    await renderer.readRenderTargetPixelsAsync(this.small, 0, 0, SPRITE_W, SPRITE_H, out);
    return this.closed || renderer.getContext().isContextLost() ? null : out;
  }

  dispose(): void {
    this.closed = true;
    this.big.dispose();
    this.small.dispose();
    this.env.dispose();
    this.encode.dispose();
    this.quad.dispose();
    this.key.shadow.dispose();
  }
}
