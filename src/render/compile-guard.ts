import * as THREE from 'three';

const POLL_MS = 10;
/** ドライバが返事をしない時に見切る時間。残りは最初に描く時に作られるので、出撃が始まらないよりよい */
export const COMPILE_WAIT_LIMIT_MS = 20_000;

type Compiler = Pick<
  THREE.WebGLRenderer,
  'compile' | 'compileAsync' | 'extensions' | 'properties' | 'getRenderTarget' | 'setRenderTarget'
>;

interface Program {
  id: number;
  type: string;
  usedTimes: number;
  isReady(): boolean;
  destroy(): void;
}

/** 準備のコンパイルを本番の描画とそろえるための情報 */
export interface CompileContext {
  /** 本番でシーンを描く先。画面へ直接描くなら null */
  target(): THREE.WebGLRenderTarget | null;
  /** 明かりの数を本番と同じにする */
  prepare(): void;
}

const contexts = new WeakMap<THREE.Object3D, CompileContext>();

/**
 * プログラムは描画先(画面かHDRか)と明かりの数ごとに別物になる。
 * そろえずに compile すると全部むだになり、最初の1コマで作り直しになる。
 */
export function setCompileContext(scene: THREE.Object3D, context: CompileContext): void {
  contexts.set(scene, context);
}

/**
 * three の compileAsync は、待っている間に材質が1つでも dispose されると例外を投げ、
 * Promise も解決しないまま残る(弾の火花や前の試合の後始末で普通に起きる)。
 * 消えた材質は待つ必要がないので、飛ばして待つ版へ差し替える。
 */
export function guardCompileAsync(renderer: Compiler): void {
  renderer.compileAsync = (scene, camera, targetScene = null) => {
    const context = contexts.get(targetScene ?? scene);
    let waiting: Set<THREE.Material>;
    if (context) {
      const previous = renderer.getRenderTarget();
      context.prepare();
      renderer.setRenderTarget(context.target());
      try {
        waiting = renderer.compile(scene, camera, targetScene);
      } finally {
        renderer.setRenderTarget(previous);
      }
    } else {
      waiting = renderer.compile(scene, camera, targetScene);
    }
    const limit = performance.now() + COMPILE_WAIT_LIMIT_MS;
    return new Promise((resolve) => {
      const check = (): void => {
        for (const material of waiting) {
          const { currentProgram, programs } = renderer.properties.get(material) as {
            currentProgram?: Program;
            programs?: Map<string, Program>;
          };
          // 半透明の両面材質は裏面用と表面用の2本を持つので、currentProgram だけでは足りない
          const all = programs ? [...programs.values()] : currentProgram ? [currentProgram] : [];
          // 問い合わせは1回ごとに GPU 側との往復になる。まだの物が見つかったら残りは次に回す
          if (!all.every((program) => program.isReady())) break;
          waiting.delete(material);
        }
        if (waiting.size === 0 || performance.now() >= limit) resolve(scene);
        else setTimeout(check, POLL_MS);
      };
      if (renderer.extensions.has('KHR_parallel_shader_compile')) check();
      else setTimeout(check, POLL_MS);
    });
  };
}

/**
 * 場面の外で使う塗りを、描く時も頼む時もこの中で動かす。影は使わないが、影の種類はどのシェーダーの鍵にも入るので、
 * メニューと試合で種類が違うと、先に作った物が使われず、使う瞬間に作り直して止まる。
 */
export function offscreen<T>(renderer: Pick<THREE.WebGLRenderer, 'shadowMap'>, job: () => T): T {
  const { shadowMap } = renderer;
  const { type } = shadowMap;
  shadowMap.type = THREE.PCFSoftShadowMap;
  try {
    return job();
  } finally {
    shadowMap.type = type;
  }
}

/**
 * 画像を詰める塗りのように、場面の外で使う小さなシェーダーを先に頼む。できたら解決する。
 * 作りかけのまま使うと、先に頼んだ全部ができるまで主スレッドが止まる。場面のシェーダーより先に頼み、できてから使う。
 */
export function requestOffscreenPrograms(renderer: THREE.WebGLRenderer, materials: readonly THREE.Material[]): Promise<unknown> {
  // 画面へ描く時と描画先へ描く時で別のシェーダーになるので、描画先を付けて頼む
  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const before = renderer.getRenderTarget();
  const layer = renderer.getActiveCubeFace();
  const camera = new THREE.Camera();
  const plane = new THREE.PlaneGeometry(2, 2);
  renderer.setRenderTarget(target);
  const jobs = offscreen(renderer, () => materials.map((material) => renderer.compileAsync(new THREE.Mesh(plane, material), camera)));
  renderer.setRenderTarget(before, layer);
  target.dispose();
  return Promise.all(jobs).catch(() => undefined);
}

/**
 * 弾の線や火花は消えるたびに最後の材質が dispose され、three がプログラムごと捨てる。
 * 次の1発でまた作り直して30ms前後止まるので、一度作ったプログラムは試合をまたいで持ち続ける。
 */
export function keepPrograms(renderer: Pick<THREE.WebGLRenderer, 'info'>): void {
  const programs = renderer.info.programs as unknown as Program[] | null;
  if (!programs) return;
  programs.push = (...added: Program[]): number => {
    for (const program of added) {
      // ShaderMaterial はソースの通し番号がキーに入り、作り直すと別のキーになる。残しても使われない
      if (!program.type.includes('Shader')) program.usedTimes += 1;
    }
    return Array.prototype.push.apply(programs, added);
  };
}

/** GPU に持ち続けるプログラムの目安。1試合で使うのは130本前後 */
export const KEPT_PROGRAM_LIMIT = 256;

/**
 * 試合の後始末のあとに呼ぶ。違うステージを遊び続けても増え続けないよう、
 * keepPrograms だけが持っている物を古い順に手放す。
 */
export function trimPrograms(
  renderer: Pick<THREE.WebGLRenderer, 'info'>,
  limit = KEPT_PROGRAM_LIMIT,
): void {
  const programs = renderer.info.programs as unknown as Program[] | null;
  if (!programs) return;
  const idle = programs
    .filter((program) => program.usedTimes === 1 && !program.type.includes('Shader'))
    .sort((a, b) => a.id - b.id);
  for (const program of idle) {
    if (programs.length <= limit) return;
    // three の releaseProgram と同じ手順
    program.usedTimes = 0;
    programs[programs.indexOf(program)] = programs[programs.length - 1]!;
    programs.pop();
    program.destroy();
  }
}
