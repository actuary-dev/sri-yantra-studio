import { describe, expect, it } from 'vitest';
import { buildScene, centreMmOf } from '../core';
import { GEOMETRIES, PRESETS } from '../presets';
import { applyInsetTrial, checkInsets, insetStatus, openingText, spotCells, withInsetTrial } from './insetOps';
import { translate, type TKey } from './i18n';

const t = (key: TKey, vars?: Record<string, string | number>) => translate('en', key, vars);

function fixture(gapMm: number, key: keyof typeof GEOMETRIES = 'classical') {
  const d = PRESETS.find((p) => p.id === 'classical')!.make();
  d.geometry = { ...GEOMETRIES[key] };
  d.sizeMm = 110;
  d.cells.insets = 1;
  d.cells.insetGapMm = gapMm;
  d.triangles.lineMm = 0.5;
  return d;
}

describe('the inner-outline check in the editor', () => {
  it('reads like the handoff asks: "43 of 43 drawn · 2 closed"', () => {
    const d = fixture(0.65);
    const c = checkInsets(d, buildScene(d))!;
    expect(insetStatus(c, t)).toEqual({ text: '43 of 43 drawn · 2 closed', ok: false });
    expect(c.tryGap).toBe(0.6);
    expect(spotCells(c)).toHaveLength(2);
    const clear = fixture(0.5);
    expect(insetStatus(checkInsets(clear, buildScene(clear))!, t)).toEqual({ text: 'All 43 drawn and open', ok: true });
  });

  it('offers thinner lines or a larger centre only when no spacing can work', () => {
    const d = fixture(0.65, 'lakshmidhara');
    const c = checkInsets(d, buildScene(d))!;
    expect(c.report.range).toBeNull();
    expect(c.tryGap).toBeNull();
    expect(c.remedy?.line).toBeDefined();
    expect(c.remedy?.grow).toBeDefined();
    // the centre on whole tenths of a millimetre, and it really works once made
    const centreMm = Math.round(c.centreMm * c.remedy!.grow!.factor * 10) / 10;
    const grown = withInsetTrial(d, { centreMm, gapMm: c.remedy!.grow!.gapMm });
    expect(centreMmOf(grown)).toBeCloseTo(centreMm, 9);
    expect(insetStatus(checkInsets(grown, buildScene(grown))!, t).ok).toBe(true);
    const thin = withInsetTrial(d, { lineMm: c.remedy!.line!.lineMm, gapMm: c.remedy!.line!.gapMm });
    expect(insetStatus(checkInsets(thin, buildScene(thin))!, t).ok).toBe(true);
  });

  it('does not offer a thinner line weight when the lines have their own width', () => {
    const d = fixture(0.65, 'lakshmidhara');
    d.paint = { areas: [], lines: [{ scope: 'shape', id: 'triangles', style: { mm: 0.8 } }] };
    const c = checkInsets(d, buildScene(d))!;
    expect(c.restyled).toBe(true);
    expect(c.remedy?.line).toBeUndefined();
    const g = c.remedy!.grow!;
    const grown = withInsetTrial(d, { centreMm: Math.round(c.centreMm * g.factor * 10) / 10, gapMm: g.gapMm });
    expect(insetStatus(checkInsets(grown, buildScene(grown))!, t).ok).toBe(true);
  });

  it('claims nothing about openings with parallel lines', () => {
    const d = fixture(0.65);
    d.triangles.lines = 2;
    const c = checkInsets(d, buildScene(d))!;
    expect(c.report.closed).toHaveLength(2);
    expect(insetStatus(c, t)).toEqual({ text: '43 of 43 drawn', ok: true });
    expect(c.tryGap).toBeNull();
    expect(spotCells(c)).toHaveLength(c.report.limiting.length);
  });

  it('a trial is a copy: the design is untouched until it is kept', () => {
    const d = fixture(0.65);
    const before = JSON.stringify(d);
    const shown = withInsetTrial(d, { gapMm: 0.6, centreMm: 70 });
    expect(JSON.stringify(d)).toBe(before);
    expect(shown.cells.insetGapMm).toBe(0.6);
    expect(centreMmOf(shown)).toBeCloseTo(70, 9);
    applyInsetTrial(d, { gapMm: 0.6 });
    expect(d.cells.insetGapMm).toBe(0.6);
  });

  it('never grows the centre past a held overall width', () => {
    const d = fixture(0.65);
    d.keepWidth = true;
    const shown = withInsetTrial(d, { gapMm: 0.6, centreMm: 70 });
    expect(shown.sizeMm).toBe(110);
    expect(centreMmOf(shown)).toBeCloseTo(centreMmOf(d), 9);
  });

  it('never shows a closed opening as a plain 0', () => {
    expect(openingText(0.129485)).toBe('0.129');
    expect(openingText(0.0004)).toBe('<0.001');
    expect(openingText(-0.0003)).toBe('−0.000');
    expect(openingText(-0.020515)).toBe('−0.021');
  });
});
