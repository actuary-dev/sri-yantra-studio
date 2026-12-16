/**
 * Fitting a triangle exactly: where its apex is, where its base is, how wide it is, and
 * (the heart of most yantras) a side that passes exactly through a chosen crossing point.
 *
 * Everything is worked in the triangle's own frame (see shape.ts): the axis runs from the
 * apex (local y = a) down to the base (local y = b); the apex stands at local x = p; the base
 * corners are at p − kL·w and p + kR·w, where kL = skew + ½ and kR = ½ − skew. So an isosceles
 * triangle has kL = kR = ½ and a right-angled one (apex over its left corner) kL = 0, kR = 1.
 * The triangle never turns while it is fitted: its axis keeps its direction.
 */
import type { ShapeFigure } from './types';
import type { Pt } from './planar';
import { isTriangle, normaliseShape, rot, shapeFacts, toLocal, toWorld } from './shape';

const RAD = Math.PI / 180;
const MIN = 1e-6;

/** Something picked on the drawing: a point, or a straight line through two points. */
export type Picked = { kind: 'point'; p: Pt } | { kind: 'line'; a: Pt; b: Pt };

export type ApexRule = { kind: 'keep' } | { kind: 'at'; value: number } | { kind: 'on'; pick: Picked } | { kind: 'follow' };
export type BaseRule = { kind: 'keep' } | { kind: 'at'; value: number } | { kind: 'height'; value: number } | { kind: 'on'; pick: Picked } | { kind: 'follow' };
export type WidthRule = { kind: 'keep' } | { kind: 'width'; value: number } | { kind: 'angle'; deg: number } | { kind: 'follow' };

export interface FitSpec {
  apex: ApexRule;
  base: BaseRule;
  width: WidthRule;
  /** a side of the triangle must pass exactly through this point; `change` says what moves to make it so */
  through?: { p: Pt; change: 'width' | 'apex' | 'base' };
}

export interface FitResult {
  shape: ShapeFigure | null;
  /** why there is no answer */
  error?: 'notTriangle' | 'noCrossing' | 'flat' | 'pointOutside' | 'noSolution' | 'angleUnsupported';
}

interface Frame {
  p: number;
  a: number;
  b: number;
  w: number;
  kL: number;
  kR: number;
}

function frameOf(f: ShapeFigure): Frame {
  const s = f.skew;
  return { p: s * f.w, a: -f.h / 2, b: f.h / 2, w: f.w, kL: s + 0.5, kR: 0.5 - s };
}

/**
 * How far along the triangle's axis a level of it is, measured from the centre of the yantra,
 * in the way that reads most naturally: for an upright or upside-down triangle the height above
 * the centre; for one lying on its side the distance to the right; otherwise the distance from
 * the centre in the direction the triangle points. Scene units.
 */
export function levelReader(f: ShapeFigure): { read(yLocal: number): number; local(value: number): number; mode: 'up' | 'right' | 'axis' } {
  const p = isTriangle(f) ? f.skew * f.w : 0;
  const sin = Math.sin(f.rotationDeg * RAD), cos = Math.cos(f.rotationDeg * RAD);
  const mode: 'up' | 'right' | 'axis' = Math.abs(sin) < 1e-9 ? 'up' : Math.abs(cos) < 1e-9 ? 'right' : 'axis';
  const upDir = rot({ x: 0, y: -1 }, f.rotationDeg);
  const read = (y: number) => {
    const W = toWorld(f, { x: p, y });
    return mode === 'up' ? -W.y : mode === 'right' ? W.x : W.x * upDir.x + W.y * upDir.y;
  };
  const d0 = read(0), k = read(1) - d0;
  return { read, local: (v: number) => (v - d0) / k, mode };
}

/** Local y where the triangle's axis (the vertical line x = x0 in its own frame) meets the picked line, or null. */
function axisMeets(f: ShapeFigure, x0: number, pick: Picked): number | null {
  if (pick.kind === 'point') return toLocal(f, pick.p).y;
  const A = toLocal(f, pick.a), B = toLocal(f, pick.b);
  const dx = B.x - A.x;
  if (Math.abs(dx) < 1e-12) return null; // the line runs along the axis
  return A.y + ((x0 - A.x) / dx) * (B.y - A.y);
}

/**
 * Where a side meets the level of `py`: the side from the apex (p, a) to its base corner.
 * Returns the x of that side at local height py.
 */
function sideX(fr: Frame, side: 'left' | 'right', py: number): number {
  const t = (py - fr.a) / (fr.b - fr.a);
  return side === 'left' ? fr.p - fr.kL * fr.w * t : fr.p + fr.kR * fr.w * t;
}

/** The apex angle of a triangle as drawn, from its actual corners, whatever its lean (degrees). */
export const drawnApexAngle = (f: ShapeFigure): number => shapeFacts(f).angles[0];

/**
 * The width that gives an apex angle `deg` at height `h`, for a triangle whose base reaches kL·w to the
 * left of the apex and kR·w to its right: isosceles 2h·tan(θ/2), right-angled h·tan(θ), and any lean
 * with the apex over the base by the one width where atan(kL·w/h) + atan(kR·w/h) = θ. NaN when no
 * width gives it (a right angle's other corner must be under 90°; an apex beyond the base is not handled).
 */
export function widthForAngle(kL: number, kR: number, h: number, deg: number): number {
  if (!(deg > 0 && deg < 180) || !(h > 0) || kL < -1e-12 || kR < -1e-12) return NaN;
  if (Math.abs(kL - kR) < 1e-12) return 2 * h * Math.tan((deg / 2) * RAD);
  if (kL < 1e-12 || kR < 1e-12) return deg < 90 ? (h * Math.tan(deg * RAD)) / Math.max(kL, kR) : NaN;
  const angle = (w: number) => (Math.atan((kL * w) / h) + Math.atan((kR * w) / h)) / RAD;
  let lo = 0, hi = h;
  while (angle(hi) < deg && hi < 1e12) hi *= 2;
  for (let i = 0; i < 200 && hi - lo > 1e-15 * hi; i++) {
    const m = (lo + hi) / 2;
    if (angle(m) < deg) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * What the fitted triangle as drawn fails to do, if anything: the point must lie on the actual side
 * (between the apex and that side's base corner, not on its extension), and an asked-for apex angle
 * must be the angle between the actual sides.
 */
function fitBroken(s: ShapeFigure, spec: FitSpec): FitResult['error'] | null {
  const fr = frameOf(s);
  const size = Math.max(1, s.w, s.h);
  if (spec.through) {
    const P = toLocal(s, spec.through.p);
    const side: 'left' | 'right' = fr.kL < 1e-9 ? 'right' : fr.kR < 1e-9 ? 'left' : P.x < fr.p ? 'left' : 'right';
    const A = { x: fr.p, y: fr.a };
    const B = { x: side === 'left' ? fr.p - fr.kL * fr.w : fr.p + fr.kR * fr.w, y: fr.b };
    const dx = B.x - A.x, dy = B.y - A.y, len2 = dx * dx + dy * dy;
    if (!(len2 > 1e-24)) return 'flat';
    const t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2;
    if (t < -1e-9 || t > 1 + 1e-9) return 'pointOutside';
    if (Math.abs(dx * (P.y - A.y) - dy * (P.x - A.x)) / Math.sqrt(len2) > 1e-9 * size) return 'noSolution';
  }
  if (spec.width.kind === 'angle' && !(Math.abs(drawnApexAngle(s) - spec.width.deg) <= 1e-6)) return 'angleUnsupported';
  return null;
}

/** Fit the triangle as the spec asks. Its direction (rotation) is kept; it only moves along and across its axis. */
export function fitTriangle(f0: ShapeFigure, spec: FitSpec): FitResult {
  if (!isTriangle(f0)) return { shape: null, error: 'notTriangle' };
  // an equilateral triangle is fitted as an isosceles one, and stays equilateral only if it comes out so
  const res = fitInner(normaliseShape({ ...f0, lock: f0.lock === 'equilateral' ? 'isosceles' : f0.lock }), spec);
  if (res.shape) {
    // the answer is checked on the triangle as it will be drawn, never taken on trust
    const broken = fitBroken(res.shape, spec);
    if (broken) return { shape: null, error: broken };
  } else if (spec.width.kind === 'angle') {
    const fr = frameOf(f0);
    if (!Number.isFinite(widthForAngle(fr.kL, fr.kR, 1, spec.width.deg))) return { shape: null, error: 'angleUnsupported' };
  }
  if (res.shape && f0.lock === 'equilateral' && Math.abs(res.shape.h - (res.shape.w * Math.sqrt(3)) / 2) < 1e-9 * Math.max(1, res.shape.w)) res.shape = { ...res.shape, lock: 'equilateral' };
  return res;
}

function fitInner(f: ShapeFigure, spec: FitSpec): FitResult {
  const fr0 = frameOf(f);
  const lv = levelReader(f);
  const through = spec.through;
  const P = through ? toLocal(f, through.p) : null;
  const change = through?.change ?? null;
  // when a point is picked for the apex, the axis moves across to it (the triangle keeps its direction)
  let p = fr0.p;
  if (spec.apex.kind === 'on' && spec.apex.pick.kind === 'point') p = toLocal(f, spec.apex.pick.p).x;

  const apexOf = (): number | null => {
    const r = spec.apex;
    if (r.kind === 'at') return lv.local(r.value);
    if (r.kind === 'on') return axisMeets(f, p, r.pick);
    return fr0.a;
  };
  const baseOf = (a: number): number | null => {
    const r = spec.base;
    if (r.kind === 'at') return lv.local(r.value);
    if (r.kind === 'height') return a + r.value;
    if (r.kind === 'on') return axisMeets(f, p, r.pick);
    if (r.kind === 'follow') return a + (fr0.b - fr0.a); // keeps the height when nothing else decides it
    return fr0.b;
  };
  const widthOf = (a: number, b: number): number => {
    const r = spec.width;
    if (r.kind === 'width') return r.value;
    // the width that makes the angle between the actual sides what was asked (NaN if none does)
    if (r.kind === 'angle') return widthForAngle(fr0.kL, fr0.kR, Math.abs(b - a), r.deg);
    return fr0.w;
  };

  const build = (a: number, b: number, w: number): ShapeFigure | null => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(w)) return null;
    if (b - a < MIN || w < MIN) return null;
    // the apex is at (p, a); the box middle is half way between apex and base, across at the base's middle
    const s = f.lock === 'free' ? f.skew : f.lock === 'right' ? -0.5 : 0;
    const mid = { x: p - s * w, y: (a + b) / 2 };
    const W = toWorld(f, mid);
    return normaliseShape({ ...f, x: W.x, y: W.y, w, h: b - a, skew: s });
  };

  if (!P || !change) {
    const a = apexOf();
    if (a === null) return { shape: null, error: 'noCrossing' };
    const b = baseOf(a);
    if (b === null) return { shape: null, error: 'noCrossing' };
    const shape = build(a, b, widthOf(a, b));
    return shape ? { shape } : { shape: null, error: 'flat' };
  }

  // which side the point should be on: the one on its side of the axis (a right-angled triangle's upright side never moves)
  const fr = { ...fr0, p };
  const side: 'left' | 'right' = fr.kL < 1e-9 ? 'right' : fr.kR < 1e-9 ? 'left' : P.x < p ? 'left' : 'right';
  const residual = (a: number, b: number, w: number) => sideX({ ...fr, a, b, w }, side, P.y) - P.x;

  if (change === 'width') {
    const a = apexOf();
    if (a === null) return { shape: null, error: 'noCrossing' };
    const b = baseOf(a);
    if (b === null) return { shape: null, error: 'noCrossing' };
    const t = (P.y - a) / (b - a);
    if (!(t > 1e-9) || t > 1 + 1e-9) return { shape: null, error: 'pointOutside' };
    const k = side === 'left' ? fr.kL : fr.kR;
    const w = Math.abs(P.x - p) / (k * t);
    const shape = build(a, b, w);
    return shape ? { shape } : { shape: null, error: 'noSolution' };
  }

  // the apex or the base moves along the axis: one unknown, found by a careful search
  const solve1 = (g: (v: number) => number | null, v0: number, span: number): number | null => {
    const vals: { v: number; r: number }[] = [];
    const N = 400;
    for (let i = 0; i <= N; i++) {
      const v = v0 - span + (2 * span * i) / N;
      const r = g(v);
      if (r !== null && Number.isFinite(r)) vals.push({ v, r });
    }
    let best: number | null = null;
    for (let i = 0; i + 1 < vals.length; i++) {
      const A = vals[i], B = vals[i + 1];
      if (B.v - A.v > (2.5 * span) / N || Math.sign(A.r) === Math.sign(B.r)) continue;
      let lo = A.v, hi = B.v, rlo = A.r;
      for (let it = 0; it < 80; it++) {
        const m = (lo + hi) / 2;
        const rm = g(m);
        if (rm === null) break;
        if (Math.sign(rm) === Math.sign(rlo)) { lo = m; rlo = rm; } else hi = m;
      }
      const v = (lo + hi) / 2;
      const rv = g(v);
      if (rv === null || Math.abs(rv) > 1e-7) continue;
      if (best === null || Math.abs(v - v0) < Math.abs(best - v0)) best = v;
    }
    return best;
  };
  const span = Math.max(4 * (fr0.b - fr0.a), 4 * fr0.w, 4);

  if (change === 'apex') {
    const g = (a: number) => {
      const b = baseOf(a);
      if (b === null || b - a < MIN || (P.y - a) / (b - a) <= 1e-9 || (P.y - a) / (b - a) > 1 + 1e-9) return null;
      return residual(a, b, widthOf(a, b));
    };
    const a = solve1(g, apexOf() ?? fr0.a, span);
    if (a === null) return { shape: null, error: 'noSolution' };
    const b = baseOf(a) as number;
    const shape = build(a, b, widthOf(a, b));
    return shape ? { shape } : { shape: null, error: 'noSolution' };
  }

  const a = apexOf();
  if (a === null) return { shape: null, error: 'noCrossing' };
  const g = (b: number) => {
    if (b - a < MIN || (P.y - a) / (b - a) <= 1e-9 || (P.y - a) / (b - a) > 1 + 1e-9) return null;
    return residual(a, b, widthOf(a, b));
  };
  const b = solve1(g, baseOf(a) ?? fr0.b, span);
  if (b === null) return { shape: null, error: 'noSolution' };
  const shape = build(a, b, widthOf(a, b));
  return shape ? { shape } : { shape: null, error: 'noSolution' };
}

/* ------------------------------------------------------------ dragging a side */

function lineHit(A: Pt, dir: Pt, B: Pt, C: Pt): Pt | null {
  // A + t·dir meets the line through B and C
  const s = { x: C.x - B.x, y: C.y - B.y };
  const den = dir.x * s.y - dir.y * s.x;
  if (Math.abs(den) < 1e-14) return null;
  const t = ((B.x - A.x) * s.y - (B.y - A.y) * s.x) / den;
  return { x: A.x + t * dir.x, y: A.y + t * dir.y };
}

/**
 * Drag a side (0 = from the apex to the base's left end, 1 = to its right end) so that it passes
 * through `to`, keeping the apex and the base line where they are: only the width changes.
 * An isosceles triangle stays isosceles (the other side follows as its mirror image).
 */
export function dragSide(f: ShapeFigure, side: 0 | 1, to: Pt): ShapeFigure | null {
  if (!isTriangle(f) || f.lock === 'equilateral') return null;
  const fr = frameOf(f);
  const P = toLocal(f, to);
  const t = (P.y - fr.a) / (fr.b - fr.a);
  if (!(t > 0.02)) return null;
  // where that side would meet the base
  const xAtBase = fr.p + (P.x - fr.p) / t;
  let left = fr.p - fr.kL * fr.w, right = fr.p + fr.kR * fr.w;
  if (side === 0) left = xAtBase;
  else right = xAtBase;
  if (f.lock === 'isosceles') {
    const half = Math.abs(xAtBase - fr.p);
    left = fr.p - half;
    right = fr.p + half;
  }
  if (f.lock === 'right' && side === 0) return null; // its upright side does not tilt
  const w = right - left;
  if (!(w > MIN) || left > fr.p + 1e-9 + (f.lock === 'free' ? Infinity : 0)) return null;
  const skew = f.lock === 'free' ? (fr.p - left) / w - 0.5 : f.lock === 'right' ? -0.5 : 0;
  const mid = { x: (left + right) / 2, y: 0 };
  const W = toWorld(f, mid);
  return normaliseShape({ ...f, x: W.x, y: W.y, w, skew: Math.max(-3, Math.min(3, skew)) });
}

/**
 * Drag the base along the axis to the level of `to`, keeping the apex and the width (only the height
 * changes). An equilateral triangle keeps its shape and grows from its apex.
 */
export function dragBase(f: ShapeFigure, to: Pt): ShapeFigure | null {
  if (!isTriangle(f)) return null;
  const fr = frameOf(f);
  const b = toLocal(f, to).y;
  const h = b - fr.a;
  if (!(h > MIN)) return null;
  const w = f.lock === 'equilateral' ? (2 * h) / Math.sqrt(3) : fr.w;
  const s = f.skew;
  const mid = { x: fr.p - s * w, y: (fr.a + b) / 2 };
  const W = toWorld(f, mid);
  return normaliseShape({ ...f, x: W.x, y: W.y, w, h });
}

/** Move one side of a square or oblong to the level of `to`, keeping the opposite side (a square grows evenly). */
export function dragEdge(f: ShapeFigure, edge: 0 | 1 | 2 | 3, to: Pt): ShapeFigure | null {
  if (isTriangle(f)) return null;
  const P = toLocal(f, to);
  // edges: 0 top, 1 right, 2 bottom, 3 left (in the shape's own frame)
  let x0 = -f.w / 2, x1 = f.w / 2, y0 = -f.h / 2, y1 = f.h / 2;
  if (edge === 0) y0 = P.y;
  else if (edge === 1) x1 = P.x;
  else if (edge === 2) y1 = P.y;
  else x0 = P.x;
  let w = x1 - x0, h = y1 - y0;
  if (!(w > MIN) || !(h > MIN)) return null;
  let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (f.lock === 'square') {
    // grows evenly on both sides of the moved edge's neighbours
    const side = edge === 0 || edge === 2 ? h : w;
    w = h = side;
    cx = edge === 1 ? x1 - side / 2 : edge === 3 ? x0 + side / 2 : 0;
    cy = edge === 2 ? y1 - side / 2 : edge === 0 ? y0 + side / 2 : 0;
  }
  const W = toWorld(f, { x: cx, y: cy });
  return normaliseShape({ ...f, x: W.x, y: W.y, w, h });
}

/* --------------------------------------------------------------- copies at an exact gap */

/**
 * The same shape, every side moved inward by `gap` (outward when negative): concentric copies
 * with an exact, even space between their parallel sides. Null when it would vanish.
 */
export function insetShape(f: ShapeFigure, gap: number): ShapeFigure | null {
  if (!isTriangle(f)) {
    const w = f.w - 2 * gap, h = f.h - 2 * gap;
    if (!(w > MIN) || !(h > MIN)) return null;
    return normaliseShape({ ...f, w, h, ...(f.lock === 'square' ? { h: w } : {}) });
  }
  // a triangle's parallel sides at a fixed distance: scale about its incentre
  const fr = frameOf(f);
  const A = { x: fr.p, y: fr.a }, L = { x: fr.p - fr.kL * fr.w, y: fr.b }, R = { x: fr.p + fr.kR * fr.w, y: fr.b };
  const la = Math.hypot(L.x - R.x, L.y - R.y), lb = Math.hypot(A.x - R.x, A.y - R.y), lc = Math.hypot(A.x - L.x, A.y - L.y);
  const per = la + lb + lc;
  const I = { x: (la * A.x + lb * L.x + lc * R.x) / per, y: (la * A.y + lb * L.y + lc * R.y) / per };
  const area = (fr.w * (fr.b - fr.a)) / 2;
  const r = (2 * area) / per;
  const k = 1 - gap / r;
  if (!(k > 1e-3)) return null;
  const mid = { x: I.x + ((fr.p - (f.skew * fr.w)) - I.x) * k, y: I.y + (0 - I.y) * k };
  const W = toWorld(f, mid);
  return normaliseShape({ ...f, x: W.x, y: W.y, w: f.w * k, h: f.h * k });
}

/* ------------------------------------------------------------------ tidying */

export interface TidyIssue {
  id: string;
  kind: 'tilt' | 'centre' | 'angle' | 'twin';
  /** the shape as it should be */
  fixed: ShapeFigure | null;
}

const SPECIAL_APEX = [30, 36, 45, 60, 72, 90, 108, 120];

/**
 * Small slips a finger makes: a shape turned 0.3° off a straight direction, an upright shape a
 * fraction of a millimetre off the centre line, an apex angle a hair off 90° or 60°, and the same
 * shape twice in the same place (same lean and same visibility: a hidden copy is never a twin of a shown one). `mm` is millimetres per scene unit. Shapes in `keepAngle` keep their angles.
 */
export function tidyIssues(shapes: ShapeFigure[], mm: number, keepAngle: Set<string> = new Set()): TidyIssue[] {
  const out: TidyIssue[] = [];
  const seen: ShapeFigure[] = [];
  for (const f0 of shapes) {
    let f = { ...f0 };
    // the same shape drawn twice
    const twin = seen.find((g) => g.lock === f.lock && (g.visible !== false) === (f.visible !== false) && Math.abs(g.skew - f.skew) < 1e-9 && Math.abs(g.x - f.x) * mm < 0.01 && Math.abs(g.y - f.y) * mm < 0.01 && Math.abs(g.w - f.w) * mm < 0.01 && Math.abs(g.h - f.h) * mm < 0.01 && Math.abs((((g.rotationDeg - f.rotationDeg) % 360) + 540) % 360 - 180) < 0.01);
    if (twin) { out.push({ id: f.id, kind: 'twin', fixed: null }); continue; }
    seen.push(f);
    // turned a little off a multiple of 15°
    const r = f.rotationDeg;
    const nearest = Math.round(r / 15) * 15;
    const off = Math.abs(r - nearest);
    if (off > 1e-7 && off < 1.5) {
      const c = shapeMiddle(f);
      const turned = rotateAbout(f, c, nearest - r);
      out.push({ id: f.id, kind: 'tilt', fixed: turned });
      f = turned;
    }
    // a shape whose middle (or, for an upright triangle, whose axis) is just off the centre lines
    const close = (v: number) => Math.abs(v * mm) > 1e-6 && Math.abs(v * mm) < 1.5;
    if (!isTriangle(f)) {
      // a square or oblong standing straight or on its corner is centred both ways
      const straight = Math.abs(Math.sin(2 * f.rotationDeg * RAD)) < 1e-9 || (f.lock === 'square' && Math.abs(Math.sin(4 * f.rotationDeg * RAD)) < 1e-9);
      if (straight && (close(f.x) || close(f.y))) {
        f = { ...f, x: close(f.x) ? 0 : f.x, y: close(f.y) ? 0 : f.y };
        out.push({ id: f.id, kind: 'centre', fixed: f });
      }
    } else if (Math.abs(f.skew) < 1e-12) {
      const sin = Math.sin(f.rotationDeg * RAD), cos = Math.cos(f.rotationDeg * RAD);
      const axis = toWorld(f, { x: 0, y: 0 });
      if (Math.abs(sin) < 1e-9 && close(axis.x)) {
        f = { ...f, x: f.x - axis.x };
        out.push({ id: f.id, kind: 'centre', fixed: f });
      } else if (Math.abs(cos) < 1e-9 && close(axis.y)) {
        f = { ...f, y: f.y - axis.y };
        out.push({ id: f.id, kind: 'centre', fixed: f });
      }
    }
    // an isosceles apex angle a hair off a special one: the width is corrected, the height kept
    // (not for a triangle already set exactly by its corners, such as the Sri Yantra's: its angles are what they must be)
    if (f.lock === 'isosceles' && !keepAngle.has(f.id)) {
      const ang = (2 * Math.atan(f.w / 2 / f.h)) / RAD;
      const sp = SPECIAL_APEX.find((d) => Math.abs(d - ang) < 0.8 && Math.abs(d - ang) > 1e-7);
      if (sp !== undefined) {
        const fit = fitTriangle(f, { apex: { kind: 'keep' }, base: { kind: 'keep' }, width: { kind: 'angle', deg: sp } });
        if (fit.shape) { f = fit.shape; out.push({ id: f.id, kind: 'angle', fixed: f }); }
      }
    }
  }
  return out;
}

function shapeMiddle(f: ShapeFigure): Pt {
  if (!isTriangle(f)) return { x: f.x, y: f.y };
  const fr = frameOf(f);
  // centroid of the three corners, in the drawing
  const c = { x: (fr.p + (fr.p - fr.kL * fr.w) + (fr.p + fr.kR * fr.w)) / 3, y: (fr.a + 2 * fr.b) / 3 };
  return toWorld(f, c);
}

function rotateAbout(f: ShapeFigure, c: Pt, deg: number): ShapeFigure {
  const v = rot({ x: f.x - c.x, y: f.y - c.y }, deg);
  return { ...f, x: c.x + v.x, y: c.y + v.y, rotationDeg: f.rotationDeg + deg };
}
