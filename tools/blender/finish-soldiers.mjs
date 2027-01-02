#!/usr/bin/env node
/**
 * build_enemy_soldiers.py の書き出しを配信用に縮める。
 *   node tools/blender/finish-soldiers.mjs [書き出し先]
 * 形は EXT_meshopt_compression、絵は webp、組み合わせは manifest.json に書く。
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const work = resolve(process.argv[2] ?? 'tools/blender/work/soldiers');
const out = resolve('public/assets/aaa/enemies');
const temp = mkdtempSync(join(tmpdir(), 'hibana-soldiers-'));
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
      'node_modules/@gltf-transform/cli/bin/cli.js', 'meshopt', join(work, `soldier-pack-lod${lod}.glb`), target,
      '--level', 'medium', '--quantize-position', '14', '--quantize-texcoord', '14', '--quantize-normal', '8',
    ]);
    put(target, `soldier-pack-lod${lod}.glb`);
  }
  for (const [name, args] of [
    ['color', ['-q', '86']],
    ['normal', ['-q', '90', '-sharp_yuv']],
    ['mask', ['-q', '84', '-sharp_yuv', '-resize', '1024', '1024']],
  ]) {
    const target = join(temp, `${name}.webp`);
    run('cwebp', ['-quiet', '-m', '6', ...args, join(work, `${name}.png`), '-o', target]);
    put(target, `soldier-${name}.webp`);
  }
  copyFileSync(join(work, 'skeleton.json'), resolve('src/render/soldier-skeleton.json'));
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify({
    schemaVersion: 2,
    packVersion: 2,
    id: 'hibana-enemy-soldiers',
    authorship: 'Original procedural Hibana asset',
    referenceSourceIncluded: false,
    heightMeters: 1.84,
    forwardAxis: '-Z',
    bones: pack.bones,
    variants: pack.variants,
    lods: [0, 1, 2].map((level) => ({ level, url: `soldier-pack-lod${level}.glb`, triangles: pack.triangles[level] })),
    textures: { color: 'soldier-color.webp', normal: 'soldier-normal.webp', mask: 'soldier-mask.webp' },
    budgets: {
      maxBones: 32,
      maxTrianglesPerSoldier: { lod0: 18000, lod1: 7000, lod2: 2200 },
      maxBytes: { lod0: 700000, lod1: 450000, lod2: 250000, textures: 3200000 },
    },
  }, null, 2)}\n`);
  console.log(files.map(([n, b]) => `${n} ${(b / 1024).toFixed(0)}KB`).join('\n'));
  console.log(`total ${(files.reduce((a, [, b]) => a + b, 0) / 1048576).toFixed(2)}MB`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
