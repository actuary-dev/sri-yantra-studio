/**
 * Takes a finished drawing apart into the pieces a person sees:
 *  - AREAS: every space enclosed by lines, circles or petals (with holes where
 *    something sits inside without touching);
 *  - PIECES: every stretch of line between two corners or crossings;
 *  - MARKS: solid dots such as the bindu.
 *
 * It works on the drawn primitives themselves, so it needs to know nothing about
 * the kind of figure, and what can be tapped is always exactly what is visible.
 *
 * Names must survive edits: a line is named after the primitive it came from, a
 * piece after the lines it runs between, an area after the lines around it. When
 * a name no longer exists the stored position is used instead (see paint.ts).
 */
import type { PathCmd, Prim } from './types';
import type { Pt } from './planar';

/** Two points closer than this are one point (about 0.02 mm on a 300 mm piece). */
const TOL = 2e-4;
const MAX_LINES = 6000;
const TAU = Math.PI * 2;

type Cubic = [Pt, Pt, Pt, Pt];

export interface SrcLine {
  id: string;
  layer: string;
  /** index into the linework */
  prim: number;
  /** number of the sub-path inside the primitive */
  sub: number;
  kind: 'seg' | 'circle' | 'curve';
  a: Pt;
  b: Pt;
  /** circles */
  c: Pt;
  r: number;
  /** curves */
  curves: Cubic[];
  closed: boolean;
  /** largest parameter value: 1 for segments and circles, number of cubics for curves */
  U: number;
  /** flattened, with the parameter at every point; a closed line repeats its first point */
  pts: Pt[];
  us: number[];
  box: [number, number, number, number];
  /** not drawn; only closes an area (the foot of a petal) */
  virtual: boolean;
}

export interface Edge {
  v0: number;
  v1: number;
  /** the lines it lies on (more than one where lines coincide) */
  srcs: { line: number; u0: number; u1: number }[];
  /** v0 → v1 */
  pts: Pt[];
  mid: Pt;
  virtual: boolean;
  /** covered by a fill drawn later */
  hidden: boolean;
}

export interface Piece {
  line: number;
  u0: number;
  u1: number;
  edge: number;
  /** names of the other lines met at each end */
  key: string;
  /** middle, as a fraction of the whole line */
  t: number;
}

export interface Area {
  key: string;
  pts: Pt[];
  holes: Pt[][];
  /** exact outline (outer loop, then holes wound the other way) */
  d: PathCmd[];
  area: number;
  /** centre of gravity */
  cx: number;
  cy: number;
  /** straight corners on the outer loop; 0 when it has curves */
  corners: number;
  /** edges around it, outer loop first */
  edges: number[];
  box: [number, number, number, number];
}

export interface Mark {
  key: string;
  prim: number;
  cx: number;
  cy: number;
  r: number;
}

export interface Parts {
  lines: SrcLine[];
  verts: Pt[];
  edges: Edge[];
  areas: Area[];
  marks: Mark[];
  /** pieces of each line, in order along it */
  pieces: Piece[][];
  /** how far something can be from where it is stored and still be meant */
  lineIndex: Map<string, number>;
}

/* ---------------------------------------------------------- small geometry */

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function cubicAt([p0, p1, p2, p3]: Cubic, t: number): Pt {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

function splitCubic([p0, p1, p2, p3]: Cubic, t: number): [Cubic, Cubic] {
  const a = lerp(p0, p1, t), b = lerp(p1, p2, t), c = lerp(p2, p3, t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t);
  return [[p0, a, d, f], [f, e, c, p3]];
}

function subCubic(q: Cubic, ta: number, tb: number): Cubic {
  let cur = q;
  if (tb < 1) cur = splitCubic(cur, tb)[0];
  if (ta > 0 && tb > 0) cur = splitCubic(cur, ta / tb)[1];
  return cur;
}

export function inLoop(p: Pt, loop: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Nearest point of a segment, with its fraction. */
function nearSeg(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
}

function distToLoop(p: Pt, loop: Pt[]): number {
  let d = Infinity;
  for (let i = 0; i < loop.length; i++) d = Math.min(d, nearSeg(p, loop[i], loop[(i + 1) % loop.length]).d);
  return d;
}

function loopArea(l: Pt[]): { area: number; cx: number; cy: number } {
  let s = 0, cx = 0, cy = 0;
  for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length], w = p.x * q.y - q.x * p.y;
    s += w;
    cx += (p.x + q.x) * w;
    cy += (p.y + q.y) * w;
  }
  return Math.abs(s) < 1e-14 ? { area: 0, cx: l[0]?.x ?? 0, cy: l[0]?.y ?? 0 } : { area: s / 2, cx: cx / (3 * s), cy: cy / (3 * s) };
}

function boxOf(pts: Pt[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of pts) {
    if (p.x < a) a = p.x;
    if (p.y < b) b = p.y;
    if (p.x > c) c = p.x;
    if (p.y > d) d = p.y;
  }
  return [a, b, c, d];
}

const boxesMeet = (A: number[], B: number[], e: number) => A[0] <= B[2] + e && B[0] <= A[2] + e && A[1] <= B[3] + e && B[1] <= A[3] + e;

/** Short stable name for a long one. */
export function hashName(s: string): string {
  let a = 0x811c9dc5 | 0, b = 5381 | 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/* ------------------------------------------------------------ source lines */

export function pointAt(l: SrcLine, u: number): Pt {
  if (l.kind === 'seg') return lerp(l.a, l.b, u);
  if (l.kind === 'circle') return { x: l.c.x + l.r * Math.cos(u * TAU), y: l.c.y + l.r * Math.sin(u * TAU) };
  const k = l.closed ? ((u % l.U) + l.U) % l.U : Math.max(0, Math.min(l.U, u));
  const i = Math.min(l.curves.length - 1, Math.floor(k));
  return cubicAt(l.curves[i], k - i);
}

/** Exact drawing commands for part of a line (without the leading M). u1 may be smaller than u0: drawn backwards. */
export function drawRange(l: SrcLine, u0: number, u1: number): PathCmd[] {
  if (l.kind === 'seg') {
    const p = lerp(l.a, l.b, u1);
    return [['L', p.x, p.y]];
  }
  if (l.kind === 'circle') {
    const n = Math.max(1, Math.ceil(Math.abs(u1 - u0) * 8 - 1e-9));
    const out: PathCmd[] = [];
    for (let i = 0; i < n; i++) {
      const a = (u0 + ((u1 - u0) * i) / n) * TAU, b = (u0 + ((u1 - u0) * (i + 1)) / n) * TAU;
      const k = (4 / 3) * Math.tan((b - a) / 4) * l.r;
      out.push([
        'C',
        l.c.x + l.r * Math.cos(a) - k * Math.sin(a), l.c.y + l.r * Math.sin(a) + k * Math.cos(a),
        l.c.x + l.r * Math.cos(b) + k * Math.sin(b), l.c.y + l.r * Math.sin(b) - k * Math.cos(b),
        l.c.x + l.r * Math.cos(b), l.c.y + l.r * Math.sin(b),
      ]);
    }
    return out;
  }
  if (u1 < u0) {
    // forwards, then reversed
    const start = pointAt(l, u1);
    const fwd = drawRange(l, u1, u0);
    const nodes: Pt[] = [start];
    for (const c of fwd) if (c[0] === 'C') nodes.push({ x: c[1], y: c[2] }, { x: c[3], y: c[4] }, { x: c[5], y: c[6] });
    const out: PathCmd[] = [];
    for (let i = nodes.length - 1; i >= 3; i -= 3) out.push(['C', nodes[i - 1].x, nodes[i - 1].y, nodes[i - 2].x, nodes[i - 2].y, nodes[i - 3].x, nodes[i - 3].y]);
    return out;
  }
  const out: PathCmd[] = [];
  const n = l.curves.length;
  for (let k = Math.floor(u0 + 1e-9); k < u1 - 1e-9; k++) {
    const q = subCubic(l.curves[((k % n) + n) % n], Math.max(0, u0 - k), Math.min(1, u1 - k));
    out.push(['C', q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y]);
  }
  return out;
}

function flatten(l: SrcLine): void {
  const pts: Pt[] = [], us: number[] = [];
  if (l.kind === 'seg') {
    pts.push(l.a, l.b);
    us.push(0, 1);
  } else if (l.kind === 'circle') {
    const n = Math.max(48, Math.min(360, Math.round(l.r * 360)));
    for (let i = 0; i <= n; i++) {
      us.push(i / n);
      pts.push(pointAt(l, i === n ? 0 : i / n));
    }
  } else {
    const per = l.curves.length > 24 ? 8 : 20;
    l.curves.forEach((q, k) => {
      for (let i = k === 0 ? 0 : 1; i <= per; i++) {
        pts.push(cubicAt(q, i / per));
        us.push(k + i / per);
      }
    });
    if (l.closed) pts[pts.length - 1] = pts[0];
  }
  l.pts = pts;
  l.us = us;
  l.box = boxOf(pts);
}

/** Parallel inner copies of an outline: decoration, not borders of areas. */
const DECOR = /^(polygon|triangle|shape):(?:\d+:)*([1-9]\d*)$/;
const SHARP = Math.cos((18 * Math.PI) / 180);

export function isStroke(p: Prim): p is Extract<Prim, { kind: 'path' | 'circle' }> {
  return p.kind !== 'text' && p.layer !== 'guides' && p.layer !== 'text' && p.layer !== 'paint' && !!p.paint.stroke && p.paint.strokeMm > 0;
}

export function isDecor(p: Prim): boolean {
  const m = p.role ? DECOR.exec(p.role) : null;
  return !!m && (p.layer === 'triangles' || p.layer.startsWith('fig:'));
}

/** Break one primitive into its straight sides, circles and smooth curves. */
function linesOf(p: Extract<Prim, { kind: 'path' | 'circle' }>, prim: number, name: string): SrcLine[] {
  const out: SrcLine[] = [];
  const O = { x: 0, y: 0 };
  const base = { layer: p.layer, prim, a: O, b: O, c: O, r: 0, curves: [] as Cubic[], closed: false, U: 1, pts: [], us: [], box: [0, 0, 0, 0] as [number, number, number, number], virtual: false };
  if (p.kind === 'circle') {
    out.push({ ...base, id: `${name}#0`, sub: 0, kind: 'circle', c: { x: p.cx, y: p.cy }, r: p.r, closed: true });
  } else {
    let cur: Pt | null = null, start: Pt | null = null, sub = -1;
    let chain: Cubic[] = [];
    const flush = (closed = false) => {
      if (!chain.length) return;
      // a whole petal is cut at its tip so that each side is a line of its own
      const halves: Cubic[][] = /^petal:/.test(p.role ?? '') && chain.length > 1 && chain.length % 2 === 0 ? [chain.slice(0, chain.length / 2), chain.slice(chain.length / 2)] : [chain];
      for (const h of halves)
        out.push({ ...base, id: `${name}#${out.length}`, sub, kind: 'curve', curves: h, U: h.length, a: h[0][0], b: h[h.length - 1][3], closed: closed && halves.length === 1 });
      chain = [];
    };
    const seg = (a: Pt, b: Pt) => {
      flush();
      if (dist(a, b) > 1e-9) out.push({ ...base, id: `${name}#${out.length}`, sub, kind: 'seg', a, b });
    };
    const smooth = (q: Cubic): boolean => {
      if (!chain.length) return true;
      const last = chain[chain.length - 1];
      const d = (from: Pt, to: Pt, alt: Pt): Pt => (dist(from, to) > 1e-9 ? { x: to.x - from.x, y: to.y - from.y } : { x: to.x - alt.x, y: to.y - alt.y });
      const a = d(last[2], last[3], last[1]);
      const b = dist(q[0], q[1]) > 1e-9 ? { x: q[1].x - q[0].x, y: q[1].y - q[0].y } : { x: q[2].x - q[0].x, y: q[2].y - q[0].y };
      const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
      return la < 1e-12 || lb < 1e-12 || (a.x * b.x + a.y * b.y) / (la * lb) > SHARP;
    };
    for (const c of p.d) {
      if (c[0] === 'M') {
        flush();
        cur = start = { x: c[1], y: c[2] };
        sub++;
      } else if (!cur || !start) continue;
      else if (c[0] === 'L') {
        const q = { x: c[1], y: c[2] };
        seg(cur, q);
        cur = q;
      } else if (c[0] === 'Z') {
        if (dist(cur, start) > 1e-9) seg(cur, start);
        else {
          const first = out.findIndex((l) => l.sub === sub);
          flush(first < 0 && chain.length > 0);
        }
        cur = start;
      } else {
        const end: Pt = c[0] === 'Q' ? { x: c[3], y: c[4] } : { x: c[5], y: c[6] };
        const q: Cubic =
          c[0] === 'Q'
            ? [cur, lerp(cur, { x: c[1], y: c[2] }, 2 / 3), lerp(end, { x: c[1], y: c[2] }, 2 / 3), end]
            : [cur, { x: c[1], y: c[2] }, { x: c[3], y: c[4] }, end];
        if (!smooth(q)) flush();
        chain.push(q);
        cur = end;
      }
    }
    flush();
  }
  for (const l of out) flatten(l);
  return out;
}

export function primNames(prims: Prim[]): string[] {
  const seen = new Map<string, number>();
  return prims.map((p) => {
    const k = `${p.layer}/${p.role ?? ''}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n ? `${k}@${n}` : k;
  });
}

/* ------------------------------------------------------------ crossings */

interface Ev {
  u: number;
  v: number;
}

function collect(lines: SrcLine[], add: (line: number, u: number, p: Pt) => void): void {
  const E = 1e-9;
  /** where p sits on line i, when it is within TOL of it */
  const locate = (l: SrcLine, p: Pt): number | null => {
    if (p.x < l.box[0] - TOL || p.x > l.box[2] + TOL || p.y < l.box[1] - TOL || p.y > l.box[3] + TOL) return null;
    if (l.kind === 'circle') {
      if (Math.abs(dist(p, l.c) - l.r) > TOL) return null;
      const a = Math.atan2(p.y - l.c.y, p.x - l.c.x) / TAU;
      return a < 0 ? a + 1 : a;
    }
    let best = TOL, u: number | null = null;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const n = nearSeg(p, l.pts[i], l.pts[i + 1]);
      if (n.d < best) {
        best = n.d;
        u = l.us[i] + (l.us[i + 1] - l.us[i]) * n.t;
      }
    }
    return u;
  };
  const segCircle = (a: Pt, b: Pt, c: Pt, r: number): { t: number; p: Pt }[] => {
    const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.x, fy = a.y - c.y;
    const A = dx * dx + dy * dy, len = Math.sqrt(A);
    if (len < 1e-12) return [];
    const t0 = -(fx * dx + fy * dy) / A;
    const foot = { x: a.x + dx * t0, y: a.y + dy * t0 };
    const h = dist(foot, c);
    const slack = TOL / len;
    if (Math.abs(h - r) <= TOL * 0.5) return t0 >= -slack && t0 <= 1 + slack ? [{ t: Math.max(0, Math.min(1, t0)), p: foot }] : []; // touching
    if (h > r) return [];
    const w = Math.sqrt(r * r - h * h) / len;
    return [t0 - w, t0 + w].filter((t) => t >= -E && t <= 1 + E).map((t) => ({ t: Math.max(0, Math.min(1, t)), p: { x: a.x + dx * t, y: a.y + dy * t } }));
  };
  const angleU = (l: SrcLine, p: Pt) => {
    const a = Math.atan2(p.y - l.c.y, p.x - l.c.x) / TAU;
    return a < 0 ? a + 1 : a;
  };

  const pair = (i: number, j: number) => {
    const A = lines[i], B = lines[j];
    if (A.kind === 'circle' && B.kind === 'circle') {
      const d = dist(A.c, B.c);
      if (d < 1e-9) return; // concentric
      let pts: Pt[] = [];
      const ux = (B.c.x - A.c.x) / d, uy = (B.c.y - A.c.y) / d;
      if (Math.abs(d - (A.r + B.r)) <= TOL) pts = [{ x: A.c.x + ux * A.r, y: A.c.y + uy * A.r }];
      else if (Math.abs(d - Math.abs(A.r - B.r)) <= TOL) {
        const s = A.r > B.r ? 1 : -1;
        pts = [{ x: A.c.x + s * ux * A.r, y: A.c.y + s * uy * A.r }];
      } else if (d < A.r + B.r && d > Math.abs(A.r - B.r)) {
        const x = (d * d + A.r * A.r - B.r * B.r) / (2 * d), h = Math.sqrt(Math.max(0, A.r * A.r - x * x));
        pts = [{ x: A.c.x + ux * x - uy * h, y: A.c.y + uy * x + ux * h }, { x: A.c.x + ux * x + uy * h, y: A.c.y + uy * x - ux * h }];
      }
      for (const p of pts) {
        add(i, angleU(A, p), p);
        add(j, angleU(B, p), p);
      }
      return;
    }
    if (A.kind === 'circle' || B.kind === 'circle') {
      const [ci, oi] = A.kind === 'circle' ? [i, j] : [j, i];
      const C = lines[ci], O = lines[oi];
      for (let k = 0; k + 1 < O.pts.length; k++)
        for (const x of segCircle(O.pts[k], O.pts[k + 1], C.c, C.r)) {
          add(ci, angleU(C, x.p), x.p);
          add(oi, O.us[k] + (O.us[k + 1] - O.us[k]) * x.t, x.p);
        }
    } else {
      for (let k = 0; k + 1 < A.pts.length; k++) {
        const p1 = A.pts[k], p2 = A.pts[k + 1];
        const x0 = Math.min(p1.x, p2.x) - TOL, x1 = Math.max(p1.x, p2.x) + TOL, y0 = Math.min(p1.y, p2.y) - TOL, y1 = Math.max(p1.y, p2.y) + TOL;
        if (x0 > B.box[2] || x1 < B.box[0] || y0 > B.box[3] || y1 < B.box[1]) continue;
        for (let m = 0; m + 1 < B.pts.length; m++) {
          const p3 = B.pts[m], p4 = B.pts[m + 1];
          if ((p3.x < x0 && p4.x < x0) || (p3.x > x1 && p4.x > x1) || (p3.y < y0 && p4.y < y0) || (p3.y > y1 && p4.y > y1)) continue;
          const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
          if (Math.abs(d) < 1e-14) continue;
          const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
          const s = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
          if (t < -E || t > 1 + E || s < -E || s > 1 + E) continue;
          const q = { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
          add(i, A.us[k] + (A.us[k + 1] - A.us[k]) * t, q);
          add(j, B.us[m] + (B.us[m + 1] - B.us[m]) * s, q);
        }
      }
    }
    // line ends that stop on the other line
    for (const [p, q, k, l] of [[A, B, i, j], [B, A, j, i]] as [SrcLine, SrcLine, number, number][]) {
      if (p.closed) continue;
      for (const [pt, u] of [[p.pts[0], 0], [p.pts[p.pts.length - 1], p.U]] as [Pt, number][]) {
        const at = locate(q, pt);
        if (at !== null) {
          add(k, u, pt);
          add(l, at, pt);
        }
      }
    }
  };
  // sweep left to right so that only lines near each other are compared
  const order = lines.map((_, i) => i).sort((a, b) => lines[a].box[0] - lines[b].box[0]);
  let active: number[] = [];
  for (const i of order) {
    const b = lines[i].box;
    active = active.filter((j) => lines[j].box[2] >= b[0] - TOL);
    for (const j of active) if (boxesMeet(lines[j].box, b, TOL)) pair(i, j);
    active.push(i);
  }
}

/* ----------------------------------------------------------------- build */

const EMPTY: Parts = { lines: [], verts: [], edges: [], areas: [], marks: [], pieces: [], lineIndex: new Map() };

function petalFeet(prims: Prim[], lines: SrcLine[]): SrcLine[] {
  const out: SrcLine[] = [];
  const real = lines.filter((l) => l.kind === 'circle' && Math.hypot(l.c.x, l.c.y) < 1e-6).map((l) => l.r);
  prims.forEach((p, prim) => {
    if (p.kind !== 'path' || !/^petal:\d+$/.test(p.role ?? '') || !isStroke(p)) return;
    const first = p.d[0], last = p.d[p.d.length - 1];
    if (first[0] !== 'M' || (last[0] !== 'C' && last[0] !== 'L')) return;
    const a = { x: first[1], y: first[2] }, b = last[0] === 'C' ? { x: last[5], y: last[6] } : { x: last[1], y: last[2] };
    const r = Math.hypot(a.x, a.y);
    if (Math.abs(Math.hypot(b.x, b.y) - r) > 1e-4 || real.some((q) => Math.abs(q - r) < TOL)) return;
    const a0 = Math.atan2(a.y, a.x);
    let sweep = Math.atan2(b.y, b.x) - a0;
    while (sweep > Math.PI) sweep -= TAU;
    while (sweep < -Math.PI) sweep += TAU;
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / 0.7));
    const curves: Cubic[] = [];
    for (let i = 0; i < n; i++) {
      const s = a0 + (sweep * i) / n, e = a0 + (sweep * (i + 1)) / n, k = (4 / 3) * Math.tan((e - s) / 4) * r;
      curves.push([
        { x: r * Math.cos(s), y: r * Math.sin(s) },
        { x: r * Math.cos(s) - k * Math.sin(s), y: r * Math.sin(s) + k * Math.cos(s) },
        { x: r * Math.cos(e) + k * Math.sin(e), y: r * Math.sin(e) - k * Math.cos(e) },
        { x: r * Math.cos(e), y: r * Math.sin(e) },
      ]);
    }
    const l: SrcLine = {
      id: `${p.layer}/${p.role}/foot`, layer: p.layer, prim, sub: -1, kind: 'curve', a, b, c: { x: 0, y: 0 }, r: 0, curves, closed: false, U: n,
      pts: [], us: [], box: [0, 0, 0, 0], virtual: true,
    };
    flatten(l);
    out.push(l);
  });
  return out;
}

function build(prims: Prim[]): Parts {
  const names = primNames(prims);
  const lines: SrcLine[] = [];
  prims.forEach((p, i) => {
    if (!isStroke(p) || isDecor(p)) return;
    for (const l of linesOf(p, i, names[i])) lines.push(l);
  });
  lines.push(...petalFeet(prims, lines));

  // solid dots
  const strokeRoles = new Set(prims.filter(isStroke).map((p) => `${p.layer}/${p.role ?? ''}`));
  const marks: Mark[] = [];
  prims.forEach((p, i) => {
    if (p.kind !== 'circle' || p.paint.stroke || !p.paint.fill) return;
    if (p.layer === 'bindu' || (/^bead:/.test(p.role ?? '') && !strokeRoles.has(`${p.layer}/${p.role}`))) marks.push({ key: `mark:${names[i]}`, prim: i, cx: p.cx, cy: p.cy, r: p.r });
  });
  if (!lines.length || lines.length > MAX_LINES) return { ...EMPTY, marks, lineIndex: new Map() };

  /* -- corners and crossings, merged within TOL */
  const verts: Pt[] = [];
  const grid = new Map<string, number[]>();
  const cell = TOL * 2;
  const vid = (p: Pt): number => {
    const gx = Math.round(p.x / cell), gy = Math.round(p.y / cell);
    let best = -1, bd = TOL;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const list = grid.get(`${gx + dx},${gy + dy}`);
        if (list) for (const i of list) {
          const d = dist(verts[i], p);
          if (d < bd) { bd = d; best = i; }
        }
      }
    if (best >= 0) return best;
    verts.push({ x: p.x, y: p.y });
    const k = `${gx},${gy}`, list = grid.get(k);
    if (list) list.push(verts.length - 1);
    else grid.set(k, [verts.length - 1]);
    return verts.length - 1;
  };
  const evs: Ev[][] = lines.map(() => []);
  lines.forEach((l, i) => {
    if (l.closed) return;
    evs[i].push({ u: 0, v: vid(l.pts[0]) }, { u: l.U, v: vid(l.pts[l.pts.length - 1]) });
  });
  collect(lines, (i, u, p) => evs[i].push({ u, v: vid(p) }));

  /* -- pieces */
  const edges: Edge[] = [];
  const between = new Map<string, number[]>();
  const pieces: Piece[][] = lines.map(() => []);
  const linesAt: Set<number>[] = verts.map(() => new Set<number>());
  const touch = (v: number, l: number) => {
    while (linesAt.length <= v) linesAt.push(new Set());
    linesAt[v].add(l);
  };
  const rangePts = (l: SrcLine, u0: number, u1: number, v0: number, v1: number): Pt[] => {
    const out: Pt[] = [verts[v0]];
    if (l.kind !== 'seg') {
      const eps = l.U * 1e-5;
      for (let turn = 0; turn < 2; turn++)
        for (let k = 0; k < l.us.length - (l.closed ? 1 : 0); k++) {
          const u = l.us[k] + turn * l.U;
          if (u > u0 + eps && u < u1 - eps) out.push(l.pts[k]);
        }
    }
    out.push(verts[v1]);
    return out;
  };
  const midOf = (pts: Pt[]): Pt => {
    let L = 0;
    for (let i = 0; i + 1 < pts.length; i++) L += dist(pts[i], pts[i + 1]);
    let half = L / 2;
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = dist(pts[i], pts[i + 1]);
      if (half <= d && d > 0) return lerp(pts[i], pts[i + 1], half / d);
      half -= d;
    }
    return pts[0];
  };

  lines.forEach((l, li) => {
    let list = evs[li].sort((p, q) => p.u - q.u);
    // one entry per vertex along the line
    const clean: Ev[] = [];
    for (const e of list) if (!clean.length || clean[clean.length - 1].v !== e.v) clean.push(e);
    if (l.closed && clean.length > 1 && clean[0].v === clean[clean.length - 1].v) clean.pop();
    if (!l.closed && clean.length && clean[0].u > 0) clean[0] = { ...clean[0], u: 0 };
    if (!l.closed && clean.length && clean[clean.length - 1].u < l.U) clean[clean.length - 1] = { ...clean[clean.length - 1], u: l.U };
    list = clean;
    if (l.closed && !list.length) list = [{ u: 0, v: vid(l.pts[0]) }];
    const runs: [Ev, Ev][] = [];
    for (let k = 0; k + 1 < list.length; k++) runs.push([list[k], list[k + 1]]);
    if (l.closed) runs.push([list[list.length - 1], { u: list[0].u + l.U, v: list[0].v }]);
    for (const [e0, e1] of runs) {
      const pts = rangePts(l, e0.u, e1.u, e0.v, e1.v);
      const mid = midOf(pts);
      const k = e0.v < e1.v ? `${e0.v},${e1.v}` : `${e1.v},${e0.v}`;
      const same = between.get(k)?.find((ei) => dist(edges[ei].mid, mid) < TOL * 3);
      touch(e0.v, li);
      touch(e1.v, li);
      let ei = same;
      if (ei === undefined) {
        ei = edges.length;
        edges.push({ v0: e0.v, v1: e1.v, srcs: [], pts, mid, virtual: true, hidden: false });
        const lst = between.get(k);
        if (lst) lst.push(ei);
        else between.set(k, [ei]);
      }
      edges[ei].srcs.push({ line: li, u0: e0.u, u1: e1.u });
      if (!l.virtual) edges[ei].virtual = false;
      pieces[li].push({ line: li, u0: e0.u, u1: e1.u, edge: ei, key: '', t: (((e0.u + e1.u) / 2 / l.U) % 1 + 1) % 1 });
    }
  });
  const sig = (v: number, self: number) =>
    [...(linesAt[v] ?? [])].filter((x) => x !== self).map((x) => lines[x].id).sort().join('+');
  pieces.forEach((ps, li) => {
    for (const p of ps) {
      const e = edges[p.edge];
      const s = e.srcs.find((x) => x.line === li)!;
      void s;
      // ends in the order they come along this line
      const a0 = pointAt(lines[li], p.u0);
      const first = dist(a0, verts[e.v0]) <= dist(a0, verts[e.v1]) ? e.v0 : e.v1;
      const second = first === e.v0 ? e.v1 : e.v0;
      p.key = hashName(`${sig(first, li)}>${sig(second, li)}`);
    }
  });

  /* -- lines covered by a fill that is drawn over them */
  const fills = prims
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.kind !== 'text' && p.paint.fill && p.layer !== 'bindu' && p.layer !== 'guides' && !/^bead:/.test(p.role ?? ''))
    .map(({ p, i }) => {
      const loops: Pt[][] = [];
      if (p.kind === 'circle') {
        const q: Pt[] = [];
        for (let k = 0; k < 96; k++) q.push({ x: p.cx + p.r * Math.cos((k / 96) * TAU), y: p.cy + p.r * Math.sin((k / 96) * TAU) });
        loops.push(q);
      } else if (p.kind === 'path') for (const l of linesOf({ ...p, paint: { ...p.paint, stroke: '#000', strokeMm: 1 } }, i, '').reduce((m, l) => m.set(l.sub, [...(m.get(l.sub) ?? []), ...l.pts.slice(0, -1)]), new Map<number, Pt[]>()).values()) loops.push(l);
      return { i, loops, box: boxOf(loops.flat()) };
    });
  if (fills.length) {
    const inside = (q: Pt, f: (typeof fills)[number]) => {
      if (q.x < f.box[0] || q.x > f.box[2] || q.y < f.box[1] || q.y > f.box[3]) return false;
      return f.loops.some((l) => l.length > 2 && inLoop(q, l) && distToLoop(q, l) > 2e-3);
    };
    for (const e of edges) {
      let top = -1;
      for (const s of e.srcs) if (!lines[s.line].virtual) top = Math.max(top, lines[s.line].prim);
      if (top >= 0) e.hidden = fills.some((f) => f.i > top && inside(e.mid, f));
    }
  }

  /* -- areas: walk around every face of the network, leaving out loose ends */
  const alive = edges.map((e) => !e.hidden);
  const deg = new Array<number>(verts.length).fill(0);
  const at: number[][] = verts.map(() => []);
  edges.forEach((e, i) => {
    if (!alive[i]) return;
    deg[e.v0]++;
    deg[e.v1]++;
    at[e.v0].push(i);
    at[e.v1].push(i);
  });
  const stack = verts.map((_, i) => i).filter((v) => deg[v] === 1);
  while (stack.length) {
    const v = stack.pop() as number;
    if (deg[v] !== 1) continue;
    const ei = at[v].find((i) => alive[i]);
    if (ei === undefined) continue;
    alive[ei] = false;
    const e = edges[ei], w = e.v0 === v ? e.v1 : e.v0;
    deg[v]--;
    deg[w]--;
    if (deg[w] === 1) stack.push(w);
  }
  /** direction in which half-edge h (2·edge, +1 = backwards) leaves its vertex */
  const along = (pts: Pt[], back: boolean): number => {
    const n = pts.length, get = (i: number) => (back ? pts[n - 1 - i] : pts[i]);
    let L = 0;
    for (let i = 0; i + 1 < n; i++) L += dist(pts[i], pts[i + 1]);
    let want = n === 2 ? L : Math.min(L * 0.45, 0.03);
    const p0 = get(0);
    for (let i = 0; i + 1 < n; i++) {
      const a = get(i), b = get(i + 1), d = dist(a, b);
      if (want <= d && d > 0) {
        const q = lerp(a, b, want / d);
        return Math.atan2(q.y - p0.y, q.x - p0.x);
      }
      want -= d;
    }
    const q = get(n - 1);
    return Math.atan2(q.y - p0.y, q.x - p0.x);
  };
  const out: number[][] = verts.map(() => []);
  const ang: number[] = [];
  edges.forEach((e, i) => {
    if (!alive[i]) return;
    ang[2 * i] = along(e.pts, false);
    ang[2 * i + 1] = along(e.pts, true);
    out[e.v0].push(2 * i);
    out[e.v1].push(2 * i + 1);
  });
  const posn = new Map<number, number>();
  for (const l of out) {
    l.sort((p, q) => ang[p] - ang[q] || p - q);
    l.forEach((h, i) => posn.set(h, i));
  }
  const headOf = (h: number) => (h & 1 ? edges[h >> 1].v0 : edges[h >> 1].v1);
  const seen = new Set<number>();
  const cycles: number[][] = [];
  for (const l of out)
    for (const h0 of l) {
      if (seen.has(h0)) continue;
      const cyc: number[] = [];
      let h = h0;
      while (!seen.has(h)) {
        seen.add(h);
        cyc.push(h);
        const lst = out[headOf(h)];
        h = lst[((posn.get(h ^ 1) as number) - 1 + lst.length) % lst.length];
      }
      cycles.push(cyc);
    }
  const loopPts = (cyc: number[]): Pt[] => {
    const q: Pt[] = [];
    for (const h of cyc) {
      const p = edges[h >> 1].pts;
      if (h & 1) for (let i = p.length - 1; i > 0; i--) q.push(p[i]);
      else for (let i = 0; i + 1 < p.length; i++) q.push(p[i]);
    }
    return q;
  };
  const comp = new Array<number>(verts.length).fill(-1);
  verts.forEach((_, s) => {
    if (comp[s] >= 0 || !out[s].length) return;
    const st = [s];
    comp[s] = s;
    while (st.length) {
      const v = st.pop() as number;
      for (const h of out[v]) {
        const w = headOf(h);
        if (comp[w] < 0) {
          comp[w] = s;
          st.push(w);
        }
      }
    }
  });
  const cycData = cycles.map((cyc) => {
    const pts = loopPts(cyc);
    return { cyc, pts, ...loopArea(pts), box: boxOf(pts), comp: comp[headOf(cyc[0])] };
  });
  const inner = cycData.filter((c) => c.area > 1e-9);
  const outer = cycData.filter((c) => c.area < -1e-9);
  const holesOf = new Map<(typeof inner)[number], (typeof outer)[number][]>();
  for (const o of outer) {
    const q = o.pts[0];
    let best: (typeof inner)[number] | null = null;
    for (const f of inner) {
      if (f.comp === o.comp || q.x < f.box[0] || q.x > f.box[2] || q.y < f.box[1] || q.y > f.box[3]) continue;
      if ((!best || f.area < best.area) && inLoop(q, f.pts)) best = f;
    }
    if (best) holesOf.set(best, [...(holesOf.get(best) ?? []), o]);
  }
  const cmds = (cyc: number[]): PathCmd[] => {
    const h0 = cyc[0], s = edges[h0 >> 1], start = h0 & 1 ? verts[s.v1] : verts[s.v0];
    const d: PathCmd[] = [['M', start.x, start.y]];
    for (const h of cyc) {
      const e = edges[h >> 1], src = e.srcs[0], l = lines[src.line];
      const end = verts[headOf(h)];
      if (l.kind === 'seg') d.push(['L', end.x, end.y]);
      else {
        const part = h & 1 ? drawRange(l, src.u1, src.u0) : drawRange(l, src.u0, src.u1);
        const last = part[part.length - 1];
        if (last && last[0] === 'C') {
          last[5] = end.x;
          last[6] = end.y;
        }
        d.push(...part);
      }
    }
    d.push(['Z']);
    return d;
  };
  const areas: Area[] = [];
  for (const f of inner) {
    // slivers thinner than the merging distance are not something anyone can see or tap
    let per = 0;
    for (let i = 0; i < f.pts.length; i++) per += dist(f.pts[i], f.pts[(i + 1) % f.pts.length]);
    if (f.area / per < TOL * 2) continue;
    const ids: string[] = [];
    let curved = false, corners = 0;
    for (const h of f.cyc) {
      const l = lines[edges[h >> 1].srcs[0].line];
      if (l.kind !== 'seg') curved = true;
      if (ids[ids.length - 1] !== l.id) {
        ids.push(l.id);
        corners++;
      }
    }
    if (ids.length > 1 && ids[0] === ids[ids.length - 1]) {
      ids.pop();
      corners--;
    }
    // start the list at its smallest name, so that it does not matter where the walk began
    let k = 0;
    for (let i = 1; i < ids.length; i++) if (ids[i] < ids[k]) k = i;
    const holes = holesOf.get(f) ?? [];
    let a = f.area, mx = f.cx * f.area, my = f.cy * f.area;
    for (const h of holes) {
      a += h.area;
      mx += h.cx * h.area;
      my += h.cy * h.area;
    }
    areas.push({
      key: hashName([...ids.slice(k), ...ids.slice(0, k)].join('|')),
      pts: f.pts,
      holes: holes.map((h) => h.pts),
      d: [...cmds(f.cyc), ...holes.flatMap((h) => cmds(h.cyc))],
      area: Math.max(a, 1e-9),
      cx: a > 1e-9 ? mx / a : f.cx,
      cy: a > 1e-9 ? my / a : f.cy,
      corners: curved ? 0 : corners,
      edges: [...new Set(f.cyc.map((h) => h >> 1))],
      box: f.box,
    });
  }
  areas.sort((p, q) => p.area - q.area);
  return { lines, verts, edges, areas, marks, pieces, lineIndex: new Map(lines.map((l, i) => [l.id, i])) };
}

/* --------------------------------------------------------------- caching */

const byRef = new WeakMap<Prim[], Parts>();
let recent: { sig: string; parts: Parts }[] = [];

/** Cheap fingerprint of everything that decides the parts. */
function fingerprint(prims: Prim[]): string {
  let a = 7, b = 0x811c9dc5 | 0;
  const num = (v: number) => {
    const q = Math.round(v * 1e7) | 0;
    a = (Math.imul(a, 31) + q) | 0;
    b = Math.imul(b ^ q, 16777619);
  };
  const str = (s: string) => {
    for (let i = 0; i < s.length; i++) num(s.charCodeAt(i) / 1e7);
  };
  for (const p of prims) {
    if (p.kind === 'text' || p.layer === 'guides') continue;
    str(p.layer);
    str(p.role ?? '');
    num((p.paint.stroke && p.paint.strokeMm > 0 ? 1 : 0) + (p.paint.fill ? 2 : 0));
    if (p.kind === 'circle') {
      num(p.cx);
      num(p.cy);
      num(p.r);
    } else for (const c of p.d) {
      num(c[0].charCodeAt(0) / 1e7);
      for (let i = 1; i < c.length; i++) num(c[i] as number);
    }
  }
  return `${prims.length}:${a >>> 0}:${b >>> 0}`;
}

/** The parts of a drawing (remembered, because a change of colour leaves them as they are). */
export function partsOf(linework: Prim[]): Parts {
  const hit = byRef.get(linework);
  if (hit) return hit;
  const sig = fingerprint(linework);
  let parts = recent.find((r) => r.sig === sig)?.parts;
  if (!parts) {
    parts = build(linework);
    recent = [{ sig, parts }, ...recent].slice(0, 4);
  }
  byRef.set(linework, parts);
  return parts;
}

/* ---------------------------------------------------------------- asking */

export function inArea(a: Area, p: Pt): boolean {
  if (p.x < a.box[0] || p.x > a.box[2] || p.y < a.box[1] || p.y > a.box[3]) return false;
  return inLoop(p, a.pts) && !a.holes.some((h) => inLoop(p, h));
}

/** The area under a point (the smallest, though areas do not overlap). */
export function areaAt(parts: Parts, p: Pt): Area | null {
  for (const a of parts.areas) if (inArea(a, p)) return a;
  return null;
}

/** A point well inside the area. */
export function insidePoint(a: Area): Pt {
  const score = (p: Pt) => {
    if (!inArea(a, p)) return -1;
    let d = distToLoop(p, a.pts);
    for (const h of a.holes) d = Math.min(d, distToLoop(p, h));
    return d;
  };
  let best: Pt = { x: a.cx, y: a.cy }, bd = score(best);
  if (a.corners >= 3 && a.corners <= 4 && bd > 0) return best;
  let cx = (a.box[0] + a.box[2]) / 2, cy = (a.box[1] + a.box[3]) / 2, w = a.box[2] - a.box[0], h = a.box[3] - a.box[1];
  for (let pass = 0; pass < 4; pass++) {
    const N = pass === 0 ? 16 : 6;
    for (let i = 0; i <= N; i++)
      for (let j = 0; j <= N; j++) {
        const p = { x: cx - w / 2 + (w * i) / N, y: cy - h / 2 + (h * j) / N };
        const d = score(p);
        if (d > bd) {
          bd = d;
          best = p;
        }
      }
    cx = best.x;
    cy = best.y;
    w /= pass === 0 ? 8 : 3;
    h /= pass === 0 ? 8 : 3;
  }
  return best;
}

/** Nearest visible piece of line within `tol`. */
export function pieceAt(parts: Parts, p: Pt, tol: number): Piece | null {
  let best: Piece | null = null, bd = tol;
  parts.pieces.forEach((list, li) => {
    const l = parts.lines[li];
    if (l.virtual || p.x < l.box[0] - tol || p.x > l.box[2] + tol || p.y < l.box[1] - tol || p.y > l.box[3] + tol) return;
    for (const pc of list) {
      const e = parts.edges[pc.edge];
      if (e.hidden) continue;
      for (let i = 0; i + 1 < e.pts.length; i++) {
        const d = nearSeg(p, e.pts[i], e.pts[i + 1]).d;
        if (d < bd || (d <= bd && !best)) {
          bd = d;
          best = pc;
        }
      }
    }
  });
  return best;
}

/** Areas of the same shape and size, at the same distance from the centre. */
export function alike(parts: Parts, a: Area, c: Pt = { x: 0, y: 0 }): Area[] {
  const da = Math.hypot(a.cx - c.x, a.cy - c.y);
  return parts.areas.filter((b) => b === a || (b.corners === a.corners && Math.abs(b.area - a.area) <= 2e-3 * a.area + 1e-7 && Math.abs(Math.hypot(b.cx - c.x, b.cy - c.y) - da) < 1.5e-3));
}

/** The area on the other side of the middle line (left ↔ right), or itself. */
export function mirrored(parts: Parts, a: Area): Area | null {
  let best: Area | null = null, bd = 3e-3;
  for (const b of parts.areas) {
    if (Math.abs(b.area - a.area) > 4e-3 * a.area + 1e-7) continue;
    const d = Math.hypot(b.cx + a.cx, b.cy - a.cy);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

/** Pieces of the same length, at the same distance from the centre. */
export function alikePieces(parts: Parts, p: Piece, c: Pt = { x: 0, y: 0 }): Piece[] {
  const len = (e: Edge) => {
    let L = 0;
    for (let i = 0; i + 1 < e.pts.length; i++) L += dist(e.pts[i], e.pts[i + 1]);
    return L;
  };
  const e0 = parts.edges[p.edge], l0 = len(e0), d0 = dist(e0.mid, c), kind = parts.lines[p.line].kind;
  const out: Piece[] = [];
  const done = new Set<number>();
  parts.pieces.forEach((list, li) => {
    if (parts.lines[li].virtual || parts.lines[li].kind !== kind) return;
    for (const q of list) {
      const e = parts.edges[q.edge];
      if (done.has(q.edge) || e.hidden) continue;
      if (q === p || (Math.abs(len(e) - l0) < 2e-3 * l0 + 1e-4 && Math.abs(dist(e.mid, c) - d0) < 1.5e-3)) {
        out.push(q);
        done.add(q.edge);
      }
    }
  });
  return out;
}

export function mirroredPiece(parts: Parts, p: Piece): Piece | null {
  const m = parts.edges[p.edge].mid;
  return pieceAt(parts, { x: -m.x, y: m.y }, 3e-3);
}
