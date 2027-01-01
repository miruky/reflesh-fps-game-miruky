import { describe, expect, it } from 'vitest';
import { setAttr, setFlag, setHidden, setText } from './dom-write';

/** 書き込みの回数だけを数える偽の要素 */
function fake() {
  let writes = 0;
  let hidden = false;
  let text = '';
  const attrs = new Map<string, string>();
  const data: Record<string, string> = {};
  const el = {
    get hidden() {
      return hidden;
    },
    set hidden(v: boolean) {
      writes += 1;
      hidden = v;
    },
    get textContent() {
      return text;
    },
    set textContent(v: string) {
      writes += 1;
      text = v;
    },
    getAttribute: (n: string) => attrs.get(n) ?? null,
    setAttribute: (n: string, v: string) => {
      writes += 1;
      attrs.set(n, v);
    },
    dataset: new Proxy(data, {
      set(target, key: string, value: string) {
        writes += 1;
        target[key] = value;
        return true;
      },
      deleteProperty(target, key: string) {
        if (key in target) writes += 1;
        delete target[key];
        return true;
      },
    }) as DOMStringMap,
  };
  return { el, writes: () => writes };
}

describe('毎コマのHUD書き込み: 値が同じならDOMに書かない', () => {
  it('hidden / textContent / 属性', () => {
    const f = fake();
    for (let i = 0; i < 3; i += 1) {
      setHidden(f.el, true);
      setText(f.el, '12');
      setAttr(f.el, 'cx', '4.5');
    }
    expect(f.writes()).toBe(3);
    setHidden(f.el, false);
    setText(f.el, '13');
    setAttr(f.el, 'cx', '4.6');
    expect(f.writes()).toBe(6);
    expect([f.el.hidden, f.el.textContent, f.el.getAttribute('cx')]).toEqual([false, '13', '4.6']);
  });

  it('data-* の有無', () => {
    const f = fake();
    setFlag(f.el, 'zombie', false);
    expect(f.writes()).toBe(0);
    setFlag(f.el, 'zombie', true);
    setFlag(f.el, 'zombie', true);
    expect(f.writes()).toBe(1);
    expect(f.el.dataset['zombie']).toBe('');
    setFlag(f.el, 'zombie', false);
    expect(f.writes()).toBe(2);
    expect(f.el.dataset['zombie']).toBeUndefined();
  });

  it('要素が無くても落ちない', () => {
    expect(() => {
      setHidden(null, true);
      setText(undefined, 'x');
      setAttr(null, 'a', 'b');
      setFlag(undefined, 'a', true);
    }).not.toThrow();
  });
});
