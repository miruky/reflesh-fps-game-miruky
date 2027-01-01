import * as THREE from 'three';

type Drawable = THREE.Object3D & {
  material?: THREE.Material | THREE.Material[];
  isLight?: boolean;
  boundingSphere?: THREE.Sphere | null;
  boundingBox?: THREE.Box3 | null;
};

/**
 * 隠れている物も画面外の物も、1コマだけ全部描かれるようにする。戻り値を呼ぶと元通りになる。
 * プログラムが完成していても、Metal は初めて描いた瞬間にもう一度止まるため。
 */
export function showEverything(scene: THREE.Object3D): () => void {
  const hidden: THREE.Object3D[] = [];
  const culled: THREE.Object3D[] = [];
  const empty: THREE.InstancedMesh[] = [];
  const unmeasured: Drawable[] = [];
  const lods: THREE.LOD[] = [];
  const offLights: THREE.Object3D[] = [];
  // 隠れた親を表示すると光まで灯って、明かりの数が変わってしまう
  const lit = new Set<THREE.Object3D>();
  scene.traverseVisible((node) => {
    if ((node as Drawable).isLight) lit.add(node);
  });
  scene.traverse((node) => {
    const drawable = node as Drawable;
    if (drawable.isLight) {
      if (node.visible && !lit.has(node)) offLights.push(node);
      return;
    }
    if (!node.visible) hidden.push(node);
    if (node instanceof THREE.LOD && node.autoUpdate) lods.push(node);
    if (!drawable.material) return;
    if (node.frustumCulled) culled.push(node);
    if (node instanceof THREE.InstancedMesh && node.count === 0 && node.instanceMatrix.count > 0) empty.push(node);
    // three は最初に描いた時の姿勢と個数で包む球を決めて使い回す。本番の最初の1コマで測り直させる
    if (drawable.boundingSphere === null) unmeasured.push(drawable);
  });
  for (const node of offLights) node.visible = false;
  for (const node of hidden) node.visible = true;
  for (const node of culled) node.frustumCulled = false;
  for (const node of empty) node.count = 1;
  for (const node of lods) node.autoUpdate = false;
  return () => {
    for (const node of offLights) node.visible = true;
    for (const node of hidden) node.visible = false;
    for (const node of culled) node.frustumCulled = true;
    for (const node of empty) node.count = 0;
    for (const node of lods) node.autoUpdate = true;
    for (const node of unmeasured) {
      node.boundingSphere = null;
      node.boundingBox = null;
    }
  };
}

const nextFrame = (): Promise<unknown> => new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * 試合中に届いた大きなモデルを、見せる前に1コマにつき1枚の絵か1つの部品ずつGPUへ送る。
 * 一度に出すと、その1コマだけ60ms以上止まる。点まで縮めて描くので、送っている間は何も見えない。
 */
export async function drawPieceByPiece(
  root: THREE.Object3D,
  renderer: Pick<THREE.WebGLRenderer, 'initTexture'>,
  frame: () => Promise<unknown> = nextFrame,
): Promise<void> {
  const pieces: THREE.Object3D[] = [];
  const textures = new Set<THREE.Texture>();
  root.traverse((node) => {
    const { material } = node as Drawable;
    if (!material) return;
    pieces.push(node);
    for (const one of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(one)) if (value instanceof THREE.Texture) textures.add(value);
    }
  });
  for (const texture of textures) {
    renderer.initTexture(texture);
    await frame();
  }

  const restore = showEverything(root);
  const scale = root.scale.clone();
  const masks = pieces.map((piece) => piece.layers.mask);
  for (const piece of pieces) piece.layers.disableAll();
  root.scale.setScalar(0);
  root.visible = true;
  try {
    for (const [i, piece] of pieces.entries()) {
      piece.layers.mask = masks[i]!;
      await frame();
      piece.layers.disableAll();
    }
  } finally {
    pieces.forEach((piece, i) => { piece.layers.mask = masks[i]!; });
    root.scale.copy(scale);
    restore();
  }
}

/** これまでに出した描画命令が GPU 側で全部終わるまで、画面を止めずに待つ。 */
export function gpuSettled(renderer: THREE.WebGLRenderer, limitMs = 4000): Promise<void> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const fence = renderer.capabilities.isWebGL2 ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!fence) return Promise.resolve();
  gl.flush();
  const limit = performance.now() + limitMs;
  return new Promise((resolve) => {
    const check = (): void => {
      const state = gl.clientWaitSync(fence, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED && performance.now() < limit) {
        setTimeout(check, 4);
        return;
      }
      gl.deleteSync(fence);
      resolve();
    };
    setTimeout(check, 0);
  });
}
