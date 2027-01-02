//! 試合の当たり判定だけを受け持つ小さな計算。JS とは数だけをやり取りする。
//! 引数で足りない結果と、まとめて渡す値は IO(共有の数の配列)に置く。

mod bvh;
mod crowd;
mod f4;
pub mod shape;
pub mod walk;
pub mod world;

use shape::{Solid, Yaw};
use walk::Gait;
use world::{Filter, World, NONE};

pub type V3 = [f64; 3];

#[inline(always)]
pub fn add(a: &V3, b: &V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
#[inline(always)]
pub fn sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
#[inline(always)]
pub fn scale(a: &V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
#[inline(always)]
pub fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
#[inline(always)]
pub fn cross(a: &V3, b: &V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub const IO_LEN: usize = 4096;
static mut IO: [f64; IO_LEN] = [0.0; IO_LEN];

// wasm は1本の流れでしか動かず、各関数は IO を借りたまま JS へ戻らない
#[allow(static_mut_refs)]
fn io() -> &'static mut [f64; IO_LEN] {
    unsafe { &mut IO }
}

fn put(at: usize, v: &V3) {
    io()[at..at + 3].copy_from_slice(v);
}

/// JS が持つ番地は world_new が返した物だけで、world_free の後は使わない
fn at<'a>(w: *mut World) -> &'a mut World {
    unsafe { &mut *w }
}

/// 呼び出し側の述語が断った物の番号。JS が書き、問い合わせは先頭の n 個を通さない
pub const SKIP_LEN: usize = 1024;
static mut SKIP: [u32; SKIP_LEN] = [0; SKIP_LEN];

#[allow(static_mut_refs)]
fn skip(n: u32) -> &'static [u32] {
    unsafe { &SKIP[..(n as usize).min(SKIP_LEN)] }
}

#[no_mangle]
pub extern "C" fn io_ptr() -> *const f64 {
    io().as_ptr()
}

#[no_mangle]
pub extern "C" fn skip_ptr() -> *const u32 {
    (&raw const SKIP).cast()
}

#[no_mangle]
pub extern "C" fn world_new() -> *mut World {
    Box::into_raw(Box::default())
}

#[no_mangle]
pub extern "C" fn world_free(w: *mut World) {
    drop(unsafe { Box::from_raw(w) });
}

#[no_mangle]
pub extern "C" fn body_new(w: *mut World, moves: u32, x: f64, y: f64, z: f64, c: f64, s: f64) -> u32 {
    at(w).add_body(moves != 0, [x, y, z], Yaw { c, s })
}

#[no_mangle]
pub extern "C" fn body_set(w: *mut World, body: u32, x: f64, y: f64, z: f64, c: f64, s: f64) {
    at(w).set_body(body, [x, y, z], Yaw { c, s });
}

#[no_mangle]
pub extern "C" fn body_remove(w: *mut World, body: u32) {
    at(w).remove_body(body);
}

/// round=1 は縦のカプセル(hy=半分の長さ、0なら球)
#[no_mangle]
pub extern "C" fn col_new(
    w: *mut World, body: u32, round: u32, hx: f64, hy: f64, hz: f64, r: f64, ox: f64, oy: f64, oz: f64, groups: u32,
) -> u32 {
    at(w).add_col(body, Solid { h: [hx, hy, hz], r, round: round != 0 }, [ox, oy, oz], groups)
}

#[no_mangle]
pub extern "C" fn col_remove(w: *mut World, col: u32) {
    at(w).remove_col(col);
}

#[no_mangle]
pub extern "C" fn col_reshape(w: *mut World, col: u32, hy: f64, ox: f64, oy: f64, oz: f64) {
    at(w).reshape(col, hy, [ox, oy, oz]);
}

#[no_mangle]
pub extern "C" fn col_enable(w: *mut World, col: u32, on: u32) {
    let c = &mut at(w).cols[col as usize];
    c.on = c.live && on != 0;
}

#[no_mangle]
pub extern "C" fn col_groups(w: *mut World, col: u32, groups: u32) {
    at(w).cols[col as usize].groups = groups;
}

/// 前の step で動いた量を消す。step_bodies の前に1回だけ呼ぶ
#[no_mangle]
pub extern "C" fn step_begin(w: *mut World) {
    at(w).still();
}

/// IO に並べた n 体(番号, x, y, z, cos, sin)を新しい位置へ移す
#[no_mangle]
pub extern "C" fn step_bodies(w: *mut World, n: u32) {
    for v in io().chunks_exact(6).take(n as usize) {
        at(w).step_body(v[0] as u32, [v[1], v[2], v[3]], Yaw { c: v[4], s: v[5] });
    }
}

/// 互いに押し分け合う群れへ、判定 col の体を入れる。anchored は押すだけで押されない
#[no_mangle]
pub extern "C" fn crowd_join(w: *mut World, col: u32, anchored: u32) {
    at(w).crowd.join(col, anchored != 0);
}

/// 群れの重なりを解く。IO に、動かした体(番号, x, y, z)を並べて数を返す
#[no_mangle]
pub extern "C" fn crowd_settle(w: *mut World) -> u32 {
    let w = at(w);
    let (mut crowd, mut near) = (core::mem::take(&mut w.crowd), core::mem::take(&mut w.near));
    let mut out = io().chunks_exact_mut(4);
    let mut n = 0;
    crowd.settle(w, &mut near, |body, p| {
        if let Some(v) = out.next() {
            v.copy_from_slice(&[f64::from(body), p[0], p[1], p[2]]);
            n += 1;
        }
    });
    (w.crowd, w.near) = (crowd, near);
    n
}

/// 当たった番号(無ければ NONE)。IO[0] に距離、IO[1..4] に面の向き
#[no_mangle]
pub extern "C" fn ray(
    w: *mut World, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, max: f64,
    flags: u32, groups: u32, not_col: u32, not_body: u32, skips: u32,
) -> u32 {
    let w = at(w);
    w.refresh();
    let f = Filter { flags, groups, not_col, not_body, skip: skip(skips) };
    match w.ray(&[ox, oy, oz], &[dx, dy, dz], max, &f, false) {
        Some((id, t, n)) => {
            io()[0] = t;
            put(1, &n);
            id
        }
        None => NONE,
    }
}

/// 遮る物が1つでもあるか
#[no_mangle]
pub extern "C" fn ray_any(
    w: *mut World, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, max: f64,
    flags: u32, groups: u32, not_col: u32, not_body: u32,
) -> u32 {
    let w = at(w);
    w.refresh();
    let f = Filter { flags, groups, not_col, not_body, skip: &[] };
    u32::from(w.ray(&[ox, oy, oz], &[dx, dy, dz], max, &f, true).is_some())
}

/// walk_by の flags に混ぜる印(Gait::hold)
const HOLD_STEPS: u32 = 1 << 17;

/// IO[0..3] に動ける量。返り値は接地
#[no_mangle]
pub extern "C" fn walk_by(
    w: *mut World, col: u32, x: f64, y: f64, z: f64, gap: f64, step_h: f64, step_w: f64, snap: f64,
    flags: u32, groups: u32,
) -> u32 {
    let w = at(w);
    w.refresh();
    let mut near = core::mem::take(&mut w.near);
    let body = w.cols[col as usize].body;
    let f = Filter { flags, groups, not_col: col, not_body: body, skip: &[] };
    let g = Gait { gap, step_h, step_w, snap, hold: flags & HOLD_STEPS != 0 };
    let (m, on) = walk::walk(w, &mut near, col, [x, y, z], &g, f);
    w.near = near;
    put(0, &m);
    u32::from(on)
}

/// 形を置いて重なる物の番号(無ければ NONE)
#[no_mangle]
pub extern "C" fn overlap(
    w: *mut World, round: u32, hx: f64, hy: f64, hz: f64, r: f64, x: f64, y: f64, z: f64,
    flags: u32, groups: u32, not_col: u32, not_body: u32, skips: u32,
) -> u32 {
    let w = at(w);
    w.refresh();
    let f = Filter { flags, groups, not_col, not_body, skip: skip(skips) };
    w.overlap(&Solid { h: [hx, hy, hz], r, round: round != 0 }, &[x, y, z], &f).unwrap_or(NONE)
}

/// 一番近い面の点を IO[0..3] に置き、その番号を返す
#[no_mangle]
pub extern "C" fn nearest(
    w: *mut World, x: f64, y: f64, z: f64, flags: u32, groups: u32, not_col: u32, not_body: u32, skips: u32,
) -> u32 {
    let w = at(w);
    w.refresh();
    let f = Filter { flags, groups, not_col, not_body, skip: skip(skips) };
    match w.nearest(&[x, y, z], &f) {
        Some((id, q)) => {
            put(0, &q);
            id
        }
        None => NONE,
    }
}
