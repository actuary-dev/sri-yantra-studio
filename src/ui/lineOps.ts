/**
 * Exact work on single lines and guide lines: length, direction, distance from the centre,
 * stretching across the drawing, and copies at an exact spacing. Scene units (y down).
 */
import type { Design, DrawnLine } from '../core/types';
import { centreOf, cleanPaint, drawnCopies, shapeFromPoints, type Pt } from '../core';
import { newId, shapeFigure } from '../presets';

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

/* ------------------------------------------------ three lines → a triangle */

/** One drawn copy of a line: a line repeated around the centre is picked copy by copy. */
export interface LinePick {
  id: string;
  /** index into drawnCopies(line) */
  copy: number;
}

export type JoinProblem = 'parallel' | 'point' | 'far';

/** The picked copies that still exist, with their ends. */
export function pickedSegments(lines: DrawnLine[] | undefined, picks: LinePick[]): { pick: LinePick; line: DrawnLine; seg: [Pt, Pt] }[] {
  return picks.flatMap((pick) => {
    const line = (lines ?? []).find((l) => l.id === pick.id);
    const seg = line && drawnCopies(line)[pick.copy];
    return line && seg ? [{ pick, line, seg }] : [];
  });
}

/**
 * The triangle whose sides lie along three lines. Each line is lengthened or trimmed to where it meets
 * the other two; none is turned or moved. `reach` = how far from the centre a corner may be.
 */
export function triangleOfLines(segs: [Pt, Pt][], reach = Infinity): { corners: [Pt, Pt, Pt] } | { problem: JoinProblem } {
  const meet = ([a, b]: [Pt, Pt], [c, d]: [Pt, Pt]): Pt | null => {
    const ux = b.x - a.x, uy = b.y - a.y, vx = d.x - c.x, vy = d.y - c.y;
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) <= 1e-4 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return null;
    const k = ((c.x - a.x) * vy - (c.y - a.y) * vx) / cross;
    return { x: a.x + ux * k, y: a.y + uy * k };
  };
  // each corner is opposite the side of the same number
  const P = meet(segs[1], segs[2]), Q = meet(segs[2], segs[0]), R = meet(segs[0], segs[1]);
  if (!P || !Q || !R) return { problem: 'parallel' };
  if ([P, Q, R].some((p) => Math.hypot(p.x, p.y) > reach)) return { problem: 'far' };
  const longest = Math.max(Math.hypot(P.x - Q.x, P.y - Q.y), Math.hypot(Q.x - R.x, Q.y - R.y), Math.hypot(R.x - P.x, R.y - P.y));
  const area2 = Math.abs((Q.x - P.x) * (R.y - P.y) - (Q.y - P.y) * (R.x - P.x));
  if (longest < 1e-3 || area2 / longest < 1e-3) return { problem: 'point' };
  return { corners: [P, Q, R] };
}

/**
 * Put one triangle in the place of three picked lines (changes `d`); returns its id, or null when the lines
 * make no triangle. It takes the look of the first printed line. Guide lines stay where they are, and so
 * do the copies of a repeated line that were not picked, as single lines.
 */
export function joinLines(d: Design, picks: LinePick[], reach = Infinity): string | null {
  const got = pickedSegments(d.lines, picks);
  if (got.length !== 3) return null;
  const tri = triangleOfLines(got.map((g) => g.seg), reach);
  if ('problem' in tri) return null;
  // the longest side is the base, so that the apex always stands over it
  const c = tri.corners;
  const side = (i: number) => Math.hypot(c[(i + 1) % 3].x - c[(i + 2) % 3].x, c[(i + 1) % 3].y - c[(i + 2) % 3].y);
  const top = [0, 1, 2].reduce((m, i) => (side(i) > side(m) ? i : m), 0);
  const look = got.find((g) => !g.line.guide)?.line;
  const id = newId('f');
  const base = shapeFigure(id, 'free', 1, { lineMm: look?.lineMm ?? d.triangles.lineMm });
  d.centre = [...centreOf(d), shapeFromPoints(base, c[top], c[(top + 1) % 3], c[(top + 2) % 3])];

  const dash = look?.dash && look.dash !== 'solid' ? look.dash : undefined;
  if (look?.color || dash) {
    const paint = cleanPaint(d.paint);
    d.paint = { ...paint, lines: [...paint.lines, { scope: 'shape', id: `fig:${id}`, style: { ...(look?.color ? { color: look.color } : {}), ...(dash ? { dash } : {}) } }] };
  }

  d.lines = (d.lines ?? []).flatMap((l) => {
    const used = new Set(got.filter((g) => g.line.id === l.id).map((g) => g.pick.copy));
    if (!used.size || l.guide) return [l];
    const { mirror: _mirror, ...rest } = l;
    void _mirror;
    return drawnCopies(l).flatMap(([a, b], i) => (used.has(i) ? [] : [{ ...rest, id: newId('l'), ax: a.x, ay: a.y, bx: b.x, by: b.y, repeat: 1 }]));
  });
  return id;
}
