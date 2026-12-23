import { describe, expect, it } from 'vitest';
import { buildScene, centreOf, drawnCopies, shapeCorners, type Pt } from '../core';
import type { Design, DrawnLine, ShapeFigure } from '../core/types';
import { createDesign } from '../presets';
import { joinLines, triangleOfLines } from './lineOps';

const line = (id: string, ax: number, ay: number, bx: number, by: number, more: Partial<DrawnLine> = {}): DrawnLine => ({ id, ax, ay, bx, by, repeat: 1, lineMm: 0.7, ...more });
const design = (lines: DrawnLine[]): Design => ({ ...createDesign({ centre: [], bands: [] }), lines });
const pick = (...ids: string[]) => ids.map((id) => ({ id, copy: 0 }));
const made = (d: Design) => centreOf(d)[0] as ShapeFigure;
const has = (f: ShapeFigure, p: Pt) => expect(Math.min(...shapeCorners(f).map((c) => Math.hypot(c.x - p.x, c.y - p.y)))).toBeLessThan(1e-9);

// along y = 0.5, x = −0.5 and y = x: corners (−0.5, 0.5), (0.5, 0.5), (−0.5, −0.5); one too short, one too long
const three = (more: Partial<DrawnLine> = {}) => [line('a', -0.2, 0.5, 0.1, 0.5, more), line('b', -0.5, -0.9, -0.5, 0.9), line('c', -0.1, -0.1, 0.2, 0.2)];

describe('joining three lines into a triangle', () => {
  it('lengthens and trims the lines to exact corners and replaces them', () => {
    const d = design([...three(), line('other', 0, 0, 1, 0)]);
    const id = joinLines(d, pick('a', 'b', 'c'));
    expect(id).toBe(made(d).id);
    for (const p of [{ x: -0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: -0.5 }]) has(made(d), p);
    expect(made(d).lineMm).toBe(0.7);
    expect(d.lines!.map((l) => l.id)).toEqual(['other']);
  });

  it('gives a very lopsided triangle its true corners', () => {
    const P = { x: 0, y: 0 }, Q = { x: 0.1, y: 0 }, R = { x: 0.9, y: 0.2 };
    const d = design([line('a', P.x, P.y, Q.x, Q.y), line('b', Q.x, Q.y, R.x, R.y), line('c', R.x, R.y, P.x, P.y)]);
    joinLines(d, pick('a', 'b', 'c'));
    [P, Q, R].forEach((p) => has(made(d), p));
  });

  it('keeps colour and dashes on the drawing', () => {
    const d = design(three({ color: '#008800', dash: 'dash' }));
    const id = joinLines(d, pick('a', 'b', 'c'));
    expect(d.paint!.lines).toContainEqual({ scope: 'shape', id: `fig:${id}`, style: { color: '#008800', dash: 'dash' } });
    expect(JSON.stringify(buildScene(d).prims)).toContain('#008800');
  });

  it('leaves guides, and the copies of a repeated line that were not picked', () => {
    const g = design(three().map((l) => ({ ...l, guide: true })));
    expect(joinLines(g, pick('a', 'b', 'c'))).toBeTruthy();
    expect(g.lines).toHaveLength(3);

    const six = line('r', -0.3, 0.4, 0.3, 0.4, { repeat: 6 });
    const d = design([six]);
    joinLines(d, [0, 2, 4].map((copy) => ({ id: 'r', copy })));
    expect(made(d).lock).toBe('equilateral');
    const left = d.lines!.flatMap(drawnCopies), want = drawnCopies(six).filter((_, i) => i % 2);
    expect(left).toHaveLength(3);
    left.forEach(([a], i) => expect(Math.hypot(a.x - want[i][0].x, a.y - want[i][0].y)).toBeLessThan(1e-12));
  });

  it('refuses lines that make no triangle and changes nothing', () => {
    const h: [Pt, Pt] = [{ x: -1, y: 0 }, { x: 1, y: 0 }], v: [Pt, Pt] = [{ x: 0, y: -1 }, { x: 0, y: 1 }];
    expect(triangleOfLines([h, v, [{ x: -1, y: 0.3 }, { x: 1, y: 0.3 }]])).toEqual({ problem: 'parallel' });
    expect(triangleOfLines([h, v, [{ x: -1, y: -1 }, { x: 1, y: 1 }]])).toEqual({ problem: 'point' });
    expect(triangleOfLines([h, v, [{ x: -1, y: 0.5 }, { x: 1, y: 0.51 }]], 3)).toEqual({ problem: 'far' });
    const d = design([line('a', -1, 0, 1, 0), line('b', -1, 0.3, 1, 0.3), line('c', 0, -1, 0, 1)]);
    const before = structuredClone(d);
    expect(joinLines(d, pick('a', 'b', 'c'))).toBeNull();
    expect(d).toEqual(before);
  });
});
