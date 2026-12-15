import { describe, expect, it } from 'vitest';
import { onlyMending, planExact, solveExact, type ExactInput } from './exact';
import { normaliseShape, shapeCorners, shapeFacts } from './shape';
import type { DrawnLine, SceneLine, ShapeFigure } from './types';
import type { Pt } from './planar';

const shape = (id: string, lock: ShapeFigure['lock'], x: number, y: number, w: number, h: number, rotationDeg = 0, skew = 0): ShapeFigure =>
  normaliseShape({ id, type: 'shape', visible: true, lock, x, y, w, h, skew, rotationDeg, lineMm: 0.5, lines: 1, lineGapMm: 1, rows: 1, fill: null });
const seg = (ax: number, ay: number, bx: number, by: number, owner = 'fig'): SceneLine => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, owner });
const lineDist = (p: Pt, a: Pt, b: Pt) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
const onCircle = (p: Pt, r = 1) => Math.abs(Math.hypot(p.x, p.y) - r);
const TOL = 0.01;

/** An upside-down triangle whose base corners rest exactly on the unit circle at height `by`, apex at (0, apexY). */
function downTriangle(id: string, by: number, apexY: number): ShapeFigure {
  const half = Math.sqrt(1 - by * by);
  const h = apexY - by;
  return shape(id, 'isosceles', 0, (apexY + by) / 2, 2 * half, h, 180);
}

const run = (input: Omit<ExactInput, 'tol' | 'extent'> & Partial<ExactInput>) => {
  const full: ExactInput = { tol: TOL, extent: 1.5, ...input };
  const plan = planExact(full);
  return { plan, out: solveExact(plan, { tol: full.tol }) };
};
const byId = (shapes: ShapeFigure[], id: string) => shapes.find((f) => f.id === id) as ShapeFigure;

// two fixed lines that cross at (0, 0.7)
const X = [seg(-0.5, 0.2, 0.5, 1.2), seg(0.5, 0.2, -0.5, 1.2, 'fig2')];

describe('making a drawing exact in one go', () => {
  it('puts the apex on its crossing and keeps both base corners on the circle (where Fix used to pull one off)', () => {
    const t = downTriangle('t', -0.3, 0.7 + 0.002);
    const { plan, out } = run({ shapes: [t], segs: X, rounds: [{ x: 0, y: 0, r: 1 }] });
    expect(plan.todo.map((c) => c.what)).toEqual(['point']);
    expect(out.left).toEqual([]);
    const c = shapeCorners(byId(out.shapes, 't'));
    expect(Math.hypot(c[0].x, c[0].y - 0.7)).toBeLessThan(1e-9);
    expect(onCircle(c[1])).toBeLessThan(1e-9);
    expect(onCircle(c[2])).toBeLessThan(1e-9);
    expect(byId(out.shapes, 't').rotationDeg).toBe(180);
  });

  it('a corner of another shape resting exactly on a side stays on it', () => {
    const t = downTriangle('t', -0.3, 0.7 + 0.002);
    // a small square whose top-left corner sits exactly on the triangle's right side
    const tc = shapeCorners(t);
    const P = { x: tc[0].x + 0.4 * (tc[1].x - tc[0].x), y: tc[0].y + 0.4 * (tc[1].y - tc[0].y) };
    const q = shape('q', 'square', P.x + 0.05, P.y + 0.05, 0.1, 0.1);
    const { out } = run({ shapes: [t, q], segs: X, rounds: [{ x: 0, y: 0, r: 1 }] });
    expect(out.left).toEqual([]);
    const t2 = out.shapes.find((f) => f.id === 't') ?? t, q2 = out.shapes.find((f) => f.id === 'q') ?? q;
    const c = shapeCorners(t2);
    expect(Math.hypot(c[0].x, c[0].y - 0.7)).toBeLessThan(1e-9);
    expect(lineDist(shapeCorners(q2)[0], c[0], c[1])).toBeLessThan(1e-9);
    expect(onCircle(c[1])).toBeLessThan(1e-9);
    expect(onCircle(c[2])).toBeLessThan(1e-9);
  });

  it('a side is made to pass exactly through the crossing of two other lines', () => {
    // fixed lines crossing at P = (0.3, 0.1); the triangle's right side misses P by a hair
    const P = { x: 0.3, y: 0.1 };
    const lines = [seg(0.1, -0.1, 0.5, 0.3, 'a'), seg(0.1, 0.3, 0.5, -0.1, 'b')];
    const t0 = shape('t', 'isosceles', 0, 0, 1.2, 1);
    const c0 = shapeCorners(t0);
    const miss = lineDist(P, c0[0], c0[2]);
    expect(miss).toBeGreaterThan(1e-4);
    // move it sideways so the miss is small
    const dx = (miss - 0.002) * (Math.hypot(c0[2].x - c0[0].x, c0[2].y - c0[0].y) / Math.abs(c0[2].y - c0[0].y));
    const t = { ...t0, x: t0.x + (P.x > (c0[0].x + c0[2].x) / 2 ? dx : -dx) };
    const before = lineDist(P, shapeCorners(t)[0], shapeCorners(t)[2]);
    expect(before).toBeGreaterThan(1e-4);
    expect(before).toBeLessThan(0.004);
    const { plan, out } = run({ shapes: [t], segs: lines, rounds: [] });
    expect(plan.todo.some((c) => c.what === 'through')).toBe(true);
    const c = shapeCorners(byId(out.shapes, 't'));
    expect(lineDist(P, c[0], c[2])).toBeLessThan(1e-9);
  });

  it('two bases meant to lie on one line are lined up exactly', () => {
    const a = shape('a', 'isosceles', -0.2, 0, 0.6, 0.5);
    // b's base (y = 0.253) lies 0.003 below a's base (y = 0.25), overlapping it
    const b = shape('b', 'isosceles', 0.15, 0.053, 0.5, 0.4, 0);
    const { plan, out } = run({ shapes: [a, b], segs: [], rounds: [] });
    expect(plan.todo.some((c) => c.what === 'along')).toBe(true);
    const A = shapeCorners(out.shapes.find((f) => f.id === 'a') ?? a), B = shapeCorners(out.shapes.find((f) => f.id === 'b') ?? b);
    expect(lineDist(B[1], A[1], A[2])).toBeLessThan(1e-9);
    expect(lineDist(B[2], A[1], A[2])).toBeLessThan(1e-9);
  });

  it('leaves a wish it cannot meet without pulling an exact contact apart, and says so', () => {
    // equilateral: apex exactly on P, base corners exactly on the circle: nothing left to move
    const P = { x: 0, y: -1 };
    const t = shape('t', 'equilateral', 0, -0.25, Math.sqrt(3), 1);
    const c = shapeCorners(t);
    expect(Math.hypot(c[0].x - P.x, c[0].y - P.y)).toBeLessThan(1e-9);
    expect(onCircle(c[1])).toBeLessThan(1e-9);
    // a line that misses the left base corner by a hair, at an angle
    const L = seg(c[1].x - 0.2, c[1].y + 0.003 - 0.2, c[1].x + 0.2, c[1].y + 0.003 + 0.2, 'l');
    const { plan, out } = run({ shapes: [t], segs: [seg(-0.3, -1, 0.3, -1, 'p'), L], rounds: [{ x: 0, y: 0, r: 1 }] });
    expect(plan.todo.length).toBeGreaterThan(0);
    expect(out.left.length).toBe(plan.todo.length);
    expect(out.shapes).toEqual([]);
  });

  it('straightens a shape turned a fraction of a degree, and its exact contacts stay exact', () => {
    // apex exactly on the crossing at (0, -0.5), turned 0.4°
    const t0 = shape('t', 'isosceles', 0, 0, 0.8, 1, 0);
    const turned = { ...t0, rotationDeg: 0.4 };
    const a = shapeCorners(turned)[0];
    const moved = { ...turned, x: turned.x - a.x, y: turned.y - (a.y + 0.5) };
    expect(Math.hypot(shapeCorners(moved)[0].x, shapeCorners(moved)[0].y + 0.5)).toBeLessThan(1e-12);
    const lines = [seg(-0.3, -0.5, 0.3, -0.5, 'h'), seg(-0.3, -0.8, 0.3, -0.2, 'd')];
    const { plan, out } = run({ shapes: [moved], segs: lines, rounds: [], tidy: true });
    expect(plan.todo.map((c) => c.what)).toContain('tilt');
    const f = byId(out.shapes, 't');
    expect(f.rotationDeg).toBeCloseTo(0, 12);
    const c = shapeCorners(f);
    expect(Math.hypot(c[0].x, c[0].y + 0.5)).toBeLessThan(1e-9);
  });

  it('things without near misses do not move', () => {
    const t = downTriangle('t', -0.3, 0.7 + 0.002);
    const far = shape('far', 'square', 5, 5, 0.3, 0.3);
    const { out } = run({ shapes: [t, far], segs: X, rounds: [{ x: 0, y: 0, r: 1 }] });
    expect(out.shapes.map((f) => f.id)).toEqual(['t']);
  });

  it('moves a drawn line end onto the circle it nearly touches', () => {
    const l: DrawnLine = { id: 'l1', ax: 0, ay: 0, bx: 0.6, by: 0.797, repeat: 1, lineMm: 0.5 };
    const { out } = run({ shapes: [], lines: [l], segs: [], rounds: [{ x: 0, y: 0, r: 1 }] });
    expect(out.lines).toHaveLength(1);
    expect(onCircle({ x: out.lines[0].bx, y: out.lines[0].by })).toBeLessThan(1e-9);
    // its other end was exactly on the centre and stays there
    expect(Math.hypot(out.lines[0].ax, out.lines[0].ay)).toBeLessThan(1e-9);
  });

  it('is quick enough for a busy drawing', () => {
    const shapes: ShapeFigure[] = [];
    for (let i = 0; i < 40; i++) shapes.push(shape(`s${i}`, i % 3 ? 'isosceles' : 'square', Math.cos(i) * 0.6, Math.sin(i * 1.3) * 0.6, 0.3 + (i % 5) * 0.05, 0.25 + (i % 4) * 0.05, (i % 4) * 90));
    const t0 = performance.now();
    const plan = planExact({ shapes, segs: X, rounds: [{ x: 0, y: 0, r: 1 }], extent: 1.5, tol: TOL });
    expect(performance.now() - t0).toBeLessThan(400);
    const t1 = performance.now();
    solveExact(plan, { tol: TOL, budgetMs: 2500 });
    expect(performance.now() - t1).toBeLessThan(4000);
  });

  describe('an angle, tilt or position the maker chose is never changed unless asked', () => {
    // the handoff's R0 case: an isosceles triangle set on purpose to a 60.4° apex, nothing near it
    const deliberate = () => shape('intentional', 'isosceles', 0.55, 0.44, 2 * 0.4 * Math.tan((30.2 * Math.PI) / 180), 0.4);

    it('making near misses exact leaves a deliberate 60.4° apex alone (also when the shape is stiff)', () => {
      const f = deliberate();
      expect(shapeFacts(f).angles[0]).toBeCloseTo(60.4, 9);
      for (const stiff of [new Set<string>(), new Set([f.id])]) {
        const plan = planExact({ shapes: [f], segs: [], rounds: [], extent: 2, tol: 0.01, stiff });
        expect(plan.todo).toEqual([]);
        const out = solveExact(plan, { tol: 0.01, stiff });
        expect(out.shapes).toEqual([]);
        expect(out.mended).toEqual([]);
      }
    });

    it('tidying, when asked for, may round it to 60°', () => {
      const f = deliberate();
      const plan = planExact({ shapes: [f], segs: [], rounds: [], extent: 2, tol: 0.01, tidy: true });
      expect(plan.todo.map((c) => c.what)).toEqual(['angle']);
      const out = solveExact(plan, { tol: 0.01 });
      expect(shapeFacts(out.shapes[0]).angles[0]).toBeCloseTo(60, 9);
    });

    it('a wish left out of the plan is out of the solve too: fixing a contact does not straighten a tilt', () => {
      // turned 0.4° on purpose; its apex misses the crossing at (0, -0.5) by a hair
      const t0 = { ...shape('t', 'isosceles', 0, 0, 0.8, 1, 0), rotationDeg: 0.4 };
      const a = shapeCorners(t0)[0];
      const t = { ...t0, x: t0.x - a.x + 0.002, y: t0.y - (a.y + 0.5) };
      const lines = [seg(-0.3, -0.5, 0.3, -0.5, 'h'), seg(-0.3, -0.8, 0.3, -0.2, 'd')];
      const all = planExact({ shapes: [t], segs: lines, rounds: [], extent: 1.5, tol: TOL, tidy: true });
      expect(all.todo.map((c) => c.what)).toEqual(expect.arrayContaining(['point', 'tilt']));
      const plan = onlyMending(all, ['fix']);
      expect(plan.contacts.some((c) => c.kind === 'tidy')).toBe(false);
      const out = solveExact(plan, { tol: TOL });
      const f = byId(out.shapes, 't');
      expect(f.rotationDeg).toBe(0.4);
      const c = shapeCorners(f);
      expect(Math.hypot(c[0].x, c[0].y + 0.5)).toBeLessThan(1e-9);
    });

    it('a second go on a drawing just made exact changes nothing', () => {
      const t = downTriangle('t', -0.3, 0.7 + 0.002);
      const { out } = run({ shapes: [t], segs: X, rounds: [{ x: 0, y: 0, r: 1 }] });
      const again = run({ shapes: out.shapes, segs: X, rounds: [{ x: 0, y: 0, r: 1 }] });
      expect(again.plan.todo).toEqual([]);
      expect(again.out.shapes).toEqual([]);
    });

    it('a wish the time ran out for is reported as left, not as done', () => {
      const t = downTriangle('t', -0.3, 0.7 + 0.002);
      const plan = planExact({ shapes: [t], segs: X, rounds: [{ x: 0, y: 0, r: 1 }], extent: 1.5, tol: TOL });
      const out = solveExact(plan, { tol: TOL, budgetMs: -1 });
      expect(out.mended).toEqual([]);
      expect(out.left.length).toBe(plan.todo.length);
      expect(out.shapes).toEqual([]);
    });
  });
});
