/**
 * Drawing single lines: drag from one point to another (or tap the two ends).
 * Ends jump onto corners, crossings, lines and circles; the direction settles on
 * exact 15° steps. A line that is already there can be tapped, moved and changed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildScene, carryPaint, cleanPaint, distToSegment, drawnCopies, lineDirection, partsOf, type Pt } from '../core';
import type { Design, DrawnLine, Scene } from '../core/types';
import { newId } from '../presets';
import { studio } from './store';
import { editorUI, setEditorUI, showToast, useEditorUI } from './runtime';
import { collectSnaps, nearestPoint, snapAlong, snapAngle, snapPoint, type SnapKind, type SnapSet } from './snap';
import { useT, type TKey } from './i18n';
import { joinLines, pickedSegments, triangleOfLines, type LinePick } from './lineOps';

const RAD = Math.PI / 180;
const GRAB = 22;
const SNAP = 14;

type Drag =
  | { kind: 'new'; a: Pt; b: Pt }
  | { kind: 'end'; id: string; end: 'a' | 'b'; key: string }
  | { kind: 'body'; id: string; from: Pt; orig: DrawnLine; key: string };

/** Change the open design's lines; areas that get divided keep their colour in every part. */
export function updateLines(scene: Scene | null, fn: (d: Design) => void, coalesceKey?: string): void {
  const before = scene ? partsOf(scene.linework) : null;
  studio.getState().update(
    (d) => {
      fn(d);
      const spec = cleanPaint(d.paint);
      if (before && spec.areas.length && !coalesceKey) {
        try {
          d.paint = carryPaint(spec, before, partsOf(buildScene({ ...d, text: { ...d.text, visible: false } }).linework));
        } catch (e) {
          console.warn(e);
        }
      }
    },
    coalesceKey ? { coalesceKey } : undefined,
  );
}

export function deleteLine(id: string): void {
  studio.getState().update((d) => {
    d.lines = (d.lines ?? []).filter((l) => l.id !== id);
  });
  setEditorUI({ lineSel: null });
}

/** Corners of a joined triangle may lie this far out; beyond it the lines are as good as parallel. */
export const joinReach = (scene: Scene) => scene.extent * 3;

/** Replace the three picked lines by one triangle, and pick it so that it can be moved and shaped at once. */
export function joinPicked(scene: Scene): boolean {
  const picks = editorUI.getState().lineJoin ?? [];
  let id: string | null = null;
  updateLines(scene, (d) => { id = joinLines(d, picks, joinReach(scene)); });
  if (!id) return false;
  // picking a shape puts the shape tool back in hand
  setEditorUI({ lineJoin: null, sel: [id] });
  return true;
}

export function useLineTool({ design, scene, active }: { design: Design; scene: Scene | null; active: boolean }) {
  const t = useT();
  const start = useEditorUI((s) => s.lineStart);
  const sel = useEditorUI((s) => s.lineSel);
  const join = useEditorUI((s) => s.lineJoin);
  const look = useEditorUI((s) => s.lineLook);
  const [draft, setDraft] = useState<{ a: Pt; b: Pt } | null>(null);
  const [hint, setHint] = useState<{ p: Pt; kind: SnapKind | 'angle' | null } | null>(null);
  const drag = useRef<Drag | null>(null);
  const unitMm = scene?.unitMm ?? 1;
  const lines = design.lines ?? [];
  const picked = sel ? lines.find((l) => l.id === sel) : undefined;

  useEffect(() => {
    if (!active) {
      drag.current = null;
      setDraft(null);
      setHint(null);
    }
  }, [active]);
  useEffect(() => {
    if (sel && !lines.some((l) => l.id === sel)) setEditorUI({ lineSel: null });
  }, [sel, lines]);
  useEffect(() => {
    // undo may take a picked line away
    if (!join) return;
    const left = pickedSegments(lines, join).map((g) => g.pick);
    if (left.length !== join.length) setEditorUI({ lineJoin: left });
  }, [join, lines]);

  // where ends may jump to; the line being changed is left out, so that it does not stick to itself
  const snapsAll = useMemo(() => (active && scene ? collectSnaps(scene, new Set(), null, 0.05) : null), [active, scene]);
  const frozen = useRef<SnapSet | null>(null);

  const settle = useCallback((want: Pt, s: number, from?: Pt): { p: Pt; kind: SnapKind | 'angle' | null } => {
    const set = frozen.current ?? snapsAll;
    if (!studio.getState().settings.snap || !set) return { p: want, kind: null };
    const tol = SNAP / s;
    if (from) {
      const pt = nearestPoint(want, set, tol);
      if (pt) return { p: pt.p, kind: pt.kind };
      const len = Math.hypot(want.x - from.x, want.y - from.y);
      const a = snapAngle(Math.atan2(want.y - from.y, want.x - from.x) / RAD, 15, 3.5);
      if (a.snapped && len > 1e-9) {
        const dir = { x: Math.cos(a.deg * RAD), y: Math.sin(a.deg * RAD) };
        const on = { x: from.x + dir.x * len, y: from.y + dir.y * len };
        const hit = snapAlong(on, dir, set, tol);
        return hit ? { p: hit.p, kind: hit.kind } : { p: on, kind: 'angle' };
      }
    }
    const h = snapPoint(want, set, tol);
    return h ? { p: h.p, kind: h.kind } : { p: want, kind: null };
  }, [snapsAll]);

  const hitLine = useCallback((x: number, y: number, s: number): LinePick | null => {
    let best: (LinePick & { d: number }) | null = null;
    for (const l of design.lines ?? [])
      drawnCopies(l).forEach(([a, b], copy) => {
        const d = distToSegment({ x, y }, a, b);
        if (d <= 14 / s && (!best || d < best.d)) best = { id: l.id, copy, d };
      });
    return best;
  }, [design.lines]);

  const add = useCallback((a: Pt, b: Pt) => {
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-4) return;
    const l = editorUI.getState().lineLook;
    const id = newId('l');
    updateLines(scene, (d) => {
      d.lines = [...(d.lines ?? []), { id, ax: a.x, ay: a.y, bx: b.x, by: b.y, repeat: l.repeat, ...(l.mirror ? { mirror: true } : {}), lineMm: l.lineMm ?? d.triangles.lineMm, ...(l.color ? { color: l.color } : {}), ...(l.dash !== 'solid' ? { dash: l.dash } : {}), ...(l.guide ? { guide: true } : {}) }];
    });
    setEditorUI({ lineSel: id, lineStart: null });
  }, [scene]);

  const dragTest = useCallback((x: number, y: number, s: number): boolean => {
    if (!active || !scene) return false;
    const ui = editorUI.getState();
    if (ui.lineJoin) return false;
    const l = ui.lineSel ? (studio.getState().design?.lines ?? []).find((q) => q.id === ui.lineSel) : undefined;
    frozen.current = null;
    if (l) {
      const da = Math.hypot(l.ax - x, l.ay - y), db = Math.hypot(l.bx - x, l.by - y);
      const key = `line:${l.id}:${Date.now()}`;
      const own = () => collectSnaps(scene, new Set([`line:${l.id}`]), null, 0.05);
      if (Math.min(da, db) <= GRAB / s) {
        frozen.current = own();
        drag.current = { kind: 'end', id: l.id, end: da <= db ? 'a' : 'b', key };
        return true;
      }
      if (distToSegment({ x, y }, { x: l.ax, y: l.ay }, { x: l.bx, y: l.by }) <= 14 / s) {
        frozen.current = own();
        drag.current = { kind: 'body', id: l.id, from: { x, y }, orig: l, key };
        return true;
      }
    }
    if (ui.lineStart) return false;
    const a = settle({ x, y }, s);
    drag.current = { kind: 'new', a: a.p, b: a.p };
    return true;
  }, [active, scene, settle]);

  const onDrag = useCallback((x: number, y: number, s: number) => {
    const g = drag.current;
    if (!g) return;
    if (g.kind === 'new') {
      const b = settle({ x, y }, s, g.a);
      g.b = b.p;
      setDraft({ a: g.a, b: b.p });
      setHint(b);
    } else if (g.kind === 'end') {
      const l = (studio.getState().design?.lines ?? []).find((q) => q.id === g.id);
      if (!l) return;
      const other = g.end === 'a' ? { x: l.bx, y: l.by } : { x: l.ax, y: l.ay };
      const r = settle({ x, y }, s, other);
      if (Math.hypot(r.p.x - other.x, r.p.y - other.y) < 1e-3) return;
      setHint(r);
      updateLines(null, (d) => {
        const q = (d.lines ?? []).find((k) => k.id === g.id);
        if (!q) return;
        if (g.end === 'a') { q.ax = r.p.x; q.ay = r.p.y; } else { q.bx = r.p.x; q.by = r.p.y; }
      }, g.key);
    } else {
      let dx = x - g.from.x, dy = y - g.from.y;
      const o = g.orig;
      let at: { p: Pt; kind: SnapKind } | null = null;
      if (studio.getState().settings.snap && frozen.current)
        for (const e of [{ x: o.ax, y: o.ay }, { x: o.bx, y: o.by }]) {
          const h = nearestPoint({ x: e.x + dx, y: e.y + dy }, frozen.current, SNAP / s);
          if (h) {
            dx = h.p.x - e.x;
            dy = h.p.y - e.y;
            at = h;
            break;
          }
        }
      setHint(at);
      updateLines(null, (d) => {
        const q = (d.lines ?? []).find((k) => k.id === g.id);
        if (q) { q.ax = o.ax + dx; q.ay = o.ay + dy; q.bx = o.bx + dx; q.by = o.by + dy; }
      }, g.key);
    }
  }, [settle]);

  const onDragEnd = useCallback((cancelled: boolean) => {
    const g = drag.current;
    drag.current = null;
    frozen.current = null;
    setDraft(null);
    setHint(null);
    if (g?.kind === 'new' && !cancelled) add(g.a, g.b);
  }, [add]);

  const onTap = useCallback((x: number, y: number, s: number) => {
    const ui = editorUI.getState();
    if (ui.lineJoin) {
      const hit = hitLine(x, y, s);
      if (!hit) return;
      const rest = ui.lineJoin.filter((p) => p.id !== hit.id || p.copy !== hit.copy);
      if (rest.length < ui.lineJoin.length) setEditorUI({ lineJoin: rest });
      else if (rest.length < 3) setEditorUI({ lineJoin: [...rest, { id: hit.id, copy: hit.copy }] });
      else showToast(t('line.joinFull'), 'info', 2200);
      return;
    }
    if (ui.lineStart) {
      add(ui.lineStart, settle({ x, y }, s, ui.lineStart).p);
      setDraft(null);
      setHint(null);
      return;
    }
    const hit = hitLine(x, y, s);
    if (hit) setEditorUI({ lineSel: hit.id });
    else if (ui.lineSel) setEditorUI({ lineSel: null });
    else setEditorUI({ lineStart: settle({ x, y }, s).p });
  }, [add, hitLine, settle, t]);

  const onHover = useCallback((p: { x: number; y: number; s: number } | null) => {
    if (drag.current) return;
    const ui = editorUI.getState();
    if (!p || ui.lineJoin) {
      setHint(null);
      if (!ui.lineStart) setDraft(null);
      return;
    }
    const r = settle(p, p.s, ui.lineStart ?? undefined);
    setHint(r.kind ? r : null);
    setDraft(ui.lineStart ? { a: ui.lineStart, b: r.p } : null);
  }, [settle]);

  const overlay = useCallback((s: number) => {
    if (!active) return null;
    const joined = join ? pickedSegments(design.lines, join) : [];
    const tri = joined.length === 3 && scene ? triangleOfLines(joined.map((g) => g.seg), joinReach(scene)) : null;
    const mm = look.lineMm ?? design.triangles.lineMm;
    const copies = draft ? drawnCopies({ id: '', ax: draft.a.x, ay: draft.a.y, bx: draft.b.x, by: draft.b.y, repeat: look.repeat, mirror: look.mirror, lineMm: mm }) : [];
    return (
      <g pointerEvents="none">
        {tri && 'corners' in tri && <polygon points={tri.corners.map((p) => `${p.x},${p.y}`).join(' ')} fill="var(--accent)" fillOpacity={0.12} stroke="var(--accent)" strokeWidth={2 / s} strokeDasharray={`${6 / s} ${4 / s}`} strokeLinejoin="round" />}
        {joined.map(({ pick, seg: [a, b] }) => (
          <line key={`j${pick.id}:${pick.copy}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--accent)" strokeWidth={6 / s} strokeLinecap="round" opacity={0.45} />
        ))}
        {copies.map(([a, b], i) => (
          <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={look.guide ? '#2f80ed' : look.color ?? 'var(--accent)'} strokeWidth={look.guide ? 1.6 / s : Math.max(mm / unitMm, 2 / s)} strokeDasharray={look.guide ? `${6 / s} ${4 / s}` : undefined} strokeLinecap="round" opacity={i === 0 ? 1 : 0.55} />
        ))}
        {picked && drawnCopies(picked).map(([a, b], i) => (
          <line key={`p${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--accent)" strokeWidth={(i === 0 ? 5 : 3) / s} strokeLinecap="round" opacity={i === 0 ? 0.35 : 0.2} />
        ))}
        {picked && [[picked.ax, picked.ay], [picked.bx, picked.by]].map(([x, y], i) => <circle key={`h${i}`} cx={x} cy={y} r={9 / s} fill="#fff" stroke="var(--accent)" strokeWidth={2.5 / s} />)}
        {start && <circle cx={start.x} cy={start.y} r={6 / s} fill="#fff" stroke="var(--accent)" strokeWidth={2.5 / s} />}
        {hint && (
          <>
            <circle cx={hint.p.x} cy={hint.p.y} r={11 / s} fill="none" stroke={hint.kind && hint.kind !== 'angle' ? '#1f9d55' : 'var(--accent)'} strokeWidth={2.5 / s} />
            <circle cx={hint.p.x} cy={hint.p.y} r={2.5 / s} fill={hint.kind && hint.kind !== 'angle' ? '#1f9d55' : 'var(--accent)'} />
          </>
        )}
      </g>
    );
  }, [active, draft, hint, look, join, scene, design.lines, design.triangles.lineMm, picked, start, unitMm]);

  const shown = draft ?? (drag.current && picked ? { a: { x: picked.ax, y: picked.ay }, b: { x: picked.bx, y: picked.by } } : null);
  const hudText = active && shown && Math.hypot(shown.a.x - shown.b.x, shown.a.y - shown.b.y) > 1e-6
    ? [hint?.kind ? t(`snap.${hint.kind}` as TKey) : null, `${(Math.hypot(shown.a.x - shown.b.x, shown.a.y - shown.b.y) * unitMm).toFixed(1)} mm`, `${lineDirection(shown.a, shown.b).toFixed(1)}°`].filter(Boolean).join(' · ')
    : null;

  return { onTap, dragTest, onDrag, onDragEnd, onHover, overlay, hudText };
}
