import { describe, expect, it } from 'vitest';
import { buildScene, centreOf, solveExact } from '../core';
import type { Design, ShapeFigure } from '../core/types';
import { PRESETS } from '../presets';
import { asShape } from './shapeOps';
import { ALL_TOL_MM, exactJob, PICKED_TOL_MM } from './exactOps';

const nine = (): Design => PRESETS.find((p) => p.id === 'sriOpen')!.make();
const kept = (d: Design, tol = ALL_TOL_MM) => exactJob(d, buildScene(d), null, tol).plan.contacts.filter((c) => c.kind === 'keep').map((c) => c.key);
const withShapes = (d: Design, shapes: ShapeFigure[]): Design => {
  const by = new Map(shapes.map((f) => [f.id, f]));
  return { ...d, centre: centreOf(d).map((f) => by.get(f.id) ?? f) };
};

describe('one tap puts a nudged Sri Yantra back together', () => {
  it('the nine triangles start out exact', () => {
    const d = nine();
    const job = exactJob(d, buildScene(d), null, ALL_TOL_MM);
    expect(job.plan.todo).toEqual([]);
    expect(job.plan.contacts.length).toBeGreaterThan(30);
  });

  for (const [i, dx, dy] of [[3, 0.0012, 0], [5, 0, 0.0015], [7, -0.001, 0.0008]] as const) {
    it(`triangle ${i + 1} moved a hair: every contact is exact again`, () => {
      const d0 = nine();
      const before = new Set(kept(d0));
      const t = asShape(centreOf(d0)[i])!;
      const d1 = withShapes(d0, [{ ...t, x: t.x + dx, y: t.y + dy }]);
      const job = exactJob(d1, buildScene(d1), null, ALL_TOL_MM);
      expect(job.plan.todo.length).toBeGreaterThan(0);
      const out = solveExact(job.plan, { tol: job.input.tol });
      expect(out.left).toEqual([]);
      const d2 = withShapes(d1, out.shapes);
      const again = exactJob(d2, buildScene(d2), null, ALL_TOL_MM);
      expect(again.plan.todo).toEqual([]);
      // every contact the drawing had before the nudge is exact again
      const now = new Set(again.plan.contacts.filter((c) => c.kind === 'keep').map((c) => c.key));
      for (const k of before) expect(now.has(k), k).toBe(true);
    });
  }

  it('fixing one picked triangle leaves the others where they are', () => {
    const d0 = nine();
    const t = asShape(centreOf(d0)[3])!;
    const d1 = withShapes(d0, [{ ...t, y: t.y + 0.001 }]);
    const job = exactJob(d1, buildScene(d1), [t.id], PICKED_TOL_MM);
    const out = solveExact(job.plan, { tol: job.input.tol });
    expect(out.shapes.map((f) => f.id)).toEqual([t.id]);
    expect(out.left).toEqual([]);
    const d2 = withShapes(d1, out.shapes);
    expect(exactJob(d2, buildScene(d2), null, ALL_TOL_MM).plan.todo).toEqual([]);
  });
});
