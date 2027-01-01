// 毎コマ走るHUDの書き込み口。値が変わる時だけDOMへ書く。
// Blink は同じ値でも属性を書き直すと要素を無効化し、textContent は文字ノードを作り直すので、
// 見た目が変わらないコマでも様式と配置の計算が増える。

export function setHidden(el: { hidden: boolean } | null | undefined, hidden: boolean): void {
  if (el && el.hidden !== hidden) el.hidden = hidden;
}

export function setText(el: { textContent: string | null } | null | undefined, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}

export function setAttr(
  el: Pick<Element, 'getAttribute' | 'setAttribute'> | null | undefined,
  name: string,
  value: string,
): void {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** data-* を「空文字で付ける/外す」の目印として使う時の書き込み。 */
export function setFlag(
  el: { dataset: DOMStringMap } | null | undefined,
  name: string,
  on: boolean,
): void {
  if (!el) return;
  if (!on) delete el.dataset[name];
  else if (el.dataset[name] !== '') el.dataset[name] = '';
}
