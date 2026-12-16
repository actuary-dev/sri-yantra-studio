import { describe, expect, it } from 'vitest';
import { drawnApexAngle, dragBase, dragEdge, dragSide, fitTriangle, insetShape, levelReader, tidyIssues } from './fit';
import { normaliseShape, shapeCorners, shapeFromPoints } from './shape';
import type { ShapeFigure } from './types';
import type { Pt } from './planar';

const tri = (p: Partial<ShapeFigure>): ShapeFigure => ({
  id: 't', type: 'shape', visible: true, lock: 'isosceles', x: 0, y: 0, w: 1, h: 0.8, skew: 0, rotationDeg: 0,
  lineMm: 0.5, lines: 1, lineGapMm: 1.2, rows: 1, fill: null, ...p,
});

/** Where two lines (each through two points) cross. */
function cross(a: Pt, b: Pt, c: Pt, d: Pt): Pt {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / (r.x * s.y - r.y * s.x);
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}
const distToLine = (p: Pt, a: Pt, b: Pt) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);

describe('fitting a triangle', () => {
  // T1 points up, T2 (larger) points down; T3 sits 0.2 below T1's apex, its base on T2's base,
  // and its side passes exactly through the point where T1 and T2 cross
  const T1 = tri({ y: -0.1, w: 1.2, h: 0.9 });
  const T2 = tri({ y: 0.05, w: 1.6, h: 1.1, rotationDeg: 180 });
  const [A1, L1] = shapeCorners(T1);
  const c2 = shapeCorners(T2);
  // T2 upside down: corners [apex, base left (on screen right), base right (on screen left)]
  const X = cross(A1, L1, c2[0], c2[2]);

  // T3 points up like T1, its base 0.2 below T1's base, its apex on T2's base: the width is what is solved
  const T1base = levelReader(T1).read(T1.h / 2);
  const T2base = { kind: 'line' as const, a: c2[1], b: c2[2] };

  it('solves the width so that a side passes through a crossing, apex and base held', () => {
    const r = fitTriangle({ ...T1, id: 't3' }, { apex: { kind: 'on', pick: T2base }, base: { kind: 'at', value: T1base - 0.2 }, width: { kind: 'keep' }, through: { p: X, change: 'width' } });
    expect(r.error).toBeUndefined();
    const [A, L, R] = shapeCorners(r.shape!);
    expect(distToLine(X, A, L)).toBeLessThan(1e-12);
    expect(A.y).toBeCloseTo(c2[1].y, 12);
    expect(-L.y).toBeCloseTo(T1base - 0.2, 12);
    expect(R.y).toBeCloseTo(L.y, 12);
    expect(A.x).toBeCloseTo(0, 12);
    expect(r.shape!.rotationDeg).toBe(0);
  });

  it('solves the height (apex moves) for a given width, base held', () => {
    const r = fitTriangle({ ...T1 }, { apex: { kind: 'follow' }, base: { kind: 'at', value: T1base - 0.2 }, width: { kind: 'width', value: 1.6 }, through: { p: X, change: 'apex' } });
    expect(r.error).toBeUndefined();
    const [A, L] = shapeCorners(r.shape!);
    expect(distToLine(X, A, L)).toBeLessThan(1e-9);
    expect(r.shape!.w).toBeCloseTo(1.6, 12);
    expect(-L.y).toBeCloseTo(T1base - 0.2, 12);
    expect(A.y).toBeCloseTo(-0.45, 9);
  });

  it('solves where the base goes for a given width, apex held', () => {
    const r = fitTriangle({ ...T1 }, { apex: { kind: 'keep' }, base: { kind: 'follow' }, width: { kind: 'keep' }, through: { p: { x: 0.3, y: 0.1 }, change: 'base' } });
    expect(r.error).toBeUndefined();
    const s = r.shape!;
    const [A, , R] = shapeCorners(s);
    expect(distToLine({ x: 0.3, y: 0.1 }, A, R)).toBeLessThan(1e-9);
    expect(R.y).toBeCloseTo(0.75, 9);
    expect(A.x).toBeCloseTo(A1.x, 12);
    expect(A.y).toBeCloseTo(A1.y, 12);
  });

  it('says so when the point is beyond reach', () => {
    // apex and apex angle fixed: the sides cannot move, so moving the base cannot reach an outside point
    expect(fitTriangle({ ...T1 }, { apex: { kind: 'keep' }, base: { kind: 'follow' }, width: { kind: 'angle', deg: 60 }, through: { p: { x: 0.9, y: 0.1 }, change: 'base' } }).shape).toBeNull();
    // a point above the apex cannot be on a side
    expect(fitTriangle({ ...T1 }, { apex: { kind: 'keep' }, base: { kind: 'keep' }, width: { kind: 'keep' }, through: { p: { x: 0.1, y: -0.9 }, change: 'width' } }).error).toBe('pointOutside');
  });

  it('sets apex and base at exact distances from the centre, for an upside-down triangle too', () => {
    const r = fitTriangle(tri({ rotationDeg: 180 }), { apex: { kind: 'at', value: -0.3 }, base: { kind: 'at', value: 0.25 }, width: { kind: 'keep' } });
    const [A, L] = shapeCorners(r.shape!);
    expect(A.y).toBeCloseTo(0.3, 12);
    expect(L.y).toBeCloseTo(-0.25, 12);
    expect(r.shape!.w).toBeCloseTo(1, 12);
  });

  it('keeps an equilateral triangle equilateral only when it comes out so', () => {
    const eq = tri({ lock: 'equilateral', w: 1, h: Math.sqrt(3) / 2 });
    expect(fitTriangle(eq, { apex: { kind: 'keep' }, base: { kind: 'height', value: 0.5 }, width: { kind: 'keep' } }).shape!.lock).toBe('isosceles');
    expect(fitTriangle(eq, { apex: { kind: 'keep' }, base: { kind: 'height', value: 0.5 }, width: { kind: 'angle', deg: 60 } }).shape!.lock).toBe('equilateral');
  });
});

describe('dragging a side or the base', () => {
  it('a side passes through the point; apex, base and symmetry kept', () => {
    const f = tri({ x: 0.1, y: 0.2, rotationDeg: 30 });
    const [A0, L0] = shapeCorners(f);
    const to = { x: L0.x * 0.5 + A0.x * 0.5 - 0.05, y: L0.y * 0.5 + A0.y * 0.5 };
    const g = dragSide(f, 0, to)!;
    const [A, L, R] = shapeCorners(g);
    expect(distToLine(to, A, L)).toBeLessThan(1e-12);
    expect(A.x).toBeCloseTo(A0.x, 12);
    expect(A.y).toBeCloseTo(A0.y, 12);
    expect(g.h).toBeCloseTo(f.h, 12);
    expect(Math.hypot(A.x - L.x, A.y - L.y)).toBeCloseTo(Math.hypot(A.x - R.x, A.y - R.y), 12);
  });

  it('the base moves along the axis; apex and width kept', () => {
    const f = tri({ rotationDeg: 180 });
    const g = dragBase(f, { x: 0.3, y: -0.6 })!;
    const [A, L] = shapeCorners(g);
    expect(A.y).toBeCloseTo(0.4, 12);
    expect(L.y).toBeCloseTo(-0.6, 12);
    expect(g.w).toBeCloseTo(1, 12);
  });

  it('a right-angled triangle keeps its upright side; its long side passes through the point', () => {
    const f = tri({ lock: 'right', skew: -0.5 });
    const [A0, L0] = shapeCorners(f);
    const g = dragSide(f, 1, { x: 0.2, y: 0 })!;
    const [A, L, R] = shapeCorners(g);
    expect(A.x).toBeCloseTo(A0.x, 12);
    expect(L.x).toBeCloseTo(L0.x, 12);
    expect(distToLine({ x: 0.2, y: 0 }, A, R)).toBeLessThan(1e-12);
    expect(dragSide(f, 0, { x: 0, y: 0 })).toBeNull();
  });

  it('an edge of an oblong moves alone', () => {
    const f = tri({ lock: 'rect', w: 1, h: 0.6 });
    const g = dragEdge(f, 0, { x: 0, y: -0.5 })!;
    const c = shapeCorners(g);
    expect(c[0].y).toBeCloseTo(-0.5, 12);
    expect(c[2].y).toBeCloseTo(0.3, 12);
    expect(g.w).toBeCloseTo(1, 12);
  });
});

describe('copies at an even gap', () => {
  it('every side of a triangle moves in by the same distance', () => {
    const f = tri({ w: 1.3, h: 0.7, x: 0.1, rotationDeg: 180 });
    const g = insetShape(f, 0.05)!;
    const c0 = shapeCorners(f), c1 = shapeCorners(g);
    for (let i = 0; i < 3; i++) {
      const a0 = c0[i], b0 = c0[(i + 1) % 3];
      for (const p of [c1[i], c1[(i + 1) % 3]]) expect(distToLine(p, a0, b0)).toBeCloseTo(0.05, 12);
    }
  });
  it('a square on its corner keeps its middle', () => {
    const f = tri({ lock: 'square', w: 1, h: 1, rotationDeg: 45 });
    const g = insetShape(f, 0.1)!;
    expect(g.w).toBeCloseTo(0.8, 12);
    expect(g.x).toBe(0);
  });
});

describe('tidying slips of the finger', () => {
  // shapes from a design drawn by hand (Panchanguli yantra): turned 0.3° off, 0.3 mm off centre, 90.3° apex, an oblong 1 mm off centre
  const mm = 300 / 2 / 1.6;
  const shapes: ShapeFigure[] = [
    tri({ id: 'a', x: 0.002963333828712361, y: 0.3149408315644773, w: 2.2661349246749953, h: 1.1269208923867942, rotationDeg: 179.69867041153648 }),
    tri({ id: 'b', lock: 'rect', x: 0.01087942609694531, y: 0.0018132100150128894, w: 1.2217588521938905, h: 0.8192199206000459 }),
    tri({ id: 'c', lock: 'square', w: 0.5, h: 0.5, rotationDeg: 45 }),
    tri({ id: 'd', lock: 'square', w: 0.5, h: 0.5, rotationDeg: 45 }),
  ];
  const issues = tidyIssues(shapes, mm);
  it('finds each slip', () => {
    expect(issues.filter((i) => i.id === 'a').map((i) => i.kind)).toEqual(['tilt', 'centre', 'angle']);
    expect(issues.filter((i) => i.id === 'b').map((i) => i.kind)).toEqual(['centre']);
    expect(issues.filter((i) => i.id === 'd').map((i) => i.kind)).toEqual(['twin']);
    expect(issues.some((i) => i.id === 'c')).toBe(false);
  });
  it('a hidden copy is never a twin of a shown shape, in either order', () => {
    const shown = tri({ id: 'shown', lock: 'square', w: 1.1, h: 1.1 });
    const hidden = { ...shown, id: 'hidden', visible: false };
    for (const list of [[hidden, shown], [shown, hidden]]) expect(tidyIssues(list, mm).filter((i) => i.kind === 'twin')).toEqual([]);
  });
  it('boxes leaning opposite ways are not twins', () => {
    const l = tri({ id: 'l', lock: 'free', w: 0.8, h: 0.6, skew: 0.2 });
    const r = { ...l, id: 'r', skew: -0.2 };
    expect(tidyIssues([l, r], mm).filter((i) => i.kind === 'twin')).toEqual([]);
  });
  it('and puts it right exactly', () => {
    const a = [...issues].reverse().find((i) => i.id === 'a')!.fixed!;
    expect(a.rotationDeg).toBe(180);
    const [A] = shapeCorners(a);
    expect(A.x).toBeCloseTo(0, 12);
    expect((2 * Math.atan(a.w / 2 / a.h) * 180) / Math.PI).toBeCloseTo(90, 9);
    const b = issues.find((i) => i.id === 'b')!.fixed!;
    expect(b.x).toBe(0);
    expect(b.y).toBe(0);
  });
});

describe('triangles of any kind become free shapes', () => {
  const base = tri({});
  it('isosceles about any corner', () => {
    const s = shapeFromPoints(base, { x: 1, y: 0 }, { x: -0.5, y: 0.4 }, { x: -0.5, y: -0.4 });
    expect(s.lock).toBe('isosceles');
    const c = shapeCorners(s);
    expect(c[0].x).toBeCloseTo(1, 12);
  });
  it('right-angled, whichever way it faces', () => {
    for (const [P, Q, R] of [
      [{ x: 0, y: 0 }, { x: 0, y: -1 }, { x: 0.6, y: 0 }],
      [{ x: 0, y: 0 }, { x: 0.6, y: 0 }, { x: 0, y: -1 }],
      [{ x: 0.6, y: 0 }, { x: 0, y: 0 }, { x: 0.6, y: 1 }],
    ] as [Pt, Pt, Pt][]) {
      const s = shapeFromPoints(base, P, Q, R);
      expect(s.lock).toBe('right');
      const c = shapeCorners(s);
      for (const q of [P, Q, R]) expect(Math.min(...c.map((k) => Math.hypot(k.x - q.x, k.y - q.y)))).toBeLessThan(1e-12);
    }
  });
  it('anything else stays exactly as drawn', () => {
    const pts: Pt[] = [{ x: 0.1, y: -0.9 }, { x: -0.7, y: 0.3 }, { x: 0.5, y: 0.2 }];
    const s = shapeFromPoints(base, pts[0], pts[1], pts[2]);
    expect(s.lock).toBe('free');
    const c = shapeCorners(s);
    for (const q of pts) expect(Math.min(...c.map((k) => Math.hypot(k.x - q.x, k.y - q.y)))).toBeLessThan(1e-12);
  });
});

describe('a fit is checked on the triangle as drawn (R1)', () => {
  const keep = { kind: 'keep' } as const;
  const iso = () => normaliseShape(tri({ id: 'i', lock: 'isosceles', w: 1, h: 1 }));
  const right = () => normaliseShape(tri({ id: 'r', lock: 'right', w: 1, h: 1 }));
  const onSide = (f: ShapeFigure, P: Pt) => {
    const [A, L, R] = shapeCorners(f);
    return Math.min(distToLine(P, A, L), distToLine(P, A, R));
  };
  // turn the fixture 37° and move it, carrying the point with it
  const turnAndMove = (f: ShapeFigure, P: Pt) => {
    const c = Math.cos((37 * Math.PI) / 180), s = Math.sin((37 * Math.PI) / 180);
    const T = (p: Pt) => ({ x: p.x * c - p.y * s + 0.3, y: p.x * s + p.y * c - 0.2 });
    const g = { ...f, rotationDeg: 37 };
    const m = T({ x: f.x, y: f.y });
    return { f: { ...g, x: m.x, y: m.y }, P: T(P) };
  };

  it('a right triangle fitted to a 60° apex has a 60° apex (it used to measure 49.1°)', () => {
    const r = fitTriangle(right(), { apex: keep, base: keep, width: { kind: 'angle', deg: 60 } });
    expect(drawnApexAngle(r.shape!)).toBeCloseTo(60, 6);
  });
  it('a right triangle cannot have a 90° or wider apex: refused, nothing made', () => {
    for (const deg of [90, 100]) {
      const r = fitTriangle(right(), { apex: keep, base: keep, width: { kind: 'angle', deg } });
      expect(r.shape).toBeNull();
      expect(r.error).toBe('angleUnsupported');
    }
  });
  it('a leaning triangle gets the apex angle between its actual sides', () => {
    for (const skew of [0.2, -0.2]) {
      const f = normaliseShape(tri({ lock: 'free', skew, w: 1, h: 1 }));
      const r = fitTriangle(f, { apex: keep, base: keep, width: { kind: 'angle', deg: 70 } });
      expect(drawnApexAngle(r.shape!)).toBeCloseTo(70, 6);
      expect(r.shape!.skew).toBe(f.skew);
    }
  });
  it('an isosceles triangle still gets its angle the same way as before', () => {
    const r = fitTriangle(iso(), { apex: keep, base: keep, width: { kind: 'angle', deg: 60 } });
    expect(r.shape!.w).toBeCloseTo(2 * Math.tan(Math.PI / 6), 12);
    expect(drawnApexAngle(r.shape!)).toBeCloseTo(60, 9);
  });
  it('a point past the base is refused (it used to be accepted with the base at y = 0.5)', () => {
    const r = fitTriangle(iso(), { apex: keep, base: keep, width: { kind: 'follow' }, through: { p: { x: 0.4, y: 0.7 }, change: 'width' } });
    expect(r.shape).toBeNull();
    expect(r.error).toBe('pointOutside');
  });
  it('a point on the side, its middle or right by the base corner, is accepted and lies exactly on the side', () => {
    for (const P of [{ x: 0.3, y: 0 }, { x: -0.3, y: 0 }, { x: 0.45, y: 0.4999 }]) {
      const r = fitTriangle(iso(), { apex: keep, base: keep, width: { kind: 'follow' }, through: { p: P, change: 'width' } });
      expect(r.shape).not.toBeNull();
      expect(onSide(r.shape!, P)).toBeLessThan(1e-9);
    }
  });
  it('turned and moved, the same fits behave the same', () => {
    const ok = turnAndMove(iso(), { x: 0.3, y: 0 });
    const good = fitTriangle(ok.f, { apex: keep, base: keep, width: { kind: 'follow' }, through: { p: ok.P, change: 'width' } });
    expect(onSide(good.shape!, ok.P)).toBeLessThan(1e-9);
    const past = turnAndMove(iso(), { x: 0.4, y: 0.7 });
    expect(fitTriangle(past.f, { apex: keep, base: keep, width: { kind: 'follow' }, through: { p: past.P, change: 'width' } }).shape).toBeNull();
  });
  it('a right triangle does not claim a point on the far side of its upright', () => {
    const r = fitTriangle(right(), { apex: keep, base: keep, width: { kind: 'follow' }, through: { p: { x: -0.9, y: 0.2 }, change: 'width' } });
    expect(r.shape).toBeNull();
  });
  it('moving the apex or the base to meet a point never uses the side beyond its corner', () => {
    for (const change of ['apex', 'base'] as const) {
      const r = fitTriangle(iso(), { apex: keep, base: keep, width: { kind: 'keep' }, through: { p: { x: 0.2, y: 0.1 }, change } });
      if (r.shape) expect(onSide(r.shape, { x: 0.2, y: 0.1 })).toBeLessThan(1e-9);
    }
  });
});

