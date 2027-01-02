// 帝王と必殺技の題字。ここに文字を足したら scripts/build-brush-font.py を実行する。
export type TitleTone = 'violet' | 'ice' | 'dual' | 'silver' | 'wind' | 'ember' | 'crimson';

export interface EmperorTitle {
  readonly main: string;
  readonly sub: string;
  readonly tone: TitleTone;
  /** big は縦書きで大きく、帯を引く。small は上寄りの横書き */
  readonly rank: 'big' | 'small';
  /** 上下の黒帯を出す秒(0で出さない) */
  readonly bars: number;
}

export const EMPEROR_TITLES = {
  kokutei: { main: '黒帝', sub: 'シュヴァルツヴァルト', tone: 'violet', rank: 'big', bars: 0 },
  raitei: { main: '雷帝', sub: '神獣降臨', tone: 'ice', rank: 'big', bars: 0 },
  kokurai: { main: '黒雷帝', sub: '降臨', tone: 'dual', rank: 'big', bars: 2.4 },
  shingetsu: { main: '真月', sub: '黒技奥伝', tone: 'violet', rank: 'big', bars: 1.2 },
  geppa: { main: '月花雷轟', sub: '雷帝奥義', tone: 'ice', rank: 'big', bars: 0 },
  gokurai: { main: '極雷絶滅', sub: '黒雷帝奥義', tone: 'dual', rank: 'big', bars: 2.9 },
  tenkai: { main: '黒雷・天壊', sub: '三段解放', tone: 'dual', rank: 'small', bars: 0 },
  zanjin: { main: '残刃・大破斬', sub: '忍の奥義', tone: 'silver', rank: 'small', bars: 0 },
  fujin: { main: '風神', sub: '極大手裏剣', tone: 'wind', rank: 'small', bars: 0 },
  kagemai: { main: '万刃繚乱', sub: '影分身', tone: 'violet', rank: 'small', bars: 0 },
  tsukiotoshi: { main: '月落とし', sub: '月弓奥義', tone: 'silver', rank: 'small', bars: 0 },
  kamikaze: { main: '天空舞', sub: '神風', tone: 'wind', rank: 'small', bars: 0 },
  gouka: { main: '業火滅世', sub: '業炎銃奥義', tone: 'ember', rank: 'small', bars: 0 },
  hachirai: { main: '神鳴八雷', sub: '天雷杖奥義', tone: 'ice', rank: 'small', bars: 0 },
  kyozou: { main: '虚像世界', sub: '蜃気楼奥義', tone: 'silver', rank: 'small', bars: 0 },
  asura: { main: '阿修羅降臨', sub: '修羅奥義', tone: 'crimson', rank: 'small', bars: 0 },
} as const satisfies Record<string, EmperorTitle>;

export type TitleId = keyof typeof EMPEROR_TITLES;
