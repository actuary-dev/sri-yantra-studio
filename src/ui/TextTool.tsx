/**
 * Writing on the drawing: tap a space and type, tap any letter to change it, drag
 * to move, drag the corner to resize, drag the round handle to turn.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { Design, Scene } from '../core/types';
import type { Shaper } from '../text';
import { studio } from './store';
import { editorUI, setEditorUI, useEditorUI } from './runtime';
import { placeAnchors } from './sceneUtil';
import { comfortableSize, halfBox, occupant, primOf, readText, sameTarget, startAt, textAt, writeText, type TextTarget } from './textOps';

const RAD = Math.PI / 180;
const CROSSINGS = new Set(['points', 'marma', 'sandhi']);

type Drag =
  | { kind: 'move'; off: { x: number; y: number }; key: string }
  | { kind: 'size'; size0: number; d0: number; key: string }
  | { kind: 'turn'; a0: number; angle0: number; key: string };

/** Close the lettering card, leaving nothing empty behind. */
export function finishText(): void {
  const t = editorUI.getState().textEdit;
  setEditorUI({ textEdit: null });
  const d = studio.getState().design;
  if (t?.kind === 'custom' && d?.text.custom.some((c) => c.id === t.id && !c.text.trim()))
    studio.getState().update((x) => {
      x.text.custom = x.text.custom.filter((c) => c.id !== t.id);
    });
}

export function editText(t: TextTarget | null): void {
  if (!sameTarget(editorUI.getState().textEdit, t)) finishText();
  setEditorUI({ textEdit: t });
}

export function useTextTool({ design, scene, active, shaper }: { design: Design; scene: Scene | null; active: boolean; shaper: Shaper | null }) {
  const target = useEditorUI((s) => s.textEdit);
  const drag = useRef<Drag | null>(null);
  const [hud, setHud] = useState<string | null>(null);
  const [near, setNear] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState<{ x: number; y: number; s: number } | null>(null);
  const unitMm = scene?.unitMm ?? 1;

  const anchors = useMemo(() => (active && scene ? placeAnchors(scene.anchors) : []), [active, scene]);
  /** places with nothing written in them yet (spaces and petals; crossings only appear when the pointer is near) */
  const free = useMemo(
    () => (scene && design ? anchors.filter((a) => {
      if (CROSSINGS.has(a.group)) return false;
      const o = occupant(design, scene, a);
      return !o || (o.kind === 'set' && !design.text.sets.find((s) => s.id === o.set)?.texts[o.i]);
    }) : []),
    [anchors, design, scene],
  );
  const state = target && scene ? readText(design, scene, target) : null;
  const prim = target && scene ? primOf(design, scene, target) : null;

  const frame = useCallback((s: number) => {
    if (!state) return null;
    const b = prim && !prim.arc ? halfBox(prim) : { w: (state.sizeMm / unitMm) * 0.45, h: (state.sizeMm / unitMm) * 0.5 };
    const m = 7 / s, w = b.w + m, h = b.h + m, c = Math.cos(state.angleDeg * RAD), q = Math.sin(state.angleDeg * RAD);
    const at = (x: number, y: number) => ({ x: state.x + x * c - y * q, y: state.y + x * q + y * c });
    return { w, h, size: at(w, h), turnFrom: at(0, -h), turn: at(0, -h - 26 / s) };
  }, [state, prim, unitMm]);

  const onTap = useCallback((x: number, y: number, s: number) => {
    if (!scene) return;
    const hit = textAt(design, scene, x, y, s);
    if (hit) {
      editText(hit);
      return;
    }
    // the space under the finger, or a crossing close by
    let best: { a: (typeof anchors)[number]; d: number } | null = null;
    for (const a of anchors) {
      const d = Math.hypot(a.x - x, a.y - y);
      const reach = CROSSINGS.has(a.group) ? 13 / s : Math.max(22 / s, a.r * 0.95);
      if (d <= reach && (!best || d < best.d)) best = { a, d };
    }
    editText(best ? startAt(design, scene, best.a, shaper) : { kind: 'new', x, y, anchor: null, sizeMm: comfortableSize(design, scene, null, shaper) });
  }, [anchors, design, scene, shaper]);

  const dragTest = useCallback((x: number, y: number, s: number): boolean => {
    if (!active || !state || !scene || !target) return false;
    const f = frame(s);
    if (!f) return false;
    const key = `text-drag:${Date.now()}`;
    const grab = 20 / s;
    const scalable = target.kind === 'custom' || target.kind === 'set';
    if (scalable && Math.hypot(f.turn.x - x, f.turn.y - y) <= grab) {
      drag.current = { kind: 'turn', a0: Math.atan2(y - state.y, x - state.x) / RAD, angle0: state.angleDeg, key };
      return true;
    }
    if ((scalable || target.kind === 'grid') && Math.hypot(f.size.x - x, f.size.y - y) <= grab) {
      drag.current = { kind: 'size', size0: state.sizeMm, d0: Math.max(1e-6, Math.hypot(x - state.x, y - state.y)), key };
      return true;
    }
    if (!state.movable) return false;
    const c = Math.cos(-state.angleDeg * RAD), q = Math.sin(-state.angleDeg * RAD), dx = x - state.x, dy = y - state.y;
    if (Math.abs(dx * c - dy * q) <= f.w + 6 / s && Math.abs(dx * q + dy * c) <= f.h + 6 / s) {
      drag.current = { kind: 'move', off: { x: state.x - x, y: state.y - y }, key };
      return true;
    }
    return false;
  }, [active, state, scene, target, frame]);

  const onDrag = useCallback((x: number, y: number, s: number) => {
    const g = drag.current;
    if (!g || !state || !scene || !target) return;
    if (g.kind === 'move') {
      let p = { x: x + g.off.x, y: y + g.off.y }, anchor: string | null = null;
      if (studio.getState().settings.snap) {
        let best: { a: (typeof anchors)[number]; d: number } | null = null;
        for (const a of anchors) {
          const d = Math.hypot(a.x - p.x, a.y - p.y);
          if (d <= 10 / s && (!best || d < best.d)) best = { a, d };
        }
        if (best) {
          p = { x: best.a.x, y: best.a.y };
          anchor = best.a.id;
        }
      }
      setNear(anchor ? p : null);
      setHud(`x ${(p.x * unitMm).toFixed(1)} · y ${(-p.y * unitMm).toFixed(1)} mm`);
      writeText(scene, target, { move: { ...p, anchor } }, g.key);
    } else if (g.kind === 'size') {
      const size = Math.max(0.5, Math.min(design.sizeMm / 3, (g.size0 * Math.hypot(x - state.x, y - state.y)) / g.d0));
      const mm = Math.round(size * 10) / 10;
      setHud(`${mm.toFixed(1)} mm`);
      writeText(scene, target, { sizeMm: mm }, g.key);
    } else {
      let a = g.angle0 + Math.atan2(y - state.y, x - state.x) / RAD - g.a0;
      a = ((a + 540) % 360) - 180;
      const r = Math.round(a / 15) * 15;
      a = studio.getState().settings.snap && Math.abs(r - a) < 4 ? r : Math.round(a);
      setHud(`${a}°`);
      writeText(scene, target, { angleDeg: a }, g.key);
    }
  }, [state, scene, target, anchors, unitMm, design.sizeMm]);

  const onDragEnd = useCallback(() => {
    drag.current = null;
    setHud(null);
    setNear(null);
  }, []);

  const onHover = useCallback((p: { x: number; y: number; s: number } | null) => setOver(p), []);

  const overlay = useCallback((s: number) => {
    if (!active || !scene) return null;
    const f = frame(s);
    const scalable = target && (target.kind === 'custom' || target.kind === 'set');
    const hoverId = over && !drag.current ? textAt(design, scene, over.x, over.y, s) : null;
    const hoverPrim = hoverId && !sameTarget(hoverId, target) ? primOf(design, scene, hoverId) : null;
    const spot = over && !hoverId ? anchors.find((a) => Math.hypot(a.x - over.x, a.y - over.y) <= (CROSSINGS.has(a.group) ? 13 / s : Math.max(22 / s, a.r * 0.6))) : null;
    return (
      <g pointerEvents="none">
        {!target && free.map((a) => (
          // a small plus wherever there is room for a letter
          a.r * s > 5 && (
            <path key={a.id} d={`M${a.x - 4 / s} ${a.y}h${8 / s}M${a.x} ${a.y - 4 / s}v${8 / s}`} stroke="var(--accent)" strokeWidth={1.8 / s} strokeLinecap="round" opacity={0.6} />
          )
        ))}
        {spot && <circle cx={spot.x} cy={spot.y} r={9 / s} fill="var(--accent)" fillOpacity={0.18} stroke="var(--accent)" strokeWidth={2 / s} />}
        {hoverPrim && !hoverPrim.arc && (() => {
          const b = halfBox(hoverPrim), m = 4 / s;
          return <rect x={-b.w - m} y={-b.h - m} width={2 * (b.w + m)} height={2 * (b.h + m)} rx={4 / s} transform={`translate(${hoverPrim.x} ${hoverPrim.y}) rotate(${hoverPrim.angle})`} fill="var(--accent)" fillOpacity={0.1} stroke="var(--accent)" strokeWidth={1.5 / s} />;
        })()}
        {near && <circle cx={near.x} cy={near.y} r={12 / s} fill="none" stroke="#1f9d55" strokeWidth={2.5 / s} />}
        {state && prim?.arc && <circle r={prim.arc.r + 0.35 * prim.size} fill="none" stroke="var(--accent)" strokeWidth={prim.size * 1.25} opacity={0.12} />}
        {state && f && !prim?.arc && target?.kind !== 'ring' && (
          <>
            <rect x={-f.w} y={-f.h} width={2 * f.w} height={2 * f.h} rx={5 / s} transform={`translate(${state.x} ${state.y}) rotate(${state.angleDeg})`} fill="none" stroke="var(--accent)" strokeWidth={2 / s} strokeDasharray={state.text ? undefined : `${5 / s} ${4 / s}`} />
            {!state.text && <line x1={state.x} y1={state.y - f.h + 8 / s} x2={state.x} y2={state.y + f.h - 8 / s} stroke="var(--accent)" strokeWidth={2 / s} className="caret" />}
            {scalable && state.text && (
              <>
                <line x1={f.turnFrom.x} y1={f.turnFrom.y} x2={f.turn.x} y2={f.turn.y} stroke="var(--accent)" strokeWidth={1.5 / s} />
                <circle cx={f.turn.x} cy={f.turn.y} r={7 / s} fill="var(--accent)" stroke="#fff" strokeWidth={2 / s} />
              </>
            )}
            {(scalable || target?.kind === 'grid') && state.text && <circle cx={f.size.x} cy={f.size.y} r={7 / s} fill="#fff" stroke="var(--accent)" strokeWidth={2.5 / s} />}
          </>
        )}
      </g>
    );
  }, [active, scene, frame, target, over, design, anchors, free, near, state, prim]);

  return { onTap, dragTest, onDrag, onDragEnd, onHover, overlay, hudText: hud, state };
}
