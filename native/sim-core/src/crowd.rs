//! 群れの重なりを解く。歩き終えた位置どうしを押し分け、押された分は壁と床を確かめてから動かす。
//! 1体ずつの歩きで仲間を障害物にすると、細い通路で肩がつかえて詰まるので、ここで柔らかく分ける。

use crate::shape::Fat;
use crate::walk::{walk, Gait};
use crate::world::{Filter, World, NONE, USE_GROUPS};
use crate::{add, V3};

const ROUNDS: usize = 12;
/// 1回の step で押される上限(m)。湧いた時に重なっていても弾け飛ばない
const MOST: f64 = 0.12;
/// 仲間どうしは、この高さぶん重なるまで押さない(段差の上と下で押し合わない)
const STACKED: f64 = 0.25;
/// 押されない体(プレイヤー)の頭に乗った体は、この高さまで横へ落とす
const ON_HEAD: f64 = 0.3;
/// これだけ沈めて地形に触れるなら、そこに立っているとみなす(歩く時のすき間 0.05 より大きく)
const STOOD: f64 = 0.1;

#[derive(Default)]
pub struct Crowd {
    /// 判定の番号と、押されない印(プレイヤー)。x の順に並べたまま次の step へ渡し、並べ替えを軽くする
    members: Vec<(u32, bool)>,
    spots: Vec<Spot>,
    pairs: Vec<(u32, u32, f64)>,
}

struct Spot {
    col: u32,
    at: V3,
    x: f64,
    z: f64,
    r: f64,
    tall: f64,
    anchored: bool,
    /// 押された時の動きやすさ。大きい体は小さい体に押されにくい
    give: f64,
}

/// プレイヤーと体の、横に空ける間。頭に乗っているなら丸ごと、上下にずれて立っているなら丸みの分だけ狭い
fn beside(w: &World, player: &Spot, s: &Spot, rise: f64, want: f64) -> f64 {
    if s.at[1] > player.at[1] && rise > -want && rise < ON_HEAD {
        let own = w.cols[s.col as usize].groups >> 16;
        let f = Filter {
            flags: USE_GROUPS,
            groups: (1 << 16) | (0xffff & !own),
            not_col: s.col,
            not_body: w.cols[player.col as usize].body,
            skip: &[],
        };
        let sunk = [s.at[0], s.at[1] - STOOD, s.at[2]];
        if w.overlap(&w.cols[s.col as usize].solid, &sunk, &f).is_none() {
            return want;
        }
    }
    let over = (rise + want).max(0.0);
    (want * want - over * over).max(0.0).sqrt()
}

impl Crowd {
    pub fn join(&mut self, col: u32, anchored: bool) {
        self.members.push((col, anchored));
    }

    fn gather(&mut self, w: &World) {
        self.members.retain(|&(id, _)| w.cols[id as usize].live);
        // 前の step の並びからほとんど変わらないので、挿入で足りる
        let x = |m: &(u32, bool)| w.cols[m.0 as usize].c[0];
        for i in 1..self.members.len() {
            let mut k = i;
            while k > 0 && x(&self.members[k - 1]) > x(&self.members[k]) {
                self.members.swap(k - 1, k);
                k -= 1;
            }
        }
        self.spots.clear();
        let mut widest = 0f64;
        for &(col, anchored) in &self.members {
            let c = &w.cols[col as usize];
            if !c.on {
                continue;
            }
            let r = c.solid.r;
            widest = widest.max(r);
            self.spots.push(Spot { col, at: c.c, x: c.c[0], z: c.c[2], r, tall: c.solid.h[1] + r, anchored, give: if anchored { 0.0 } else { 1.0 / (r * r * r) } });
        }
        self.pairs.clear();
        for i in 0..self.spots.len() {
            let a = &self.spots[i];
            for (j, b) in self.spots.iter().enumerate().skip(i + 1) {
                // 押し分けるうちに近づく組も拾えるよう、少し広く見る
                if b.x - a.x > a.r + widest + MOST {
                    break;
                }
                let want = a.r + b.r;
                let (dx, dz) = (b.x - a.x, b.z - a.z);
                let near = want + MOST;
                if dx * dx + dz * dz >= near * near {
                    continue;
                }
                let rise = (b.at[1] - a.at[1]).abs() - (a.tall + b.tall);
                let want = match (a.anchored, b.anchored) {
                    (false, false) if rise < -STACKED => want,
                    (true, false) => beside(w, a, b, rise, want),
                    (false, true) => beside(w, b, a, rise, want),
                    _ => 0.0,
                };
                if want > 0.0 {
                    self.pairs.push((i as u32, j as u32, want));
                }
            }
        }
    }

    fn spread(&mut self) {
        let spots = &mut self.spots;
        let mut part = |&(i, j, want): &(u32, u32, f64)| {
            let (i, j) = (i as usize, j as usize);
            let (mut dx, mut dz) = (spots[j].x - spots[i].x, spots[j].z - spots[i].z);
            let d2 = dx * dx + dz * dz;
            let (gi, gj) = (spots[i].give, spots[j].give);
            if d2 >= want * want || gi + gj == 0.0 {
                return;
            }
            let mut d = d2.sqrt();
            let gap = want - d;
            if d < 1e-4 {
                // 同じ場所に重なった組。番号で向きを散らす
                let a = f64::from(spots[j].col) * 2.399963;
                (dx, dz, d) = (a.cos(), a.sin(), 1.0);
            }
            let k = gap / (d * (gi + gj));
            spots[i].x -= dx * k * gi;
            spots[i].z -= dz * k * gi;
            spots[j].x += dx * k * gj;
            spots[j].z += dz * k * gj;
        };
        // 並びの向きを交互に変え、押した分が群れの端まで早く伝わるようにする
        for round in 0..ROUNDS {
            if round % 2 == 0 {
                self.pairs.iter().for_each(&mut part);
            } else {
                self.pairs.iter().rev().for_each(&mut part);
            }
        }
    }

    /// 動かした体の番号と新しい位置を put へ渡す
    pub fn settle(&mut self, w: &mut World, near: &mut Vec<(Fat, u32)>, mut put: impl FnMut(u32, &V3)) {
        self.gather(w);
        if self.pairs.is_empty() {
            return;
        }
        self.spread();
        w.refresh();
        let gait = Gait { gap: 0.05, step_h: -1.0, step_w: 0.0, snap: -1.0, hold: true };
        for s in &self.spots {
            let (dx, dz) = (s.x - s.at[0], s.z - s.at[2]);
            let d = (dx * dx + dz * dz).sqrt();
            if d < 5e-4 {
                continue;
            }
            let k = MOST.min(d) / d;
            let c = &w.cols[s.col as usize];
            let (body, own) = (c.body, c.groups >> 16);
            let f = Filter {
                flags: USE_GROUPS,
                groups: (1 << 16) | (0xffff & !own),
                not_col: s.col,
                not_body: body,
                skip: &[],
            };
            let (m, _) = walk(w, near, s.col, [dx * k, 0.0, dz * k], &gait, f);
            debug_assert!(body != NONE);
            put(body, &w.nudge(body, &m));
        }
    }
}

impl World {
    /// step の中で、体をさらに少しずらす。木は次の問い合わせで組み直す
    fn nudge(&mut self, body: u32, by: &V3) -> V3 {
        let b = &mut self.bodies[body as usize];
        b.at = add(&b.at, by);
        b.went = add(&b.went, by);
        let at = b.at;
        self.place(body);
        at
    }
}
