//! 当たり判定の置き場と、問い合わせ。番号は使い回さない(消した物の番号が別の物を指さない)。

use crate::bvh::{Bvh, Item};
use crate::crowd::Crowd;
use crate::shape::{ray, Fat, Solid, Yaw};
use crate::{add, sub, V3};

pub const NONE: u32 = u32::MAX;

pub const SKIP_FIXED: u32 = 1;
pub const SKIP_MOVING: u32 = 2;
/// groups を見るという印
pub const USE_GROUPS: u32 = 1 << 16;

pub struct Body {
    pub at: V3,
    pub yaw: Yaw,
    /// 直前の step で動いた量。触れている相手を押す・引きずる計算に使う
    pub went: V3,
    pub turned: f64,
    pub moves: bool,
    pub cols: Vec<u32>,
}

pub struct Col {
    pub solid: Solid,
    /// 体から見た位置。体が無ければ世界の位置
    pub off: V3,
    /// 世界での中心
    pub c: V3,
    pub body: u32,
    pub groups: u32,
    pub on: bool,
    pub live: bool,
    pub moves: bool,
}

#[derive(Clone, Copy)]
pub struct Filter<'a> {
    pub flags: u32,
    pub groups: u32,
    pub not_col: u32,
    pub not_body: u32,
    /// 呼び出し側の述語が断った物
    pub skip: &'a [u32],
}

impl Filter<'_> {
    #[inline]
    fn pass(&self, id: u32, c: &Col) -> bool {
        c.on && id != self.not_col
            && (self.not_body == NONE || c.body != self.not_body)
            && (self.flags & USE_GROUPS == 0
                || ((self.groups >> 16) & c.groups & 0xffff != 0 && (c.groups >> 16) & self.groups & 0xffff != 0))
            && !self.skip.contains(&id)
    }
}

#[derive(Default)]
pub struct World {
    pub bodies: Vec<Body>,
    pub cols: Vec<Col>,
    /// 動く体の番号
    movers: Vec<u32>,
    fixed: Bvh,
    moving: Bvh,
    fixed_stale: bool,
    moving_stale: bool,
    items: Vec<Item>,
    /// 歩きが使い回す候補の入れ物
    pub near: Vec<(Fat, u32)>,
    pub crowd: Crowd,
}

impl World {
    pub fn add_body(&mut self, moves: bool, at: V3, yaw: Yaw) -> u32 {
        let id = self.bodies.len() as u32;
        self.bodies.push(Body { at, yaw, went: [0.0; 3], turned: 0.0, moves, cols: Vec::new() });
        if moves {
            self.movers.push(id);
        }
        id
    }

    pub fn add_col(&mut self, body: u32, solid: Solid, off: V3, groups: u32) -> u32 {
        let id = self.cols.len() as u32;
        let moves = body != NONE && self.bodies[body as usize].moves;
        self.cols.push(Col { solid, off, c: off, body, groups, on: true, live: true, moves });
        if body != NONE {
            self.bodies[body as usize].cols.push(id);
            self.place(body);
        }
        self.stale(moves);
        id
    }

    fn stale(&mut self, moves: bool) {
        if moves {
            self.moving_stale = true;
        } else {
            self.fixed_stale = true;
        }
    }

    /// 体の位置を、付いている判定へ移す
    pub fn place(&mut self, body: u32) {
        let b = &self.bodies[body as usize];
        for &id in &b.cols {
            let c = &mut self.cols[id as usize];
            c.c = add(&b.at, &b.yaw.apply(&c.off));
        }
        self.stale(b.moves);
    }

    /// 体に付いた判定の、縦の長さ(丸みを除く半分)と体から見た位置を変える。しゃがみや這いに使う
    pub fn reshape(&mut self, id: u32, hy: f64, off: V3) {
        let c = &mut self.cols[id as usize];
        c.solid.h[1] = hy;
        c.off = off;
        let body = c.body;
        if c.live && body != NONE {
            self.place(body);
        }
    }

    pub fn set_body(&mut self, body: u32, at: V3, yaw: Yaw) {
        let b = &mut self.bodies[body as usize];
        b.at = at;
        b.yaw = yaw;
        b.went = [0.0; 3];
        b.turned = 0.0;
        self.place(body);
    }

    pub fn still(&mut self) {
        for &id in &self.movers {
            let b = &mut self.bodies[id as usize];
            b.went = [0.0; 3];
            b.turned = 0.0;
        }
    }

    pub fn step_body(&mut self, body: u32, at: V3, yaw: Yaw) {
        let b = &mut self.bodies[body as usize];
        b.went = sub(&at, &b.at);
        let r = yaw.relative(&b.yaw);
        b.turned = r.s.atan2(r.c);
        b.at = at;
        b.yaw = yaw;
        self.place(body);
    }

    pub fn remove_col(&mut self, id: u32) {
        let c = &mut self.cols[id as usize];
        c.live = false;
        c.on = false;
        let (moves, body) = (c.moves, c.body);
        if body != NONE {
            self.bodies[body as usize].cols.retain(|&k| k != id);
        }
        // 動かない物の木は作り直さず、葉を通らせないだけにする(壊れるたびに全部組み直さない)
        if moves {
            self.moving_stale = true;
        }
    }

    pub fn remove_body(&mut self, body: u32) {
        for id in core::mem::take(&mut self.bodies[body as usize].cols) {
            self.remove_col(id);
        }
        self.movers.retain(|&id| id != body);
    }

    /// 前の問い合わせから動いた木だけを組み直す
    #[inline]
    pub fn refresh(&mut self) {
        if self.fixed_stale {
            self.fixed_stale = false;
            self.rebuild(false);
        }
        if self.moving_stale {
            self.moving_stale = false;
            self.rebuild(true);
        }
    }

    fn rebuild(&mut self, moves: bool) {
        let (items, bodies, cols) = (&mut self.items, &self.bodies, &self.cols);
        items.clear();
        // 切ってある物も入れておく。戻した時に組み直さずに済む
        let mut push = |id: u32| {
            let c = &cols[id as usize];
            let e = c.solid.extent(&yaw_of(bodies, c));
            items.push(Item::new(&sub(&c.c, &e), &add(&c.c, &e), id));
        };
        if moves {
            self.movers.iter().flat_map(|&b| &bodies[b as usize].cols).for_each(|&id| push(id));
            self.moving.build(items, false);
        } else {
            (0..cols.len()).filter(|&i| cols[i].live && !cols[i].moves).for_each(|i| push(i as u32));
            self.fixed.build(items, true);
        }
    }

    /// 一番近い物。any なら、どれか1つ当たった所で終える
    pub fn ray(&self, o: &V3, d: &V3, max: f64, f: &Filter, any: bool) -> Option<(u32, f64, V3)> {
        let mut best: Option<(u32, f64, V3)> = None;
        let mut cap = max;
        let mut leaf = |id: u32, lim: f64| {
            let c = &self.cols[id as usize];
            if !f.pass(id, c) {
                return lim;
            }
            let yaw = yaw_of(&self.bodies, c);
            if let Some((t, n)) = ray(&c.solid, &yaw, &c.c, o, d, lim) {
                if best.is_none() || t < lim {
                    best = Some((id, t, n));
                    return if any { -1.0 } else { t };
                }
            }
            lim
        };
        if f.flags & SKIP_FIXED == 0 {
            self.fixed.ray(o, d, cap, |id, lim| { cap = leaf(id, lim); cap });
        }
        if f.flags & SKIP_MOVING == 0 && cap >= 0.0 {
            self.moving.ray(o, d, cap, leaf);
        }
        best
    }

    /// 箱に触れうる判定をすべて訪ねる
    pub fn around(&self, lo: &V3, hi: &V3, f: &Filter, mut each: impl FnMut(u32, &Col, &Yaw)) {
        let mut leaf = |id: u32| {
            let c = &self.cols[id as usize];
            if f.pass(id, c) {
                each(id, c, &yaw_of(&self.bodies, c));
            }
        };
        if f.flags & SKIP_FIXED == 0 {
            self.fixed.overlap(lo, hi, &mut leaf);
        }
        if f.flags & SKIP_MOVING == 0 {
            self.moving.overlap(lo, hi, &mut leaf);
        }
    }

    /// 形を c に置いた時に重なる物を1つ
    pub fn overlap(&self, solid: &Solid, c: &V3, f: &Filter) -> Option<u32> {
        let e = solid.extent(&Yaw::NONE);
        let mut found = None;
        self.around(&sub(c, &e), &add(c, &e), f, |id, col, yaw| {
            if found.is_none() && Fat::new(solid, &Yaw::NONE, &col.c, &col.solid, yaw).dist(c).0 <= 0.0 {
                found = Some(id);
            }
        });
        found
    }

    /// 点から一番近い面の点。中にある時は点そのもの
    pub fn nearest(&self, p: &V3, f: &Filter) -> Option<(u32, V3)> {
        const POINT: Solid = Solid { h: [0.0; 3], r: 0.0, round: true };
        let mut best: Option<(f64, u32, V3)> = None;
        let mut reach = 1.0;
        while best.is_none() && reach < 4096.0 {
            let e = [reach; 3];
            self.around(&sub(p, &e), &add(p, &e), f, |id, col, yaw| {
                let (d, n) = Fat::new(&POINT, &Yaw::NONE, &col.c, &col.solid, yaw).dist(p);
                let d = d.max(0.0);
                if d <= reach && best.is_none_or(|(b, ..)| d < b) {
                    best = Some((d, id, sub(p, &[n[0] * d, n[1] * d, n[2] * d])));
                }
            });
            reach *= 4.0;
        }
        best.map(|(_, id, q)| (id, q))
    }
}

#[inline]
pub fn yaw_of(bodies: &[Body], c: &Col) -> Yaw {
    if c.moves { bodies[c.body as usize].yaw } else { Yaw::NONE }
}
