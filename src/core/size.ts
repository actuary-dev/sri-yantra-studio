/**
 * The scale of a design.
 *
 * Everything is drawn in scene units, in which the circle that holds the centre
 * figures has radius 1, and the whole drawing is then fitted into `sizeMm`.
 * Left alone, a ring made wider would therefore shrink the centre, the guides and
 * every length measured on it. So unless the overall width is held fixed, an edit
 * that makes the drawing reach further out (or less far) grows (or shrinks) the
 * overall width instead, and a millimetre stays a millimetre everywhere.
 */
import type { Band, Design } from './types';
import { extentOf } from './scene';

/** Millimetres per scene unit, which is also the radius of the centre circle in millimetres. */
export function unitMmOf(design: Design, extent = extentOf(design)): number {
  return design.sizeMm / (2 * extent);
}

/** Width of the circle that holds the centre figures, in millimetres. */
export function centreMmOf(design: Design, extent = extentOf(design)): number {
  return 2 * unitMmOf(design, extent);
}

/**
 * The overall width `after` an edit should have so that it is drawn at the same
 * scale as `before`. Give the extents when they are known already.
 */
export function heldSize(before: Design, after: Design, e0 = extentOf(before), e1 = extentOf(after)): number {
  if (after.keepWidth || after.sizeMm !== before.sizeMm) return after.sizeMm;
  if (!(e0 > 0) || !(e1 > 0) || Math.abs(e1 - e0) < 1e-12) return after.sizeMm;
  return (before.sizeMm * e1) / e0;
}

/** Multiply every length of a ring that is kept in scene units. */
function scaleBand(b: Band, k: number): void {
  b.gap *= k;
  switch (b.type) {
    case 'circle':
      b.spacing *= k;
      break;
    case 'lotus':
      b.height *= k;
      break;
    case 'beads':
    case 'textRing':
      b.size *= k;
      break;
    case 'ornament':
      b.size *= k;
      if (b.base != null) b.base *= k;
      break;
    case 'bhupura':
      b.spacing *= k;
      b.gateDepth *= k;
      break;
  }
}

/**
 * Make the centre circle `diameterMm` across. The figures inside it grow or
 * shrink with it; every ring keeps its widths in millimetres, and the overall
 * width becomes whatever the rings then need.
 */
export function setCentreSize(d: Design, diameterMm: number): void {
  if (!(diameterMm > 0)) return;
  const unit0 = unitMmOf(d);
  const unit1 = diameterMm / 2;
  const k = unit0 / unit1;
  if (Math.abs(k - 1) < 1e-12) return;
  for (const b of d.bands) scaleBand(b, k);
  d.sizeMm = 2 * extentOf(d) * unit1;
}
