/** The inner-outline check in the editor: what it judges, and trying a spacing before keeping it. */
import { useMemo } from 'react';
import { assessInsets, centreMmOf, insetRemedies, insetSubject, setCentreSize, suggestInsetGap, type InsetPrint, type InsetRemedy, type InsetReport } from '../core';
import type { Design, Scene } from '../core/types';
import type { TFn } from './i18n';

/** A change shown on the drawing but not yet made. */
export interface InsetTrial {
  gapMm: number;
  lineMm?: number;
  centreMm?: number;
}

/** The same design with the trial's changes made (a copy). */
export function withInsetTrial(design: Design, t: InsetTrial): Design {
  const d = structuredClone(design);
  applyInsetTrial(d, t);
  return d;
}

/** Make the trial's changes on `d` (the centre first, as the spacing is kept in millimetres). */
export function applyInsetTrial(d: Design, t: InsetTrial): void {
  if (t.centreMm !== undefined && !d.keepWidth) setCentreSize(d, t.centreMm);
  if (t.lineMm !== undefined) d.triangles.lineMm = t.lineMm;
  d.cells.insetGapMm = t.gapMm;
}

export interface InsetCheck {
  report: InsetReport;
  /** parallel lines run inside the cells: only what is drawn is counted */
  doubled: boolean;
  /** some of the lines have a width of their own, set with the Colour tool */
  restyled: boolean;
  /** a whole-step spacing that keeps every outline clear, when the present one does not */
  tryGap: number | null;
  /** when no spacing can: thinner lines or a larger centre */
  remedy: InsetRemedy | null;
  /** width of the centre circle now, mm */
  centreMm: number;
}

/** Judge the inner outlines of a design as the scene draws them (or as printed with `print`). */
export function checkInsets(design: Design, scene: Scene, print?: InsetPrint): InsetCheck | null {
  const sub = insetSubject(design, scene, print);
  if (!sub) return null;
  const report = assessInsets(sub.setup);
  const centreMm = centreMmOf(design);
  const doubled = sub.doubled;
  const tryGap = doubled || print ? null : suggestInsetGap(sub.setup);
  const remedy = doubled || print || report.range
    ? null
    : insetRemedies(sub.setup, {
        lineMin: 0.05,
        // the centre is offered on whole tenths of a millimetre
        growStep: (f) => Math.ceil(centreMm * f * 10 - 1e-9) / 10 / centreMm,
      });
  // lines with a width of their own do not follow the line weight, so thinning it would not help
  if (remedy && sub.restyled) delete remedy.line;
  return { report, doubled, restyled: sub.restyled, tryGap, remedy, centreMm };
}

export function useInsetCheck(design: Design, scene: Scene | null): InsetCheck | null {
  return useMemo(() => (scene ? checkInsets(design, scene) : null), [design, scene]);
}

/** The cells to point at: those that lose or close an outline, else the smallest. */
export function spotCells({ report: r, doubled }: InsetCheck): { ring: number; index: number }[] {
  const bad = doubled ? r.missing : [...r.missing, ...r.closed];
  return bad.length ? bad : r.limiting;
}

/** "43 of 43 drawn · 2 closed", or "All 43 drawn and open"; `ok` when nothing needs attention. */
export function insetStatus(check: InsetCheck, t: TFn): { text: string; ok: boolean } {
  const r = check.report;
  const parts = [t('insets.drawn', { n: r.full, of: r.cells })];
  if (r.missing.length) parts.push(t('insets.missing', { n: r.missing.length }));
  if (!check.doubled && r.closed.length) parts.push(t('insets.closed', { n: r.closed.length }));
  if (!check.doubled && r.touching.length) parts.push(t('insets.touching'));
  const ok = r.missing.length === 0 && (check.doubled || (r.closed.length === 0 && r.touching.length === 0));
  return { text: ok && !check.doubled ? t('insets.allOpen', { n: r.cells }) : parts.join(' · '), ok };
}

/** An opening in mm: never rounded to a plain 0, so a closed centre always reads as closed. */
export function openingText(o: number): string {
  if (o >= 0.001) return String(+o.toFixed(3));
  if (o > 0) return '<0.001';
  return o.toFixed(3).replace('-', '−');
}
