//! 歩く体を動かす。壁に沿って滑り、低い段は上がり、下りの段では床に吸い付く。
//! 手順は Rapier 0.22 の KinematicCharacterController(Apache-2.0)と同じ順と定数。
//! 手触りと敵の詰まり方がここで決まるので、変える時は scripts の比較を必ず通すこと。

use crate::shape::{Fat, Yaw};
use crate::world::{Filter, World, NONE};
use crate::{add, cross, dot, scale, sub, V3};

const UP: V3 = [0.0, 1.0, 0.0];
const DOWN: V3 = [0.0, -1.0, 0.0];
const MIN_MOVE: f64 = 1e-5;
const NUDGE: f64 = 1e-4;
const STEEP: f64 = core::f64::consts::FRAC_PI_4;

pub struct Gait {
    /// 壁や床と空けるすき間
    pub gap: f64,
    /// 上がれる段の高さ(負なら上がらない)と、段の上に要る奥行き
    pub step_h: f64,
    pub step_w: f64,
    /// 床へ吸い付く距離(負なら吸い付かない)
    pub snap: f64,
    /// 段の角に乗ったまま進む。無いと、遅い歩きは角から滑り落ちて、段の前で小刻みに揺れる
    pub hold: bool,
}

struct Walker<'a> {
    w: &'a World,
    f: Filter<'a>,
    near: &'a mut Vec<(Fat, u32)>,
    col: usize,
    yaw: Yaw,
    ext: V3,
    gap: f64,
    /// near を集め終えている範囲(体の中心が動ける箱)
    lo: V3,
    hi: V3,
}

struct Hit {
    t: f64,
    n: V3,
    moves: bool,
}

impl Walker<'_> {
    /// 体の中心が a から b へ動く間に触れうる物を、すべて near に入れておく
    #[inline]
    fn cover(&mut self, a: &V3, b: &V3) {
        // 少し余分に集め、滑りのわずかなずれで集め直さずに済ませる
        const SPARE: f64 = 0.03;
        let m = self.gap * 1.1 + 1e-6;
        let mut grow = false;
        for i in 0..3 {
            let (lo, hi) = (a[i].min(b[i]) - m, a[i].max(b[i]) + m);
            if lo < self.lo[i] {
                self.lo[i] = lo - SPARE;
                grow = true;
            }
            if hi > self.hi[i] {
                self.hi[i] = hi + SPARE;
                grow = true;
            }
        }
        if grow {
            let me = self.w.cols[self.col].solid;
            let (near, yaw) = (&mut *self.near, self.yaw);
            near.clear();
            self.w.around(&sub(&self.lo, &self.ext), &add(&self.hi, &self.ext), &self.f, |_, c, y| {
                near.push((Fat::new(&me, &yaw, &c.c, &c.solid, y), if c.moves { c.body } else { NONE }));
            });
        }
    }

    fn cast(&mut self, p: &V3, dir: &V3, max: f64) -> Option<Hit> {
        self.sweep(p, dir, max, false)
    }

    fn sweep(&mut self, p: &V3, dir: &V3, max: f64, skim: bool) -> Option<Hit> {
        let end = add(p, &scale(dir, max));
        self.cover(p, &end);
        let g = self.gap + 1e-6;
        let lo: V3 = core::array::from_fn(|i| p[i].min(end[i]) - g);
        let hi: V3 = core::array::from_fn(|i| p[i].max(end[i]) + g);
        let mut best: Option<Hit> = None;
        let mut cap = max;
        for (o, body) in self.near.iter() {
            if (0..3).any(|i| o.lo[i] > hi[i] || o.hi[i] < lo[i]) {
                continue;
            }
            if let Some((t, n)) = o.cast(p, dir, cap, self.gap, skim) {
                if best.is_none() || t < cap {
                    cap = t;
                    best = Some(Hit { t, n, moves: *body != NONE });
                }
            }
        }
        best
    }

    fn grounded(&mut self, p: &V3) -> bool {
        self.cover(p, p);
        let reach = self.gap * 1.1;
        self.near.iter().any(|(o, _)| stands(o, p, reach))
    }

    /// 動かない物にめり込んで(床と同じ高さに湧いて)始まった時に、一番深い面から外へ出す
    fn escape(&mut self, p: &V3) -> V3 {
        const MOST: f64 = 0.05;
        let worst = self.near.iter().filter(|(_, body)| *body == NONE).map(|(o, _)| o.dist(p)).min_by(|a, b| a.0.total_cmp(&b.0));
        match worst {
            Some((d, n)) if d < self.gap * 0.5 => {
                let go = (self.gap - d).min(MOST);
                let go = self.cast(p, &n, go).map_or(go, |h| h.t);
                scale(&n, go)
            }
            _ => [0.0; 3],
        }
    }

    /// 接地を見ながら、触れている動く体の動きを残りの移動へ足す
    fn ride(&mut self, p: &V3, drag: &mut V3, rest: &mut V3) -> bool {
        self.cover(p, p);
        let reach = self.gap * 1.1;
        let mut on_ground = false;
        for (o, body) in self.near.iter() {
            let Some(t) = o.touch(p) else { continue };
            if t.d > reach {
                continue;
            }
            on_ground |= t.n[1] >= 1e-3;
            if *body == NONE {
                continue;
            }
            let b = &self.w.bodies[*body as usize];
            let arm = sub(&sub(p, &scale(&t.n, o.r)), &b.at);
            let v = [b.went[0] + b.turned * arm[2], b.went[1], b.went[2] - b.turned * arm[0]];
            let along = dot(&v, &t.n);
            *rest = add(rest, &scale(&t.n, along - dot(rest, &t.n)));
            // 横で触れた体の勢いまでもらうと、並んで歩く2人が互いに足し合って際限なく速くなる
            if tilt(&t.n) > STEEP {
                continue;
            }
            for i in 0..3 {
                let slide = v[i] - t.n[i] * along;
                if slide.abs() > drag[i].abs() {
                    rest[i] += slide - drag[i];
                    drag[i] = slide;
                }
            }
        }
        on_ground
    }

    /// 壁に当たった時に、段として上がれるなら上がる。人の体は段ではない
    fn climb(&mut self, p: &V3, g: &Gait, hit: &Hit, rest: &mut V3, moved: &mut V3) -> bool {
        if g.step_h < 0.0 || hit.moves || !is_wall(&hit.n) {
            return false;
        }
        let wide = g.step_w + g.gap;
        let high = g.step_h + g.gap;
        let flat = [rest[0], 0.0, rest[2]];
        let len = dot(&flat, &flat).sqrt();
        if len <= MIN_MOVE {
            return false;
        }
        let dir = scale(&flat, 1.0 / len);
        let raised = add(p, &[0.0, high, 0.0]);
        let over = add(&raised, &scale(&dir, wide));
        // 3回の探りで見る範囲を先にまとめて集める
        self.cover(p, &over);
        if self.cast(p, &UP, high).is_some() || self.cast(&raised, &dir, wide).is_some() {
            return false;
        }
        // 下に何も無ければ、角をかすめただけで、乗る段は無い
        let Some(top) = self.cast(&over, &DOWN, high) else { return false };
        let slide = |v: V3| add(&v, &scale(&top.n, (-dot(&v, &top.n)).max(0.0) * (1.0 + 1e-5)));
        let on = add(&slide([0.0, rest[1], 0.0]), &slide(flat));
        // 角に乗ったまま進む歩きは、浅い角度で段に寄った時(角がまだ体の端に近い)も上がれる
        let steep = if g.hold { STEEP * 4.0 / 3.0 } else { STEEP };
        if on[1] >= 0.0 && tilt(&top.n) > steep {
            return false;
        }
        let ahead = scale(&dir, len.min(wide));
        if g.hold {
            let fall = self.cast(&add(&raised, &ahead), &DOWN, high).map_or(high, |h| h.t);
            *moved = add(moved, &[ahead[0], high - fall, ahead[2]]);
            *rest = [rest[0] - ahead[0], 0.0, rest[2] - ahead[2]];
        } else {
            let rise = high - top.t;
            *moved = add(moved, &[ahead[0], rise, ahead[2]]);
            *rest = [rest[0] - ahead[0], rest[1] - rise, rest[2] - ahead[2]];
        }
        true
    }
}

fn stands(o: &Fat, p: &V3, reach: f64) -> bool {
    o.touch(p).is_some_and(|t| t.n[1] >= 1e-3 && t.d <= reach)
}

fn tilt(n: &V3) -> f64 {
    n[1].clamp(-1.0, 1.0).acos()
}

fn is_wall(n: &V3) -> bool {
    n[1] >= 0.0 && tilt(n) >= STEEP
}

/// 面に沿う成分を、横と縦に分ける
struct Split {
    push: V3,
    side: V3,
    rise: V3,
}

fn split(v: &V3, n: &V3) -> Split {
    let into = dot(v, n);
    let along = sub(v, &scale(n, into));
    let dir = cross(n, &UP);
    let len = dot(&dir, &dir).sqrt();
    let side = if len > 1e-5 {
        let dir = scale(&dir, 1.0 / len);
        scale(&dir, dot(&along, &dir))
    } else {
        [0.0; 3]
    };
    Split { push: if into < 0.0 { [0.0; 3] } else { scale(n, into) }, side, rise: sub(&along, &side) }
}

fn slide(n: &V3, want: &V3, rest: &V3) -> V3 {
    let flat = split(&[want[0], 0.0, want[2]], n);
    let asked = split(want, n);
    let left = split(rest, n);
    let blocked = (is_wall(n) && left.rise[1] > 0.0 && asked.rise[1] <= 0.0)
        || (tilt(n) <= STEEP && left.rise[1] < 0.0 && flat.rise[1] >= 0.0);
    let mut v = add(&left.side, &left.push);
    if !blocked {
        v = add(&v, &left.rise);
    }
    add(&v, &scale(n, NUDGE))
}

/// 判定 col の体を want だけ動かした時に、実際に動ける量と接地
pub fn walk(w: &World, near: &mut Vec<(Fat, u32)>, col: u32, want: V3, g: &Gait, f: Filter) -> (V3, bool) {
    let c = &w.cols[col as usize];
    let yaw = crate::world::yaw_of(&w.bodies, c);
    near.clear();
    let mut k = Walker {
        w,
        f,
        near,
        col: col as usize,
        yaw,
        ext: c.solid.extent(&yaw),
        gap: g.gap,
        lo: [f64::INFINITY; 3],
        hi: [f64::NEG_INFINITY; 3],
    };
    let start = c.c;
    let end = add(&start, &want);
    // 歩いている間の下向きの探りまで1回で集める
    k.cover(&start, &[end[0], end[1].min(start[1]) - g.snap.max(0.0), end[2]]);
    let was_grounded = k.grounded(&start);
    let mut moved = k.escape(&start);
    let mut rest = want;
    let mut drag = [0.0; 3];
    let mut grounded = false;
    // 角に乗ったまま進む歩き(ボット)は、押し合いで動けない時に早めに切り上げる
    for turn in 0..if g.hold { 10 } else { 20 } {
        let len = dot(&rest, &rest).sqrt();
        if len <= MIN_MOVE {
            break;
        }
        let dir = scale(&rest, 1.0 / len);
        // 滑り始めた後は、反対側の面をかすめるだけなら通す。床と天井の間がちょうどの高さの所で、
        // NUDGE に押されて両方へ交互に当たり続け、動けなくなるため
        let Some(hit) = k.sweep(&add(&start, &moved), &dir, len, turn > 0) else {
            moved = add(&moved, &rest);
            break;
        };
        let go = scale(&dir, hit.t);
        moved = add(&moved, &go);
        rest = sub(&rest, &go);
        if !k.climb(&add(&start, &moved), g, &hit, &mut rest, &mut moved) {
            rest = slide(&hit.n, &want, &rest);
        }
        grounded = k.ride(&add(&start, &moved), &mut drag, &mut rest);
    }
    if was_grounded && g.snap >= 0.0 && moved[1] < -1e-5 {
        if let Some(h) = k.cast(&add(&start, &moved), &DOWN, g.snap) {
            moved[1] -= h.t;
            grounded = true;
        }
    }
    (moved, grounded)
}
