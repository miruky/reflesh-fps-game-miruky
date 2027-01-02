// 格納庫の GLB を軽くする。明かりを計算しないので法線は捨て、小物は1つのメッシュにまとめる。
//   node tools/blender/lobby/optimize-hangar.mjs <hangar-raw.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { joinPrimitives, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from);
for (const mesh of doc.getRoot().listMeshes()) {
  const props = [];
  for (const prim of mesh.listPrimitives()) {
    prim.setAttribute('NORMAL', null);
    for (const name of ['_COLD', '_WARM']) {
      const light = prim.getAttribute(name);
      if (light) light.setArray(Uint8Array.from(light.getArray(), (x) => Math.round(x * 255))).setNormalized(true);
    }
    if (prim.getMaterial()?.getName().split('.')[0] !== 'props') continue;
    const uvs = prim.listSemantics().filter((s) => s.startsWith('TEXCOORD_')).sort();
    const bake = prim.getAttribute(uvs[0]);
    for (const s of uvs) prim.setAttribute(s, null);
    prim.setAttribute('TEXCOORD_0', bake);
    prim.setMaterial(props[0]?.getMaterial() ?? prim.getMaterial());
    props.push(prim);
  }
  if (props.length > 1) {
    const joined = joinPrimitives(props);
    for (const p of props) p.dispose();
    mesh.addPrimitive(joined);
    mesh.setName('props');
  }
}
await doc.transform(
  prune({ keepAttributes: true }),
  weld(),
  meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16, quantizeTexcoord: 16, quantizeColor: 8 }),
);
await io.write(to, doc);
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) console.log(mesh.getName(), p.getMaterial()?.getName(), p.getIndices().getCount() / 3, p.getAttribute('POSITION').getCount(), p.listSemantics().join(' '));
