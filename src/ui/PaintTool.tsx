/** The colour tool on the canvas: shows what a tap would colour, and colours it. */
import { useCallback, useEffect, useState } from 'react';
import { pathToD, partsOf } from '../core';
import type { Design, Scene } from '../core/types';
import { editorUI, showToast, useEditorUI } from './runtime';
import { applyBrush, hitPaint, pickUp, type PaintHit } from './paintOps';
import { halfBox, primOf } from './textOps';
import { useT } from './i18n';

export function usePaintTool({ design, scene, active }: { design: Design; scene: Scene | null; active: boolean }) {
  const t = useT();
  const target = useEditorUI((s) => s.paintTarget);
  const brush = useEditorUI((s) => s.brush);
  const erasing = useEditorUI((s) => s.erasing);
  const picking = useEditorUI((s) => s.picking);
  const [over, setOver] = useState<{ x: number; y: number; s: number } | null>(null);

  useEffect(() => {
    if (!active) setOver(null);
  }, [active]);

  const onTap = useCallback(
    (x: number, y: number, s: number) => {
      if (!scene) return;
      const ui = editorUI.getState();
      const hit = hitPaint(design, scene, ui.paintTarget, ui.brush, { x, y }, s);
      if (ui.picking) {
        pickUp(design, scene, hit, { x, y });
        return;
      }
      if (!hit) {
        if (ui.paintTarget === 'lines') showToast(t('paint.noLine'), 'info', 1800);
        else if (ui.paintTarget === 'letters') showToast(t('paint.noLetter'), 'info', 1800);
        return;
      }
      applyBrush(design, scene, hit, ui.brush, ui.erasing);
    },
    [design, scene, t],
  );

  const onHover = useCallback((p: { x: number; y: number; s: number } | null) => setOver(p), []);

  const overlay = useCallback(
    (s: number) => {
      if (!active || !scene || !over) return null;
      const hit: PaintHit | null = hitPaint(design, scene, target, brush, over, s);
      if (!hit) return null;
      const parts = partsOf(scene.linework);
      const show = erasing || picking ? 'var(--accent)' : brush.color;
      return (
        <g pointerEvents="none">
          {hit.kind === 'areas' && (
            <>
              {hit.areas.map((a) => (
                <g key={a.key + a.cx}>
                  <path d={pathToD(a.d)} fill={show} fillOpacity={erasing || picking ? 0.15 : 0.5} />
                  <path d={pathToD(a.d)} fill="none" stroke="#fff" strokeWidth={4 / s} strokeLinejoin="round" opacity={0.9} />
                  <path d={pathToD(a.d)} fill="none" stroke="var(--accent)" strokeWidth={2 / s} strokeLinejoin="round" />
                </g>
              ))}
              {parts.marks.filter((m) => hit.marks.includes(m.key)).map((m) => (
                <circle key={m.key} cx={m.cx} cy={m.cy} r={m.r + 3 / s} fill="none" stroke="var(--accent)" strokeWidth={2.5 / s} />
              ))}
            </>
          )}
          {hit.kind === 'lines' &&
            [...new Set(hit.edges)].map((e) => {
              const pts = parts.edges[e].pts.map((p) => `${p.x},${p.y}`).join(' ');
              return (
                <g key={e}>
                  <polyline points={pts} fill="none" stroke="#fff" strokeWidth={8 / s} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
                  <polyline points={pts} fill="none" stroke={show} strokeWidth={5 / s} strokeLinecap="round" strokeLinejoin="round" />
                </g>
              );
            })}
          {hit.kind === 'letters' &&
            hit.targets.map((tg) => {
              const p = primOf(design, scene, tg);
              if (!p) return null;
              if (p.arc) return <circle key={p.id} r={p.arc.r + 0.35 * p.size} fill="none" stroke="var(--accent)" strokeWidth={2 / s} strokeDasharray={`${5 / s} ${4 / s}`} />;
              const b = halfBox(p), m = 4 / s;
              return <rect key={p.id} x={-b.w - m} y={-b.h - m} width={2 * (b.w + m)} height={2 * (b.h + m)} rx={4 / s} transform={`translate(${p.x} ${p.y}) rotate(${p.angle})`} fill={show} fillOpacity={0.15} stroke="var(--accent)" strokeWidth={2 / s} />;
            })}
        </g>
      );
    },
    [active, scene, over, design, target, brush, erasing, picking],
  );

  return { onTap, onHover, overlay };
}
