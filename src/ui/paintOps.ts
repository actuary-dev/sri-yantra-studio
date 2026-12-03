/** What the colour tool touches, and what it does to it. */
import {
  alike, alikePieces, areaAt, areaGroups, cleanPaint, fillUnder, mirrored, mirroredPiece, namedAreas, paintAreas, paintLines, partsOf, pieceAt, styleOfArea, styleOfPiece,
  type Area, type LineTarget, type Parts, type Piece,
} from '../core';
import type { AreaStyle, Design, Scene } from '../core/types';
import { editorUI, setBrush, setEditorUI, type Brush, type PaintTarget } from './runtime';
import { studio } from './store';
import { paletteOf } from './palettes';
import { primOf, siblings, textAt, writeText, type TextTarget } from './textOps';

export type PaintHit =
  | { kind: 'areas'; areas: Area[]; marks: string[] }
  | { kind: 'lines'; targets: LineTarget[]; edges: number[] }
  | { kind: 'letters'; targets: TextTarget[] };

type Pt = { x: number; y: number };

const tagCache = new WeakMap<Scene['anchors'], WeakMap<Parts, Map<Area, string>>>();

/** Ring of the Sri Yantra each small triangle belongs to. */
function ringTags(scene: Scene, parts: Parts): Map<Area, string> {
  let byParts = tagCache.get(scene.anchors);
  if (!byParts) tagCache.set(scene.anchors, (byParts = new WeakMap()));
  let m = byParts.get(parts);
  if (!m) {
    m = new Map();
    for (const a of scene.anchors) {
      if (!/^ring[1-5]$/.test(a.group)) continue;
      const area = areaAt(parts, a);
      if (area) m.set(area, a.group);
    }
    byParts.set(parts, m);
  }
  return m;
}

/** Rings and petals turn about the exact centre (the bindu of a Sri Yantra can stand a little off it). */
const CENTRE: Pt = { x: 0, y: 0 };

const unique = <T,>(l: (T | null)[]): T[] => [...new Set(l.filter((x): x is T => x !== null))];

function reachAreas(scene: Scene, parts: Parts, a: Area, brush: Brush): Area[] {
  if (brush.reach === 'mirror') return unique([a, mirrored(parts, a)]);
  if (brush.reach === 'alike') {
    const tags = ringTags(scene, parts), tag = tags.get(a);
    return tag ? parts.areas.filter((b) => tags.get(b) === tag) : alike(parts, a);
  }
  return [a];
}

function piecesOn(parts: Parts, edge: number): Piece[] {
  return parts.edges[edge].srcs.flatMap((s) => parts.pieces[s.line].filter((p) => p.edge === edge));
}

/** Edges to light up for a line target. */
function edgesOf(parts: Parts, t: LineTarget): number[] {
  if (t.scope === 'piece') return [t.piece.edge];
  const out: number[] = [];
  parts.lines.forEach((l, i) => {
    if (!l.virtual && (t.scope === 'line' ? l.id === t.id : l.layer === t.id)) for (const p of parts.pieces[i]) out.push(p.edge);
  });
  return out;
}

function lineTargets(parts: Parts, p: Piece, brush: Brush): LineTarget[] {
  const pieces = brush.reach === 'mirror' ? unique([p, mirroredPiece(parts, p)]) : brush.reach === 'alike' ? alikePieces(parts, p, CENTRE) : [p];
  if (brush.lineScope === 'shape') return unique(pieces.map((q) => parts.lines[q.line].layer)).map((id) => ({ scope: 'shape', id }));
  if (brush.lineScope === 'line') return unique(pieces.map((q) => parts.lines[q.line].id)).map((id) => ({ scope: 'line', id }));
  return unique(pieces.flatMap((q) => piecesOn(parts, q.edge))).map((piece) => ({ scope: 'piece', piece }));
}

export function hitPaint(design: Design, scene: Scene, what: PaintTarget, brush: Brush, p: Pt, s: number): PaintHit | null {
  const parts = partsOf(scene.linework);
  if (what === 'letters') {
    const t = textAt(design, scene, p.x, p.y, s);
    return t ? { kind: 'letters', targets: brush.reach === 'alike' ? siblings(design, t) : [t] } : null;
  }
  if (what === 'lines') {
    const pc = pieceAt(parts, p, 18 / s);
    if (!pc) return null;
    const targets = lineTargets(parts, pc, brush);
    return { kind: 'lines', targets, edges: targets.flatMap((t) => edgesOf(parts, t)) };
  }
  const mark = parts.marks.find((m) => Math.hypot(m.cx - p.x, m.cy - p.y) <= Math.max(m.r, 7 / s));
  if (mark) {
    const layer = scene.linework[mark.prim].layer;
    return { kind: 'areas', areas: [], marks: brush.reach === 'alike' ? parts.marks.filter((m) => scene.linework[m.prim].layer === layer).map((m) => m.key) : [mark.key] };
  }
  const a = areaAt(parts, p);
  return a ? { kind: 'areas', areas: reachAreas(scene, parts, a, brush), marks: [] } : null;
}

export const brushStyle = (b: Brush): AreaStyle => ({ ...b.area, color: b.color });

export function applyBrush(design: Design, scene: Scene, hit: PaintHit, brush: Brush, erase: boolean): void {
  const parts = partsOf(scene.linework);
  if (!erase) studio.getState().useColour(brush.color);
  if (hit.kind === 'letters') {
    for (const t of hit.targets) if (t.kind !== 'new') writeText(scene, t, { color: erase ? null : brush.color }, 'paint:letters');
    return;
  }
  studio.getState().update((d) => {
    let spec = cleanPaint(d.paint);
    if (hit.kind === 'areas') {
      spec = paintAreas(spec, parts, hit.areas, hit.marks, erase ? null : brushStyle(brush));
      if (brush.outline) {
        const edges = new Set(hit.areas.flatMap((a) => a.edges));
        const targets: LineTarget[] = [...edges].flatMap((e) => piecesOn(parts, e)).filter((q) => !parts.lines[q.line].virtual).map((piece) => ({ scope: 'piece', piece }));
        spec = paintLines(spec, parts, targets, erase ? null : { ...brush.outline });
      }
    } else spec = paintLines(spec, parts, hit.targets, erase ? null : { color: brush.color, ...(brush.line.mm ? { mm: brush.line.mm } : {}), ...(brush.line.dash !== 'solid' ? { dash: brush.line.dash } : {}) });
    d.paint = spec;
  });
  void design;
}

const hex6 = (c: string | null | undefined): string | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c ?? '');
  if (!m) return null;
  return (m[1].length === 3 ? `#${m[1].split('').map((x) => x + x).join('')}` : `#${m[1]}`).toLowerCase();
};

/** Load the brush with the look of what was tapped. */
export function pickUp(design: Design, scene: Scene, hit: PaintHit | null, p: Pt): void {
  const parts = partsOf(scene.linework), spec = cleanPaint(design.paint);
  if (!hit) setBrush({ color: hex6(scene.paper) ?? '#ffffff' });
  else if (hit.kind === 'letters') {
    const prim = hit.targets[0] ? primOf(design, scene, hit.targets[0]) : null;
    if (prim) setBrush({ color: hex6(prim.fill) ?? scene.ink });
  } else if (hit.kind === 'lines') {
    const piece = hit.edges.length ? piecesOn(parts, hit.edges[0])[0] : undefined;
    if (piece) {
      const st = styleOfPiece(spec, parts, scene.linework, piece);
      setBrush({ color: hex6(st.color) ?? scene.ink, line: { mm: st.mm, dash: st.dash ?? 'solid' } });
    }
  } else {
    const st = hit.areas[0] ? styleOfArea(spec, parts, hit.areas[0]) : spec.areas.find((a) => a.key === hit.marks[0])?.style ?? null;
    if (st) {
      const { color, ...area } = st;
      setBrush({ color: hex6(color) ?? '#000000', area: { kind: 'solid', ...area } });
    } else setBrush({ color: hex6(hit.marks.length ? scene.ink : fillUnder(scene.linework, p) ?? scene.paper) ?? '#ffffff', area: { kind: 'solid' } });
  }
  setEditorUI({ picking: false });
}

/** Give every group of matching areas the next colour of a palette, from the centre outwards. */
export function colourEverything(scene: Scene, paletteId: string, shift = 0): void {
  const parts = partsOf(scene.linework);
  const tags = ringTags(scene, parts);
  const colors = paletteOf(paletteId).colors.filter((c) => c.toLowerCase() !== scene.ink.toLowerCase());
  const groups = areaGroups(parts, CENTRE, (a) => tags.get(a) ?? null);
  const tint = editorUI.getState().brush.area.tint;
  studio.getState().update((d) => {
    const spec = cleanPaint(d.paint);
    const marks = spec.areas.filter((a) => a.key.startsWith('mark:'));
    const areas = groups.flatMap((g, i) => namedAreas(g, { color: colors[(i + shift) % colors.length], ...(tint !== undefined ? { tint } : {}) }));
    d.paint = { ...spec, areas: [...marks, ...areas] };
  });
}

export function clearColours(what: 'areas' | 'lines' | 'letters'): void {
  studio.getState().update((d) => {
    const spec = cleanPaint(d.paint);
    if (what === 'letters') {
      for (const c of d.text.custom) delete c.color;
      for (const s of d.text.sets) {
        delete s.color;
        for (const o of Object.values(s.overrides)) delete o.color;
      }
      for (const f of d.centre) if (f.type === 'grid' && f.cellStyles) for (const o of Object.values(f.cellStyles)) delete o.color;
      for (const b of d.bands) if (b.type === 'textRing') delete b.color;
    } else d.paint = { ...spec, [what]: [] };
  });
}

/** Colours in use in the open design, most used first. */
export function coloursInUse(design: Design): string[] {
  const n = new Map<string, number>();
  const add = (c?: string | null) => {
    const h = hex6(c);
    if (h) n.set(h, (n.get(h) ?? 0) + 1);
  };
  const spec = cleanPaint(design.paint);
  for (const a of spec.areas) {
    add(a.style.color);
    add(a.style.color2);
  }
  for (const l of spec.lines) add(l.style.color);
  for (const l of design.lines ?? []) add(l.color);
  for (const c of design.text.custom) add(c.color);
  add(design.style.ink);
  add(design.style.paper);
  return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 10);
}
