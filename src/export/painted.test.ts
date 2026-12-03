import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { areaAt, areaGroups, buildScene, emptyPaint, namedAreas, paintAreas, paintLines, partsOf, pieceAt } from '../core';
import type { AreaStyle, Design } from '../core/types';
import { PRESETS } from '../presets';
import { DEFAULT_EXPORT, sceneToDxf, sceneToPdf, sceneToSvg } from './index';

/** A Sri Yantra that uses every kind of fill, line style and border. */
export function paintedDesign(): Design {
  const d = PRESETS.find((p) => p.category === 'sri')!.make();
  const parts = partsOf(buildScene(d).linework);
  const groups = areaGroups(parts, { x: 0, y: 0 }, () => null);
  const looks: AreaStyle[] = [
    { color: '#b3261e' },
    { color: '#1f5fa8', color2: '#f2c230', kind: 'fade', angleDeg: 90 },
    { color: '#1f7a4d', color2: '#fffaf0', kind: 'glow' },
    { color: '#6a2c70', kind: 'lines', gapMm: 2, lineMm: 0.25 },
    { color: '#e07b1a', kind: 'mesh', gapMm: 2, lineMm: 0.25 },
    { color: '#1c1b1a', kind: 'dots', gapMm: 2, lineMm: 0.5 },
    { color: '#f2c230', rim: { color: '#b3261e', mm: 0.6, gapMm: 0.8 } },
  ];
  let spec = { ...emptyPaint(), areas: groups.flatMap((g, i) => namedAreas(g, looks[i % looks.length])) };
  const top = pieceAt(parts, { x: 0, y: -1 }, 2)!;
  spec = paintLines(spec, parts, [{ scope: 'piece', piece: top }], { color: '#0000ff', mm: 1.2, dash: 'dash' });
  d.paint = spec;
  d.lines = [{ id: 'l1', ax: 0, ay: -0.2, bx: 0.3, by: -0.9, repeat: 6, mirror: true, lineMm: 0.7, color: '#008800', dash: 'dashdot' }];
  return d;
}

const balanced = (s: string, tag: string) =>
  (s.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length - (s.match(new RegExp(`<${tag}[^>]*/>`, 'g')) ?? []).length === (s.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;

describe('saving a coloured drawing', () => {
  const scene = buildScene(paintedDesign());

  it('svg keeps blends, patterns, dashes and drawn lines', () => {
    const svg = sceneToSvg(scene, DEFAULT_EXPORT);
    for (const g of svg.matchAll(/url\(#([^)]+)\)/g)) expect(svg).toContain(`id="${g[1]}"`);
    expect(svg).toMatch(/<linearGradient/);
    expect(svg).toMatch(/<radialGradient/);
    for (const c of ['#b3261e', '#6a2c70', '#e07b1a', '#1c1b1a', '#0000ff', '#008800']) expect(svg, c).toContain(c);
    for (const t of ['g', 'svg', 'defs', 'linearGradient', 'radialGradient']) expect(balanced(svg, t), t).toBe(true);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('pdf opens and holds one page', async () => {
    const bytes = await sceneToPdf(scene, DEFAULT_EXPORT);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(bytes.length).toBeGreaterThan(20_000);
  });

  it('dxf has the patterns as lines a machine can follow, and no broken numbers', () => {
    const dxf = sceneToDxf(scene, DEFAULT_EXPORT);
    expect(dxf).not.toMatch(/NaN|undefined|Infinity/);
    const plain = { ...paintedDesign(), paint: undefined };
    const n = (s: string) => s.split('\n').filter((x) => ['LINE', 'POLYLINE', 'ARC', 'CIRCLE'].includes(x.trim())).length;
    expect(n(dxf)).toBeGreaterThan(n(sceneToDxf(buildScene(plain), DEFAULT_EXPORT)));
  });

  it('a line-only file has no fills and no colours', () => {
    const svg = sceneToSvg(scene, { ...DEFAULT_EXPORT, lineOnly: true });
    expect(svg).not.toMatch(/Gradient|#b3261e|#0000ff/);
  });

  it('colours nothing when the touched place is outside everything', () => {
    const parts = partsOf(scene.linework);
    expect(areaAt(parts, { x: 9, y: 9 })).toBeNull();
    expect(paintAreas(emptyPaint(), parts, [], [], { color: '#000' }).areas).toEqual([]);
  });
});
