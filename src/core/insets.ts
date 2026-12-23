/**
 * Inner outlines of the 43 cells at the size they are printed.
 *
 * An inner outline is the cell's triangle shrunk about its inscribed centre, so each
 * of its sides lies exactly `k × spacing` inside the cell's side. In millimetres, with
 * r the cell's inscribed radius, g the spacing, w the width of the cell's sides and
 * v the width of the inner outline:
 *
 *  - the renderer draws outline k only while 1 − k·g/r > 0.12 (it keeps 12 % of the cell);
 *  - the innermost outline leaves an opening of radius r − n·g − v/2;
 *  - the clear strip between a side and the first outline is g − (w + v)/2, and between
 *    two outlines g − v. It is the same in every cell.
 *
 * Only the isolated outlines are judged: nothing here looks at the bindu, colours,
 * text or other lines that happen to cross a cell, nor at ink spreading on paper.
 */
import type { Design, Prim, Scene } from './types';

/** An inner outline is drawn only while it keeps more than this share of its cell. */
export const INSET_KEEP = 0.12;

/** How much of the cell an outline `distance` inside it keeps, or null when it is left out. */
export function insetScale(inradius: number, distance: number): number | null {
  const k = 1 - distance / inradius;
  return k > INSET_KEEP ? k : null;
}

export interface InsetCellRef {
  ring: number;
  index: number;
}

export interface InsetSetup {
  /** the placed cells, in scene units */
  cells: (InsetCellRef & { inradius: number })[];
  /** millimetres per scene unit where it is printed */
  unitMm: number;
  /** spacing between outlines, scene units (as the renderer has it) */
  gap: number;
  /** inner outlines asked for in each cell */
  count: number;
  /** printed width of the cell's sides, mm */
  lineMm: number;
  /** printed width of an inner outline, mm */
  insetMm: number;
  /** a clear strip must be wider than this, mm (default 0: any clear strip) */
  minStripMm?: number;
  /** the opening must be wider than this radius, mm (default 0: any opening) */
  minOpenMm?: number;
}

export interface InsetCellResult extends InsetCellRef {
  /** inscribed radius, mm */
  rMm: number;
  /** outlines the renderer draws in this cell */
  drawn: number;
  /** radius of the opening left inside the innermost drawn outline, mm (negative: the strokes overlap) */
  openMm: number;
}

export interface InsetReport {
  /** cells and outlines asked for in each */
  cells: number;
  count: number;
  gapMm: number;
  lineMm: number;
  insetMm: number;
  /** cells with every outline drawn */
  full: number;
  /** cells that lose at least one outline (each counted once) */
  missing: InsetCellResult[];
  /** cells whose innermost outline leaves no opening */
  closed: InsetCellResult[];
  /** cells where an outline's stroke meets the stroke outside it */
  touching: InsetCellResult[];
  /** clear strip between a side and the first outline, mm */
  stripMm: number;
  /** clear strip between two outlines, mm (null with one outline) */
  betweenMm: number | null;
  /** the smallest cells: the first to lose their opening */
  limiting: InsetCellResult[];
  /** the spacing must be above loMm (clear strips) and below hiMm (an opening in every cell), mm */
  limits: { loMm: number; hiMm: number };
  /** the same, both ends excluded, when the two leave room; null when no spacing alone works */
  range: { loMm: number; hiMm: number } | null;
  every: InsetCellResult[];
}

const SAME = 1e-9;

/** Judge every outline of every cell. */
export function assessInsets(s: InsetSetup): InsetReport {
  const n = Math.max(1, Math.round(s.count));
  const g = s.gap * s.unitMm, w = s.lineMm, v = s.insetMm;
  const minStrip = s.minStripMm ?? 0, minOpen = s.minOpenMm ?? 0;
  const stripMm = g - (w + v) / 2;
  const betweenMm = n > 1 ? g - v : null;
  const every: InsetCellResult[] = s.cells.map((c) => {
    let drawn = 0;
    while (drawn < n && insetScale(c.inradius, s.gap * (drawn + 1)) !== null) drawn++;
    const rMm = c.inradius * s.unitMm;
    return { ring: c.ring, index: c.index, rMm, drawn, openMm: rMm - drawn * g - v / 2 };
  });
  const missing = every.filter((c) => c.drawn < n);
  const closed = every.filter((c) => c.drawn > 0 && !(c.openMm > minOpen));
  const firstTouches = !(stripMm > minStrip);
  const nextTouches = betweenMm !== null && !(betweenMm > minStrip);
  const touching = every.filter((c) => (c.drawn >= 1 && firstTouches) || (c.drawn >= 2 && nextTouches));
  const rMin = Math.min(...every.map((c) => c.rMm));
  const limiting = every.filter((c) => c.rMm <= rMin * (1 + SAME));

  // every cell, every edge: g > (w+v)/2, g > v between outlines, n·g < r − v/2 and n·g < 0.88 r
  const lo = Math.max((w + v) / 2 + minStrip, n > 1 ? v + minStrip : -Infinity);
  const hi = every.length ? Math.min(...every.map((c) => Math.min(c.rMm - v / 2 - minOpen, (1 - INSET_KEEP) * c.rMm) / n)) : -Infinity;
  const limits = { loMm: lo, hiMm: hi };
  const range = hi > lo ? limits : null;

  return {
    cells: every.length, count: n, gapMm: g, lineMm: w, insetMm: v,
    full: every.length - missing.length, missing, closed, touching, stripMm, betweenMm, limiting, limits, range, every,
  };
}

/** Every outline drawn, open, and clear of its neighbours. */
export function insetsClear(r: InsetReport): boolean {
  return r.missing.length === 0 && r.closed.length === 0 && r.touching.length === 0;
}

const snap = (k: number, step: number) => +(k * step).toFixed(6);

/**
 * The spacing on a whole step that is nearest to the present one and keeps every outline
 * clear, retested with the same rule the renderer uses. Null when the present spacing is
 * already clear, or when no step fits.
 */
export function suggestInsetGap(s: InsetSetup, steps: number[] = [0.05, 0.01]): number | null {
  const now = assessInsets(s);
  if (insetsClear(now) || !now.range) return null;
  const { loMm, hiMm } = now.range;
  const test = (mm: number) => insetsClear(assessInsets({ ...s, gap: mm / s.unitMm }));
  for (const step of steps) {
    // walk inwards from the end nearest the present spacing, never offering an end that fails
    const down = now.gapMm >= hiMm;
    let k = down ? Math.ceil(hiMm / step) : Math.floor(loMm / step);
    for (let i = 0; i < 1000; i++, k += down ? -1 : 1) {
      const mm = snap(k, step);
      if (down ? mm <= loMm : mm >= hiMm) break;
      if (mm <= loMm || mm >= hiMm || !(mm > 0)) continue;
      if (test(mm)) return mm;
    }
  }
  return null;
}

export interface InsetRemedy {
  /** thinner sides (the outlines keep their share of it), with a spacing that then works */
  line?: { lineMm: number; insetMm: number; gapMm: number };
  /** a larger centre: every cell grows by `factor`; the spacing and line widths stay in mm */
  grow?: { factor: number; gapMm: number };
}

/**
 * When no spacing alone can work: the thickest line, or the smallest growth of the
 * centre, that leaves room for one, each with a spacing on a whole step.
 */
export function insetRemedies(s: InsetSetup, o: { lineMin: number; lineStep?: number; gapStep?: number; growStep?: (factor: number) => number }): InsetRemedy {
  const out: InsetRemedy = {};
  const gapStep = o.gapStep ?? 0.05;
  const share = s.lineMm > 0 ? s.insetMm / s.lineMm : 0.5;
  const fits = (t: InsetSetup): number | null => {
    const r = assessInsets(t);
    if (insetsClear(r)) return r.gapMm;
    return suggestInsetGap(t, [gapStep, 0.01]);
  };

  const lineStep = o.lineStep ?? 0.01;
  for (let k = Math.floor(s.lineMm / lineStep - SAME); k * lineStep >= o.lineMin - SAME; k--) {
    const lineMm = snap(k, lineStep);
    if (lineMm >= s.lineMm) continue;
    const t = { ...s, lineMm, insetMm: +(lineMm * share).toFixed(6) };
    const gapMm = fits(t);
    if (gapMm !== null) {
      out.line = { lineMm, insetMm: t.insetMm, gapMm };
      break;
    }
  }

  const base = assessInsets(s);
  const n = base.count;
  const v = s.insetMm, minOpen = s.minOpenMm ?? 0;
  const lo = Math.max((s.lineMm + v) / 2 + (s.minStripMm ?? 0), n > 1 ? v + (s.minStripMm ?? 0) : -Infinity);
  if (base.every.length && Number.isFinite(lo)) {
    // the centre grows least with the narrowest spacing whose strips are clear: the first whole
    // step above the stroke limit, or the present spacing if that is narrower and still clear
    const step = snap(Math.floor(lo / gapStep + SAME) + 1, gapStep);
    const g = base.gapMm > lo && base.gapMm < step ? base.gapMm : step;
    const rMin = Math.min(...base.every.map((c) => c.rMm));
    let factor = Math.max((n * g + v / 2 + minOpen) / rMin, (n * g) / ((1 - INSET_KEEP) * rMin)) * (1 + 1e-6);
    if (o.growStep) factor = o.growStep(factor);
    for (let i = 0; i < 20 && factor > 0; i++) {
      const t = { ...s, unitMm: s.unitMm * factor, gap: g / (s.unitMm * factor) };
      if (insetsClear(assessInsets(t))) {
        if (factor > 1 + SAME) out.grow = { factor, gapMm: g };
        break;
      }
      factor = o.growStep ? o.growStep(factor * (1 + 1e-4)) : factor * (1 + 1e-4);
    }
  }
  return out;
}

/** How the drawing is printed: its scale and the width each line comes out at. */
export interface InsetPrint {
  /** millimetres per scene unit on the page */
  unitMm: number;
  /** printed width of a line drawn `mm` wide */
  width(mm: number): number;
}

export interface InsetSubject {
  setup: InsetSetup;
  /** the triangles are drawn with parallel lines too: openings and strips are not judged */
  doubled: boolean;
  /** some of these lines were given a width of their own, so the design's line weight no longer decides it */
  restyled: boolean;
}

const SIDES = /^triangle:\d+:0(\/|$)/;
const OUTLINES = /^cell-inset:(\d+:\d+):/;

/** How wide a placed line is, mm. A dotted line is as wide as its dots. */
function widthOf(p: Exclude<Prim, { kind: 'text' }>, unitMm: number): number {
  if (p.kind !== 'path' || !p.role?.endsWith('/dots')) return p.paint.strokeMm;
  let lo = Infinity, hi = -Infinity;
  for (const c of p.d) {
    if (c[0] === 'Z') break;
    for (let i = 1; i < c.length; i += 2) {
      lo = Math.min(lo, c[i] as number);
      hi = Math.max(hi, c[i] as number);
    }
  }
  return hi > lo ? (hi - lo) * unitMm + p.paint.strokeMm : p.paint.strokeMm;
}

/** The lines of one kind that can be seen. */
const visible = (prims: Prim[], re: RegExp) =>
  prims.filter((p): p is Exclude<Prim, { kind: 'text' }> => p.kind !== 'text' && !!p.role && re.test(p.role) && !!p.paint.stroke && p.paint.strokeMm > 0);

const cellsIn = (prims: Prim[]) => new Set(visible(prims, OUTLINES).map((p) => OUTLINES.exec(p.role!)![1]));

/**
 * What the inner outlines of a design are judged on: the placed cells, the spacing and the
 * widest placed stroke of the sides and of the outlines (after colouring). A cell whose
 * outline was hidden with the Colour tool is left out: hiding it was a choice. Null when
 * the design shows no inner outlines.
 */
export function insetSubject(design: Design, scene: Scene, print?: InsetPrint): InsetSubject | null {
  if (!scene.cells?.length || !design.triangles.visible || !(design.cells.insets > 0)) return null;
  const made = cellsIn(scene.linework), seen = cellsIn(scene.prims);
  if (made.size && !seen.size) return null;
  const own = design.triangles.lineMm;
  const sides = visible(scene.prims, SIDES).map((p) => widthOf(p, scene.unitMm));
  const outlines = visible(scene.prims, OUTLINES).map((p) => widthOf(p, scene.unitMm));
  // no side to be seen: every one was hidden, and nothing is there to touch
  const line = Math.max(0, ...sides);
  const inset = outlines.length ? Math.max(...outlines) : own * 0.5;
  const differs = (mm: number, as: number) => Math.abs(mm - as) > 1e-9;
  return {
    setup: {
      cells: scene.cells.filter((c) => !made.has(`${c.ring}:${c.index}`) || seen.has(`${c.ring}:${c.index}`)),
      unitMm: print ? print.unitMm : scene.unitMm,
      gap: design.cells.insetGapMm / scene.unitMm,
      count: design.cells.insets,
      lineMm: print && line > 0 ? print.width(line) : line,
      insetMm: print ? print.width(inset) : inset,
    },
    doubled: design.triangles.lines > 1,
    restyled: !sides.length || sides.some((w) => differs(w, own)) || outlines.some((w) => differs(w, own * 0.5)),
  };
}
