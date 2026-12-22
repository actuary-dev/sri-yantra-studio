/**
 * Points out the cells that limit the inner outlines: the rest of the drawing is dimmed and a
 * magnifier beside the first cell shows it at true line widths. The view is not moved or zoomed.
 */
import { useId } from 'react';
import type { InsetCellRef } from '../core';
import type { Scene } from '../core/types';
import { useT } from './i18n';
import { openingText, type InsetCheck } from './insetOps';
import { TruePrims } from './YantraView';

const NEAR = new Set(['cells', 'paint', 'triangles', 'bindu']);

type P = { x: number; y: number };
const pts = (q: P[]) => q.map((p) => `${p.x},${p.y}`).join(' ');

/** the room the magnifier and its label take around the cell, screen pixels */
export const SPOT_ROOM = { above: 200, beside: 84 };

export function InsetSpot({ scene, check, cells, s }: { scene: Scene; check: InsetCheck; cells: InsetCellRef[]; s: number }) {
  const { report, doubled } = check;
  const t = useT();
  const clip = useId().replace(/:/g, '');
  const all = scene.cells ?? [];
  const picked = all.filter((c) => cells.some((x) => x.ring === c.ring && x.index === c.index));
  if (!picked.length) return null;
  const first = picked[0];
  const result = report.every.find((c) => c.ring === first.ring && c.index === first.index);
  const u = scene.unitMm;
  // what is really drawn there, colours and line styles included
  const near = scene.prims.filter((p) => p.kind !== 'text' && NEAR.has(p.layer));

  const E = scene.extent * 4;
  const holes = picked.map((c) => `M${c.pts.map((p) => `${p.x},${p.y}`).join('L')}Z`).join('');
  const dim = `M${-E},${-E}H${E}V${E}H${-E}Z${holes}`;

  // the magnifier sits above the cell, so a sheet at the bottom does not cover it
  const R = 72 / s;
  const L = { x: first.incenter.x, y: first.incenter.y - R - 30 / s };
  const reach = Math.max(...first.pts.map((p) => Math.hypot(p.x - first.incenter.x, p.y - first.incenter.y)));
  const Z = (0.72 * R) / reach;
  // with parallel lines the opening is not judged, so none is claimed
  const open = !doubled && result && result.drawn > 0 ? result.openMm : null;
  const label = !result
    ? ''
    : result.drawn < report.count
      ? t('insets.spotMissing')
      : open === null
        ? ''
        : open > 0
          ? t('insets.spotOpen', { mm: openingText(open) })
          : t('insets.spotClosed', { mm: openingText(open) });

  return (
    <g className="inset-spot" pointerEvents="none">
      <path d={dim} fill={scene.paper} fillRule="evenodd" opacity={0.72} />
      {picked.map((c) => (
        <polygon key={`${c.ring}:${c.index}`} points={pts(c.pts)} fill="none" stroke="var(--accent)" strokeWidth={2.5 / s} strokeLinejoin="round" />
      ))}
      <line x1={first.incenter.x} y1={first.incenter.y} x2={L.x} y2={L.y + R} stroke="var(--accent)" strokeWidth={1.5 / s} />
      <defs>
        <clipPath id={clip}>
          <circle cx={L.x} cy={L.y} r={R} />
        </clipPath>
      </defs>
      <circle cx={L.x} cy={L.y} r={R} fill={scene.paper} />
      <g clipPath={`url(#${clip})`}>
        <g transform={`translate(${L.x} ${L.y}) scale(${Z}) translate(${-first.incenter.x} ${-first.incenter.y})`}>
          <TruePrims prims={near} unitMm={u} />
          {open !== null && open > 0 && (
            <circle cx={first.incenter.x} cy={first.incenter.y} r={open / u} fill="var(--accent)" opacity={0.35} />
          )}
        </g>
      </g>
      <circle cx={L.x} cy={L.y} r={R} fill="none" stroke="var(--accent)" strokeWidth={2 / s} />
      {label && (
        <text
          x={L.x}
          y={L.y - R - 8 / s}
          textAnchor="middle"
          fontSize={12 / s}
          fontWeight={600}
          fill={scene.ink}
          stroke={scene.paper}
          strokeWidth={3 / s}
          paintOrder="stroke"
        >
          {label}
        </text>
      )}
    </g>
  );
}
