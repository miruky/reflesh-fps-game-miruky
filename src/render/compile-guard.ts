import type * as THREE from 'three';

const POLL_MS = 10;

type Compiler = Pick<THREE.WebGLRenderer, 'compile' | 'compileAsync' | 'extensions' | 'properties'>;

/**
 * three の compileAsync は、待っている間に材質が1つでも dispose されると例外を投げ、
 * Promise も解決しないまま残る(弾の火花や前の試合の後始末で普通に起きる)。
 * 消えた材質は待つ必要がないので、飛ばして待つ版へ差し替える。
 */
export function guardCompileAsync(renderer: Compiler): void {
  renderer.compileAsync = (scene, camera, targetScene = null) => {
    const waiting = renderer.compile(scene, camera, targetScene);
    return new Promise((resolve) => {
      const check = (): void => {
        for (const material of waiting) {
          const { currentProgram } = renderer.properties.get(material) as {
            currentProgram?: { isReady(): boolean };
          };
          if (!currentProgram || currentProgram.isReady()) waiting.delete(material);
        }
        if (waiting.size === 0) resolve(scene);
        else setTimeout(check, POLL_MS);
      };
      if (renderer.extensions.has('KHR_parallel_shader_compile')) check();
      else setTimeout(check, POLL_MS);
    });
  };
}
