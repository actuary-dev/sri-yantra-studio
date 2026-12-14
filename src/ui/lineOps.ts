/**
 * Exact work on single lines and guide lines: length, direction, distance from the centre,
 * stretching across the drawing, and copies at an exact spacing. Scene units (y down).
 */
import type { DrawnLine } from '../core/types';
import type { Pt } from '../core';

const RAD = Math.PI / 180;

export interface LineFacts {
  length: number;
  /** direction of A → B, degrees anticlockwise from "to the right" (as on paper) */
  angle: number;
  /** signed distance of the (endless) line from the centre: + when the centre is on its left going A → B */
  offset: number;
}

export function lineFacts(l: DrawnLine): LineFacts {
  const dx = l.bx - l.ax, dy = l.by - l.ay;
  const length = Math.hypot(dx, dy);
  const angle = Math.atan2(-dy, dx) / RAD;
  // normal pointing left of A → B as seen on paper (y up): (−dy_up, dx) with dy_up = −dy
  const n = length > 0 ? { x: -(-dy) / length, y: -(dx / length) } : { x: 0, y: 0 };
  // n in scene coordinates: left of the direction on screen
  const offset = -(l.ax * n.x + l.ay * n.y);
  return { length, angle, offset };
}

/** Keep A and the direction, set the length. */
export function withLength(l: DrawnLine, length: number): DrawnLine {
  const f = lineFacts(l);
  if (!(length > 1e-6) || f.length < 1e-9) return l;
  const k = length / f.length;
  return { ...l, bx: l.ax + (l.bx - l.ax) * k, by: l.ay + (l.by - l.ay) * k };
}

/** Keep A and the length, set the direction (degrees anticlockwise from "to the right"). */
export function withAngle(l: DrawnLine, deg: number): DrawnLine {
  const f = lineFacts(l);
  const a = deg * RAD;
  return { ...l, bx: l.ax + f.length * Math.cos(a), by: l.ay - f.length * Math.sin(a) };
}

/** Move the line, keeping its length and direction, so that A is at `p`. */
export function withStart(l: DrawnLine, p: Pt): DrawnLine {
  return { ...l, ax: p.x, ay: p.y, bx: p.x + (l.bx - l.ax), by: p.y + (l.by - l.ay) };
}

/** Slide the line sideways so that its (endless) line is `offset` from the centre. */
export function withOffset(l: DrawnLine, offset: number): DrawnLine {
  const f = lineFacts(l);
  if (f.length < 1e-9) return l;
  const dx = (l.bx - l.ax) / f.length, dy = (l.by - l.ay) / f.length;
  // the normal used by lineFacts, in scene coordinates
  const n = { x: dy, y: -dx };
  const shift = f.offset - offset;
  return { ...l, ax: l.ax + n.x * shift, ay: l.ay + n.y * shift, bx: l.bx + n.x * shift, by: l.by + n.y * shift };
}

/** Where the endless line through the segment crosses the circle of radius r about the centre, or null. */
function chordOf(l: DrawnLine, r: number): [Pt, Pt] | null {
  const f = lineFacts(l);
  if (f.length < 1e-9 || Math.abs(f.offset) >= r) return null;
  const ux = (l.bx - l.ax) / f.length, uy = (l.by - l.ay) / f.length;
  // foot of the perpendicular from the centre
  const t0 = -(l.ax * ux + l.ay * uy);
  const foot = { x: l.ax + ux * t0, y: l.ay + uy * t0 };
  const h = Math.sqrt(r * r - f.offset * f.offset);
  return [{ x: foot.x - ux * h, y: foot.y - uy * h }, { x: foot.x + ux * h, y: foot.y + uy * h }];
}

/** Where the endless line crosses the square [−e, e]², or null. */
function across(l: DrawnLine, e: number): [Pt, Pt] | null {
  const dx = l.bx - l.ax, dy = l.by - l.ay;
  let t0 = -Infinity, t1 = Infinity;
  for (const [p, d] of [[l.ax, dx], [l.ay, dy]] as const) {
    if (Math.abs(d) < 1e-12) {
      if (p < -e || p > e) return null;
      continue;
    }
    const a = (-e - p) / d, b = (e - p) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (!(t1 > t0)) return null;
  return [{ x: l.ax + dx * t0, y: l.ay + dy * t0 }, { x: l.ax + dx * t1, y: l.ay + dy * t1 }];
}

/**
 * Stretch the line right across the drawing. A guide reaches the edges of the drawing; a printed line
 * stops just inside the outermost ring, so that it never makes the drawing bigger.
 */
export function extended(l: DrawnLine, extent: number): DrawnLine {
  const ends = l.guide ? across(l, extent) : chordOf(l, extent * 0.985);
  if (!ends) return l;
  const [a, b] = ends;
  return { ...l, ax: a.x, ay: a.y, bx: b.x, by: b.y };
}

/** Slide the line sideways so that it passes through the centre. */
export function throughCentre(l: DrawnLine): DrawnLine {
  return withOffset(l, 0);
}

/** `count` copies on each chosen side, `gap` apart (scene units), each parallel to the line. */
export function parallelCopies(l: DrawnLine, count: number, gap: number, sides: 'both' | 'left' | 'right'): Omit<DrawnLine, 'id'>[] {
  const f = lineFacts(l);
  if (f.length < 1e-9 || !(gap > 0)) return [];
  const out: Omit<DrawnLine, 'id'>[] = [];
  const n = Math.max(1, Math.min(60, Math.round(count)));
  const signs = sides === 'both' ? [1, -1] : sides === 'left' ? [1] : [-1];
  for (const s of signs)
    for (let k = 1; k <= n; k++) {
      const { id: _id, ...rest } = withOffset(l, f.offset + s * k * gap);
      void _id;
      out.push(rest);
    }
  return out;
}
