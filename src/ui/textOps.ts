/**
 * One way of working with every kind of lettering: your own words, letters of a
 * set, cells of a number square and mantra rings can all be tapped, read, changed
 * and stepped through in the same manner.
 */
import type { Anchor, CustomLabel, Design, FontId, GridFigure, Scene, TextLook, TextPrim } from '../core/types';
import { pathBounds } from '../core/path';
import { measureText, type Shaper } from '../text';
import { newId } from '../presets';
import { studio } from './store';

export type TextTarget =
  | { kind: 'custom'; id: string }
  | { kind: 'set'; set: string; i: number }
  | { kind: 'grid'; fig: string; cell: number }
  | { kind: 'ring'; band: string }
  | { kind: 'new'; x: number; y: number; anchor: string | null; sizeMm: number };

export const sameTarget = (a: TextTarget | null, b: TextTarget | null) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
export const targetKey = (t: TextTarget) => JSON.stringify(t);

const mod = (a: number, n: number) => ((a % n) + n) % n;
const gridOf = (d: Design, id: string) => (d.centre ?? []).find((f): f is GridFigure => f.id === id && f.type === 'grid');
const colsOf = (g: GridFigure) => Math.max(1, Math.round(g.cols));

/* --------------------------------------------------------- from the drawing */

export function targetOfPrim(design: Design, id: string): TextTarget | null {
  if (id.startsWith('custom:')) return { kind: 'custom', id: id.slice(7) };
  if (id.startsWith('ring:')) return { kind: 'ring', band: id.slice(5) };
  if (id.startsWith('set:')) {
    const k = id.lastIndexOf(':');
    return { kind: 'set', set: id.slice(4, k), i: Number(id.slice(k + 1)) };
  }
  const m = /^grid:(.+):(\d+):(\d+)$/.exec(id);
  if (m) {
    const g = gridOf(design, m[1]);
    return g ? { kind: 'grid', fig: m[1], cell: Number(m[2]) * colsOf(g) + Number(m[3]) } : null;
  }
  return null;
}

function primId(design: Design, t: TextTarget): string | null {
  if (t.kind === 'custom') return `custom:${t.id}`;
  if (t.kind === 'set') return `set:${t.set}:${t.i}`;
  if (t.kind === 'ring') return `ring:${t.band}`;
  if (t.kind === 'grid') {
    const g = gridOf(design, t.fig);
    return g ? `grid:${t.fig}:${Math.floor(t.cell / colsOf(g))}:${t.cell % colsOf(g)}` : null;
  }
  return null;
}

export function primOf(design: Design, scene: Scene, t: TextTarget): TextPrim | null {
  const id = primId(design, t);
  return id ? (scene.prims.find((p): p is TextPrim => p.kind === 'text' && p.id === id) ?? null) : null;
}

/** Half the size of the box around a piece of lettering (before turning), scene units. */
export function halfBox(p: TextPrim): { w: number; h: number } {
  if (p.outline?.length) {
    const b = pathBounds(p.outline);
    const t = (-p.angle * Math.PI) / 180;
    if (!p.angle) return { w: (b.maxX - b.minX) / 2, h: (b.maxY - b.minY) / 2 };
    // box in the text's own frame
    let w = 0, h = 0;
    for (const c of p.outline)
      for (let i = 1; i + 1 < c.length; i += 2) {
        const dx = (c[i] as number) - p.x, dy = (c[i + 1] as number) - p.y;
        w = Math.max(w, Math.abs(dx * Math.cos(t) - dy * Math.sin(t)));
        h = Math.max(h, Math.abs(dx * Math.sin(t) + dy * Math.cos(t)));
      }
    return { w, h };
  }
  return { w: Math.max(p.size * 0.35, p.text.length * p.size * 0.28), h: p.size * 0.5 };
}

/** The lettering under a point (the smallest, when several overlap). */
export function textAt(design: Design, scene: Scene, x: number, y: number, pxPerUnit: number): TextTarget | null {
  const pad = 8 / pxPerUnit;
  let best: { id: string; score: number } | null = null;
  for (const p of scene.prims) {
    if (p.kind !== 'text') continue;
    let score: number;
    if (p.arc) {
      const d = Math.abs(Math.hypot(x, y) - (p.arc.r + (p.arc.inward ? -0.35 : 0.35) * p.size));
      if (d > p.size * 0.65 + pad) continue;
      score = 1e6 + d;
    } else {
      const t = (-p.angle * Math.PI) / 180, dx = x - p.x, dy = y - p.y;
      const u = Math.abs(dx * Math.cos(t) - dy * Math.sin(t)), v = Math.abs(dx * Math.sin(t) + dy * Math.cos(t));
      const b = halfBox(p);
      if (u > b.w + pad || v > b.h + pad) continue;
      score = Math.hypot(dx, dy) + b.w * 0.01;
    }
    if (!best || score < best.score) best = { id: p.id, score };
  }
  return best ? targetOfPrim(design, best.id) : null;
}

/* ------------------------------------------------------------------ places */

/** What is already written at a place. */
export function occupant(design: Design, scene: Scene, a: Anchor): TextTarget | null {
  const here = scene.anchors.filter((b) => Math.abs(b.x - a.x) < 1e-5 && Math.abs(b.y - a.y) < 1e-5);
  for (const c of design.text.custom)
    if (here.some((b) => b.id === c.anchor) || (!c.anchor && Math.hypot(c.x - a.x, c.y - a.y) < 1e-4)) return { kind: 'custom', id: c.id };
  for (const s of design.text.sets) {
    const b = here.find((q) => q.group === s.group);
    if (!b) continue;
    const n = scene.anchors.filter((q) => q.group === s.group).length;
    const i = mod(s.clockwise ? s.start - b.index : b.index - s.start, n);
    if (i < s.texts.length && !s.overrides[i]?.hidden && (s.visible || !s.texts[i])) return { kind: 'set', set: s.id, i };
  }
  return null;
}

/** Largest letter size (mm) that sits comfortably at a place. */
export function comfortableSize(design: Design, scene: Scene, a: Anchor | null, shaper: Shaper | null, text = 'श्रीं'): number {
  const normal = Math.max(3, design.sizeMm * 0.02);
  if (!a || a.group === 'points' || a.group === 'marma' || a.group === 'sandhi') return Math.round(normal * 2) / 2;
  const m = measureText(shaper ?? undefined, text, design.text.font, 1);
  const half = Math.hypot(m.width / 2, m.height / 2) || 0.6;
  const size = ((a.r * 0.85) / half) * scene.unitMm;
  return Math.round(Math.max(0.8, Math.min(size, design.sizeMm / 12)) * 10) / 10;
}

export function startAt(design: Design, scene: Scene, a: Anchor, shaper: Shaper | null): TextTarget {
  return occupant(design, scene, a) ?? { kind: 'new', x: a.x, y: a.y, anchor: a.id, sizeMm: comfortableSize(design, scene, a, shaper) };
}

/** The place next to this one in its ring, set or square. */
export function neighbour(design: Design, scene: Scene, t: TextTarget, step: 1 | -1, shaper: Shaper | null): TextTarget | null {
  if (t.kind === 'set') {
    const s = design.text.sets.find((x) => x.id === t.set);
    if (!s) return null;
    const n = Math.min(s.texts.length, scene.anchors.filter((a) => a.group === s.group).length);
    return n > 1 ? { ...t, i: mod(t.i + step, n) } : null;
  }
  if (t.kind === 'grid') {
    const g = gridOf(design, t.fig);
    if (!g) return null;
    return { ...t, cell: mod(t.cell + step, Math.max(1, Math.round(g.rows)) * colsOf(g)) };
  }
  if (t.kind === 'ring') return null;
  const c = t.kind === 'custom' ? design.text.custom.find((x) => x.id === t.id) : null;
  const anchorId = t.kind === 'new' ? t.anchor : c?.anchor;
  const a = anchorId ? scene.anchors.find((x) => x.id === anchorId) : undefined;
  if (a) {
    const group = scene.anchors.filter((x) => x.group === a.group).sort((p, q) => p.index - q.index);
    if (group.length < 2) return null;
    return startAt(design, scene, group[mod(group.findIndex((x) => x.id === a.id) + step, group.length)], shaper);
  }
  const list = design.text.custom;
  const i = t.kind === 'custom' ? list.findIndex((x) => x.id === t.id) : -1;
  return list.length > 1 && i >= 0 ? { kind: 'custom', id: list[mod(i + step, list.length)].id } : null;
}

/* ------------------------------------------------------- reading, changing */

export interface TextState {
  text: string;
  x: number;
  y: number;
  sizeMm: number;
  angleDeg: number;
  color: string;
  ownColor: boolean;
  font: FontId;
  outlineMm: number;
  /** can be dragged, turned */
  movable: boolean;
  removable: boolean;
}

export function readText(design: Design, scene: Scene, t: TextTarget): TextState | null {
  const p = primOf(design, scene, t);
  const all = design.text.color ?? design.style.ink;
  const base = { text: '', x: p?.x ?? 0, y: p?.y ?? 0, sizeMm: p ? p.size * scene.unitMm : 5, angleDeg: p?.angle ?? 0, color: p?.fill ?? all, ownColor: false, font: p?.font ?? design.text.font, outlineMm: p?.outlineMm ?? 0, movable: true, removable: true };
  switch (t.kind) {
    case 'new':
      return { ...base, x: t.x, y: t.y, sizeMm: t.sizeMm, angleDeg: 0, removable: false, movable: false };
    case 'custom': {
      const c = design.text.custom.find((x) => x.id === t.id);
      if (!c) return null;
      const held = c.anchor ? scene.anchors.find((a) => a.id === c.anchor) : undefined;
      return { ...base, text: c.text, x: held?.x ?? c.x, y: held?.y ?? c.y, sizeMm: c.sizeMm, angleDeg: c.angleDeg, color: c.color ?? all, ownColor: !!c.color, font: c.font ?? design.text.font, outlineMm: c.outlineMm ?? 0 };
    }
    case 'set': {
      const s = design.text.sets.find((x) => x.id === t.set);
      if (!s) return null;
      const o = s.overrides[t.i] ?? {};
      let { x, y } = base;
      if (!p) {
        const group = scene.anchors.filter((a) => a.group === s.group).sort((a, b) => a.index - b.index);
        const a = group.length ? group[mod(s.start + (s.clockwise ? -t.i : t.i), group.length)] : undefined;
        if (a) {
          x = a.x + (o.dx ?? 0);
          y = a.y + (o.dy ?? 0);
        }
      }
      return { ...base, x, y, text: o.text ?? s.texts[t.i] ?? '', sizeMm: p ? base.sizeMm : o.sizeMm ?? s.sizeMm, color: o.color ?? s.color ?? all, ownColor: !!o.color, font: o.font ?? design.text.font, outlineMm: o.outlineMm ?? 0 };
    }
    case 'grid': {
      const g = gridOf(design, t.fig);
      if (!g) return null;
      const look = g.cellStyles?.[t.cell];
      const cols = colsOf(g), rows = Math.max(1, Math.round(g.rows)), cell = g.size / cols;
      const x = (t.cell % cols) * cell + cell / 2 - g.size / 2, y = Math.floor(t.cell / cols) * cell + cell / 2 - (rows * cell) / 2;
      return { ...base, text: g.texts[t.cell] ?? '', x: p?.x ?? x, y: p?.y ?? y, sizeMm: p ? base.sizeMm : g.textSizeMm, color: look?.color ?? all, ownColor: !!look?.color, movable: false };
    }
    case 'ring': {
      const b = design.bands.find((x) => x.id === t.band);
      if (!b || b.type !== 'textRing') return null;
      return { ...base, text: b.text, x: 0, y: -(p?.arc?.r ?? 1), sizeMm: b.size * scene.unitMm, angleDeg: 0, color: b.color ?? design.style.ink, ownColor: !!b.color, font: b.font, movable: false, removable: false };
    }
  }
}

export interface TextPatch {
  text?: string;
  sizeMm?: number;
  /** degrees, as seen (not the extra turn) */
  angleDeg?: number;
  /** null = same as the rest */
  color?: string | null;
  font?: FontId | null;
  outlineMm?: number | null;
  move?: { x: number; y: number; anchor: string | null };
}

type Look = TextLook & { angleDeg?: number; dx?: number; dy?: number; text?: string; hidden?: boolean };
function look(o: Look, p: TextPatch): void {
  if (p.color !== undefined) { if (p.color) o.color = p.color; else delete o.color; }
  if (p.font !== undefined) { if (p.font) o.font = p.font; else delete o.font; }
  if (p.outlineMm !== undefined) { if (p.outlineMm) o.outlineMm = p.outlineMm; else delete o.outlineMm; }
}

/** Change lettering; a new place becomes a real label as soon as something is written. Returns what to keep editing. */
export function writeText(scene: Scene, t: TextTarget, p: TextPatch, coalesceKey?: string): TextTarget {
  let result = t;
  // a place with nothing written yet only remembers the size
  if (t.kind === 'new' && !p.text?.trim()) return p.sizeMm !== undefined ? { ...t, sizeMm: p.sizeMm } : t;
  const now = (() => {
    const d = studio.getState().design;
    return d ? readText(d, scene, t) : null;
  })();
  studio.getState().update(
    (d) => {
      switch (t.kind) {
        case 'new': {
          const c: CustomLabel = { id: newId('t'), text: p.text ?? '', x: t.x, y: t.y, sizeMm: p.sizeMm ?? t.sizeMm, angleDeg: p.angleDeg ?? 0, ...(t.anchor ? { anchor: t.anchor } : {}) };
          look(c, p);
          d.text.visible = true;
          d.text.custom.push(c);
          result = { kind: 'custom', id: c.id };
          return;
        }
        case 'custom': {
          const c = d.text.custom.find((x) => x.id === t.id);
          if (!c) return;
          if (p.text !== undefined) c.text = p.text;
          if (p.sizeMm !== undefined) c.sizeMm = p.sizeMm;
          if (p.angleDeg !== undefined) c.angleDeg = p.angleDeg;
          if (p.move) {
            c.x = p.move.x;
            c.y = p.move.y;
            if (p.move.anchor) c.anchor = p.move.anchor;
            else delete c.anchor;
          }
          look(c, p);
          return;
        }
        case 'set': {
          const s = d.text.sets.find((x) => x.id === t.set);
          if (!s) return;
          const o = { ...(s.overrides[t.i] ?? {}) };
          if (p.text !== undefined) {
            s.texts[t.i] = p.text;
            delete o.text;
            d.text.visible = true;
            s.visible = true;
          }
          if (p.sizeMm !== undefined) o.sizeMm = p.sizeMm;
          if (p.angleDeg !== undefined && now) o.angleDeg = (o.angleDeg ?? 0) + p.angleDeg - now.angleDeg;
          if (p.move && now) {
            o.dx = (o.dx ?? 0) + p.move.x - now.x;
            o.dy = (o.dy ?? 0) + p.move.y - now.y;
          }
          look(o, p);
          if (Object.keys(o).length) s.overrides[t.i] = o;
          else delete s.overrides[t.i];
          return;
        }
        case 'grid': {
          const g = gridOf(d, t.fig);
          if (!g) return;
          if (p.text !== undefined) {
            while (g.texts.length <= t.cell) g.texts.push('');
            g.texts[t.cell] = p.text;
          }
          const o: Look = { ...(g.cellStyles?.[t.cell] ?? {}) };
          if (p.sizeMm !== undefined) o.sizeMm = p.sizeMm;
          look(o, p);
          g.cellStyles = { ...(g.cellStyles ?? {}), [t.cell]: o };
          if (!Object.keys(o).length) delete g.cellStyles[t.cell];
          return;
        }
        case 'ring': {
          const b = d.bands.find((x) => x.id === t.band);
          if (!b || b.type !== 'textRing') return;
          if (p.text !== undefined) b.text = p.text;
          if (p.sizeMm !== undefined) b.size = p.sizeMm / scene.unitMm;
          if (p.font) b.font = p.font;
          if (p.color !== undefined) b.color = p.color;
        }
      }
    },
    coalesceKey ? { coalesceKey } : undefined,
  );
  return result;
}

export function removeText(t: TextTarget): void {
  studio.getState().update((d) => {
    if (t.kind === 'custom') d.text.custom = d.text.custom.filter((c) => c.id !== t.id);
    else if (t.kind === 'set') {
      const s = d.text.sets.find((x) => x.id === t.set);
      if (s) {
        s.texts[t.i] = '';
        delete s.overrides[t.i];
      }
    } else if (t.kind === 'grid') {
      const g = gridOf(d, t.fig);
      if (g) g.texts[t.cell] = '';
    }
  });
}

/** Every other piece of lettering of the same kind (the whole set, square, or all of your own words). */
export function siblings(design: Design, t: TextTarget): TextTarget[] {
  if (t.kind === 'set') return design.text.sets.find((s) => s.id === t.set)?.texts.map((_, i) => ({ kind: 'set' as const, set: t.set, i })) ?? [t];
  if (t.kind === 'grid') return gridOf(design, t.fig)?.texts.map((_, cell) => ({ kind: 'grid' as const, fig: t.fig, cell })) ?? [t];
  if (t.kind === 'custom') return design.text.custom.map((c) => ({ kind: 'custom' as const, id: c.id }));
  return [t];
}
