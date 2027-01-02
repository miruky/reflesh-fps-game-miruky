#!/usr/bin/env node
/**
 * build_zombies.py の書き出しを配信用に縮める。
 *   node tools/blender/finish-zombies.mjs [書き出し先]
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const work = resolve(process.argv[2] ?? 'tools/blender/work/zombies');
const out = resolve('public/assets/aaa/zombies');
const temp = mkdtempSync(join(tmpdir(), 'hibana-zombies-'));
const run = (command, args) => {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 180_000 });
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
};

const pack = JSON.parse(readFileSync(join(work, 'pack.json'), 'utf8'));
const files = [];
const put = (from, name) => {
  copyFileSync(from, join(out, name));
  files.push([name, statSync(join(out, name)).size]);
};
try {
  for (const lod of [0, 1, 2]) {
    const target = join(temp, `lod${lod}.glb`);
    run('node', [
      'node_modules/@gltf-transform/cli/bin/cli.js', 'meshopt', join(work, `zombie-pack-lod${lod}.glb`), target,
      '--level', 'medium', '--quantize-position', '14', '--quantize-texcoord', '12', '--quantize-normal', '8',
    ]);
    put(target, `zombie-pack-lod${lod}.glb`);
  }
  for (const [name, args] of [
    ['color', ['-q', '80', '-sharp_yuv', '-resize', '1536', '1536']],
    ['normal', ['-q', '82', '-sharp_yuv', '-resize', '1024', '1024']],
    ['mask', ['-q', '80', '-sharp_yuv', '-resize', '768', '768']],
  ]) {
    const target = join(temp, `${name}.webp`);
    run('cwebp', ['-quiet', '-m', '6', ...args, join(work, `${name}.png`), '-o', target]);
    put(target, `zombie-${name}.webp`);
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify({
    schemaVersion: 1,
    id: 'hibana-zombies',
    authorship: 'Original procedural Hibana asset',
    bones: pack.bones,
    variants: pack.variants,
    lods: [0, 1, 2].map((level) => ({ level, url: `zombie-pack-lod${level}.glb`, triangles: pack.triangles[level] })),
    textures: { color: 'zombie-color.webp', normal: 'zombie-normal.webp', mask: 'zombie-mask.webp', wear: 'zombie-wear.webp' },
  }, null, 2)}\n`);
  console.log(files.map(([n, b]) => `${n} ${(b / 1024).toFixed(0)}KB`).join('\n'));
  console.log(`total ${(files.reduce((a, [, b]) => a + b, 0) / 1048576).toFixed(2)}MB`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
