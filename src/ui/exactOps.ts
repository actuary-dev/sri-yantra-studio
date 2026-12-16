/**
 * "Make exact": every near miss of the drawing (or of the picked shapes) made exact in one step,
 * every contact that is already exact kept exact. The mathematics is in core/exact.ts.
 *
 * Two separate actions, so nothing changes without being asked for:
 * - 'contacts': corners onto the points, lines and circles they nearly meet, sides through crossings,
 *   lines lined up. Angles, tilts and positions the maker chose are left alone.
 * - 'tidy': slips of the finger (a tilt a little off 15°, a hair off the centre line, an apex angle
 *   a little off 60° or 90°), only when asked for. Exact contacts still stay exact.
 * Shapes drawn twice on top of each other are only pointed out, never removed.
 */
import { useEffect, useState } from 'react';
import { centreOf, drawnLines, normaliseShape, onlyMending, planExact, solveExact, tidyIssues, type Contact, type ExactInput, type ExactPlan } from '../core';
import type { Design, Scene, ShapeFigure } from '../core/types';
import { studio } from './store';
import { asShape } from './shapeOps';
import type { TFn } from './i18n';

/** How close counts as "meant to meet", in millimetres on the finished piece: picked shapes, and the whole drawing. */
export const PICKED_TOL_MM = 2.5;
export const ALL_TOL_MM = 1.5;
/** larger drawings are not checked on every change (they still can be, on request) */
const LIVE_LIMIT = 120;

export type ExactMode = 'contacts' | 'tidy';

export interface ExactJob {
  mode: ExactMode;
  input: ExactInput;
  plan: ExactPlan;
  /** visible shapes drawn twice on top of another one (tidy mode only): shown for review, never removed */
  twice: string[];
}

/** What may move: the picked figures (ids; `line:<id>` for a drawn line), or everything when `vary` is null. */
export function exactJob(design: Design, scene: Scene, vary: string[] | null, tolMm: number, mode: ExactMode = 'contacts'): ExactJob {
  const ids = vary ? new Set(vary) : null;
  const shapes: ShapeFigure[] = [];
  for (const f of centreOf(design)) {
    if (f.visible === false || (ids && !ids.has(f.id))) continue;
    const s = asShape(f);
    if (s) shapes.push(s);
  }
  const lines = drawnLines(design).filter((l) => !l.guide && (!ids || ids.has(`line:${l.id}`)));
  const input: ExactInput = {
    shapes,
    lines,
    segs: scene.lines,
    guideSegs: scene.construction?.segs ?? [],
    rounds: scene.rounds,
    guideRounds: scene.construction?.circles ?? [],
    extent: scene.extent,
    tol: tolMm / scene.unitMm,
    tidy: mode === 'tidy',
  };
  const all = planExact(input);
  const plan = onlyMending(all, mode === 'tidy' ? ['tidy'] : ['fix']);
  const twice = mode === 'tidy' ? tidyIssues(shapes, scene.unitMm).filter((i) => i.kind === 'twin').map((i) => i.id) : [];
  return { mode, input, plan, twice };
}

export const jobCount = (j: ExactJob | null) => (j ? j.plan.todo.length : 0);

export interface ExactResult {
  mended: Contact[];
  left: Contact[];
}

/** Solve and put the answer in the design, as one step that can be undone (no step at all when nothing changes). */
export function applyExact(job: ExactJob): ExactResult {
  if (!job.plan.todo.length) return { mended: [], left: [] };
  const out = solveExact(job.plan, { tol: job.input.tol, stiff: job.input.stiff });
  const shapes = new Map(out.shapes.map((f) => [f.id, f]));
  const lines = new Map(out.lines.map((l) => [l.id, l]));
  if (shapes.size || lines.size)
    studio.getState().update((d) => {
      d.centre = centreOf(d).map((f) => {
        const n = shapes.get(f.id);
        return n ? normaliseShape({ ...n, id: f.id, visible: f.visible }) : f;
      });
      if (lines.size && Array.isArray(d.lines)) d.lines = d.lines.map((l) => lines.get(l.id) ?? l);
    });
  return { mended: out.mended, left: out.left };
}

/** The job for the whole drawing, worked out a moment after the drawing stops changing. */
export function useExactAll(design: Design | null, scene: Scene | null, enabled: boolean): ExactJob | null {
  const [job, setJob] = useState<ExactJob | null>(null);
  useEffect(() => {
    if (!enabled || !design || !scene) { setJob(null); return; }
    const n = centreOf(design).length + (design.lines?.length ?? 0);
    if (n === 0 || n > LIVE_LIMIT) { setJob(null); return; }
    const t = window.setTimeout(() => {
      try { setJob(exactJob(design, scene, null, ALL_TOL_MM)); } catch { setJob(null); }
    }, 220);
    return () => window.clearTimeout(t);
  }, [design, scene, enabled]);
  return job;
}

/** How many of each kind of slip a tidy job would put right, for its button. */
export function tidyCounts(job: ExactJob | null, t: TFn): string {
  const todo = job?.plan.todo ?? [];
  const n = (w: Contact['what']) => todo.filter((c) => c.what === w).length;
  return [
    n('tilt') ? t('tidy.tilt', { n: n('tilt') }) : null,
    n('centre') ? t('tidy.centre', { n: n('centre') }) : null,
    n('angle') ? t('tidy.angle', { n: n('angle') }) : null,
  ].filter(Boolean).join(' · ');
}

/** Words for what was done, for a short message. */
export function exactSummary(r: ExactResult, t: TFn): string {
  const n = (...w: Contact['what'][]) => r.mended.filter((c) => w.includes(c.what)).length;
  const parts = [
    n('point', 'line', 'circle') ? t('exact.corners', { n: n('point', 'line', 'circle') }) : null,
    n('through') ? t('exact.through', { n: n('through') }) : null,
    n('along') ? t('exact.along', { n: n('along') }) : null,
    n('tilt') ? t('tidy.tilt', { n: n('tilt') }) : null,
    n('centre') ? t('tidy.centre', { n: n('centre') }) : null,
    n('angle') ? t('tidy.angle', { n: n('angle') }) : null,
    r.left.length ? t('exact.left', { n: r.left.length }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : t('exact.none');
}
