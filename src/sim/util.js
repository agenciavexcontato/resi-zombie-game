export const rand = (lo, hi) => lo + Math.random() * (hi - lo);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
/** Signed shortest way from angle a to angle b. */
export const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export const lerpAngle = (a, b, t) => a + angleTo(a, b) * t;

const cm = (v) => Math.round(v * 100) / 100;
/** A point as events carry it: a plain array, to the centimetre. */
export const xyz = (v) => [cm(v.x), cm(v.y), cm(v.z)];

/** Small seeded generator (mulberry32): the same seed gives the same numbers everywhere. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
