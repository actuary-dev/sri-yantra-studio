/**
 * Ornaments set around a ring: the V-shaped vajra cups of the Sri Yantra's
 * bhupura, U-shaped trident heads, tridents, spear heads and double vajras,
 * as single engraving lines.
 *
 * Each one is drawn in a LOCAL frame: u runs along its axis from its foot (u = 0)
 * to its tip (u = L), v runs across it. It is then turned to its place on the ring.
 */
import type { Anchor, OrnamentBand, OrnamentShape, PathCmd, Prim } from '../core/types';
import { circlePath, transformPath } from '../core/path';
import { normDeg, orderFromBottom } from './lotus';
import { clamp, fin } from './geom';

/**
 * How wide each ornament is for its length, at width setting 1. The cups are
 * wider than they are deep; the tridents and spears are narrow.
 */
export const ORNAMENT_ASPECT: Record<OrnamentShape, number> = { cup: 2.3, trishulHead: 2.4, trishul: 1, spear: 1, vajra: 1 };

/** One ornament of length L and full width W, foot at the origin, pointing along +x (opening away from the centre). */
export function ornamentLocal(shape: OrnamentShape, L: number, W: number): PathCmd[] {
  const h = W / 2;
  switch (shape) {
    case 'cup': {
      // the vajra cup: two arms flaring outward from a flat bottom, with a small V at its middle pointing to the centre
      const b = 0.18 * L;
      return [
        ['M', L, -h],
        ['L', b, -0.42 * h],
        ['L', b, -0.12 * h],
        ['L', 0, 0],
        ['L', b, 0.12 * h],
        ['L', b, 0.42 * h],
        ['L', L, h],
      ];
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
  const L = Math.max(1e-4, fin(b.size, 0.12));
  const W = L * clamp(fin(b.width, 0.6), 0.2, 1.5) * (ORNAMENT_ASPECT[b.shape] ?? 1);
  const local = ornamentLocal(b.shape, L, W);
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
