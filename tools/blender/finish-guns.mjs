#!/usr/bin/env node
/**
 * build_guns.py の生の頂点を、配信用の GLB(EXT_meshopt_compression)にする。
 * GitHub Pages は GLB を圧縮して送らないので、gzip で包んだ .glb.bin で置く(4割ほど小さくなる)。
 *   node tools/blender/finish-guns.mjs <書き出し先>
 * 取り付け位置などの寸法は src/render/gun-models.json へ書く。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Accessor, Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const work = resolve(process.argv[2] ?? 'tools/blender/work/guns');
const out = resolve('public/assets/aaa/guns');
mkdirSync(out, { recursive: true });
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});

/** 同じ点をまとめる。位置、法線、色、表面のどれかが違えば別の点 */
function weld(pos, nrm, base, surf, count) {
  const seen = new Map();
  const index = new Uint32Array(count);
  const keep = [];
  for (let i = 0; i < count; i += 1) {
    const key = `${Math.round(pos[i * 3] * 1e5)},${Math.round(pos[i * 3 + 1] * 1e5)},${Math.round(pos[i * 3 + 2] * 1e5)},${Math.round(nrm[i * 3] * 60)},${Math.round(nrm[i * 3 + 1] * 60)},${Math.round(nrm[i * 3 + 2] * 60)},${base[i * 4]},${base[i * 4 + 1]},${base[i * 4 + 2]},${surf[i * 4]},${surf[i * 4 + 1]},${surf[i * 4 + 2]}`;
    let at = seen.get(key);
    if (at === undefined) {
      at = keep.length;
      seen.set(key, at);
      keep.push(i);
    }
    index[i] = at;
  }
  const pick = (from, n, Type) => {
    const to = new Type(keep.length * n);
    keep.forEach((src, i) => { for (let k = 0; k < n; k += 1) to[i * n + k] = from[src * n + k]; });
    return to;
  };
  return { index, pos: pick(pos, 3, Float32Array), nrm: pick(nrm, 3, Float32Array), base: pick(base, 4, Uint8Array), surf: pick(surf, 4, Uint8Array), points: keep.length };
}

const only = process.argv[3]?.split(',');
const tablePath = resolve('src/render/gun-models.json');
let table = {};
try { table = JSON.parse(readFileSync(tablePath, 'utf8')); } catch { /* 初回 */ }
for (const file of readdirSync(work).filter((f) => f.endsWith('.json')).sort()) {
  const info = JSON.parse(readFileSync(join(work, file), 'utf8'));
  if (only && !only.includes(info.key)) continue;
  const raw = readFileSync(join(work, `${info.key}.bin`));
  const doc = new Document();
  doc.getRoot().getAsset().generator = 'FPS-reFlesh gun_kit';
  const buffer = doc.createBuffer();
  const scene = doc.createScene(info.key);
  let triangles = 0;
  let points = 0;
  for (const node of info.nodes) {
    const count = node.triangles * 3;
    const slice = (at, len, Type) => new Type(raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + len));
    let at = node.offset;
    const pos = slice(at, count * 12, Float32Array); at += count * 12;
    const nrm = slice(at, count * 12, Float32Array); at += count * 12;
    const base = slice(at, count * 4, Uint8Array); at += count * 4;
    const surf = slice(at, count * 4, Uint8Array);
    const w = weld(pos, nrm, base, surf, count);
    const acc = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', acc(Accessor.Type.VEC3, w.pos))
      .setAttribute('NORMAL', acc(Accessor.Type.VEC3, w.nrm))
      .setAttribute('_BASE', acc(Accessor.Type.VEC4, w.base, true))
      .setAttribute('_SURF', acc(Accessor.Type.VEC4, w.surf, true))
      .setIndices(acc(Accessor.Type.SCALAR, w.points < 65535 ? Uint16Array.from(w.index) : w.index));
    scene.addChild(doc.createNode(node.name).setMesh(doc.createMesh(node.name).addPrimitive(prim)));
    triangles += node.triangles;
    points += w.points;
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 13, quantizeNormal: 8 }));
  const packed = gzipSync(await io.writeBinary(doc), { level: 9 });
  const size = packed.length;
  // ロビーの甲冑は銃ではない。銃の表には載せず、ロビーの素材の隣に置く
  if (info.key === 'lobby-armor') {
    writeFileSync(resolve('public/assets/lobby/armor.glb.bin'), packed);
    console.log(`${info.key} ${triangles}面 ${points}点 ${(size / 1024).toFixed(0)}KB`);
    continue;
  }
  writeFileSync(join(out, `${info.key}.glb.bin`), packed);
  const v = createHash('sha256').update(packed).digest('hex').slice(0, 8);
  table[info.key] = { v, bytes: size, triangles, pivots: Object.fromEntries(info.nodes.filter((n) => n.pivot.some((v) => v !== 0)).map((n) => [n.name, n.pivot])), ...info.meta };
  console.log(`${info.key} ${triangles}面 ${points}点 ${(size / 1024).toFixed(0)}KB`);
}
const sorted = Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(tablePath, `{\n${Object.entries(sorted).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
for (const f of readdirSync(out)) if (!sorted[f.replace('.glb.bin', '')]) rmSync(join(out, f));
console.log(`合計 ${(Object.values(sorted).reduce((sum, g) => sum + g.bytes, 0) / 1048576).toFixed(2)}MB`);
