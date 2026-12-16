/**
 * Ornaments set around a ring: the petal-shaped vajras of the Sri Yantra's
 * bhupura, U-shaped trident heads, tridents, spear heads, double vajras and
 * infinity signs, as single engraving lines.
 *
 * Each one is drawn in a LOCAL frame: u runs along its axis from its foot (u = 0)
 * to its tip (u = L), v runs across it. It is then turned to its place on the ring.
 */
import type { Anchor, OrnamentBand, OrnamentShape, PathCmd, Prim } from '../core/types';
import { circlePath, transformPath } from '../core/path';
import { normDeg, orderFromBottom } from './lotus';
import { clamp, fin } from './geom';

/**
 * How wide each ornament is for its length, at width setting 1. The vajra is
 * about as wide as it is long at the usual width (0.55), like a lotus petal;
 * the infinity sign is about 2.2 times as long as it is wide; the tridents and
 * spears are narrow.
 */
export const ORNAMENT_ASPECT: Record<OrnamentShape, number> = { cup: 1.9, trishulHead: 2.4, trishul: 1, spear: 1, vajra: 1, infinity: 0.83 };

/** The settings that fix an ornament's size and how it is turned. */
export type OrnamentSizing = Pick<OrnamentBand, 'shape' | 'size' | 'width' | 'base' | 'vertical'>;

/**
 * The box one ornament fills: `len` along its axis (outward from the ring, the
 * room it takes) and `wid` across it. A vajra with a base length set is that
 * wide whatever its height; an infinity sign lies across the ring unless it
 * is turned upright, keeping its own length and width either way.
 */
export function ornamentBox(o: OrnamentSizing): { len: number; wid: number; upright: boolean } {
  const L = Math.max(1e-4, fin(o.size, 0.12));
  const W = L * clamp(fin(o.width, 0.6), 0.2, 1.5) * (ORNAMENT_ASPECT[o.shape] ?? 1);
  if (o.shape === 'cup' && o.base != null && Number.isFinite(o.base)) return { len: L, wid: Math.max(1e-4, o.base), upright: true };
  if (o.shape === 'infinity' && !o.vertical) return { len: W, wid: L, upright: false };
  return { len: L, wid: W, upright: true };
}

/**
 * One ornament of length L (along its axis) and full width W (across it), foot at
 * the origin, pointing along +x (opening away from the centre). The infinity
 * sign lies with its long side across the axis unless `upright`.
 */
export function ornamentLocal(shape: OrnamentShape, L: number, W: number, upright = true): PathCmd[] {
  const h = W / 2;
  switch (shape) {
    case 'cup': {
      // the vajra: a lotus petal turned over, its tip pointing to the centre and no line across its open base.
      // Each side leaves the tip almost straight, then curves round to run parallel to the axis.
      return [
        ['M', L, -h],
        ['L', 0.8 * L, -h],
        ['C', 0.5 * L, -h, 0.3 * L, -0.52 * h, 0, 0],
        ['C', 0.3 * L, 0.52 * h, 0.5 * L, h, 0.8 * L, h],
        ['L', L, h],
      ];
    }
    case 'infinity': {
      // the infinity sign (a lemniscate of Bernoulli) filling the L × W box, centred at L/2
      const at = (s: number): [number, number] => {
        const sn = Math.sin(s), cs = Math.cos(s), q = 1 + sn * sn;
        // long side: cos/q spans −1…1; short side: sin·cos/q spans ±1/(2√2), scaled to ±1
        const long = cs / q, short = 2 * Math.SQRT2 * ((sn * cs) / q);
        return upright ? [0.5 * L + 0.5 * L * long, h * short] : [0.5 * L + 0.5 * L * short, h * long];
      };
      // sixteen cubics, joined at the curve's outermost points (s = 0, π on the long side; cos 2s = 1/3 on the short)
      // so that no control point reaches past the box
      const a = Math.acos(1 / 3) / 2, m = (a + Math.PI / 2) / 2;
      const breaks = [0, a / 2, a, m, Math.PI / 2, Math.PI - m, Math.PI - a, Math.PI - a / 2];
      const all = [...breaks, ...breaks.map((s) => s + Math.PI), 2 * Math.PI];
      const start = at(0);
      const d: PathCmd[] = [['M', start[0], start[1]]];
      const e = 1e-6;
      const slope = (s: number): [number, number] => {
        const p = at(s + e), q = at(s - e);
        return [(p[0] - q[0]) / (2 * e), (p[1] - q[1]) / (2 * e)];
      };
      for (let k = 0; k + 1 < all.length; k++) {
        const s0 = all[k], s1 = all[k + 1], ds = (s1 - s0) / 3;
        const p0 = at(s0), p1 = at(s1), t0 = slope(s0), t1 = slope(s1);
        d.push(['C', p0[0] + t0[0] * ds, p0[1] + t0[1] * ds, p1[0] - t1[0] * ds, p1[1] - t1[1] * ds, p1[0], p1[1]]);
      }
      d.push(['Z']);
      return d;
    }
    case 'vajra': {
      const hub = 0.07 * L;
      const d: PathCmd[] = [...circlePath(0.5 * L, 0, hub)];
      // two ends, mirror images of each other: a centre prong and two prongs bowing out and meeting it at the tip
      for (const s of [1, -1]) {
        const U = (u: number) => 0.5 * L + s * u * L; // u measured from the hub, 0 … 0.5
        d.push(['M', U(0.07), 0], ['L', U(0.5), 0]);
        for (const side of [1, -1])
          d.push(['M', U(0.07), 0], ['C', U(0.11), side * h, U(0.38), side * h * 0.95, U(0.5), 0]);
      }
      return d;
    }
    case 'trishulHead': {
      // the U trident: a round cup opening outward, a middle prong with a spear point, a short foot towards the centre
      const b = 0.22 * L;
      return [
        ['M', L, -h],
        ['C', 0.62 * L, -h, b, -0.72 * h, b, 0],
        ['C', b, 0.72 * h, 0.62 * L, h, L, h],
        ['M', 0, 0],
        ['L', 0.78 * L, 0],
        ['M', 0.78 * L, 0],
        ['L', 0.85 * L, -0.07 * h],
        ['L', L, 0],
        ['L', 0.85 * L, 0.07 * h],
        ['Z'],
      ];
    }
    case 'spear': {
      return [
        ['M', 0, 0],
        ['L', 0.52 * L, 0],
        ['M', 0.52 * L, 0],
        ['C', 0.6 * L, -h, 0.8 * L, -0.7 * h, L, 0],
        ['C', 0.8 * L, 0.7 * h, 0.6 * L, h, 0.52 * L, 0],
        ['Z'],
      ];
    }
    default: {
      // trident: a staff, a curved pair of side prongs and a middle prong with a spear point
      return [
        ['M', 0, 0],
        ['L', 0.5 * L, 0],
        ['M', 0.5 * L - 0.04 * L, -0.16 * h],
        ['L', 0.5 * L - 0.04 * L, 0.16 * h],
        ['M', 0.92 * L, -h],
        ['C', 0.7 * L, -0.92 * h, 0.5 * L, -0.8 * h, 0.5 * L, 0],
        ['C', 0.5 * L, 0.8 * h, 0.7 * L, 0.92 * h, 0.92 * L, h],
        ['M', 0.5 * L, 0],
        ['L', 0.8 * L, 0],
        ['M', 0.8 * L, 0],
        ['L', 0.86 * L, -0.16 * h],
        ['L', L, 0],
        ['L', 0.86 * L, 0.16 * h],
        ['Z'],
      ];
    }
  }
}

/** The ornaments of a band whose inner edge is at radius r. */
export function buildOrnaments(b: OrnamentBand, r: number, ink: string): { prims: Prim[]; anchors: Anchor[]; height: number; maxRad: number } {
  const layer = `band:${b.id}`;
  const n = clamp(Math.round(fin(b.count, 8)), 1, 64);
  const { len: L, wid: W, upright } = ornamentBox(b);
  const local = ornamentLocal(b.shape, L, W, upright);
  const paint = { stroke: ink, strokeMm: b.lineMm, fill: null };
  const prims: Prim[] = [];
  const angles: number[] = [];
  for (let i = 0; i < n; i++) {
    const deg = -90 + fin(b.offsetDeg, 0) + (i * 360) / n;
    angles.push(deg);
    const t = (deg * Math.PI) / 180;
    const ux = Math.cos(t), uy = Math.sin(t);
    // along the axis: outward from the ring, or (inward) from the outer edge back towards the centre
    const ax = b.inward ? -ux : ux, ay = b.inward ? -uy : uy;
    const foot = b.inward ? r + L : r;
    const m: [number, number, number, number, number, number] = [ax, ay, -ay, ax, foot * ux, foot * uy];
    prims.push({ kind: 'path', layer, role: `ornament:${i}`, d: transformPath(local, m), paint });
  }
  const mid = r + L / 2;
  const free = Math.min(L / 2, n > 1 ? mid * Math.sin(Math.PI / n) : L);
  const anchors: Anchor[] = orderFromBottom(angles).map((src, index) => {
    const t = (angles[src] * Math.PI) / 180;
    return { id: `${layer}:${index}`, group: layer, index, x: mid * Math.cos(t), y: mid * Math.sin(t), r: free, outDeg: normDeg(angles[src]) };
  });
  return { prims, anchors, height: L, maxRad: Math.hypot(r + L, W / 2) };
}
