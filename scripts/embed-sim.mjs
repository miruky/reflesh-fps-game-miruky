// wasm を base64 の TypeScript にする。別ファイルで配ると、置き場の深さ(GitHub Pages の
// サブフォルダ)や MIME の設定しだいで読めなくなるため、コードと一緒に運ぶ。
// 元のソースのハッシュも一緒に書き、ずれは src/sim/sim-core.test.ts が見つける。
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const crate = new URL('../native/sim-core/', import.meta.url);
const files = ['Cargo.toml', ...readdirSync(new URL('src/', crate)).filter((f) => f.endsWith('.rs')).sort().map((f) => `src/${f}`)];
const hash = createHash('sha256');
for (const file of files) hash.update(file).update('\0').update(readFileSync(new URL(file, crate), 'utf8')).update('\0');
const wasm = readFileSync(process.argv[2]);
const out = new URL('../src/sim/sim-core.wasm.ts', import.meta.url);
writeFileSync(
  out,
  `// scripts/build-sim.sh が書く。手で直さない
export const SOURCE_SHA256 = '${hash.digest('hex')}';
export const WASM_BASE64 =
  '${wasm.toString('base64')}';
`,
);
console.log(`src/sim/sim-core.wasm.ts: wasm ${wasm.length} bytes`);
