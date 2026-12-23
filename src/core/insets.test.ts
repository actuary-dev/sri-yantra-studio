import { describe, expect, it } from 'vitest';
import { GEOMETRIES, PRESETS } from '../presets';
import { buildScene } from './scene';
import { centreMmOf } from './size';
import { assessInsets, insetRemedies, insetScale, insetsClear, insetSubject, suggestInsetGap, type InsetSetup } from './insets';
import type { Design } from './types';

const make = (id: string) => PRESETS.find((p) => p.id === id)!.make();
const val = (n: number) => +n.toFixed(6);

/** The handoff's fixture: Classical's frame at 110 mm, 0.50 mm sides, one 0.25 mm inner outline. */
function fixture(key: keyof typeof GEOMETRIES, gapMm = 1): Design {
  const d = make('classical');
  d.geometry = { ...GEOMETRIES[key] };
  d.sizeMm = 110;
  d.cells.insets = 1;
  d.cells.insetGapMm = gapMm;
  d.triangles.lineMm = 0.5;
  return d;
}

function judge(d: Design) {
  const scene = buildScene(d);
  const sub = insetSubject(d, scene)!;
  return { scene, sub, r: assessInsets(sub.setup) };
}

/** the outlines the renderer actually emitted */
const emitted = (d: Design) => new Set(buildScene(d).prims.map((p) => p.role).filter((r): r is string => !!r && r.startsWith('cell-inset:')));

describe('inner outlines at the printed size', () => {
  const table: [keyof typeof GEOMETRIES, number, [number, number][]][] = [
    ['classical', 0.754485, [[34, 0], [43, 2], [43, 0]]],
    ['optimal', 0.863087, [[33, 0], [43, 0], [43, 0]]],
    ['lakshmidhara', 0.461813, [[34, 0], [41, 0], [41, 0]]],
    ['navagraha', 0.785386, [[32, 0], [43, 0], [43, 0]]],
  ];

  it('works on the handoff fixture: 57.441253 mm centre, 43 cells', () => {
    const d = fixture('classical');
    expect(val(centreMmOf(d))).toBe(57.441253);
    expect(buildScene(d).cells).toHaveLength(43);
  });

  for (const [key, minR, rows] of table) {
    it(`reproduces the table for ${key}`, () => {
      [1, 0.65, 0.5].forEach((g, i) => {
        const d = fixture(key, g);
        const { r } = judge(d);
        expect(val(Math.min(...r.every.map((c) => c.rMm)))).toBe(minR);
        expect([r.full, r.closed.length]).toEqual(rows[i]);
        expect(r.touching).toHaveLength(0);
        // the same rule as the renderer: exactly the outlines it emits
        const drawn = new Set(r.every.filter((c) => c.drawn > 0).map((c) => `cell-inset:${c.ring}:${c.index}:1`));
        expect(drawn).toEqual(emitted(d));
      });
    });
  }

  it('gives the opening of the limiting Classical cell before clamping', () => {
    const at = (g: number) => judge(fixture('classical', g)).r;
    expect(val(at(0.65).limiting[0].openMm)).toBe(-0.020515);
    expect(at(0.65).limiting).toHaveLength(2);
    expect(val(at(0.5).limiting[0].openMm)).toBe(0.129485);
    expect(val(at(0.5).stripMm)).toBe(0.125);
  });

  it('finds the usable spacings and offers a whole step inside them', () => {
    const { sub, r } = judge(fixture('classical', 1));
    expect(val(r.range!.loMm)).toBe(0.375);
    expect(val(r.range!.hiMm)).toBe(0.629485);
    const g = suggestInsetGap(sub.setup)!;
    expect(g).toBe(0.6);
    expect(insetsClear(judge(fixture('classical', g)).r)).toBe(true);
    // from below the stroke limit it walks up
    expect(suggestInsetGap(judge(fixture('classical', 0.3)).sub.setup)).toBe(0.4);
    // nothing to offer when it is already clear
    expect(suggestInsetGap(judge(fixture('classical', 0.5)).sub.setup)).toBeNull();
  });

  it('says plainly that no spacing alone can work for 48 parts', () => {
    const { sub, r } = judge(fixture('lakshmidhara', 0.65));
    expect(r.range).toBeNull();
    // the opening needs g below 0.336813 mm, the stroke gap needs g above 0.375 mm
    const limit = r.limiting[0].rMm - r.insetMm / 2;
    expect(val(limit)).toBe(0.336813);
    expect(val((r.lineMm + r.insetMm) / 2)).toBe(0.375);
    expect(suggestInsetGap(sub.setup)).toBeNull();
    const fix = insetRemedies(sub.setup, { lineMin: 0.05 });
    expect(fix.line!.lineMm).toBeLessThan(0.4618);
    expect(insetsClear(assessInsets({ ...sub.setup, lineMm: fix.line!.lineMm, insetMm: fix.line!.insetMm, gap: fix.line!.gapMm / sub.setup.unitMm }))).toBe(true);
    expect(fix.grow!.factor).toBeGreaterThan(1);
    const grown = { ...sub.setup, unitMm: sub.setup.unitMm * fix.grow!.factor };
    expect(insetsClear(assessInsets({ ...grown, gap: fix.grow!.gapMm / grown.unitMm }))).toBe(true);
  });

  it('treats each limit itself as failing', () => {
    const { sub } = judge(fixture('classical', 0.5));
    const s = sub.setup;
    const rMin = Math.min(...s.cells.map((c) => c.inradius)) * s.unitMm;
    const at = (mm: number) => assessInsets({ ...s, gap: mm / s.unitMm });
    // stroke limit: the strokes touch
    expect(at(0.375).touching.length).toBe(43);
    expect(at(0.375).stripMm).toBe(0);
    // opening limit: the opening closes in the smallest cells
    expect(at(rMin - 0.125).closed.length).toBeGreaterThan(0);
    // drawing limit: the renderer leaves the outline out at exactly 88 %
    expect(insetScale(1, 0.88)).toBeNull();
    expect(at(0.88 * rMin).missing.length).toBeGreaterThan(0);
  });

  it('counts a cell once however many of its outlines are lost', () => {
    const d = fixture('classical', 0.3);
    d.cells.insets = 3;
    const { r } = judge(d);
    const roles = emitted(d);
    expect(r.missing.length).toBe(r.every.filter((c) => c.drawn < 3).length);
    expect(r.every.reduce((n, c) => n + c.drawn, 0)).toBe(roles.size);
    expect(r.betweenMm).toBeCloseTo(0.05, 9);
  });

  it('follows a changed centre and two print scales', () => {
    const d = fixture('classical', 0.65);
    const scene = buildScene(d);
    // the drawing printed twice as large: every length doubles, so the same cells close
    const twice = assessInsets(insetSubject(d, scene, { unitMm: scene.unitMm * 2, width: (mm) => mm * 2 })!.setup);
    expect(twice.closed).toHaveLength(2);
    expect(val(twice.limiting[0].openMm)).toBe(val(-0.020515 * 2));
    // printed with hairlines (0.05 mm) at the design size, the openings come back
    const hair = assessInsets(insetSubject(d, scene, { unitMm: scene.unitMm, width: () => 0.05 })!.setup);
    expect(insetsClear(hair)).toBe(true);
    // a larger centre opens them as well
    const big = fixture('classical', 0.65);
    big.sizeMm = 120;
    expect(judge(big).r.closed).toHaveLength(0);
  });

  it('judges the widest placed stroke, not only the design value', () => {
    const d = fixture('classical', 0.5);
    const scene = buildScene(d);
    for (const p of scene.prims) if (p.role === 'triangle:0:0' && p.kind !== 'text') p.paint.strokeMm = 0.8;
    const r = assessInsets(insetSubject(d, scene)!.setup);
    expect(r.lineMm).toBe(0.8);
    expect(val(r.stripMm)).toBe(val(0.5 - (0.8 + 0.25) / 2));
  });

  it('follows lines restyled with the Colour tool: thicker, dotted and hidden', () => {
    const styled = (id: string, style: object, scope = 'shape') => {
      const d = fixture('classical', 0.5);
      d.paint = { areas: [], lines: [{ scope, id, style }] } as Design['paint'];
      return insetSubject(d, buildScene(d));
    };
    expect(insetSubject(fixture('classical', 0.5), buildScene(fixture('classical', 0.5)))!.restyled).toBe(false);
    expect(styled('triangles', { mm: 0.8 })).toMatchObject({ restyled: true, setup: { lineMm: 0.8, insetMm: 0.25 } });
    expect(styled('cells', { mm: 0.6 })).toMatchObject({ restyled: true, setup: { lineMm: 0.5, insetMm: 0.6 } });
    // dots are wider than the line they replace, and it is their width that closes a cell
    expect(styled('cells', { dash: 'dot' })!.setup.insetMm).toBeGreaterThan(0.25);
    // hidden outlines are not counted as drawn
    expect(styled('cells', { dash: 'none' })).toBeNull();
    // with the sides hidden there is nothing for an outline to touch
    expect(styled('triangles', { dash: 'none' })!.setup.lineMm).toBe(0);
    // one hidden outline (its three sides) leaves the other 42 to be judged
    const d = fixture('classical', 0.5);
    d.paint = { areas: [], lines: [0, 1, 2].map((i) => ({ scope: 'line', id: `cells/cell-inset:1:0:1#${i}`, style: { dash: 'none' } })) } as Design['paint'];
    expect(insetSubject(d, buildScene(d))!.setup.cells).toHaveLength(42);
  });

  it('has nothing to judge without inner outlines', () => {
    const d = fixture('classical');
    d.cells.insets = 0;
    expect(insetSubject(d, buildScene(d))).toBeNull();
    d.cells.insets = 1;
    d.triangles.visible = false;
    expect(insetSubject(d, buildScene(d))).toBeNull();
  });

  it('marks double lines as not judged', () => {
    const d = fixture('classical');
    d.triangles.lines = 2;
    expect(insetSubject(d, buildScene(d))!.doubled).toBe(true);
  });
});

describe('the spacing suggestion never offers a failing boundary', () => {
  const base: InsetSetup = { cells: [{ ring: 1, index: 0, inradius: 1 }], unitMm: 1, gap: 0.9, count: 1, lineMm: 0.5, insetMm: 0.25 };
  it('walks inside an interval whose ends sit on whole steps', () => {
    // r = 1: open needs g < 0.875, drawing needs g < 0.88; strokes need g > 0.375
    const g = suggestInsetGap(base)!;
    expect(g).toBe(0.85);
    const edge = suggestInsetGap({ ...base, cells: [{ ring: 1, index: 0, inradius: 0.975 }] })!;
    // 0.975 − 0.125 = 0.85 exactly: 0.85 would close the centre, so 0.80 is offered
    expect(edge).toBe(0.8);
  });
});
