import { describe, expect, it } from 'vitest';
import { buildScene } from '../core';
import type { DrawnLine } from '../core/types';
import { createDesign, simpleBands, triangleFigure } from '../presets';
import { sriAsTriangles } from '../core/triangle';
import { extended, lineFacts, parallelCopies, withAngle, withLength, withOffset } from './lineOps';
import { asShape, exactlySet, tidyShapes } from './shapeOps';
import { collectSnaps } from './snap';
import { shapeCorners } from '../core';

const line = (p: Partial<DrawnLine>): DrawnLine => ({ id: 'l', ax: -0.5, ay: 0.2, bx: 0.5, by: 0.2, repeat: 1, lineMm: 0.5, ...p });

describe('guides', () => {
  const base = createDesign({ name: 'g', sizeMm: 300, centre: [], bands: simpleBands() });

  it('guide lines every 10 mm: never printed, never divide, never change the size', () => {
    const plain = buildScene(base);
    const d = { ...base, guides: { ...base.guides, gridMm: 10, ringMm: 20 }, lines: [line({ id: 'g1', guide: true, ax: -5, bx: 5 })] };
    const sc = buildScene(d);
    expect(sc.extent).toBeCloseTo(plain.extent, 12);
    expect(sc.lines.length).toBe(plain.lines.length);
    // every guide sits on the guides layer, which exports leave out
    expect(sc.linework.filter((p) => p.layer.startsWith('line:')).length).toBe(0);
    const grid = sc.construction!.segs.filter((s) => s.owner === 'grid');
    const ys = [...new Set(grid.filter((s) => s.a.y === s.b.y).map((s) => Math.round(s.a.y * sc.unitMm * 1e6) / 1e6))].sort((a, b) => a - b);
    expect(ys).toContain(10);
    expect(ys).toContain(-20);
    expect(ys.every((y) => Math.abs(y / 10 - Math.round(y / 10)) < 1e-9)).toBe(true);
    expect(sc.construction!.circles[1].r * sc.unitMm).toBeCloseTo(40, 9);
    // and things snap to them, and to where they cross
    const snaps = collectSnaps(sc, new Set(), null, 0.05);
    const u = 1 / sc.unitMm;
    expect(snaps.points.some((q) => Math.abs(q.p.x - 10 * u) < 1e-9 && Math.abs(q.p.y - 20 * u) < 1e-9)).toBe(true);
  });

  it('a guide line can become a printed line', () => {
    const d = { ...base, lines: [line({})] };
    const sc = buildScene(d);
    expect(sc.linework.some((p) => p.layer === 'line:l')).toBe(true);
    expect(sc.construction!.segs.length).toBe(0);
  });
});

describe('exact lines', () => {
  it('length, direction and distance from the centre', () => {
    const l = line({});
    const f = lineFacts(l);
    expect(f.length).toBeCloseTo(1, 12);
    expect(f.angle).toBeCloseTo(0, 12);
    expect(Math.abs(f.offset)).toBeCloseTo(0.2, 12);
    const l2 = withOffset(l, (f.offset < 0 ? -1 : 1) * 0.35);
    expect(l2.ay).toBeCloseTo(0.35, 12);
    expect(l2.by).toBeCloseTo(0.35, 12);
    const l3 = withAngle(withLength(l, 2), 60);
    expect(l3.bx - l3.ax).toBeCloseTo(1, 12);
    expect(l3.ay - l3.by).toBeCloseTo(Math.sqrt(3), 12);
  });

  it('parallel copies at an exact spacing, on both sides', () => {
    const l = withAngle(line({ ax: 0, ay: 0, bx: 1, by: 0 }), 60);
    const c = parallelCopies(l, 2, 0.1, 'both');
    expect(c).toHaveLength(4);
    const offs = c.map((q) => lineFacts({ ...q, id: 'x' }).offset).sort((a, b) => a - b);
    expect(offs.map((o) => +o.toFixed(12))).toEqual([-0.2, -0.1, 0.1, 0.2]);
    for (const q of c) expect(lineFacts({ ...q, id: 'x' }).angle).toBeCloseTo(60, 9);
  });

  it('stretching across: a guide reaches the edges, a printed line stays inside the drawing', () => {
    const g = extended(line({ guide: true }), 1.5);
    expect(g.ax).toBeCloseTo(-1.5, 12);
    expect(g.bx).toBeCloseTo(1.5, 12);
    const p = extended(line({}), 1.5);
    expect(Math.hypot(p.ax, p.ay)).toBeCloseTo(1.5 * 0.985, 12);
  });
});

describe('every triangle can be dragged', () => {
  it('a right-angled triangle of the old kind becomes a right-angled shape, line for line', () => {
    const f = triangleFigure('t', { base: 0.6, height: 0.9, skew: -1, x: 0.1, y: 0.2, rotationDeg: 30 });
    const s = asShape(f)!;
    expect(s.type).toBe('shape');
    expect(s.id).toBe('t');
    expect(s.lock).toBe('right');
    const before = buildScene(createDesign({ name: 'a', sizeMm: 300, centre: [f], bands: [] })).lines.map((q) => [q.a, q.b]).flat();
    for (const c of shapeCorners(s)) expect(Math.min(...before.map((q) => Math.hypot(q.x - c.x, q.y - c.y)))).toBeLessThan(1e-12);
  });

  it('the nine triangles of a separated Sri Yantra keep their names and stay isosceles', () => {
    const d = createDesign({ name: 's' });
    const nine = sriAsTriangles(d)!.triangles.map((f) => asShape(f)!);
    expect(nine).toHaveLength(9);
    for (const s of nine) {
      expect(s.label).toBeTruthy();
      expect(s.lock).toBe('isosceles');
    }
  });

  it('tidying never touches a separated Sri Yantra: its triangles are set exactly by their corners', () => {
    const d = createDesign({ name: 's' });
    const parts = sriAsTriangles(d)!;
    const design = { ...d, centre: parts.triangles, bindu: { ...d.bindu, ...parts.bindu } };
    const scene = buildScene(design);
    const shapes = parts.triangles.map((f) => asShape(f)!);
    const exact = exactlySet(scene, shapes, new Set(shapes.map((f) => f.id)));
    expect(exact.size).toBe(9);
    expect(tidyShapes(shapes, scene.unitMm, exact).issues).toEqual([]);
  });
});
