/**
 * Colours and styles of single parts: applies a design's `paint` to its linework.
 *
 * Everything becomes plain geometry (patterns are real lines, dashes are real
 * dashes), so screen, print and engraving files all show the same thing.
 */
import { circlePath, flattenPath, polygon } from './path';
import { areaAt, drawRange, inArea, inLoop, insidePoint, isDecor, isStroke, partsOf, pointAt, type Area, type Parts, type Piece, type SrcLine } from './parts';
import type { Pt } from './planar';
import type { AreaPaint, AreaStyle, Dash, DrawnLine, LinePaint, LineStyle, Paint, PaintSpec, PathCmd, PathPrim, Prim } from './types';

export interface PaintCtx {
  unitMm: number;
  ink: string;
  paper: string;
}

const HAIR = 0.05;

/* --------------------------------------------------------------- colours */

function rgb(c: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((c ?? '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** `k` parts of `a` in `b` (1 = all a). */
export function mixColour(a: string, b: string, k: number): string {
  const p = rgb(a), q = rgb(b);
  if (!p || !q || !(k < 1)) return a;
  const t = Math.max(0, k);
  return `#${p.map((v, i) => Math.round(v * t + q[i] * (1 - t)).toString(16).padStart(2, '0')).join('')}`;
}

/** Perceived lightness 0–1, for choosing a readable mark on top of a colour. */
export function lightness(c: string): number {
  const p = rgb(c);
  return p ? (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 : 1;
}

/* ------------------------------------------------------- finding the parts */

export const emptyPaint = (): PaintSpec => ({ areas: [], lines: [] });

/** Tolerates anything a saved file may contain. */
export function cleanPaint(p: PaintSpec | undefined | null): PaintSpec {
  return {
    areas: Array.isArray(p?.areas) ? p.areas.filter((a) => a && typeof a.key === 'string' && a.style && typeof a.style.color === 'string') : [],
    lines: Array.isArray(p?.lines) ? p.lines.filter((l) => l && typeof l.id === 'string' && l.style && typeof l.style === 'object') : [],
  };
}

/** Which area each entry belongs to now (index into `areas`, or -1). Named first, then by position. */
export function resolveAreas(parts: Parts, list: AreaPaint[]): number[] {
  const byKey = new Map<string, number[]>();
  parts.areas.forEach((a, i) => byKey.set(a.key, [...(byKey.get(a.key) ?? []), i]));
  const taken = new Set<number>();
  const out = list.map(() => -1);
  list.forEach((p, k) => {
    const cands = (byKey.get(p.key) ?? []).filter((i) => !taken.has(i));
    if (!cands.length) return;
    let best = cands[0], bd = Infinity;
    for (const i of cands) {
      const a = parts.areas[i];
      const d = cands.length === 1 ? 0 : inArea(a, p) ? -1 : Math.hypot(a.cx - p.x, a.cy - p.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    out[k] = best;
    taken.add(best);
  });
  list.forEach((p, k) => {
    if (out[k] >= 0 || p.key.startsWith('mark:')) return;
    const a = areaAt(parts, p);
    const i = a ? parts.areas.indexOf(a) : -1;
    if (i >= 0 && !taken.has(i)) {
      out[k] = i;
      taken.add(i);
    }
  });
  return out;
}

interface Rules {
  shape: Map<string, LineStyle>;
  line: Map<string, LineStyle>;
  piece: Map<Piece, LineStyle>;
}

export function findPiece(parts: Parts, r: LinePaint): Piece | null {
  const li = parts.lineIndex.get(r.id);
  if (li === undefined) return null;
  const list = parts.pieces[li];
  const t = r.t ?? 0.5;
  const named = list.filter((p) => p.key === r.key);
  if (named.length) return named.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  const U = parts.lines[li].U;
  return list.find((p) => (t * U >= p.u0 && t * U <= p.u1) || (t * U + U >= p.u0 && t * U + U <= p.u1)) ?? null;
}

function resolveRules(parts: Parts, list: LinePaint[]): Rules {
  const r: Rules = { shape: new Map(), line: new Map(), piece: new Map() };
  for (const l of list) {
    if (l.scope === 'shape') r.shape.set(l.id, { ...r.shape.get(l.id), ...l.style });
    else if (l.scope === 'line') r.line.set(l.id, { ...r.line.get(l.id), ...l.style });
    else {
      const p = findPiece(parts, l);
      if (p) r.piece.set(p, { ...r.piece.get(p), ...l.style });
    }
  }
  return r;
}

/* ---------------------------------------------------------------- filling */

const move = (p: Pt): PathCmd => ['M', p.x, p.y];

function strokePrim(d: PathCmd[], layer: string, role: string, color: string, mm: number): PathPrim {
  return { kind: 'path', d, layer, role, paint: { stroke: color, strokeMm: mm, fill: null }, cap: 'butt' };
}

/** Parallel lines across an area, at a fixed place on the whole drawing so that neighbours line up. */
function hatch(a: Area, gap: number, deg: number): PathCmd[] {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const loops = [a.pts, ...a.holes].map((l) => l.map((p) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c })));
  let y0 = Infinity, y1 = -Infinity;
  for (const p of loops[0]) {
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  const g = Math.max(gap, (y1 - y0) / 1500, 1e-4);
  const d: PathCmd[] = [];
  for (let k = Math.ceil(y0 / g); k * g < y1; k++) {
    const y = k * g + 1e-9;
    const xs: number[] = [];
    for (const l of loops)
      for (let i = 0; i < l.length; i++) {
        const p = l[i], q = l[(i + 1) % l.length];
        if (p.y > y !== q.y > y) xs.push(p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y));
      }
    xs.sort((u, v) => u - v);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] < 1e-5) continue;
      d.push(['M', xs[i] * c - y * s, xs[i] * s + y * c], ['L', xs[i + 1] * c - y * s, xs[i + 1] * s + y * c]);
    }
  }
  return d;
}

function dotGrid(a: Area, gap: number, r: number): PathCmd[] {
  const w = a.box[2] - a.box[0], h = a.box[3] - a.box[1];
  const g = Math.max(gap, Math.sqrt((w * h) / 3000), r * 2.05, 1e-4), row = g * 0.866;
  const d: PathCmd[] = [];
  const clear = (p: Pt) =>
    [a.pts, ...a.holes].every((l) => {
      for (let i = 0; i < l.length; i++) {
        const A = l[i], B = l[(i + 1) % l.length], dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / l2));
        if (Math.hypot(p.x - A.x - t * dx, p.y - A.y - t * dy) < r * 1.5) return false;
      }
      return true;
    });
  for (let j = Math.ceil(a.box[1] / row); j * row <= a.box[3]; j++)
    for (let i = Math.floor(a.box[0] / g) - 1; i * g <= a.box[2]; i++) {
      const p = { x: (i + (j & 1 ? 0.5 : 0)) * g, y: j * row };
      if (inArea(a, p) && clear(p)) d.push(...circlePath(p.x, p.y, r));
    }
  return d;
}

/** Outline moved inwards by `dist`; empty when the area is too small for it. */
export function insetLoops(a: Area, dist: number): Pt[][] {
  const near = (p: Pt): number => {
    let m = Infinity;
    for (const l of [a.pts, ...a.holes])
      for (let i = 0; i < l.length; i++) {
        const A = l[i], B = l[(i + 1) % l.length], dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / l2));
        m = Math.min(m, Math.hypot(p.x - A.x - t * dx, p.y - A.y - t * dy));
      }
    return m;
  };
  const out: Pt[][] = [];
  [a.pts, ...a.holes].forEach((loop, li) => {
    // straight runs are one side
    const l = loop.filter((p, i) => {
      const o = loop[(i + loop.length - 1) % loop.length], q = loop[(i + 1) % loop.length];
      const L = Math.hypot(p.x - o.x, p.y - o.y) * Math.hypot(q.x - p.x, q.y - p.y);
      return L > 1e-14 && Math.abs((p.x - o.x) * (q.y - p.y) - (p.y - o.y) * (q.x - p.x)) > 1e-7 * Math.sqrt(L);
    });
    if (l.length < 3) return;
    const nrm = l.map((p, i) => {
      const q = l[(i + 1) % l.length], L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: -(q.y - p.y) / L, y: (q.x - p.x) / L };
    });
    const moved = l.map((p, i) => {
      const n1 = nrm[(i + l.length - 1) % l.length], n2 = nrm[i], k = Math.max(0.05, 1 + n1.x * n2.x + n1.y * n2.y);
      return { x: p.x + ((n1.x + n2.x) * dist) / k, y: p.y + ((n1.y + n2.y) * dist) / k };
    });
    const ok = moved.filter((p) => (li === 0 ? inArea(a, p) : inLoop(p, a.pts)) && near(p) >= dist * 0.97);
    if (ok.length >= 3 && ok.length >= moved.length * 0.5) out.push(ok);
  });
  return out;
}

export function areaPrims(a: Area, st: AreaStyle, ctx: PaintCtx): Prim[] {
  const mm = (v: number) => v / ctx.unitMm;
  const tint = (c: string) => mixColour(c, ctx.paper, st.tint ?? 1);
  const color = tint(st.color);
  const out: Prim[] = [];
  const fill = (c: string, extra: Partial<PathPrim> = {}) =>
    out.push({ kind: 'path', d: a.d, layer: 'paint', role: 'area', paint: { stroke: null, strokeMm: 0, fill: c }, seal: true, ...extra });
  const kind = st.kind ?? 'solid';
  const [x0, y0, x1, y1] = a.box;
  if (kind === 'solid') fill(color);
  else if (kind === 'fade') {
    const t = ((st.angleDeg ?? 90) * Math.PI) / 180, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const h = (Math.abs(Math.cos(t)) * (x1 - x0) + Math.abs(Math.sin(t)) * (y1 - y0)) / 2;
    fill(color, {
      gradient: {
        type: 'linear', x1: cx - h * Math.cos(t), y1: cy - h * Math.sin(t), x2: cx + h * Math.cos(t), y2: cy + h * Math.sin(t),
        from: color, to: st.color2 ? tint(st.color2) : ctx.paper,
      },
    });
  } else if (kind === 'glow') {
    const c = a.holes.length ? { x: a.cx, y: a.cy } : insidePoint(a);
    let r = 0;
    for (const p of a.pts) r = Math.max(r, Math.hypot(p.x - c.x, p.y - c.y));
    fill(color, { gradient: { type: 'radial', cx: c.x, cy: c.y, r, from: st.color2 ? tint(st.color2) : ctx.paper, to: color } });
  } else {
    if (st.color2) fill(tint(st.color2));
    const gap = mm(Math.max(0.2, st.gapMm ?? 1.5)), lineMm = Math.max(0.02, st.lineMm ?? 0.25), deg = st.angleDeg ?? 45;
    if (kind === 'dots') {
      const d = dotGrid(a, gap, mm(lineMm) / 2);
      if (d.length) out.push({ kind: 'path', d, layer: 'paint', role: 'dots', paint: { stroke: color, strokeMm: HAIR, fill: color } });
    } else {
      const d = [...hatch(a, gap, deg), ...(kind === 'mesh' ? hatch(a, gap, deg + 90) : [])];
      if (d.length) out.push(strokePrim(d, 'paint', 'hatch', color, lineMm));
    }
  }
  if (st.rim && st.rim.mm > 0)
    for (const l of insetLoops(a, mm(st.rim.gapMm + st.rim.mm / 2)))
      out.push({ kind: 'path', d: polygon(l), layer: 'paint', role: 'rim', paint: { stroke: st.rim.color, strokeMm: st.rim.mm, fill: null } });
  return out;
}

/* ------------------------------------------------------------------ lines */

/** A path as dashes or dots. `dot` sizes are returned as small filled circles. */
function dashed(d: PathCmd[], dash: Dash, mm: number, unitMm: number): { strokes: PathCmd[]; dots: PathCmd[] } {
  const w = mm / unitMm, u = (v: number) => v / unitMm;
  const on = Math.max(w * 5, u(1.4)), off = Math.max(w * 3.2, u(1)), r = Math.max(w * 0.65, u(0.12));
  const strokes: PathCmd[] = [], dots: PathCmd[] = [];
  for (const sp of flattenPath(d, u(0.01))) {
    const pts = sp.closed ? [...sp.pts, sp.pts[0]] : sp.pts;
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const L = acc[acc.length - 1];
    if (!(L > 1e-9)) continue;
    const at = (s: number): Pt => {
      let i = 1;
      while (i < acc.length - 1 && acc[i] < s) i++;
      const k = (s - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k };
    };
    const cut = (s0: number, s1: number) => {
      strokes.push(move(at(Math.max(0, s0))));
      for (let i = 1; i < acc.length - 1; i++) if (acc[i] > s0 + 1e-9 && acc[i] < s1 - 1e-9) strokes.push(['L', pts[i].x, pts[i].y]);
      const e = at(Math.min(L, s1));
      strokes.push(['L', e.x, e.y]);
    };
    const dot = (s: number) => {
      const p = at(s);
      dots.push(...circlePath(p.x, p.y, r));
    };
    if (dash === 'dot') {
      const step = r * 2 + Math.max(w * 1.6, u(0.7));
      const n = Math.max(1, Math.round(L / step));
      for (let i = 0; i < n; i++) dot(sp.closed ? (L * i) / n : (L * (i + 0.5)) / n);
    } else {
      const gap = dash === 'dashdot' ? off * 1.7 : off;
      const n = Math.max(1, Math.round(sp.closed ? L / (on + gap) : (L + gap) / (on + gap)));
      const k = L / (sp.closed ? n * (on + gap) : n * on + (n - 1) * gap);
      for (let i = 0; i < n; i++) {
        const s = i * (on + gap) * k;
        cut(s, s + on * k);
        if (dash === 'dashdot' && (sp.closed || i + 1 < n)) dot(s + (on + gap / 2) * k);
      }
    }
  }
  return { strokes, dots };
}

function emit(d: PathCmd[], src: { layer: string; role?: string }, paint: Paint, st: LineStyle, ctx: PaintCtx, cap?: 'round' | 'butt'): Prim[] {
  const color = st.color ?? paint.stroke ?? ctx.ink;
  const mm = st.mm && st.mm > 0 ? st.mm : paint.strokeMm;
  const dash = st.dash ?? 'solid';
  if (dash === 'none') return [];
  const base = { kind: 'path' as const, layer: src.layer, role: src.role };
  if (dash === 'solid') return [{ ...base, d, paint: { stroke: color, strokeMm: mm, fill: null }, ...(cap ? { cap } : {}) }];
  const { strokes, dots } = dashed(d, dash, mm, ctx.unitMm);
  const out: Prim[] = [];
  if (strokes.length) out.push({ ...base, d: strokes, paint: { stroke: color, strokeMm: mm, fill: null }, cap: 'butt' });
  if (dots.length) out.push({ ...base, role: `${src.role ?? ''}/dots`, d: dots, paint: { stroke: color, strokeMm: HAIR, fill: color } });
  return out;
}

const primPath = (p: Extract<Prim, { kind: 'path' | 'circle' }>): PathCmd[] => (p.kind === 'circle' ? circlePath(p.cx, p.cy, p.r) : p.d);

interface Bit {
  line: SrcLine;
  u0: number;
  u1: number;
  style: LineStyle | null;
  sig: string;
  a: Pt;
  b: Pt;
}

/** Cut one primitive where its style changes. Unstyled runs stay in place, the others are returned to go on top. */
function cutPrim(p: Extract<Prim, { kind: 'path' | 'circle' }>, lines: number[], parts: Parts, rules: Rules, dropHidden: boolean, ctx: PaintCtx): { keep: Prim[]; top: Prim[] } {
  const keepD: PathCmd[] = [];
  const top: Prim[] = [];
  const shape = rules.shape.get(p.layer);
  const bySub = new Map<number, Bit[]>();
  for (const li of lines) {
    const l = parts.lines[li];
    const whole = rules.line.get(l.id);
    for (const pc of parts.pieces[li]) {
      const own = rules.piece.get(pc);
      const hidden = dropHidden && parts.edges[pc.edge].hidden;
      const style = hidden ? ({ dash: 'none' } as LineStyle) : whole || own ? { ...shape, ...whole, ...own } : null;
      const bit: Bit = { line: l, u0: pc.u0, u1: pc.u1, style, sig: style ? JSON.stringify([style.color ?? null, style.mm ?? 0, style.dash ?? 'solid']) : '', a: pointAt(l, pc.u0), b: pointAt(l, pc.u1) };
      bySub.set(l.sub, [...(bySub.get(l.sub) ?? []), bit]);
    }
  }
  const meets = (p1: Pt, p2: Pt) => Math.hypot(p1.x - p2.x, p1.y - p2.y) < 1e-5;
  for (const bits of bySub.values()) {
    let runs: Bit[][] = [];
    for (const b of bits) {
      const last = runs[runs.length - 1], prev = last?.[last.length - 1];
      if (prev && prev.sig === b.sig && meets(prev.b, b.a)) last.push(b);
      else runs.push([b]);
    }
    const round = bits.length > 0 && meets(bits[bits.length - 1].b, bits[0].a);
    let closed = false;
    if (round && runs.length > 1 && runs[0][0].sig === runs[runs.length - 1][0].sig) runs = [[...runs[runs.length - 1], ...runs[0]], ...runs.slice(1, -1)];
    else if (round && runs.length === 1 && (bits.length > 1 || bits[0].line.closed)) closed = true;
    for (const run of runs) {
      const d: PathCmd[] = [move(run[0].a)];
      // neighbouring pieces of one straight side become one stroke again
      for (let i = 0; i < run.length; i++) {
        let j = i;
        while (j + 1 < run.length && run[j + 1].line === run[i].line && Math.abs(run[j + 1].u0 - run[j].u1) < 1e-9) j++;
        d.push(...drawRange(run[i].line, run[i].u0, run[j].u1));
        i = j;
      }
      if (closed) d.push(['Z']);
      const st = run[0].style;
      if (!st) keepD.push(...d);
      else top.push(...emit(d, { layer: p.layer, role: p.role }, p.paint, st, ctx, closed ? undefined : 'round'));
    }
  }
  const keep = keepD.length ? emit(keepD, { layer: p.layer, role: p.role }, p.paint, shape ?? {}, ctx) : [];
  return { keep, top };
}

/* ------------------------------------------------------------- everything */

/** Style rules that come from lines drawn by hand. */
export function drawnRules(lines: DrawnLine[] | undefined): LinePaint[] {
  return (lines ?? []).filter((l) => l.dash && l.dash !== 'solid').map((l) => ({ scope: 'shape', id: `line:${l.id}`, style: { dash: l.dash } }));
}

export function applyPaint(linework: Prim[], spec: PaintSpec, ctx: PaintCtx): Prim[] {
  if (!spec.areas.length && !spec.lines.length) return linework;
  const parts = partsOf(linework);
  const rules = resolveRules(parts, spec.lines);
  const where = resolveAreas(parts, spec.areas);
  const marks = new Map(spec.areas.filter((a) => a.key.startsWith('mark:')).map((a) => [a.key, a.style]));
  const areaOut: Prim[] = [];
  spec.areas.forEach((a, k) => {
    if (where[k] >= 0) areaOut.push(...areaPrims(parts.areas[where[k]], a.style, ctx));
  });
  const reorder = areaOut.length > 0;

  const byPrim = new Map<number, number[]>();
  parts.lines.forEach((l, i) => {
    if (!l.virtual) byPrim.set(l.prim, [...(byPrim.get(l.prim) ?? []), i]);
  });
  const touched = new Set<number>();
  parts.lines.forEach((l, i) => {
    if (l.virtual) return;
    if (rules.line.has(l.id) || parts.pieces[i].some((p) => rules.piece.has(p) || (reorder && parts.edges[p.edge].hidden))) touched.add(l.prim);
  });
  const markAt = new Map(parts.marks.map((m) => [m.prim, m.key]));

  const fills: Prim[] = [], strokes: Prim[] = [], top: Prim[] = [], tail: Prim[] = [], plain: Prim[] = [];
  let topAt = -1; // where styled pieces go when nothing has to be reordered
  linework.forEach((p, i) => {
    if (p.kind === 'text') {
      strokes.push(p);
      plain.push(p);
      return;
    }
    const isTail = p.layer === 'bindu' || p.layer === 'guides';
    if (isTail && topAt < 0) topAt = plain.length;
    const mk = markAt.get(i);
    if (mk) {
      const st = marks.get(mk);
      const q = st ? { ...p, paint: { ...p.paint, fill: mixColour(st.color, ctx.paper, st.tint ?? 1) } } : p;
      (reorder && !isTail ? tail : isTail ? tail : strokes).push(q);
      plain.push(q);
      return;
    }
    const stroked = isStroke(p);
    let out: Prim[] = [p];
    if (stroked) {
      const shape = rules.shape.get(p.layer);
      const lineOnly: typeof p = p.paint.fill ? { ...p, paint: { ...p.paint, fill: null } } : p;
      if (touched.has(i) && !isDecor(p)) {
        const c = cutPrim(lineOnly, byPrim.get(i) ?? [], parts, rules, reorder, ctx);
        out = c.keep;
        top.push(...c.top);
      } else if (shape) out = (shape.dash ?? 'solid') === 'solid' ? [{ ...lineOnly, paint: { ...lineOnly.paint, stroke: shape.color ?? p.paint.stroke, strokeMm: shape.mm ?? p.paint.strokeMm } }] : emit(primPath(p), p, p.paint, shape, ctx);
      else out = [lineOnly];
      if (p.paint.fill) {
        const f: Prim = { ...p, paint: { stroke: null, strokeMm: 0, fill: p.paint.fill } };
        fills.push(f);
        plain.push(f);
      }
      (isTail ? tail : strokes).push(...out);
      plain.push(...out);
      return;
    }
    (isTail ? tail : fills).push(p);
    plain.push(p);
  });
  if (reorder) return [...fills, ...areaOut, ...strokes, ...top, ...tail];
  if (topAt < 0) topAt = plain.length;
  return [...plain.slice(0, topAt), ...top, ...plain.slice(topAt)];
}

/* --------------------------------------------------------------- editing */

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Names and positions brought up to date, so that later changes are followed from here. */
export function refreshPaint(spec: PaintSpec, parts: Parts): PaintSpec {
  const where = resolveAreas(parts, spec.areas);
  return {
    areas: spec.areas.map((p, k) => {
      if (where[k] < 0) return p;
      const a = parts.areas[where[k]];
      const q = inArea(a, p) ? p : insidePoint(a);
      return { ...p, key: a.key, x: r5(q.x), y: r5(q.y) };
    }),
    lines: spec.lines.map((l) => {
      if (l.scope !== 'piece') return l;
      const p = findPiece(parts, l);
      return p ? { ...l, key: p.key, t: r5(p.t) } : l;
    }),
  };
}

/** Entries that give each of these areas a style. */
export function namedAreas(areas: Area[], style: AreaStyle): AreaPaint[] {
  return areas.map((a) => {
    const q = insidePoint(a);
    return { key: a.key, x: r5(q.x), y: r5(q.y), style: structuredClone(style) };
  });
}

/** Colour areas and dots (null = back to how they were). */
export function paintAreas(spec: PaintSpec, parts: Parts, areas: Area[], marks: string[], style: AreaStyle | null): PaintSpec {
  const cur = refreshPaint(spec, parts);
  const where = resolveAreas(parts, cur.areas);
  const ids = new Set(areas.map((a) => parts.areas.indexOf(a)));
  const mk = new Set(marks);
  const list = cur.areas.filter((p, k) => !(where[k] >= 0 && ids.has(where[k])) && !mk.has(p.key));
  if (style) {
    list.push(...namedAreas(areas, style));
    for (const key of marks) list.push({ key, x: 0, y: 0, style: { color: style.color, tint: style.tint } });
  }
  return { ...cur, areas: list };
}

export type LineTarget = { scope: 'shape' | 'line'; id: string } | { scope: 'piece'; piece: Piece };

/** Style lines (null = back to how they were drawn). */
export function paintLines(spec: PaintSpec, parts: Parts, targets: LineTarget[], style: LineStyle | null): PaintSpec {
  const cur = refreshPaint(spec, parts);
  let list = cur.lines;
  for (const t of targets) {
    if (t.scope === 'piece') {
      const id = parts.lines[t.piece.line].id;
      list = list.filter((l) => !(l.scope === 'piece' && l.id === id && findPiece(parts, l) === t.piece));
      if (style) list = [...list, { scope: 'piece', id, key: t.piece.key, t: r5(t.piece.t), style: { ...style } }];
    } else {
      // styling something whole also clears what was set on its parts
      list = list.filter((l) => {
        if (t.scope === 'line') return !(l.scope !== 'shape' && l.id === t.id);
        const li = parts.lineIndex.get(l.id);
        return !(l.scope === 'shape' ? l.id === t.id : li !== undefined && parts.lines[li].layer === t.id);
      });
      if (style) list = [...list, { scope: t.scope, id: t.id, style: { ...style } }];
    }
  }
  return { ...cur, lines: list };
}

export function styleOfArea(spec: PaintSpec, parts: Parts, a: Area): AreaStyle | null {
  const i = parts.areas.indexOf(a), where = resolveAreas(parts, spec.areas);
  const k = where.indexOf(i);
  return k >= 0 ? spec.areas[k].style : null;
}

/** What a piece of line looks like now. */
export function styleOfPiece(spec: PaintSpec, parts: Parts, linework: Prim[], p: Piece): LineStyle {
  const r = resolveRules(parts, spec.lines);
  const l = parts.lines[p.line], prim = linework[l.prim];
  const base: LineStyle = prim && prim.kind !== 'text' ? { color: prim.paint.stroke, mm: prim.paint.strokeMm } : {};
  return { ...base, ...r.shape.get(l.layer), ...r.line.get(l.id), ...r.piece.get(p) };
}

/** Colour of the topmost ordinary fill under a point. */
export function fillUnder(linework: Prim[], p: Pt): string | null {
  for (let i = linework.length - 1; i >= 0; i--) {
    const q = linework[i];
    if (q.kind === 'text' || !q.paint.fill || q.layer === 'guides') continue;
    if (q.kind === 'circle' ? Math.hypot(p.x - q.cx, p.y - q.cy) <= q.r : flattenPath(q.d, 2e-3).some((s) => inLoop(p, s.pts))) return q.paint.fill;
  }
  return null;
}

/** When new lines divide coloured areas, every part keeps the colour. */
export function carryPaint(spec: PaintSpec, before: Parts, after: Parts): PaintSpec {
  const was = resolveAreas(before, spec.areas);
  const now = resolveAreas(after, spec.areas);
  const done = new Set(now);
  const list = [...spec.areas];
  spec.areas.forEach((p, k) => {
    if (was[k] < 0) return;
    const old = before.areas[was[k]];
    after.areas.forEach((a, i) => {
      if (done.has(i) || a.area > old.area * 1.001) return;
      const q = insidePoint(a);
      if (inArea(old, q)) {
        done.add(i);
        list.push({ key: a.key, x: r5(q.x), y: r5(q.y), style: structuredClone(p.style) });
      }
    });
  });
  return refreshPaint({ ...spec, areas: list }, after);
}

/** Groups of matching areas, from the centre outwards (for colouring everything at once). */
export function areaGroups(parts: Parts, c: Pt, tagOf?: (a: Area) => string | null): Area[][] {
  const groups: { tag: string | null; d: number; ref: Area; list: Area[] }[] = [];
  for (const a of parts.areas) {
    const tag = tagOf?.(a) ?? null;
    const d = Math.hypot(a.cx - c.x, a.cy - c.y);
    const g = groups.find((q) =>
      tag || q.tag ? q.tag === tag : q.ref.corners === a.corners && Math.abs(q.ref.area - a.area) < 4e-3 * a.area + 1e-7 && Math.abs(q.d - d) < 3e-3,
    );
    if (g) g.list.push(a);
    else groups.push({ tag, d, ref: a, list: [a] });
  }
  return groups.sort((p, q) => p.d - q.d).map((g) => g.list);
}
