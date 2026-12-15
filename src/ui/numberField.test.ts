import { describe, expect, it } from 'vitest';
import { fieldOutcome, parseNumberText } from './components/NumberField';
import { createStudioStore } from './store';
import { PRESETS, shapeFigure } from '../presets';
import { centreMmOf, setCentreSize, unitMmOf } from '../core';

describe('reading a typed number strictly', () => {
  it('takes plain numbers, with a point or a comma', () => {
    expect(parseNumberText('12')).toBe(12);
    expect(parseNumberText(' 12.5 ')).toBe(12.5);
    expect(parseNumberText('12,5')).toBe(12.5);
    expect(parseNumberText('-3')).toBe(-3);
    expect(parseNumberText('.5')).toBe(0.5);
    expect(parseNumberText('7.')).toBe(7);
  });
  it('refuses anything that is not one plain number, instead of reading its start', () => {
    for (const s of ['', ' ', '10mmx', '12/48', '1.2.3', '1,2,3', '1e3', 'abc', '--1', 'Infinity', 'NaN', '5 6'])
      expect(parseNumberText(s)).toBeNull();
  });
});

describe('leaving a number field', () => {
  it('changes nothing when nothing was typed, though the field shows a rounded value', () => {
    expect(fieldOutcome('156.7', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'keep' });
  });
  it('sets a typed value exactly', () => {
    expect(fieldOutcome('150', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'set', value: 150 });
  });
  it('typing the same number back in is not a change', () => {
    expect(fieldOutcome('156.657963', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'keep' });
  });
  it('refuses text out of range or not a number, never clamping it into a different dimension', () => {
    expect(fieldOutcome('400', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'bad' });
    expect(fieldOutcome('5', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'bad' });
    expect(fieldOutcome('10mmx', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'bad' });
    expect(fieldOutcome('12/48', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'bad' });
    expect(fieldOutcome('', '156.7', 156.657963, 10, 300)).toEqual({ kind: 'bad' });
  });
  it('the 300 mm Classical plate keeps exactly 300 mm when the centre field is only visited', () => {
    const d = PRESETS.find((p) => p.id === 'classical')!.make();
    d.keepWidth = true;
    const before = centreMmOf(d);
    const shown = String(+before.toFixed(1));
    const r = fieldOutcome(shown, shown, before, 1, 1000);
    if (r.kind === 'set') setCentreSize(d, r.value);
    expect(d.sizeMm).toBe(300);
    expect(centreMmOf(d)).toBe(before);
  });
});

describe('moving a square 120 mm across (earlier issue 04)', () => {
  it('in the default mode it lands at 120 mm, keeps its side, and the overall width follows', () => {
    const d = PRESETS.find((p) => p.id === 'classical')!.make();
    const sq = shapeFigure('sq', 'square', 1.1);
    d.centre = [...(d.centre ?? []), sq];
    const store = createStudioStore({ storage: null });
    store.getState().open(d);
    const u0 = unitMmOf(store.getState().design!);
    const side0 = sq.w * u0;
    store.getState().update((x) => { (x.centre!.at(-1) as typeof sq).x = 120 / u0; });
    const a = store.getState().design!, u1 = unitMmOf(a);
    const f = a.centre!.at(-1) as typeof sq;
    expect(f.x * u1).toBeCloseTo(120, 6);
    expect(f.w * u1).toBeCloseTo(side0, 6);
    expect(a.sizeMm).toBeGreaterThan(300);
  });
});
