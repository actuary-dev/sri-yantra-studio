import { describe, expect, it } from 'vitest';
import { buildScene, centreMmOf, extentOf, heldSize, setCentreSize, unitMmOf } from '.';
import type { Band, Design } from './types';
import { PRESETS } from '../presets';
import { createStudioStore } from '../ui/store';

const sri = (): Design => {
  const d = PRESETS.find((p) => p.category === 'sri')!.make();
  d.guides.gridMm = 10;
  return d;
};
const band = <T extends Band['type']>(d: Design, type: T) => d.bands.find((b) => b.type === type) as Extract<Band, { type: T }>;
/** every millimetre length a person can see or measure on the drawing */
const lengthsMm = (d: Design) => {
  const s = buildScene(d);
  return {
    centre: 2 * s.unitMm,
    lines: s.lines.map((l) => Math.hypot(l.a.x - l.b.x, l.a.y - l.b.y) * s.unitMm),
    guides: (s.construction?.segs ?? []).filter((g) => g.owner === 'grid').map((g) => Math.abs(g.a.y === g.b.y ? g.a.y : g.a.x) * s.unitMm),
  };
};
const close = (a: number[], b: number[]) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
};

describe('a millimetre stays a millimetre', () => {
  it('a wider ring, a bigger bhupura or more lines grow the overall width, and leave the centre and guides alone', () => {
    const before = sri();
    const want = lengthsMm(before);
    const edits: ((d: Design) => void)[] = [
      (d) => { d.bands[0].gap += 0.15; },
      (d) => { band(d, 'bhupura').spacing *= 2; },
      (d) => { band(d, 'bhupura').lines = 6; },
      (d) => { band(d, 'lotus').height *= 1.5; },
      (d) => { d.bands.splice(1, 1); },
    ];
    for (const edit of edits) {
      const after = structuredClone(before);
      edit(after);
      expect(extentOf(after)).not.toBeCloseTo(extentOf(before), 6);
      after.sizeMm = heldSize(before, after);
      const got = lengthsMm(after);
      expect(got.centre).toBeCloseTo(want.centre, 9);
      close(got.lines, want.lines);
      // the guide lines are still every 10 mm from the centre
      expect(got.guides.length).toBeGreaterThan(10);
      for (const g of got.guides) expect(g / 10).toBeCloseTo(Math.round(g / 10), 9);
    }
  });

  it('keeps the overall width instead when asked to', () => {
    const before = { ...sri(), keepWidth: true };
    const after = structuredClone(before);
    after.bands[0].gap += 0.15;
    expect(heldSize(before, after)).toBe(before.sizeMm);
  });

  it('a new overall width typed in is kept, and scales everything', () => {
    const before = sri();
    const after = { ...structuredClone(before), sizeMm: 450 };
    expect(heldSize(before, after)).toBe(450);
    expect(unitMmOf(after) / unitMmOf(before)).toBeCloseTo(1.5, 12);
  });
});

describe('the centre circle', () => {
  it('grows the centre to an exact width; every ring keeps its width in millimetres', () => {
    const d = sri();
    const u0 = unitMmOf(d);
    const ringMm = (x: Design, u: number) => [band(x, 'bhupura').spacing * u, band(x, 'bhupura').gateDepth * u, band(x, 'lotus').height * u, ...x.bands.map((b) => b.gap * u)];
    const rings0 = ringMm(d, u0);
    const lines0 = lengthsMm(d).lines;
    const centre0 = centreMmOf(d);
    const size0 = d.sizeMm;

    setCentreSize(d, centre0 + 40);
    const u1 = unitMmOf(d);
    expect(centreMmOf(d)).toBeCloseTo(centre0 + 40, 9);
    close(ringMm(d, u1), rings0);
    // the figures in the middle grew with it
    lengthsMm(d).lines.forEach((l, i) => expect(l / lines0[i]).toBeCloseTo((centre0 + 40) / centre0, 9));
    // and the yantra grew by exactly the 40 mm the centre gained
    expect(d.sizeMm).toBeCloseTo(size0 + 40, 6);
  });

  it('ignores nonsense', () => {
    const d = sri();
    const copy = structuredClone(d);
    setCentreSize(d, 0);
    setCentreSize(d, Number.NaN);
    expect(d).toEqual(copy);
  });
});

describe('editing in the app', () => {
  it('holds the scale through every change, a slider drag and undo', () => {
    let t = 1_000_000;
    const store = createStudioStore({ storage: null, now: () => t });
    const s = () => store.getState();
    s().open(sri());
    const u0 = unitMmOf(s().design!);
    for (let i = 1; i <= 30; i++) {
      t += 16;
      s().update((d) => { d.bands[0].gap = 0.01 * i; }, { coalesceKey: 'gap' });
    }
    expect(unitMmOf(s().design!)).toBeCloseTo(u0, 12);
    t += 5000;
    s().update((d) => { band(d, 'bhupura').lines = 9; });
    expect(unitMmOf(s().design!)).toBeCloseTo(u0, 12);
    s().undo();
    s().undo();
    expect(s().design!.bands[0].gap).toBe(sri().bands[0].gap);
    expect(s().design!.sizeMm).toBe(sri().sizeMm);
    // with the width held, the centre gives way as before
    s().update((d) => { d.keepWidth = true; });
    s().update((d) => { d.bands[0].gap += 0.2; });
    expect(s().design!.sizeMm).toBe(sri().sizeMm);
    expect(unitMmOf(s().design!)).toBeLessThan(u0);
  });
});
