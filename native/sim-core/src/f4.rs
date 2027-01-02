//! 4本まとめて比べる小さな数の束。wasm は simd128、手元の試験では普通の配列で同じ計算をする。

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
mod imp {
    use core::arch::wasm32::*;

    #[derive(Clone, Copy)]
    pub struct F4(v128);

    impl F4 {
        #[inline(always)]
        pub fn splat(v: f32) -> Self {
            F4(f32x4_splat(v))
        }
        #[inline(always)]
        pub fn load(v: &[f32; 4]) -> Self {
            // SAFETY: 配列は16バイトぶん読める。wasm の読み込みは揃っていなくてよい
            F4(unsafe { v128_load(v.as_ptr() as *const v128) })
        }
        #[inline(always)]
        pub fn store(self, out: &mut [f32; 4]) {
            // SAFETY: load と同じ
            unsafe { v128_store(out.as_mut_ptr() as *mut v128, self.0) }
        }
        #[inline(always)]
        pub fn sub(self, o: Self) -> Self {
            F4(f32x4_sub(self.0, o.0))
        }
        #[inline(always)]
        pub fn mul(self, o: Self) -> Self {
            F4(f32x4_mul(self.0, o.0))
        }
        #[inline(always)]
        pub fn min(self, o: Self) -> Self {
            F4(f32x4_pmin(self.0, o.0))
        }
        #[inline(always)]
        pub fn max(self, o: Self) -> Self {
            F4(f32x4_pmax(self.0, o.0))
        }
        /// 各本が o 以下かを下位4ビットで返す
        #[inline(always)]
        pub fn le(self, o: Self) -> u32 {
            i32x4_bitmask(f32x4_le(self.0, o.0)) as u32
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
mod imp {
    #[derive(Clone, Copy)]
    pub struct F4([f32; 4]);

    impl F4 {
        pub fn splat(v: f32) -> Self {
            F4([v; 4])
        }
        pub fn load(v: &[f32; 4]) -> Self {
            F4(*v)
        }
        pub fn store(self, out: &mut [f32; 4]) {
            *out = self.0;
        }
        fn zip(self, o: Self, f: impl Fn(f32, f32) -> f32) -> Self {
            F4(core::array::from_fn(|i| f(self.0[i], o.0[i])))
        }
        pub fn sub(self, o: Self) -> Self {
            self.zip(o, |a, b| a - b)
        }
        pub fn mul(self, o: Self) -> Self {
            self.zip(o, |a, b| a * b)
        }
        pub fn min(self, o: Self) -> Self {
            self.zip(o, |a, b| if b < a { b } else { a })
        }
        pub fn max(self, o: Self) -> Self {
            self.zip(o, |a, b| if a < b { b } else { a })
        }
        pub fn le(self, o: Self) -> u32 {
            (0..4).fold(0, |m, i| m | (u32::from(self.0[i] <= o.0[i]) << i))
        }
    }
}

pub use imp::F4;
