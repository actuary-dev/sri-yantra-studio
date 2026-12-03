import { describe, expect, it } from 'vitest';
import {
  alike, alikePieces, applyPaint, areaAt, areaGroups, buildScene, carryPaint, cleanPaint, drawnCopies, findPiece, inArea, insidePoint, mirrored, paintAreas,
  paintLines, partsOf, pieceAt, resolveAreas, styleOfArea, styleOfPiece, emptyPaint, type Parts,
} from '.';
import { PRESETS, createDesign, newId } from '../presets';
import type { Design, PathPrim, Prim, ShapeFigure } from './types';

const tri = (over: Partial<ShapeFigure> = {}): ShapeFigure => ({
  id: 'a', type: 'shape', visible: true, lock: 'free', x: 0, y: 0, w: 1.2, h: 1, skew: 0, rotationDeg: 0, lineMm: 0.5, lines: 1, lineGapMm: 1, rows: 1, fill: null, ...over,
});
const star = (): Design => createDesign({ centre: [tri({ id: 'a', y: -0.15 }), tri({ id: 'b', y: 0.15, rotationDeg: 180 })], bands: [], bindu: { visible: false, radius: 0.01, style: 'dot' } });
const partsFor = (d: Design): Parts => partsOf(buildScene(d).linework);
const sum = (p: Parts) => p.areas.reduce((s, a) => s + a.area, 0);

describe('taking a drawing apart', () => {
  it('finds the seven areas of two crossing triangles', () => {
    const p = partsFor(star());
    expect(p.areas).toHaveLength(7);
    expect(p.areas.filter((a) => a.corners === 3)).toHaveLength(6);
    expect(p.areas.filter((a) => a.corners === 6)).toHaveLength(1);
    // areas cover the union exactly: 2 triangles of 0.6 minus the shared hexagon
    const hex = p.areas.find((a) => a.corners === 6)!;
    expect(sum(p)).toBeCloseTo(1.2 - hex.area, 6);
    expect(new Set(p.areas.map((a) => a.key)).size).toBe(7);
  });

  it('finds the 43 triangles of the Sri Yantra, and the spaces around them', () => {
    const d = PRESETS.find((x) => x.category === 'sri')!.make();
    d.bands = [{ id: 'c', type: 'circle', visible: true, gap: 0, lineMm: 0.4, count: 1, spacing: 0.02 }];
    d.cells.insets = 0;
    d.triangles.lines = 1;
    d.bindu.visible = false;
    const scene = buildScene(d);
    const p = partsOf(scene.linework);
    const cells = scene.anchors.filter((a) => a.group === 'cells');
    expect(cells).toHaveLength(43);
    const found = cells.map((c) => areaAt(p, c));
    expect(found.every((a) => a && a.corners === 3)).toBe(true);
    expect(new Set(found).size).toBe(43);
    // every bit of the disc belongs to exactly one area
    expect(sum(p)).toBeCloseTo(Math.PI, 3);
    expect(new Set(p.areas.map((a) => a.key)).size).toBe(p.areas.length);
  });

  it('treats a circle that touches a square as closing the corners', () => {
    const d = createDesign({
      centre: [tri({ id: 's', lock: 'square', w: 1, h: 1 }), { id: 'c', type: 'circle', visible: true, radius: 0.5, count: 1, spacing: 0.1, lineMm: 0.4 }],
      bands: [], bindu: { visible: false, radius: 0.01, style: 'dot' },
    });
    const p = partsFor(d);
    expect(p.areas).toHaveLength(5);
    expect(p.areas[4].area).toBeCloseTo(Math.PI / 4, 3);
    expect(p.areas[0].area).toBeCloseTo((1 - Math.PI / 4) / 4, 3);
  });

  it('makes a hole where a shape sits inside another without touching', () => {
    const d = createDesign({ centre: [tri({ id: 'o', w: 1.6, h: 1.4 }), tri({ id: 'i', w: 0.3, h: 0.3, y: 0.15 })], bands: [], bindu: { visible: false, radius: 0.01, style: 'dot' } });
    const p = partsFor(d);
    expect(p.areas).toHaveLength(2);
    const ring = p.areas.find((a) => a.holes.length === 1)!;
    expect(ring.area).toBeCloseTo(1.12 - 0.045, 6);
    expect(inArea(ring, { x: 0, y: 0.15 })).toBe(false);
    const q = insidePoint(ring);
    expect(inArea(ring, q)).toBe(true);
  });

  it('makes every petal of a lotus an area of its own, with or without a circle under it', () => {
    for (const circle of [true, false]) {
      const d = createDesign({
        centre: [], bindu: { visible: false, radius: 0.01, style: 'dot' },
        bands: [
          ...(circle ? [{ id: 'c', type: 'circle' as const, visible: true, gap: 0, lineMm: 0.4, count: 1, spacing: 0.02 }] : []),
          { id: 'l', type: 'lotus', visible: true, gap: 0, lineMm: 0.4, petals: 8, height: 0.3, shape: 'classic', fullness: 0.6, tip: 0.6, tipAtTop: true, rows: 1, insets: 0, vein: false, fill: null },
        ],
      });
      const p = partsFor(d);
      const petals = p.areas.filter((a) => Math.hypot(a.cx, a.cy) > 1);
      expect(petals.length, `circle ${circle}`).toBe(8);
      expect(alike(p, petals[0])).toHaveLength(8);
    }
  });

  it('works on every starting design, fast, with no area left without a name', () => {
    for (const preset of PRESETS) {
      const s = buildScene(preset.make());
      const t0 = performance.now();
      const p = partsOf(s.linework);
      expect(performance.now() - t0, preset.id).toBeLessThan(1500);
      for (const a of p.areas) {
        expect(a.area, preset.id).toBeGreaterThan(0);
        expect(a.d.every((c) => c.slice(1).every((v) => Number.isFinite(v as number))), preset.id).toBe(true);
      }
      const total = sum(p);
      expect(total, preset.id).toBeLessThanOrEqual(4 * s.extent * s.extent + 1e-6);
    }
  });

  it('cuts sides at the crossings', () => {
    const p = partsFor(star());
    // each of the 6 sides is crossed twice: 3 pieces
    expect(p.pieces.map((x) => x.length)).toEqual([3, 3, 3, 3, 3, 3]);
    expect(new Set(p.pieces.flat().map((x) => `${x.line}${x.key}`)).size).toBe(18);
  });

  it('knows which areas match and which are mirror images', () => {
    const p = partsFor(star());
    const left = areaAt(p, { x: -0.45, y: 0.25 })!;
    expect(left.corners).toBe(3);
    const right = mirrored(p, left)!;
    expect(right.cx).toBeCloseTo(-left.cx, 6);
    expect(alike(p, left)).toHaveLength(4);
    expect(areaGroups(p, { x: 0, y: 0 }).reduce((s, g) => s + g.length, 0)).toBe(7);
  });
});

describe('colouring', () => {
  it('colours exactly one area and keeps the lines on top', () => {
    const d = star();
    const s = buildScene(d);
    const p = partsOf(s.linework);
    const a = areaAt(p, { x: 0, y: 0 })!;
    d.paint = paintAreas(emptyPaint(), p, [a], [], { color: '#ff0000' });
    const s2 = buildScene(d);
    const fills = s2.prims.filter((x) => x.layer === 'paint');
    expect(fills).toHaveLength(1);
    const at = s2.prims.indexOf(fills[0]);
    expect(s2.prims.findIndex((x) => x.kind === 'path' && !!x.paint.stroke)).toBeGreaterThan(at);
    expect(styleOfArea(d.paint, p, a)?.color).toBe('#ff0000');
    // and off again
    d.paint = paintAreas(d.paint, p, [a], [], null);
    expect(d.paint.areas).toHaveLength(0);
  });

  it('follows the area when a shape is moved, and survives new lines', () => {
    const d = star();
    const p = partsFor(d);
    const tip = areaAt(p, { x: 0, y: -0.6 })!;
    d.paint = paintAreas(emptyPaint(), p, [tip], [], { color: '#00f' });
    // move everything far from the stored point
    for (const f of d.centre) if (f.type === 'shape') f.x += 0.4;
    const p2 = partsFor(d);
    const k = resolveAreas(p2, d.paint.areas)[0];
    expect(p2.areas[k].cx).toBeCloseTo(tip.cx + 0.4, 5);
    expect(p2.areas[k].area).toBeCloseTo(tip.area, 6);
  });

  it('keeps the colour on both halves when a line divides a coloured area', () => {
    const d = star();
    const before = partsFor(d);
    const hex = areaAt(before, { x: 0, y: 0 })!;
    const spec = paintAreas(emptyPaint(), before, [hex], [], { color: '#0a0' });
    d.lines = [{ id: 'n', ax: 0, ay: -0.8, bx: 0, by: 0.8, repeat: 1, lineMm: 0.5 }];
    const after = partsFor(d);
    expect(after.areas.length).toBeGreaterThan(before.areas.length);
    const next = carryPaint(spec, before, after);
    expect(next.areas).toHaveLength(2);
    const i = resolveAreas(after, next.areas);
    expect(i.every((x) => x >= 0)).toBe(true);
    expect(after.areas[i[0]].area + after.areas[i[1]].area).toBeCloseTo(hex.area, 6);
  });

  it('draws patterns, blends and an inner outline that stay inside the area', () => {
    const d = star();
    const p = partsFor(d);
    const a = areaAt(p, { x: 0, y: 0 })!;
    for (const kind of ['lines', 'mesh', 'dots'] as const) {
      d.paint = paintAreas(emptyPaint(), p, [a], [], { color: '#000', kind, gapMm: 3, lineMm: 0.3, rim: { color: '#f00', mm: 0.5, gapMm: 1 } });
      const out = buildScene(d).prims.filter((x): x is PathPrim => x.layer === 'paint' && x.kind === 'path');
      expect(out.some((x) => x.role === 'rim'), kind).toBe(true);
      const pat = out.find((x) => x.role === (kind === 'dots' ? 'dots' : 'hatch'))!;
      expect(pat.d.length, kind).toBeGreaterThan(10);
      for (const c of pat.d) if (c[0] === 'M' || c[0] === 'L') {
        const n = { x: (c[1] - a.cx) * 0.999 + a.cx, y: (c[2] - a.cy) * 0.999 + a.cy };
        expect(inArea(a, n), kind).toBe(true);
      }
    }
    d.paint = paintAreas(emptyPaint(), p, [a], [], { color: '#f00', kind: 'glow', color2: '#ff0' });
    expect(buildScene(d).prims.some((x) => x.kind === 'path' && x.gradient?.type === 'radial')).toBe(true);
  });

  it('colours the bindu', () => {
    const d = star();
    d.bindu = { visible: true, radius: 0.02, style: 'dot' };
    const p = partsFor(d);
    expect(p.marks).toHaveLength(1);
    d.paint = paintAreas(emptyPaint(), p, [], [p.marks[0].key], { color: '#f00' });
    expect(buildScene(d).prims.some((x) => x.kind === 'circle' && x.layer === 'bindu' && x.paint.fill === '#f00')).toBe(true);
  });
});

describe('styling lines', () => {
  const strokes = (prims: Prim[], color: string) => prims.filter((x): x is PathPrim => x.kind === 'path' && x.paint.stroke === color);
  const length = (ps: PathPrim[]) => {
    let L = 0;
    for (const x of ps) {
      let cur = { x: 0, y: 0 }, start = cur;
      for (const c of x.d) {
        if (c[0] === 'M') start = cur = { x: c[1], y: c[2] };
        else if (c[0] === 'L') { L += Math.hypot(c[1] - cur.x, c[2] - cur.y); cur = { x: c[1], y: c[2] }; }
        else if (c[0] === 'Z') { L += Math.hypot(start.x - cur.x, start.y - cur.y); cur = start; }
      }
    }
    return L;
  };

  it('styles one piece, one side or a whole shape, and nothing is lost or doubled', () => {
    const d = star();
    const s = buildScene(d);
    const p = partsOf(s.linework);
    const total = length(strokes(s.prims, d.style.ink));
    const pc = pieceAt(p, { x: 0, y: 0.35 }, 0.02)!;
    expect(pc).toBeTruthy();
    const pieceLen = 0; void pieceLen;
    for (const target of [{ scope: 'piece' as const, piece: pc }, { scope: 'line' as const, id: p.lines[pc.line].id }, { scope: 'shape' as const, id: p.lines[pc.line].layer }]) {
      d.paint = paintLines(emptyPaint(), p, [target], { color: '#f00', mm: 1.5 });
      const out = buildScene(d).prims;
      const red = strokes(out, '#f00');
      expect(red.length).toBeGreaterThan(0);
      expect(red.every((x) => x.paint.strokeMm === 1.5)).toBe(true);
      expect(length(red) + length(strokes(out, d.style.ink))).toBeCloseTo(total, 9);
    }
    d.paint = paintLines(emptyPaint(), p, [{ scope: 'piece', piece: pc }], { dash: 'none' });
    expect(length(strokes(buildScene(d).prims, d.style.ink))).toBeLessThan(total);
  });

  it('follows the piece when the shape is turned', () => {
    const d = star();
    const p = partsFor(d);
    const pc = pieceAt(p, { x: 0, y: 0.35 }, 0.02)!;
    d.paint = paintLines(emptyPaint(), p, [{ scope: 'piece', piece: pc }], { color: '#f00' });
    for (const f of d.centre) if (f.type === 'shape') { const { x, y } = f; f.x = -y; f.y = x; f.rotationDeg += 90; }
    const q = partsFor(d);
    const again = findPiece(q, d.paint.lines[0])!;
    expect(q.edges[again.edge].mid.x).toBeCloseTo(-p.edges[pc.edge].mid.y, 6);
    expect(q.edges[again.edge].mid.y).toBeCloseTo(p.edges[pc.edge].mid.x, 6);
  });

  it('dashes become real dashes', () => {
    const d = star();
    const p = partsFor(d);
    d.paint = paintLines(emptyPaint(), p, [{ scope: 'shape', id: 'fig:a' }], { color: '#f00', dash: 'dash' });
    const red = strokes(buildScene(d).prims, '#f00');
    expect(red[0].d.filter((c) => c[0] === 'M').length).toBeGreaterThan(20);
    d.paint = paintLines(emptyPaint(), p, [{ scope: 'shape', id: 'fig:a' }], { color: '#f00', dash: 'dot' });
    expect(buildScene(d).prims.some((x) => x.role?.endsWith('/dots'))).toBe(true);
  });

  it('cuts circles into exact arcs', () => {
    const d = createDesign({
      centre: [{ id: 'c', type: 'circle', visible: true, radius: 0.6, count: 1, spacing: 0.1, lineMm: 0.4 }], bands: [], bindu: { visible: false, radius: 0.01, style: 'dot' },
      lines: [{ id: 'n', ax: -0.9, ay: 0, bx: 0.9, by: 0, repeat: 1, lineMm: 0.4 }],
    });
    const p = partsFor(d);
    expect(p.areas).toHaveLength(2);
    const top = pieceAt(p, { x: 0, y: -0.6 }, 0.02)!;
    d.paint = paintLines(emptyPaint(), p, [{ scope: 'piece', piece: top }], { color: '#f00' });
    const red = strokes(buildScene(d).prims, '#f00');
    expect(red).toHaveLength(1);
    for (const c of red[0].d) if (c[0] === 'C') {
      expect(Math.hypot(c[5], c[6])).toBeCloseTo(0.6, 9);
      expect(c[6]).toBeLessThan(1e-9);
    }
    expect(styleOfPiece(d.paint, p, buildScene(d).linework, top).color).toBe('#f00');
  });

  it('finds matching pieces', () => {
    const p = partsFor(star());
    const pc = pieceAt(p, { x: 0, y: 0.35 }, 0.02)!;
    expect(alikePieces(p, pc).length).toBeGreaterThanOrEqual(2);
  });
});

describe('drawn lines', () => {
  it('repeat around the centre and mirror', () => {
    const l = { id: newId('l'), ax: 0.2, ay: 0.1, bx: 0.8, by: 0.3, repeat: 6, lineMm: 0.5 };
    expect(drawnCopies(l)).toHaveLength(6);
    expect(drawnCopies({ ...l, mirror: true })).toHaveLength(12);
    // a line on its own mirror image is not drawn twice
    expect(drawnCopies({ ...l, ax: 0, ay: -0.5, bx: 0, by: 0.5, repeat: 1, mirror: true })).toHaveLength(1);
    expect(drawnCopies({ ...l, ax: 0, ay: -0.5, bx: 0, by: 0.5, repeat: 2 })).toHaveLength(1);
  });

  it('are drawn, measured and exported like any other line', () => {
    const d = star();
    d.lines = [{ id: 'n', ax: -2, ay: 0, bx: 0.8, by: 0, repeat: 1, lineMm: 0.5, color: '#f00', dash: 'dash' }];
    const s = buildScene(d);
    expect(s.extent).toBeGreaterThan(2);
    expect(s.lines.some((l) => l.owner === 'line:n')).toBe(true);
    expect(s.prims.some((x) => x.kind === 'path' && x.layer === 'line:n' && x.paint.stroke === '#f00')).toBe(true);
  });
});

describe('robustness', () => {
  it('ignores nonsense in a saved file', () => {
    expect(cleanPaint({ areas: [null, { key: 1 }], lines: 'x' } as never)).toEqual({ areas: [], lines: [] });
    const d = star();
    d.paint = { areas: [{ key: 'gone', x: 99, y: 99, style: { color: '#f00' } }], lines: [{ scope: 'piece', id: 'gone', style: { color: '#f00' } }] };
    d.lines = [{ id: 'bad', ax: NaN, ay: 0, bx: 1, by: 1, repeat: 1, lineMm: 1 }];
    expect(() => buildScene(d)).not.toThrow();
  });

  it('leaves a design without paint exactly as it was', () => {
    const s = buildScene(star());
    expect(applyPaint(s.linework, emptyPaint(), { unitMm: 1, ink: '#000', paper: '#fff' })).toBe(s.linework);
  });
});
