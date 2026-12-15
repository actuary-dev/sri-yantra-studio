/**
 * Making a drawing exact in one go.
 *
 * A hand-built yantra is full of contacts that were meant: a corner resting on a circle, an apex on
 * a crossing, a side passing through the point where two other lines cross, two bases lying on one
 * line. Putting them right one at a time does not work: the contacts share the same shapes, so
 * putting one corner right pulls another off. So the whole drawing is treated as one system of
 * equations, the way CAD sketchers do it (geometric constraint solving):
 *
 *  1. Find every contact that is already exact (to be kept) and every one that is nearly so (to be
 *     made exact), and the small slips of a finger: a shape turned a fraction of a degree off
 *     straight, a hair off the centre line, an apex angle a hair off 60° or 90°.
 *  2. The unknowns are the free numbers of the shapes and lines that may move (place, width, height,
 *     slant; the turn only of a shape that is to be straightened).
 *  3. All the equations are solved together by damped least squares (Levenberg–Marquardt). Each step
 *     is the smallest movement of the corners that reduces the misses (a minimum-norm Gauss–Newton
 *     step in the metric of corner movement), so nothing moves that does not have to.
 *  4. The answer is checked: every kept contact still exact, every mended one exact to 1e-9 and
 *     nothing moved far. A wish that cannot be met without breaking the others is given up (the
 *     loosest first) and the rest solved again.
 *
 * Scene units throughout (the circle holding the centre figures has radius 1, y down).
 */
import type { DrawnLine, SceneLine, ShapeFigure } from './types';
import type { Pt } from './planar';
import { distToSegment, isTriangle, normaliseShape, shapeCorners } from './shape';

const RAD = Math.PI / 180;
/** closer than this counts as already exactly meeting (as in analyse.ts) */
export const EXACT_EPS = 1e-7;
/** how exact a mended contact must come out */
const DONE = 1e-9;
const SPECIAL_APEX = [30, 36, 45, 60, 72, 90, 108, 120];

export interface Round {
  x: number;
  y: number;
  r: number;
}

export interface ExactInput {
  /** shapes that may move (free-standing triangles, squares and oblongs) */
  shapes: ShapeFigure[];
  /** single drawn lines that may move (drawn once: not repeated, not mirrored, not guides) */
  lines?: DrawnLine[];
  /** the straight lines of the drawing (scene.lines); lines of the moving shapes and lines are left out here */
  segs: SceneLine[];
  /** guide lines (scene.construction.segs): owner 'grid' for the even grid */
  guideSegs?: SceneLine[];
  /** circles of the drawing (scene.rounds) */
  rounds: Round[];
  /** guide circles (scene.construction.circles) */
  guideRounds?: Round[];
  /** half the width of the drawing: how long the two centre lines are */
  extent: number;
  /** how close counts as "meant to meet", scene units */
  tol: number;
  /** for guides, centre lines and lines through crossings; default tol × 0.4 */
  fine?: number;
  /** ids that move only when they have to (a larger price on moving them) */
  stiff?: Set<string>;
  /**
   * Also offer slips of the finger: tilts a little off 15°, a hair off the centre line, apex angles a
   * little off 60° or 90°. Off unless asked for: an angle may be the maker's deliberate choice.
   */
  tidy?: boolean;
}

export type ExactWhat = 'point' | 'line' | 'circle' | 'through' | 'along' | 'tilt' | 'centre' | 'angle';

type LnRef = { k: 'side'; item: number; a: number; b: number; key: string } | { k: 'fixed'; a: Pt; b: Pt; key: string };
type PtRef = { k: 'corner'; item: number; i: number; key: string } | { k: 'fixed'; p: Pt; key: string } | { k: 'cross'; l1: LnRef; l2: LnRef; key: string };

type Rel =
  | { k: 'pp'; p: PtRef; q: PtRef }
  | { k: 'pl'; p: PtRef; l: LnRef }
  | { k: 'pc'; p: PtRef; c: Round }
  | { k: 'col'; p: PtRef; q: PtRef; l: LnRef }
  | { k: 'coord'; item: number; at: 'apex' | 'mid'; axis: 'x' | 'y' }
  | { k: 'apex'; item: number; deg: number }
  | { k: 'turn'; item: number; deg: number };

export interface Contact {
  /** keep: exact now and must stay so · fix: nearly meets and is to be made exact · tidy: a slip of the finger */
  kind: 'keep' | 'fix' | 'tidy';
  what: ExactWhat;
  /** how far off, scene units (0 for kept ones) */
  err: number;
  /** where it is, for marking it on the drawing */
  at: Pt;
  key: string;
  rel: Rel;
  /** indices of the moving things it ties together */
  items: number[];
}

interface Item {
  id: string;
  shape: ShapeFigure | null;
  line: DrawnLine | null;
  c0: Pt[];
  sides: [number, number][];
}

export interface ExactPlan {
  items: Item[];
  contacts: Contact[];
  /** contacts to mend (fix + tidy) */
  todo: Contact[];
}

export interface ExactOutcome {
  /** shapes as they now are (only those that changed) */
  shapes: ShapeFigure[];
  /** drawn lines as they now are (only those that changed) */
  lines: DrawnLine[];
  /** contacts made exact */
  mended: Contact[];
  /** contacts left as they were: making them exact would pull others apart, or move things too far */
  left: Contact[];
}

/* ---------------------------------------------------------------- geometry */

function meet(a: Pt, b: Pt, c: Pt, d: Pt): { p: Pt; t: number; u: number } | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  const scale = Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y);
  if (!(scale > 0) || Math.abs(den) < 1e-9 * scale) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return { p: { x: a.x + t * r.x, y: a.y + t * r.y }, t, u };
}

/** signed distance from p to the infinite line through a and b */
function lineDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-15) return Math.hypot(p.x - a.x, p.y - a.y);
  return (dx * (p.y - a.y) - dy * (p.x - a.x)) / L;
}

const nearest15 = (deg: number) => Math.round(deg / 15) * 15;

/* ------------------------------------------------------------------- items */

type PKey = 'x' | 'y' | 'w' | 'h' | 'skew' | 'rotationDeg' | 'ax' | 'ay' | 'bx' | 'by';

function keysOf(it: Item, turn: boolean): PKey[] {
  if (it.line) return ['ax', 'ay', 'bx', 'by'];
  const f = it.shape as ShapeFigure;
  const k: PKey[] = f.lock === 'equilateral' || f.lock === 'square' ? ['x', 'y', 'w'] : f.lock === 'free' ? ['x', 'y', 'w', 'h', 'skew'] : ['x', 'y', 'w', 'h'];
  if (turn) k.push('rotationDeg');
  return k;
}

function valuesOf(it: Item, keys: PKey[]): number[] {
  const src = (it.line ?? it.shape) as unknown as Record<string, number>;
  return keys.map((k) => src[k]);
}

function shapeWith(it: Item, keys: PKey[], v: ArrayLike<number>, o: number): ShapeFigure {
  const f = { ...(it.shape as ShapeFigure) } as ShapeFigure & Record<string, number>;
  keys.forEach((k, i) => { f[k] = v[o + i]; });
  return normaliseShape(f);
}

function cornersWith(it: Item, keys: PKey[], v: ArrayLike<number>, o: number): Pt[] {
  if (it.line) return [{ x: v[o], y: v[o + 1] }, { x: v[o + 2], y: v[o + 3] }];
  return shapeCorners(shapeWith(it, keys, v, o));
}

/* ------------------------------------------------------------- evaluation */

interface State {
  cs: Pt[][];
  shapes: (ShapeFigure | null)[];
}

function lineOf(l: LnRef, s: State): [Pt, Pt] {
  return l.k === 'side' ? [s.cs[l.item][l.a], s.cs[l.item][l.b]] : [l.a, l.b];
}

function pointOf(p: PtRef, s: State): Pt {
  if (p.k === 'corner') return s.cs[p.item][p.i];
  if (p.k === 'fixed') return p.p;
  const [a, b] = lineOf(p.l1, s), [c, d] = lineOf(p.l2, s);
  return meet(a, b, c, d)?.p ?? { x: 1e6, y: 1e6 };
}

function residualsOf(rel: Rel, s: State, out: number[]): void {
  switch (rel.k) {
    case 'pp': {
      const p = pointOf(rel.p, s), q = pointOf(rel.q, s);
      out.push(p.x - q.x, p.y - q.y);
      return;
    }
    case 'pl': {
      const [a, b] = lineOf(rel.l, s);
      out.push(lineDist(pointOf(rel.p, s), a, b));
      return;
    }
    case 'pc': {
      const p = pointOf(rel.p, s);
      out.push(Math.hypot(p.x - rel.c.x, p.y - rel.c.y) - rel.c.r);
      return;
    }
    case 'col': {
      const [a, b] = lineOf(rel.l, s);
      out.push(lineDist(pointOf(rel.p, s), a, b), lineDist(pointOf(rel.q, s), a, b));
      return;
    }
    case 'coord': {
      const c = s.cs[rel.item];
      const p = rel.at === 'apex' ? c[0] : { x: c.reduce((t, q) => t + q.x, 0) / c.length, y: c.reduce((t, q) => t + q.y, 0) / c.length };
      out.push(rel.axis === 'x' ? p.x : p.y);
      return;
    }
    case 'apex': {
      const f = s.shapes[rel.item] as ShapeFigure;
      out.push(f.w / 2 - Math.tan((rel.deg / 2) * RAD) * f.h);
      return;
    }
    case 'turn': {
      const f = s.shapes[rel.item] as ShapeFigure;
      out.push((f.rotationDeg - rel.deg) * RAD * Math.max(f.w, f.h) * 0.5);
      return;
    }
  }
}

function itemsOfPt(p: PtRef): number[] {
  if (p.k === 'corner') return [p.item];
  if (p.k === 'cross') return [...itemsOfLn(p.l1), ...itemsOfLn(p.l2)];
  return [];
}
function itemsOfLn(l: LnRef): number[] {
  return l.k === 'side' ? [l.item] : [];
}
function itemsOfRel(r: Rel): number[] {
  let out: number[];
  switch (r.k) {
    case 'pp': out = [...itemsOfPt(r.p), ...itemsOfPt(r.q)]; break;
    case 'pl': out = [...itemsOfPt(r.p), ...itemsOfLn(r.l)]; break;
    case 'pc': out = itemsOfPt(r.p); break;
    case 'col': out = [...itemsOfPt(r.p), ...itemsOfPt(r.q), ...itemsOfLn(r.l)]; break;
    default: out = [r.item];
  }
  return [...new Set(out)];
}

/* --------------------------------------------------------------- finding */

type Tier = 'draw' | 'guide' | 'grid';

interface FixedLine {
  ref: LnRef;
  owner: string;
  tier: Tier;
}

interface Cand {
  ref: PtRef;
  p: Pt;
  tier: Tier;
  /** the moving things it belongs to (a corner of, a crossing of a side of) */
  items: number[];
  /** keys of the lines that cross here (crossings only) */
  lines?: [string, string];
}

/** Every contact between the moving shapes and lines and everything else: exact ones and near misses. */
export function planExact(input: ExactInput): ExactPlan {
  const tol = input.tol;
  const fine = input.fine ?? tol * 0.4;
  const tolOf = (t: Tier) => (t === 'draw' ? tol : t === 'guide' ? fine : 0);

  const items: Item[] = [];
  for (const f of input.shapes) {
    const c0 = shapeCorners(f);
    if (!c0.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    items.push({ id: f.id, shape: f, line: null, c0, sides: isTriangle(f) ? [[0, 1], [0, 2], [1, 2]] : [[0, 1], [1, 2], [2, 3], [3, 0]] });
  }
  for (const l of input.lines ?? []) {
    if (l.guide || (l.repeat ?? 1) > 1 || l.mirror) continue;
    items.push({ id: `line:${l.id}`, shape: null, line: l, c0: [{ x: l.ax, y: l.ay }, { x: l.bx, y: l.by }], sides: [[0, 1]] });
  }
  const own = new Set(items.map((i) => i.id));

  // -- fixed lines
  const fixed: FixedLine[] = [];
  const addFixed = (a: Pt, b: Pt, owner: string, tier: Tier) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-12) return;
    fixed.push({ ref: { k: 'fixed', a, b, key: `f${fixed.length}` }, owner, tier });
  };
  for (const s of input.segs) if (!own.has(s.owner)) addFixed(s.a, s.b, s.owner, 'draw');
  for (const s of input.guideSegs ?? []) if (!own.has(s.owner)) addFixed(s.a, s.b, s.owner, s.owner === 'grid' ? 'grid' : 'guide');
  const E = Math.max(1, input.extent) * 1.5;
  addFixed({ x: 0, y: -E }, { x: 0, y: E }, 'axis:v', 'guide');
  addFixed({ x: -E, y: 0 }, { x: E, y: 0 }, 'axis:h', 'guide');
  const circles: { c: Round; tier: Tier }[] = [
    ...input.rounds.map((c) => ({ c, tier: 'draw' as Tier })),
    ...(input.guideRounds ?? []).map((c) => ({ c, tier: 'grid' as Tier })),
  ];

  // -- the sides of the moving things, as lines
  interface SideLine { ref: LnRef; item: number; a: Pt; b: Pt }
  const sides: SideLine[] = [];
  items.forEach((it, k) => it.sides.forEach(([a, b]) => sides.push({ ref: { k: 'side', item: k, a, b, key: `s${k}:${a}${b}` }, item: k, a: it.c0[a], b: it.c0[b] })));

  // -- points to land on
  const cands: Cand[] = [];
  const seen = new Map<string, number>();
  const addCand = (c: Cand) => {
    const k = `${Math.round(c.p.x * 1e8)},${Math.round(c.p.y * 1e8)}:${c.ref.k}`;
    if (c.ref.k === 'fixed') {
      const o = seen.get(k);
      if (o !== undefined) {
        // the same place twice: keep the more telling one
        if (cands[o].tier !== 'draw' && c.tier === 'draw') cands[o] = c;
        return;
      }
      seen.set(k, cands.length);
    }
    cands.push(c);
  };
  addCand({ ref: { k: 'fixed', p: { x: 0, y: 0 }, key: 'o' }, p: { x: 0, y: 0 }, tier: 'draw', items: [] });
  fixed.forEach((f) => {
    if (f.tier === 'grid' || f.owner.startsWith('axis:')) return;
    const r = f.ref as { a: Pt; b: Pt };
    for (const p of [r.a, r.b]) addCand({ ref: { k: 'fixed', p, key: `p${cands.length}` }, p, tier: f.tier, items: [] });
  });
  for (const { c, tier } of circles) if (tier === 'draw' && Math.hypot(c.x, c.y) > 1e-12) addCand({ ref: { k: 'fixed', p: { x: c.x, y: c.y }, key: `p${cands.length}` }, p: { x: c.x, y: c.y }, tier: 'draw', items: [] });
  // where two fixed lines cross (not the even grid: its crossings are everywhere)
  const usable = fixed.filter((f) => f.tier !== 'grid');
  if (usable.length <= 900) {
    const box = usable.map((f) => { const r = f.ref as { a: Pt; b: Pt }; return [Math.min(r.a.x, r.b.x), Math.min(r.a.y, r.b.y), Math.max(r.a.x, r.b.x), Math.max(r.a.y, r.b.y)]; });
    for (let i = 0; i < usable.length; i++)
      for (let j = i + 1; j < usable.length; j++) {
        const A = usable[i], B = usable[j];
        if (A.owner === B.owner) continue;
        const bi = box[i], bj = box[j];
        if (bi[0] > bj[2] + tol || bj[0] > bi[2] + tol || bi[1] > bj[3] + tol || bj[1] > bi[3] + tol) continue;
        const ra = A.ref as { a: Pt; b: Pt }, rb = B.ref as { a: Pt; b: Pt };
        const m = meet(ra.a, ra.b, rb.a, rb.b);
        if (!m || m.t < -1e-9 || m.t > 1 + 1e-9 || m.u < -1e-9 || m.u > 1 + 1e-9) continue;
        const tier: Tier = A.tier === 'draw' && B.tier === 'draw' ? 'draw' : 'guide';
        addCand({ ref: { k: 'fixed', p: m.p, key: `x${A.ref.key}|${B.ref.key}` }, p: m.p, tier, items: [], lines: [A.ref.key, B.ref.key] });
      }
  }
  // where a moving side crosses another line (moves with it)
  const others: { ref: LnRef; a: Pt; b: Pt; owner: string; tier: Tier; item: number | null }[] = [
    ...sides.map((s) => ({ ref: s.ref, a: s.a, b: s.b, owner: items[s.item].id, tier: 'draw' as Tier, item: s.item as number | null })),
    ...usable.map((f) => { const r = f.ref as { a: Pt; b: Pt }; return { ref: f.ref, a: r.a, b: r.b, owner: f.owner, tier: f.tier, item: null }; }),
  ];
  for (let i = 0; i < sides.length; i++) {
    const S = sides[i];
    for (let j = 0; j < others.length; j++) {
      const O = others[j];
      if (O.item !== null && O.item <= S.item) continue;
      const m = meet(S.a, S.b, O.a, O.b);
      if (!m) continue;
      const ls = Math.hypot(S.b.x - S.a.x, S.b.y - S.a.y), lo = Math.hypot(O.b.x - O.a.x, O.b.y - O.a.y);
      const ds = tol / Math.max(ls, 1e-9), dl = tol / Math.max(lo, 1e-9);
      if (m.t < -ds || m.t > 1 + ds || m.u < -dl || m.u > 1 + dl) continue;
      const ref: PtRef = { k: 'cross', l1: S.ref, l2: O.ref, key: `c${S.ref.key}|${O.ref.key}` };
      addCand({ ref, p: m.p, tier: O.tier === 'draw' ? 'draw' : 'guide', items: O.item === null ? [S.item] : [S.item, O.item], lines: [S.ref.key, O.ref.key] });
    }
  }

  const contacts: Contact[] = [];
  const keys = new Set<string>();
  const add = (c: Omit<Contact, 'items'>): boolean => {
    if (keys.has(c.key)) return false;
    keys.add(c.key);
    contacts.push({ ...c, items: itemsOfRel(c.rel) });
    return true;
  };
  const cornerRef = (k: number, i: number): PtRef => ({ k: 'corner', item: k, i, key: `k${k}:${i}` });

  // -- 1. corners
  items.forEach((it, k) => {
    it.c0.forEach((p, i) => {
      const me = cornerRef(k, i);
      let pinned = false;
      let on = 0;
      const onFixed: { a: Pt; b: Pt }[] = [];
      const onRound: Round[] = [];
      // other moving corners
      items.forEach((jt, k2) => {
        if (k2 === k) return;
        jt.c0.forEach((q, i2) => {
          if (Math.hypot(q.x - p.x, q.y - p.y) > EXACT_EPS) return;
          const [x, y] = k < k2 || (k === k2 && i < i2) ? [me, cornerRef(k2, i2)] : [cornerRef(k2, i2), me];
          add({ kind: 'keep', what: 'point', err: 0, at: p, key: `pp|${x.key}|${y.key}`, rel: { k: 'pp', p: x, q: y } });
          pinned = true;
        });
      });
      // lines it lies on
      for (const s of sides) {
        if (s.item === k) continue;
        if (distToSegment(p, s.a, s.b) <= EXACT_EPS) { add({ kind: 'keep', what: 'line', err: 0, at: p, key: `pl|${me.key}|${s.ref.key}`, rel: { k: 'pl', p: me, l: s.ref } }); on++; }
      }
      for (const f of fixed) {
        const r = f.ref as { a: Pt; b: Pt };
        if (distToSegment(p, r.a, r.b) <= EXACT_EPS) { add({ kind: 'keep', what: 'line', err: 0, at: p, key: `pl|${me.key}|${f.ref.key}`, rel: { k: 'pl', p: me, l: f.ref } }); onFixed.push(r); on++; }
      }
      for (const { c } of circles) {
        if (Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - c.r) <= EXACT_EPS) { add({ kind: 'keep', what: 'circle', err: 0, at: p, key: `pc|${me.key}|${c.x},${c.y},${c.r}`, rel: { k: 'pc', p: me, c } }); onRound.push(c); on++; }
      }
      // fixed points it sits on exactly (an end of a single drawn line, say)
      for (const c of cands) {
        if (c.ref.k !== 'fixed' || Math.hypot(c.p.x - p.x, c.p.y - p.y) > EXACT_EPS) continue;
        add({ kind: 'keep', what: 'point', err: 0, at: p, key: `pp|${me.key}|${c.ref.key}`, rel: { k: 'pp', p: me, q: c.ref } });
        pinned = true;
      }
      // on a point, or on two lines or circles at once: it is where it belongs
      if (pinned || on >= 2) return;

      // -- a near miss: the nearest point first, else the nearest line or circle
      const fits = (q: Pt) => onFixed.every((r) => Math.abs(lineDist(q, r.a, r.b)) < 1e-6) && onRound.every((c) => Math.abs(Math.hypot(q.x - c.x, q.y - c.y) - c.r) < 1e-6);
      let best: { ref: PtRef; p: Pt; d: number } | null = null;
      items.forEach((jt, k2) => {
        if (k2 === k) return;
        jt.c0.forEach((q, i2) => {
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d > EXACT_EPS && d <= tol && (!best || d < best.d) && fits(q)) best = { ref: cornerRef(k2, i2), p: q, d };
        });
      });
      for (const c of cands) {
        if (c.items.includes(k)) continue;
        const d = Math.hypot(c.p.x - p.x, c.p.y - p.y);
        if (d > EXACT_EPS && d <= tolOf(c.tier) && (!best || d < best.d) && fits(c.p)) best = { ref: c.ref, p: c.p, d };
      }
      if (best) {
        const b = best as { ref: PtRef; p: Pt; d: number };
        add({ kind: 'fix', what: 'point', err: b.d, at: p, key: `pp|${me.key}|${b.ref.key}`, rel: { k: 'pp', p: me, q: b.ref } });
        return;
      }
      let bestL: { rel: Rel; d: number; key: string; what: ExactWhat } | null = null;
      const tryLine = (l: LnRef, a: Pt, b: Pt, tier: Tier) => {
        const d = distToSegment(p, a, b);
        if (d > EXACT_EPS && d <= tolOf(tier) && (!bestL || d < bestL.d)) bestL = { rel: { k: 'pl', p: me, l }, d, key: `pl|${me.key}|${l.key}`, what: 'line' };
      };
      for (const s of sides) if (s.item !== k) tryLine(s.ref, s.a, s.b, 'draw');
      for (const f of fixed) { const r = f.ref as { a: Pt; b: Pt }; tryLine(f.ref, r.a, r.b, f.tier); }
      for (const { c, tier } of circles) {
        const d = Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - c.r);
        if (d > EXACT_EPS && d <= tolOf(tier) && (!bestL || d < bestL.d)) bestL = { rel: { k: 'pc', p: me, c }, d, key: `pc|${me.key}|${c.x},${c.y},${c.r}`, what: 'circle' };
      }
      if (bestL) {
        const b = bestL as { rel: Rel; d: number; key: string; what: ExactWhat };
        add({ kind: 'fix', what: b.what, err: b.d, at: p, key: b.key, rel: b.rel });
      }
    });
  });

  // -- 2. sides: a corner or a crossing resting on a side, between its ends
  for (const s of sides) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len < 1e-9) continue;
    const inside = (q: Pt) => Math.hypot(q.x - s.a.x, q.y - s.a.y) > tol && Math.hypot(q.x - s.b.x, q.y - s.b.y) > tol;
    const t = (q: Pt) => ((q.x - s.a.x) * (s.b.x - s.a.x) + (q.y - s.a.y) * (s.b.y - s.a.y)) / (len * len);
    const consider = (ref: PtRef, q: Pt, key: string, what: ExactWhat) => {
      const tt = t(q);
      if (tt <= 0 || tt >= 1 || !inside(q)) return;
      const d = Math.abs(lineDist(q, s.a, s.b));
      if (d <= EXACT_EPS) add({ kind: 'keep', what, err: 0, at: q, key, rel: { k: 'pl', p: ref, l: s.ref } });
      else if (d <= fine) add({ kind: 'fix', what, err: d, at: q, key, rel: { k: 'pl', p: ref, l: s.ref } });
    };
    items.forEach((jt, k2) => {
      if (k2 === s.item) return;
      jt.c0.forEach((q, i2) => { const r = cornerRef(k2, i2); consider(r, q, `pl|${r.key}|${s.ref.key}`, 'line'); });
    });
    for (const c of cands) {
      if (c.items.includes(s.item) || c.tier !== 'draw') continue;
      // three lines through one point: named by the three lines, whichever is "the third"
      const key = c.lines ? `cc|${[c.lines[0], c.lines[1], s.ref.key].sort().join('|')}` : `pl|${c.ref.key}|${s.ref.key}`;
      consider(c.ref, c.p, key, c.lines ? 'through' : 'line');
    }
  }

  // -- 3. sides lying along another line (two bases on one line, a side on a guide)
  for (const s of sides) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len < 1e-9) continue;
    const ux = (s.b.x - s.a.x) / len, uy = (s.b.y - s.a.y) / len;
    const pa = cornerRef(s.item, (s.ref as { a: number }).a), pb = cornerRef(s.item, (s.ref as { b: number }).b);
    const along = (l: LnRef, a: Pt, b: Pt, tier: Tier) => {
      const lo = Math.hypot(b.x - a.x, b.y - a.y);
      if (lo < 1e-9) return;
      const da = lineDist(s.a, a, b), db = lineDist(s.b, a, b);
      const m = Math.max(Math.abs(da), Math.abs(db));
      if (m > Math.max(tolOf(tier), EXACT_EPS)) return;
      // they must overlap, not just lie on one line far apart
      const ta = (a.x - s.a.x) * ux + (a.y - s.a.y) * uy, tb = (b.x - s.a.x) * ux + (b.y - s.a.y) * uy;
      const ov = Math.min(len, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb));
      if (ov < Math.max(1e-6, 0.05 * Math.min(len, lo))) return;
      const key = `col|${s.ref.key}|${l.key}`;
      if (m <= EXACT_EPS) add({ kind: 'keep', what: 'along', err: 0, at: s.a, key, rel: { k: 'col', p: pa, q: pb, l } });
      else add({ kind: 'fix', what: 'along', err: m, at: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }, key, rel: { k: 'col', p: pa, q: pb, l } });
    };
    for (const o of sides) if (o.item > s.item) along(o.ref, o.a, o.b, 'draw');
    for (const f of fixed) { const r = f.ref as { a: Pt; b: Pt }; along(f.ref, r.a, r.b, f.tier); }
  }

  // -- 4. slips of the finger
  items.forEach((it, k) => {
    const f = it.shape;
    if (!f) return;
    const r = f.rotationDeg;
    const n15 = nearest15(r);
    const off = Math.abs(r - n15);
    if (input.tidy && off > 1e-7 && off < 1.5) add({ kind: 'tidy', what: 'tilt', err: off * RAD * Math.max(f.w, f.h) * 0.5, at: it.c0[0], key: `turn|${k}`, rel: { k: 'turn', item: k, deg: n15 } });
    const rr = input.tidy && off < 1.5 ? n15 : r;
    const centreTol = tol * 0.6;
    const check = (at: 'apex' | 'mid', axis: 'x' | 'y', v: number) => {
      const a = Math.abs(v);
      if (a <= EXACT_EPS) add({ kind: 'keep', what: 'centre', err: 0, at: { x: 0, y: 0 }, key: `coord|${k}|${axis}`, rel: { k: 'coord', item: k, at, axis } });
      else if (input.tidy && a < centreTol) add({ kind: 'tidy', what: 'centre', err: a, at: at === 'apex' ? it.c0[0] : { x: f.x, y: f.y }, key: `coord|${k}|${axis}`, rel: { k: 'coord', item: k, at, axis } });
    };
    if (isTriangle(f)) {
      if (Math.abs(f.skew) > 1e-12) return;
      const s = Math.abs(Math.sin(rr * RAD)), c = Math.abs(Math.cos(rr * RAD));
      if (s < 1e-9) check('apex', 'x', it.c0[0].x);
      else if (c < 1e-9) check('apex', 'y', it.c0[0].y);
    } else {
      const straight = Math.abs(Math.sin(2 * rr * RAD)) < 1e-9 || (f.lock === 'square' && Math.abs(Math.sin(4 * rr * RAD)) < 1e-9);
      if (straight) { check('mid', 'x', f.x); check('mid', 'y', f.y); }
    }
  });
  // a triangle held by a kept contact anywhere but at its apex alone has the angle it must have
  const held = new Set<number>();
  const holdPt = (p: PtRef) => { if (p.k === 'corner' && p.i !== 0) held.add(p.item); };
  for (const c of contacts) {
    if (c.kind !== 'keep') continue;
    const r = c.rel;
    if (r.k === 'pp') { holdPt(r.p); holdPt(r.q); }
    else if (r.k === 'pc') holdPt(r.p);
    else if (r.k === 'pl') {
      holdPt(r.p);
      if (r.l.k === 'side' && !(r.p.k === 'corner' && r.p.item === r.l.item)) held.add(r.l.item);
    } else if (r.k === 'col') { holdPt(r.p); holdPt(r.q); if (r.l.k === 'side') held.add(r.l.item); }
  }
  if (input.tidy) items.forEach((it, k) => {
    const f = it.shape;
    if (!f || f.lock !== 'isosceles' || held.has(k)) return;
    const ang = (2 * Math.atan(f.w / 2 / f.h)) / RAD;
    const sp = SPECIAL_APEX.find((d) => Math.abs(d - ang) < 0.8 && Math.abs(d - ang) > 1e-7);
    if (sp !== undefined) add({ kind: 'tidy', what: 'angle', err: Math.abs(f.w / 2 - Math.tan((sp / 2) * RAD) * f.h), at: it.c0[0], key: `apex|${k}`, rel: { k: 'apex', item: k, deg: sp } });
  });

  return { items, contacts, todo: contacts.filter((c) => c.kind !== 'keep') };
}

/**
 * The plan cut down to the mending the maker agreed to. Every exact contact stays; a wish left out here
 * is not in the solve at all (not just hidden from the list), so it neither moves anything nor weighs on it.
 */
export function onlyMending(plan: ExactPlan, kinds: Contact['kind'][]): ExactPlan {
  const ok = (c: Contact) => c.kind === 'keep' || kinds.includes(c.kind);
  return { items: plan.items, contacts: plan.contacts.filter(ok), todo: plan.todo.filter(ok) };
}

/* --------------------------------------------------------------- solving */

function solveLinear(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let c = 0; c < n; c++) {
    let piv = c, best = Math.abs(A[c * n + c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > best) { best = v; piv = r; } }
    if (!(best > 1e-300)) return false;
    if (piv !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
      const t = b[c]; b[c] = b[piv]; b[piv] = t;
    }
    const inv = 1 / A[c * n + c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] * inv;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r * n + k] * b[k];
    b[r] = s / A[r * n + r];
  }
  return b.every(Number.isFinite);
}

interface Layout {
  members: number[];
  keys: PKey[][];
  off: number[];
  n: number;
}

/** Solve one group of things tied together; null when the answer is not good enough. */
function solveGroup(plan: ExactPlan, members: number[], cons: Contact[], weight: (k: number) => number, cap: number, deadline: number): { v: Float64Array; layout: Layout } | null {
  const { items } = plan;
  const turning = new Set(cons.filter((c) => c.rel.k === 'turn').map((c) => (c.rel as { item: number }).item));
  const layout: Layout = { members, keys: [], off: [], n: 0 };
  const slot = new Map<number, number>();
  members.forEach((k, j) => {
    const ks = keysOf(items[k], turning.has(k));
    slot.set(k, j);
    layout.keys.push(ks);
    layout.off.push(layout.n);
    layout.n += ks.length;
  });
  const n = layout.n;
  const v0 = new Float64Array(n);
  members.forEach((k, j) => valuesOf(items[k], layout.keys[j]).forEach((x, i) => { v0[layout.off[j] + i] = x; }));

  const base: State = { cs: items.map((i) => i.c0), shapes: items.map((i) => i.shape) };
  const stateAt = (v: Float64Array): State => {
    const cs = base.cs.slice(), shapes = base.shapes.slice();
    members.forEach((k, j) => {
      const it = items[k];
      if (it.shape) shapes[k] = shapeWith(it, layout.keys[j], v, layout.off[j]);
      cs[k] = it.shape ? shapeCorners(shapes[k] as ShapeFigure) : cornersWith(it, layout.keys[j], v, layout.off[j]);
    });
    return { cs, shapes };
  };
  const R = (v: Float64Array): number[] => {
    const s = stateAt(v);
    const out: number[] = [];
    for (const c of cons) residualsOf(c.rel, s, out);
    return out;
  };

  // the price of moving: how far each thing's corners go (so a turn and a slide are priced alike)
  const Dinv: Float64Array[] = members.map((k, j) => {
    const it = items[k], ks = layout.keys[j], p = ks.length, o = layout.off[j];
    const c0 = cornersWith(it, ks, v0, o);
    const C: number[][] = [];
    for (let i = 0; i < p; i++) {
      const h = 1e-6 * Math.max(1, Math.abs(v0[o + i]));
      const vp = Float64Array.from(v0), vm = Float64Array.from(v0);
      vp[o + i] += h; vm[o + i] -= h;
      const cp = cornersWith(it, ks, vp, o), cm = cornersWith(it, ks, vm, o);
      C.push(c0.flatMap((_, q) => [(cp[q].x - cm[q].x) / (2 * h), (cp[q].y - cm[q].y) / (2 * h)]));
    }
    const w = weight(k);
    const D = new Float64Array(p * p);
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) { let s = 0; for (let q = 0; q < C[a].length; q++) s += C[a][q] * C[b][q]; D[a * p + b] = s * w + (a === b ? 1e-12 : 0); }
    const inv = new Float64Array(p * p);
    for (let col = 0; col < p; col++) {
      const A = Float64Array.from(D), e = new Float64Array(p);
      e[col] = 1;
      if (solveLinear(A, e, p)) for (let r = 0; r < p; r++) inv[r * p + col] = e[r];
    }
    return inv;
  });

  let v = Float64Array.from(v0);
  let r = R(v);
  const m = r.length;
  const sq = (x: number[]) => x.reduce((s, q) => s + q * q, 0);
  let cost = sq(r);
  let mu = 1e-6;
  for (let it = 0; it < 80 && Date.now() < deadline; it++) {
    if (r.every((q) => Math.abs(q) < 1e-13)) break;
    // J (m × n), by central differences
    const J = new Float64Array(m * n);
    for (let j = 0; j < n; j++) {
      const h = 1e-7 * Math.max(1, Math.abs(v[j]));
      const vp = Float64Array.from(v), vm = Float64Array.from(v);
      vp[j] += h; vm[j] -= h;
      const rp = R(vp), rm = R(vm);
      for (let i = 0; i < m; i++) J[i * n + j] = (rp[i] - rm[i]) / (2 * h);
    }
    // JD = J · D⁻¹ (block by block), G = JD · Jᵀ
    const JD = new Float64Array(m * n);
    members.forEach((_, b) => {
      const o = layout.off[b], p = layout.keys[b].length, inv = Dinv[b];
      for (let i = 0; i < m; i++)
        for (let c = 0; c < p; c++) {
          let s = 0;
          for (let q = 0; q < p; q++) s += J[i * n + o + q] * inv[q * p + c];
          JD[i * n + o + c] = s;
        }
    });
    const G = new Float64Array(m * m);
    let tr = 0;
    for (let i = 0; i < m; i++)
      for (let j = i; j < m; j++) {
        let s = 0;
        for (let q = 0; q < n; q++) s += JD[i * n + q] * J[j * n + q];
        G[i * m + j] = s;
        G[j * m + i] = s;
        if (i === j) tr += s;
      }
    const scale = tr / Math.max(1, m) || 1;
    let improved = false;
    for (let tries = 0; tries < 14; tries++) {
      const A = Float64Array.from(G), y = Float64Array.from(r);
      for (let i = 0; i < m; i++) A[i * m + i] += mu * scale;
      if (!solveLinear(A, y, m)) { mu *= 10; continue; }
      const vn = Float64Array.from(v);
      for (let q = 0; q < n; q++) { let s = 0; for (let i = 0; i < m; i++) s += JD[i * n + q] * y[i]; vn[q] -= s; }
      const rn = R(vn);
      const cn = sq(rn);
      if (rn.every(Number.isFinite) && cn < cost) {
        v = vn; r = rn; cost = cn;
        mu = Math.max(mu / 10, 1e-12);
        improved = true;
        break;
      }
      mu *= 10;
    }
    if (!improved) break;
  }

  // is it good enough?
  if (!r.every((q) => Math.abs(q) < DONE)) return null;
  const s = stateAt(v);
  for (const k of members) {
    const a = items[k].c0, b = s.cs[k];
    for (let i = 0; i < a.length; i++) if (Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y) > cap) return null;
    const f = s.shapes[k], f0 = items[k].shape;
    if (f && f0 && (f.w < f0.w * 0.5 || f.w > f0.w * 2 || f.h < f0.h * 0.5 || f.h > f0.h * 2)) return null;
  }
  return { v, layout };
}

/**
 * Make every near miss of the plan exact at once, keeping every exact contact exact.
 * `budgetMs` bounds the time spent (a very large drawing gives up rather than hang).
 */
export function solveExact(plan: ExactPlan, opts: { tol: number; stiff?: Set<string>; budgetMs?: number } = { tol: 0.01 }): ExactOutcome {
  const { items, contacts } = plan;
  const deadline = Date.now() + (opts.budgetMs ?? 2500);
  // group the things tied together by contacts
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const c of contacts) for (let q = 1; q < c.items.length; q++) parent[find(c.items[q])] = find(c.items[0]);
  const groups = new Map<number, Contact[]>();
  for (const c of contacts) {
    if (!c.items.length) continue;
    const g = find(c.items[0]);
    const list = groups.get(g);
    if (list) list.push(c);
    else groups.set(g, [c]);
  }
  // the thing with the most misses is most likely the one that slipped: it is the cheapest to move,
  // so it goes back into place and the rest stay where they are
  const misses = new Map<number, number>();
  for (const c of plan.todo) c.items.forEach((k) => misses.set(k, (misses.get(k) ?? 0) + 1));
  const weight = (k: number) => (opts.stiff?.has(items[k].id) ? 25 : 4 / (1 + (misses.get(k) ?? 0)) ** 2);
  const cap = 4 * opts.tol;

  const newV = new Map<number, { keys: PKey[]; v: number[] }>();
  const mended: Contact[] = [];
  const left: Contact[] = [];
  for (const [g, cons] of groups) {
    const todo = cons.filter((c) => c.kind !== 'keep').sort((a, b) => a.err - b.err);
    if (!todo.length) continue;
    const keep = cons.filter((c) => c.kind === 'keep');
    const members = items.map((_, i) => i).filter((i) => find(i) === g);
    let active = todo.slice();
    const dropped: Contact[] = [];
    let done = false;
    let sifted = false;
    for (let round = 0; round < 40 && active.length && Date.now() < deadline; round++) {
      const res = solveGroup(plan, members, [...keep, ...active], weight, cap, deadline);
      if (res) {
        res.layout.members.forEach((k, j) => newV.set(k, { keys: res.layout.keys[j], v: Array.from(res.v.slice(res.layout.off[j], res.layout.off[j] + res.layout.keys[j].length)) }));
        mended.push(...active);
        left.push(...dropped);
        done = true;
        break;
      }
      if (!sifted) {
        // first give up every wish that cannot be met even on its own, without breaking a kept contact
        sifted = true;
        const alone = active.filter((c) => Date.now() < deadline && !!solveGroup(plan, members, [...keep, c], weight, cap, deadline));
        if (alone.length < active.length) {
          dropped.push(...active.filter((c) => !alone.includes(c)));
          active = alone;
          continue;
        }
      }
      // then the loosest of the wishes that fight each other
      const worst = active[active.length - 1];
      active = active.slice(0, -1);
      dropped.push(worst);
    }
    if (!done) left.push(...todo);
  }

  const shapes: ShapeFigure[] = [];
  const lines: DrawnLine[] = [];
  for (const [k, { keys, v }] of newV) {
    const it = items[k];
    if (it.shape) {
      const f = shapeWith(it, keys, v, 0);
      const changed = keys.some((q) => Math.abs((f as unknown as Record<string, number>)[q] - (it.shape as unknown as Record<string, number>)[q]) > 0);
      if (changed) shapes.push(f);
    } else if (it.line) {
      const l = { ...it.line, ax: v[0], ay: v[1], bx: v[2], by: v[3] };
      if (l.ax !== it.line.ax || l.ay !== it.line.ay || l.bx !== it.line.bx || l.by !== it.line.by) lines.push(l);
    }
  }
  return { shapes, lines, mended, left };
}
