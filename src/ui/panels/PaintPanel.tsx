/** COLOUR: everything about the look of single areas, lines and letters. */
import type { AreaKind, Dash } from '../../core/types';
import { cleanPaint } from '../../core';
import { useStudio, studio } from '../store';
import { setBrush, setEditorUI, useEditorUI, type PaintTarget, type Reach } from '../runtime';
import { PALETTES } from '../palettes';
import { clearColours, colourEverything, coloursInUse } from '../paintOps';
import { useT } from '../i18n';
import type { PanelProps } from '../Editor';
import { Group, Row, Block, ButtonRow } from '../components/List';
import { Segmented } from '../components/Segmented';
import { SliderRow } from '../components/SliderRow';
import { Switch } from '../components/Switch';
import { ColorWell } from '../components/ColorWell';
import { Icon } from '../components/Icon';
import { DashPicker, ReachIcon, SwatchRow } from '../ToolDock';

const KINDS: AreaKind[] = ['solid', 'fade', 'glow', 'lines', 'mesh', 'dots'];
const SECOND = '#f2c230';

/** every further tap on “colour everything” starts with the next colour */
let colourTurn = 0;

function KindSample({ kind, color, color2 }: { kind: AreaKind; color: string; color2: string }) {
  const id = `k-${kind}`;
  return (
    <svg width="44" height="38" viewBox="0 0 44 38" aria-hidden="true">
      <defs>
        {kind === 'fade' && (
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} />
            <stop offset="1" stopColor={color2} />
          </linearGradient>
        )}
        {kind === 'glow' && (
          <radialGradient id={id} cx="0.5" cy="0.64" r="0.55">
            <stop offset="0" stopColor={color2} />
            <stop offset="1" stopColor={color} />
          </radialGradient>
        )}
        <clipPath id={`${id}-c`}>
          <path d="M22 3 41 35H3Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id}-c)`}>
        {kind === 'solid' && <rect width="44" height="38" fill={color} />}
        {(kind === 'fade' || kind === 'glow') && <rect width="44" height="38" fill={`url(#${id})`} />}
        {(kind === 'lines' || kind === 'mesh') && <path d={Array.from({ length: 16 }, (_, i) => `M${i * 6 - 40} 38 L${i * 6} -2`).join('')} stroke={color} strokeWidth="1.6" />}
        {kind === 'mesh' && <path d={Array.from({ length: 16 }, (_, i) => `M${i * 6} 38 L${i * 6 - 40} -2`).join('')} stroke={color} strokeWidth="1.6" />}
        {kind === 'dots' && Array.from({ length: 56 }, (_, i) => <circle key={i} cx={(i % 8) * 6 + (Math.floor(i / 8) % 2) * 3} cy={Math.floor(i / 8) * 5.4 + 3} r="1.5" fill={color} />)}
      </g>
      <path d="M22 3 41 35H3Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" opacity="0.55" />
    </svg>
  );
}

function ReachPicker() {
  const t = useT();
  const reach = useEditorUI((s) => s.brush.reach);
  return (
    <Segmented
      label={t('paint.reach')}
      value={reach}
      onChange={(v: Reach) => setBrush({ reach: v })}
      options={(['one', 'mirror', 'alike'] as Reach[]).map((r) => ({
        value: r,
        label: (
          <span className="seg-icon">
            <ReachIcon reach={r} />
            {t(`reach.${r}`)}
          </span>
        ),
        aria: t(`reach.${r}`),
      }))}
    />
  );
}

export function PaintPanel({ design, scene }: PanelProps) {
  const t = useT();
  const target = useEditorUI((s) => s.paintTarget);
  const brush = useEditorUI((s) => s.brush);
  const palette = useStudio((s) => s.settings.palette);
  const spec = cleanPaint(design.paint);
  const area = brush.area, kind = area.kind ?? 'solid';
  const setArea = (p: Partial<typeof area>) => setBrush({ area: { ...area, ...p } });
  const pattern = kind === 'lines' || kind === 'mesh' || kind === 'dots';
  const blend = kind === 'fade' || kind === 'glow';
  const base = design.triangles.lineMm;
  const any = target === 'areas' ? spec.areas.length > 0 : target === 'lines' ? spec.lines.length > 0 : true;

  return (
    <>
      <div className="paint-head">
        <Segmented
          label={t('paint.what')}
          value={target}
          onChange={(v: PaintTarget) => setEditorUI({ paintTarget: v, picking: false })}
          options={[
            { value: 'areas', label: t('paint.areas') },
            { value: 'lines', label: t('paint.lines') },
            { value: 'letters', label: t('paint.letters') },
          ]}
        />
        <p className="group-footer">{t(`paint.${target}Hint`)}</p>
      </div>

      <Group title={t('paint.colour')}>
        <Block>
          <SwatchRow value={brush.color} onPick={(color) => setBrush({ color })} extra={coloursInUse(design)} />
        </Block>
        <Block>
          <div className="palettes" role="radiogroup" aria-label={t('paint.palette')}>
            {PALETTES.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={palette === p.id} className={`palette${palette === p.id ? ' is-on' : ''}`} onClick={() => studio.getState().setPalette(p.id)}>
                <span className="palette-strip">
                  {p.colors.map((c) => (
                    <i key={c} style={{ background: c }} />
                  ))}
                </span>
                <span>{t(p.name)}</span>
              </button>
            ))}
          </div>
        </Block>
      </Group>

      {target === 'areas' && (
        <>
          <Group title={t('paint.look')} footer={pattern ? t('paint.patternHint') : undefined}>
            <Block>
              <div className="kinds" role="radiogroup" aria-label={t('paint.look')}>
                {KINDS.map((k) => (
                  <button
                    key={k} type="button" role="radio" aria-checked={kind === k} className={`kind${kind === k ? ' is-on' : ''}`}
                    onClick={() => setArea({ kind: k, ...(k === 'fade' || k === 'glow' ? { color2: area.color2 ?? SECOND } : { color2: null }) })}
                  >
                    <KindSample kind={k} color={brush.color} color2={area.color2 ?? SECOND} />
                    <span>{t(`kind.${k}`)}</span>
                  </button>
                ))}
              </div>
            </Block>
            {(blend || pattern) && (
              <Row label={t(blend ? 'paint.second' : 'paint.ground')}>
                <div className="inline-controls">
                  {(blend || area.color2) && <ColorWell value={area.color2 ?? design.style.paper} label={t(blend ? 'paint.second' : 'paint.ground')} onChange={(v) => setArea({ color2: v })} />}
                  {pattern && <Switch label={t('paint.ground')} checked={!!area.color2} onChange={(on) => setArea({ color2: on ? SECOND : null })} />}
                </div>
              </Row>
            )}
            {(kind === 'fade' || kind === 'lines' || kind === 'mesh') && (
              <Block>
                <SliderRow label={t('paint.direction')} value={area.angleDeg ?? (kind === 'fade' ? 90 : 45)} min={0} max={180} step={5} numeric={{ digits: 0, suffix: '°' }} onChange={(v) => setArea({ angleDeg: v })} />
              </Block>
            )}
            {pattern && (
              <>
                <Block>
                  <SliderRow label={t('paint.gap')} value={area.gapMm ?? 1.5} min={0.4} max={10} step={0.1} log display={`${(area.gapMm ?? 1.5).toFixed(1)} mm`} onChange={(v) => setArea({ gapMm: v })} />
                </Block>
                <Block>
                  <SliderRow label={t(kind === 'dots' ? 'paint.dotSize' : 'common.lineWeight')} value={area.lineMm ?? 0.25} min={0.05} max={3} step={0.01} log display={`${(area.lineMm ?? 0.25).toFixed(2)} mm`} onChange={(v) => setArea({ lineMm: v })} />
                </Block>
              </>
            )}
            <Block>
              <SliderRow label={t('paint.strength')} value={Math.round((area.tint ?? 1) * 100)} min={10} max={100} step={5} display={`${Math.round((area.tint ?? 1) * 100)} %`} onChange={(v) => setArea({ tint: v >= 100 ? undefined : v / 100 })} />
            </Block>
          </Group>

          <Group title={t('paint.border')}>
            <Row label={t('paint.outline')} sub={t('paint.outlineSub')}>
              <Switch label={t('paint.outline')} checked={!!brush.outline} onChange={(on) => setBrush({ outline: on ? { color: design.style.ink, mm: Math.round(base * 200) / 100 } : null })} />
            </Row>
            {brush.outline && (
              <>
                <Row label={t('paint.outlineColour')}>
                  <ColorWell value={brush.outline.color ?? design.style.ink} label={t('paint.outlineColour')} onChange={(v) => setBrush({ outline: { ...brush.outline, color: v } })} />
                </Row>
                <Block>
                  <SliderRow label={t('common.lineWeight')} value={brush.outline.mm ?? base} min={0.05} max={5} step={0.01} log display={`${(brush.outline.mm ?? base).toFixed(2)} mm`} onChange={(v) => setBrush({ outline: { ...brush.outline, mm: v } })} />
                </Block>
                <Block>
                  <DashPicker value={brush.outline.dash ?? 'solid'} onChange={(d: Dash) => setBrush({ outline: { ...brush.outline, dash: d } })} />
                </Block>
              </>
            )}
            <Row label={t('paint.rim')} sub={t('paint.rimSub')}>
              <Switch label={t('paint.rim')} checked={!!area.rim} onChange={(on) => setArea({ rim: on ? { color: design.style.ink, mm: Math.max(0.15, base * 0.6), gapMm: Math.max(0.6, base * 2) } : undefined })} />
            </Row>
            {area.rim && (
              <>
                <Row label={t('paint.outlineColour')}>
                  <ColorWell value={area.rim.color} label={t('paint.rim')} onChange={(v) => setArea({ rim: { ...area.rim!, color: v } })} />
                </Row>
                <Block>
                  <SliderRow label={t('common.lineWeight')} value={area.rim.mm} min={0.05} max={4} step={0.01} log display={`${area.rim.mm.toFixed(2)} mm`} onChange={(v) => setArea({ rim: { ...area.rim!, mm: v } })} />
                </Block>
                <Block>
                  <SliderRow label={t('paint.rimGap')} value={area.rim.gapMm} min={0.1} max={8} step={0.1} log display={`${area.rim.gapMm.toFixed(1)} mm`} onChange={(v) => setArea({ rim: { ...area.rim!, gapMm: v } })} />
                </Block>
              </>
            )}
          </Group>
        </>
      )}

      {target === 'lines' && (
        <Group title={t('paint.look')}>
          <Block>
            <div className="block-label">{t('paint.scope')}</div>
            <Segmented
              label={t('paint.scope')}
              value={brush.lineScope}
              onChange={(v) => setBrush({ lineScope: v })}
              options={[
                { value: 'piece', label: t('scope.piece') },
                { value: 'line', label: t('scope.line') },
                { value: 'shape', label: t('scope.shape') },
              ]}
            />
          </Block>
          <Row label={t('paint.ownWeight')} sub={t('paint.ownWeightSub')}>
            <Switch label={t('paint.ownWeight')} checked={brush.line.mm !== undefined} onChange={(on) => setBrush({ line: { ...brush.line, mm: on ? Math.round(base * 200) / 100 : undefined } })} />
          </Row>
          {brush.line.mm !== undefined && (
            <Block>
              <SliderRow label={t('common.lineWeight')} value={brush.line.mm} min={0.05} max={5} step={0.01} log display={`${brush.line.mm.toFixed(2)} mm`} onChange={(v) => setBrush({ line: { ...brush.line, mm: v } })} />
            </Block>
          )}
          <Block>
            <div className="block-label">{t('line.pattern')}</div>
            <DashPicker value={brush.line.dash} onChange={(d) => setBrush({ line: { ...brush.line, dash: d } })} />
          </Block>
        </Group>
      )}

      <Group title={t('paint.reach')} footer={t('paint.reachHint')}>
        <Block>
          <ReachPicker />
        </Block>
      </Group>

      <Group title={t('paint.all')} footer={target === 'areas' ? t('paint.allHint') : undefined}>
        {target === 'areas' && <ButtonRow accent icon={<Icon name="sparkle" />} label={t('paint.colourAll')} onClick={() => colourEverything(scene, palette, colourTurn++)} />}
        {any && <ButtonRow destructive icon={<Icon name="eraser" />} label={t(`paint.clear.${target}`)} onClick={() => clearColours(target)} />}
      </Group>
    </>
  );
}
