import { describe, expect, it, vi } from 'vitest';
import html from '../../index.html?raw';

vi.mock('./opening.css', () => ({}));
const { CUT_S, isFed, OpeningClock, opening } = await import('./opening');

const film = (over: Partial<HTMLVideoElement> = {}) =>
  ({ currentTime: 0, muted: true, volume: 1, ended: false, error: null, pause: () => {}, ...over }) as HTMLVideoElement;

describe('オープニング映像', () => {
  it('映像が最後まで流れたら、切り替わりの時刻でタイトルへ進む', () => {
    const f = film();
    const clock = new OpeningClock(f, 0);
    for (let t = 0; t < CUT_S; t += 0.5) {
      f.currentTime = t;
      expect(clock.tick(t * 1000, false)).toBeNull();
    }
    f.currentTime = CUT_S;
    expect(clock.tick(CUT_S * 1000, false)).toBe('cut');
  });

  it('流れ始めない時と、途中で止まった時は、待たせずタイトルへ進む', () => {
    const f = film();
    const clock = new OpeningClock(f, 0);
    expect(clock.tick(3900, false)).toBeNull();
    expect(clock.tick(4100, false)).toBe('quick');
    const g = film({ currentTime: 3 });
    const late = new OpeningClock(g, 0);
    expect(late.tick(0, false)).toBeNull();
    expect(late.tick(2400, false)).toBeNull();
    expect(late.tick(2600, false)).toBe('quick');
  });

  it('タブが裏にある間は、止まっていても進まない', () => {
    const clock = new OpeningClock(film({ currentTime: 3 }), 0);
    expect(clock.tick(60_000, true)).toBeNull();
    expect(clock.tick(60_016, false)).toBeNull();
  });

  it('読めない映像では進む', () => {
    const clock = new OpeningClock(film({ error: {} as MediaError }), 0);
    expect(clock.tick(16, false)).toBe('quick');
  });

  it('映像を出さない時は、タイトルも先読みも待たせない', async () => {
    expect(opening.covering).toBe(false);
    expect(opening.onArrive(() => {})).toBe(false);
    await opening.fed;
    await opening.settled;
  });

  it('映像を切り替わりまで読むか、10秒まで流れたら、ほかの通信を許す', () => {
    const at = (currentTime: number, end: number) =>
      isFed({ currentTime, buffered: { length: end ? 1 : 0, start: () => 0, end: () => end } as TimeRanges });
    expect(at(0, 0)).toBe(false);
    expect(at(5, 14)).toBe(false);
    expect(at(1, CUT_S)).toBe(true);
    expect(at(10, 12)).toBe(true);
  });

  it('index.html は、切った人、動きを減らす人、節約設定の人には流さない', () => {
    for (const word of ['saved.opening === false', 'saved.reduceMotion', 'saveData', 'prefers-reduced-motion']) expect(html).toContain(word);
  });
});
