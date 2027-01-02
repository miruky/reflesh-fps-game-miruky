//! 箱の木(4分岐)。葉は当たり判定の番号1つ。
//! 木の箱は f32 で外へ少し膨らませてあり、本当の判定は葉の側が f64 で行う。

use crate::f4::F4;
use crate::V3;

const EMPTY: i32 = i32::MIN;
/// f32 に丸めた時のずれ(数百mの座標で 0.03mm)より十分大きい膨らみ
const INFLATE: f64 = 1e-3;
const STACK: usize = 96;
/// ここより深い所は真ん中で割る。同じ箱が大量に重なっても木が深くなり過ぎない
const CAREFUL_DEPTH: u32 = 12;

#[derive(Clone, Copy)]
#[repr(C, align(16))]
struct Node {
    lo: [[f32; 4]; 3],
    hi: [[f32; 4]; 3],
    /// 0以上は子の番号、負は !葉の番号、EMPTY は空き
    child: [i32; 4],
}

const BLANK: Node = Node {
    lo: [[f32::INFINITY; 4]; 3],
    hi: [[f32::NEG_INFINITY; 4]; 3],
    child: [EMPTY; 4],
};

#[derive(Clone, Copy)]
pub struct Item {
    pub lo: [f32; 3],
    pub hi: [f32; 3],
    pub id: u32,
}

impl Item {
    pub fn new(lo: &V3, hi: &V3, id: u32) -> Self {
        Item {
            lo: lo.map(|v| (v - INFLATE) as f32),
            hi: hi.map(|v| (v + INFLATE) as f32),
            id,
        }
    }
    #[inline]
    fn mid2(&self, axis: usize) -> f32 {
        self.lo[axis] + self.hi[axis]
    }
}

#[derive(Default)]
pub struct Bvh {
    nodes: Vec<Node>,
    areas: Vec<f32>,
}

fn grow(lo: &mut [f32; 3], hi: &mut [f32; 3], it: &Item) {
    for a in 0..3 {
        lo[a] = lo[a].min(it.lo[a]);
        hi[a] = hi[a].max(it.hi[a]);
    }
}

fn bounds(items: &[Item]) -> ([f32; 3], [f32; 3]) {
    let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
    for it in items {
        grow(&mut lo, &mut hi, it);
    }
    (lo, hi)
}

fn area(lo: &[f32; 3], hi: &[f32; 3]) -> f32 {
    let (x, y, z) = (hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    x * y + y * z + z * x
}

impl Bvh {
    /// careful は動かない物用。表面積の見積もりで切り分け、作るのは遅いが探すのが速い木にする
    pub fn build(&mut self, items: &mut [Item], careful: bool) {
        self.nodes.clear();
        self.nodes.push(BLANK);
        if !items.is_empty() {
            self.fill(0, items, if careful { CAREFUL_DEPTH } else { 0 });
        }
    }

    fn fill(&mut self, at: usize, items: &mut [Item], careful: u32) {
        let n = items.len();
        if n <= 4 {
            for (k, it) in items.iter().enumerate() {
                self.set(at, k, it.lo, it.hi, !(it.id as i32));
            }
            return;
        }
        let cut = self.split(items, careful);
        let (a, b) = items.split_at_mut(cut);
        let ca = if a.len() > 1 { self.split(a, careful) } else { a.len() };
        let cb = if b.len() > 1 { self.split(b, careful) } else { b.len() };
        let (a0, a1) = a.split_at_mut(ca);
        let (b0, b1) = b.split_at_mut(cb);
        for (k, part) in [a0, a1, b0, b1].into_iter().enumerate() {
            match part.len() {
                0 => {}
                1 => self.set(at, k, part[0].lo, part[0].hi, !(part[0].id as i32)),
                _ => {
                    let (lo, hi) = bounds(part);
                    let next = self.nodes.len();
                    self.nodes.push(BLANK);
                    self.set(at, k, lo, hi, next as i32);
                    self.fill(next, part, careful.saturating_sub(1));
                }
            }
        }
    }

    fn set(&mut self, at: usize, k: usize, lo: [f32; 3], hi: [f32; 3], child: i32) {
        let node = &mut self.nodes[at];
        for a in 0..3 {
            node.lo[a][k] = lo[a];
            node.hi[a][k] = hi[a];
        }
        node.child[k] = child;
    }

    fn split(&mut self, items: &mut [Item], careful: u32) -> usize {
        let n = items.len();
        if careful > 0 && n > 2 {
            let mut best = (f32::INFINITY, 0usize, n / 2);
            for axis in 0..3 {
                items.sort_unstable_by(|p, q| p.mid2(axis).total_cmp(&q.mid2(axis)));
                self.areas.clear();
                self.areas.resize(n, 0.0);
                let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
                for i in (1..n).rev() {
                    grow(&mut lo, &mut hi, &items[i]);
                    self.areas[i] = area(&lo, &hi);
                }
                let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
                for i in 1..n {
                    grow(&mut lo, &mut hi, &items[i - 1]);
                    let cost = area(&lo, &hi) * i as f32 + self.areas[i] * (n - i) as f32;
                    if cost < best.0 {
                        best = (cost, axis, i);
                    }
                }
            }
            let axis = best.1;
            items.sort_unstable_by(|p, q| p.mid2(axis).total_cmp(&q.mid2(axis)));
            return best.2;
        }
        let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
        for it in items.iter() {
            for a in 0..3 {
                lo[a] = lo[a].min(it.mid2(a));
                hi[a] = hi[a].max(it.mid2(a));
            }
        }
        let axis = if hi[0] - lo[0] >= hi[2] - lo[2] { 0 } else { 2 };
        let cut = n / 2;
        items.select_nth_unstable_by(cut, |p, q| p.mid2(axis).total_cmp(&q.mid2(axis)));
        cut
    }

    /// 近い順に葉を訪ねる。leaf(葉, 今の上限) は新しい上限を返す(縮めるほど早く終わる)
    #[inline]
    pub fn ray(&self, o: &V3, d: &V3, max: f64, mut leaf: impl FnMut(u32, f64) -> f64) {
        if self.nodes.is_empty() {
            return;
        }
        let inv: [f32; 3] = core::array::from_fn(|a| {
            let v = d[a] as f32;
            1.0 / if v.abs() < 1e-18 { if v.is_sign_negative() { -1e-18 } else { 1e-18 } } else { v }
        });
        let oo: [F4; 3] = core::array::from_fn(|a| F4::splat(o[a] as f32));
        let ii: [F4; 3] = core::array::from_fn(|a| F4::splat(inv[a]));
        // f32 の上限は少し大きめに取る(ちょうどの距離の箱を落とさない)
        let over = |v: f64| (v * 1.000001 + 1e-4) as f32;
        let mut best = max;
        let mut cap = over(best);
        let mut stack = [(0i32, 0f32); STACK];
        let mut top = 1usize;
        while top > 0 {
            top -= 1;
            let (at, near) = stack[top];
            if near > cap {
                continue;
            }
            if at < 0 {
                best = leaf(!at as u32, best);
                cap = over(best);
                continue;
            }
            let node = &self.nodes[at as usize];
            let mut t0 = F4::splat(0.0);
            let mut t1 = F4::splat(cap);
            for a in 0..3 {
                let (n, f) = if inv[a] >= 0.0 { (&node.lo[a], &node.hi[a]) } else { (&node.hi[a], &node.lo[a]) };
                t0 = t0.max(F4::load(n).sub(oo[a]).mul(ii[a]));
                t1 = t1.min(F4::load(f).sub(oo[a]).mul(ii[a]));
            }
            let mut mask = t0.le(t1);
            if mask == 0 {
                continue;
            }
            let mut t = [0f32; 4];
            t0.store(&mut t);
            // 遠い物から積み、次に取り出すのが一番近い物になるようにする
            let base = top;
            while mask != 0 {
                let k = mask.trailing_zeros() as usize;
                mask &= mask - 1;
                let c = node.child[k];
                if c == EMPTY {
                    continue;
                }
                let mut i = top;
                while i > base && stack[i - 1].1 < t[k] {
                    stack[i] = stack[i - 1];
                    i -= 1;
                }
                stack[i] = (c, t[k]);
                top += 1;
            }
        }
    }

    /// 箱に触れる葉をすべて訪ねる
    #[inline]
    pub fn overlap(&self, lo: &V3, hi: &V3, mut leaf: impl FnMut(u32)) {
        if self.nodes.is_empty() {
            return;
        }
        let ql: [F4; 3] = core::array::from_fn(|a| F4::splat(lo[a] as f32));
        let qh: [F4; 3] = core::array::from_fn(|a| F4::splat(hi[a] as f32));
        let mut stack = [0i32; STACK];
        let mut top = 1usize;
        while top > 0 {
            top -= 1;
            let node = &self.nodes[stack[top] as usize];
            let mut mask = 15;
            for a in 0..3 {
                mask &= F4::load(&node.lo[a]).le(qh[a]) & ql[a].le(F4::load(&node.hi[a]));
            }
            while mask != 0 {
                let k = mask.trailing_zeros() as usize;
                mask &= mask - 1;
                let c = node.child[k];
                if c >= 0 {
                    stack[top] = c;
                    top += 1;
                } else if c != EMPTY {
                    leaf(!c as u32);
                }
            }
        }
    }
}
