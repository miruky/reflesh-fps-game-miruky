/**
 * 作る物の数を減らした時に、Math.random の使用回数を元と揃える。
 * three.js の物は1つ作るたびに uuid のために乱数を4回使うので、作る数を減らすと、
 * 乱数を固定して変更の前後を比べる検査で試合の流れがずれて見える。
 * 開発時だけ働き、配信するビルドでは消える。
 */
export function keepRandomOrder(skippedObjects: number): void {
  if (!import.meta.env.DEV) return;
  for (let i = skippedObjects * 4; i > 0; i -= 1) Math.random();
}
