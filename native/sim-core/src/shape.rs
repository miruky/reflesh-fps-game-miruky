//! 形どうしの計算。動く側を点に縮め、相手をそのぶん太らせた形(Fat)にして解く。

use crate::{add, dot, scale, sub, V3};

/// Y軸まわりの向き。本物の回転は戦車だけで、ほかは傾かない
#[derive(Clone, Copy)]
pub struct Yaw {
    pub c: f64,
    pub s: f64,
}

impl Yaw {
    pub const NONE: Yaw = Yaw { c: 1.0, s: 0.0 };
    #[inline]
    pub fn turned(&self) -> bool {
        self.s != 0.0 || self.c != 1.0
    }
    #[inline]
    pub fn apply(&self, v: &V3) -> V3 {
        [v[0] * self.c + v[2] * self.s, v[1], v[2] * self.c - v[0] * self.s]
    }
    #[inline]
    pub fn undo(&self, v: &V3) -> V3 {
        [v[0] * self.c - v[2] * self.s, v[1], v[2] * self.c + v[0] * self.s]
    }
    /// o から見た自分の向き
    pub fn relative(&self, o: &Yaw) -> Yaw {
        Yaw { c: self.c * o.c + self.s * o.s, s: self.s * o.c - self.c * o.s }
    }
}

/// 箱(r=0)か、縦のカプセルと球(h=[0,半分の長さ,0], r)
#[derive(Clone, Copy)]
pub struct Solid {
    pub h: V3,
    pub r: f64,
    pub round: bool,
}

impl Solid {
    /// 向き yaw に置いた時の、軸に沿った半分の大きさ
    pub fn extent(&self, yaw: &Yaw) -> V3 {
        let (c, s) = (yaw.c.abs(), yaw.s.abs());
        [self.h[0] * c + self.h[2] * s + self.r, self.h[1] + self.r, self.h[2] * c + self.h[0] * s + self.r]
    }
}

/// 向きの違う箱どうしを足した八角柱の、上から見た形(反時計回り)
#[derive(Clone, Copy)]
pub struct Octagon {
    p: [[f64; 2]; 8],
    n: [[f64; 2]; 8],
}

impl Octagon {
    fn new(a: [f64; 2], b: [f64; 2], yaw: &Yaw) -> Self {
        // 90度ごとに同じ形なので、回転を第1象限へ寄せる。x-z 平面では Y 回りの回転が逆向きになる
        let (mut c, mut s, mut b) = (yaw.c, -yaw.s, b);
        while c <= 0.0 || s < 0.0 {
            (c, s) = (s, -c);
            b = [b[1], b[0]];
        }
        let steps = [
            [2.0 * a[0], 0.0],
            [2.0 * b[0] * c, 2.0 * b[0] * s],
            [0.0, 2.0 * a[1]],
            [-2.0 * b[1] * s, 2.0 * b[1] * c],
        ];
        let mut at = [-a[0] - b[0] * c + b[1] * s, -a[1] - b[0] * s - b[1] * c];
        let mut o = Octagon { p: [[0.0; 2]; 8], n: [[0.0; 2]; 8] };
        for i in 0..8 {
            let e = steps[i % 4].map(|v| if i < 4 { v } else { -v });
            let len = (e[0] * e[0] + e[1] * e[1]).sqrt().max(1e-12);
            o.p[i] = at;
            o.n[i] = [e[1] / len, -e[0] / len];
            at = [at[0] + e[0], at[1] + e[1]];
        }
        o
    }

    /// 符号つきの距離と、外向きの向き
    fn dist(&self, x: f64, z: f64) -> (f64, [f64; 2]) {
        let mut inner = (f64::NEG_INFINITY, [1.0, 0.0]);
        let mut outer = (f64::INFINITY, [1.0, 0.0]);
        for i in 0..8 {
            let (p, q, n) = (self.p[i], self.p[(i + 1) % 8], self.n[i]);
            let side = (x - p[0]) * n[0] + (z - p[1]) * n[1];
            if side > inner.0 {
                inner = (side, n);
            }
            if side > 0.0 {
                let e = [q[0] - p[0], q[1] - p[1]];
                let t = (((x - p[0]) * e[0] + (z - p[1]) * e[1]) / (e[0] * e[0] + e[1] * e[1]).max(1e-24)).clamp(0.0, 1.0);
                let v = [x - p[0] - e[0] * t, z - p[1] - e[1] * t];
                let d2 = v[0] * v[0] + v[1] * v[1];
                if d2 < outer.0 {
                    outer = (d2, v);
                }
            }
        }
        if inner.0 <= 0.0 {
            return inner;
        }
        let d = outer.0.sqrt();
        (d, [outer.1[0] / d, outer.1[1] / d])
    }
}

/// 歩きで、壁や床と空けるすき間をここまで削ってよい(walk.rs の NUDGE より大きく)
const SKIM: f64 = 1e-3;

/// 動く側の形ぶん太らせた相手。中心 c、向き yaw
pub struct Fat {
    pub c: V3,
    pub h: V3,
    pub r: f64,
    pub yaw: Yaw,
    /// どちらかが丸い。触れ方は最も近い点の向きで決まる(箱どうしは面で決まる)
    pub round: bool,
    /// 戦車と箱の組だけが使う。大きいので、ほかの組に運ばせない
    pub oct: Option<Box<Octagon>>,
    pub lo: V3,
    pub hi: V3,
}

/// 相手に触れている面の向きと、面からの距離
pub struct Touch {
    pub n: V3,
    pub d: f64,
}

impl Fat {
    pub fn new(me: &Solid, my_yaw: &Yaw, c: &V3, other: &Solid, yaw: &Yaw) -> Self {
        let (a, b) = (me.extent(my_yaw), other.extent(yaw));
        let e: V3 = core::array::from_fn(|i| a[i] + b[i]);
        let mut f = Fat {
            c: *c,
            h: add(&me.h, &other.h),
            r: me.r + other.r,
            yaw: *yaw,
            round: me.round || other.round,
            oct: None,
            lo: sub(c, &e),
            hi: add(c, &e),
        };
        if !me.round && other.round {
            f.yaw = *my_yaw;
        } else if !me.round {
            let rel = my_yaw.relative(yaw);
            if rel.turned() {
                f.oct = Some(Box::new(Octagon::new([other.h[0], other.h[2]], [me.h[0], me.h[2]], &rel)));
            }
        }
        f
    }

    #[inline]
    fn local(&self, p: &V3) -> V3 {
        let v = sub(p, &self.c);
        if self.yaw.turned() { self.yaw.undo(&v) } else { v }
    }

    #[inline]
    fn world(&self, n: V3) -> V3 {
        if self.yaw.turned() { self.yaw.apply(&n) } else { n }
    }

    /// 表面までの符号つきの距離(めり込みは負)と、外向きの向き
    #[inline]
    pub fn dist(&self, p: &V3) -> (f64, V3) {
        let l = self.local(p);
        let qy = l[1].abs() - self.h[1];
        let sy = 1f64.copysign(l[1]);
        if let Some(oct) = &self.oct {
            let (d, n) = oct.dist(l[0], l[2]);
            return if d <= 0.0 && qy <= 0.0 {
                if qy > d { (qy, [0.0, sy, 0.0]) } else { (d, self.world([n[0], 0.0, n[1]])) }
            } else {
                let (a, b) = (d.max(0.0), qy.max(0.0));
                let len = (a * a + b * b).sqrt();
                (len, self.world([n[0] * a / len, sy * b / len, n[1] * a / len]))
            };
        }
        let (qx, qz) = (l[0].abs() - self.h[0], l[2].abs() - self.h[2]);
        if qx <= 0.0 && qy <= 0.0 && qz <= 0.0 {
            let (d, n) = if qx >= qy && qx >= qz {
                (qx, [1f64.copysign(l[0]), 0.0, 0.0])
            } else if qy >= qz {
                (qy, [0.0, sy, 0.0])
            } else {
                (qz, [0.0, 0.0, 1f64.copysign(l[2])])
            };
            return (d - self.r, self.world(n));
        }
        let v = [qx.max(0.0).copysign(l[0]), qy.max(0.0) * sy, qz.max(0.0).copysign(l[2])];
        let len = dot(&v, &v).sqrt();
        // 逆数を掛けると、真上の面でも向きが 1 から少しずれ、床が坂に見えて滑りが止まる
        (len - self.r, self.world(v.map(|x| x / len)))
    }

    /// 触れ合っている面。箱どうしは、面が向き合っていなければ触れていない扱い
    pub fn touch(&self, p: &V3) -> Option<Touch> {
        if self.round {
            let (d, n) = self.dist(p);
            return Some(Touch { n, d });
        }
        let l = self.local(p);
        let qy = l[1].abs() - self.h[1];
        let up = [0.0, 1f64.copysign(l[1]), 0.0];
        if let Some(oct) = &self.oct {
            let (d, n) = oct.dist(l[0], l[2]);
            return if qy > d {
                (d <= 0.0).then_some(Touch { n: up, d: qy })
            } else {
                (qy <= 0.0).then(|| Touch { n: self.world([n[0], 0.0, n[1]]), d })
            };
        }
        let (qx, qz) = (l[0].abs() - self.h[0], l[2].abs() - self.h[2]);
        let (d, n, faced) = if qy > qx && qy >= qz {
            (qy, up, qx <= 0.0 && qz <= 0.0)
        } else if qx >= qz {
            (qx, [1f64.copysign(l[0]), 0.0, 0.0], qy <= 0.0 && qz <= 0.0)
        } else {
            (qz, [0.0, 0.0, 1f64.copysign(l[2])], qx <= 0.0 && qy <= 0.0)
        };
        faced.then(|| Touch { n: self.world(n), d: d - self.r })
    }

    /// 点 p を dir(長さ1)へ動かし、表面から gap の所で止める。行き過ぎない向きにだけ近づくので、
    /// 薄い壁でも飛び越えない。はじめから gap より近い時は、さらに近づく向きの時だけ0で当たる。
    /// skim なら、すき間を SKIM より深く削らない所には当たらない
    #[inline]
    pub fn cast(&self, p: &V3, dir: &V3, max: f64, gap: f64, skim: bool) -> Option<(f64, V3)> {
        let (d, n) = self.dist(p);
        let hit = self.reach(p, dir, max, gap, (0.0, d, n))?;
        if skim {
            self.reach(p, dir, max, gap - SKIM, hit)?;
        }
        Some((hit.0, hit.2))
    }

    /// (進んだ距離, 表面までの距離, 面の向き) から始めて、表面から gap になる所
    #[inline]
    fn reach(&self, p: &V3, dir: &V3, max: f64, gap: f64, from: (f64, f64, V3)) -> Option<(f64, f64, V3)> {
        let (mut t, mut d, mut n) = from;
        if d <= gap {
            return (dot(&n, dir) < 0.0).then_some((t, d, n));
        }
        for _ in 0..32 {
            let slope = dot(&n, dir);
            if slope >= -1e-12 {
                return None;
            }
            t -= (d - gap) / slope;
            if t > max {
                return None;
            }
            (d, n) = self.dist(&add(p, &scale(dir, t)));
            if d - gap <= 1e-7 {
                break;
            }
        }
        Some((t, d, n))
    }
}

/// レイと形。中に始点がある時は距離0。返すのは距離と面の向き
pub fn ray(s: &Solid, yaw: &Yaw, c: &V3, o: &V3, d: &V3, max: f64) -> Option<(f64, V3)> {
    let o = sub(o, c);
    if s.round {
        return ray_round(s, &o, d, max);
    }
    if !yaw.turned() {
        return ray_box(&s.h, &o, d, max);
    }
    ray_box(&s.h, &yaw.undo(&o), &yaw.undo(d), max).map(|(t, n)| (t, yaw.apply(&n)))
}

#[inline]
fn ray_box(h: &V3, o: &V3, d: &V3, max: f64) -> Option<(f64, V3)> {
    let (mut t0, mut t1, mut axis) = (0f64, max, 3usize);
    for a in 0..3 {
        if d[a] == 0.0 {
            if o[a].abs() > h[a] {
                return None;
            }
            continue;
        }
        let inv = 1.0 / d[a];
        let side = h[a].copysign(d[a]);
        let (n, f) = ((-side - o[a]) * inv, (side - o[a]) * inv);
        if n > t0 || (n == 0.0 && axis == 3) {
            t0 = n;
            axis = a;
        }
        t1 = t1.min(f);
        if t0 > t1 {
            return None;
        }
    }
    let mut n = [0.0; 3];
    if axis < 3 {
        n[axis] = -1f64.copysign(d[axis]);
    }
    Some((t0, n))
}

fn ray_round(s: &Solid, o: &V3, d: &V3, max: f64) -> Option<(f64, V3)> {
    let (hy, r) = (s.h[1], s.r);
    let inside = [o[0], o[1] - o[1].clamp(-hy, hy), o[2]];
    if dot(&inside, &inside) <= r * r {
        return Some((0.0, scale(d, -1.0 / dot(d, d).sqrt().max(1e-24))));
    }
    let a = d[0] * d[0] + d[2] * d[2];
    let b = o[0] * d[0] + o[2] * d[2];
    let c = o[0] * o[0] + o[2] * o[2] - r * r;
    if a > 1e-18 {
        let disc = b * b - a * c;
        if disc < 0.0 {
            return None;
        }
        let t = (-b - disc.sqrt()) / a;
        let y = o[1] + d[1] * t;
        if t >= 0.0 && y.abs() <= hy {
            return (t <= max).then(|| (t, [(o[0] + d[0] * t) / r, 0.0, (o[2] + d[2] * t) / r]));
        }
    } else if c > 0.0 {
        return None;
    }
    let mut best: Option<(f64, V3)> = None;
    let a = dot(d, d);
    for cy in [-hy, hy] {
        let m = [o[0], o[1] - cy, o[2]];
        let (b, c) = (dot(&m, d), dot(&m, &m) - r * r);
        let disc = b * b - a * c;
        if disc < 0.0 {
            continue;
        }
        let t = (-b - disc.sqrt()) / a;
        if t >= 0.0 && t <= max && best.is_none_or(|(u, _)| t < u) {
            best = Some((t, scale(&add(&m, &scale(d, t)), 1.0 / r)));
        }
    }
    best
}
