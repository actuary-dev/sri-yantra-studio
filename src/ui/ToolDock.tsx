/**
 * The tool bar at the foot of the drawing, with one small strip above it that
 * belongs to the tool in hand. Everything else stays out of sight until asked for.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Dash, Design, DrawnLine, FontId, Scene } from '../core/types';
import { drawnCopies, lightness } from '../core';
import { FONT_FILES, QUICK_INSERTS, type Shaper } from '../text';
import { studio, useStudio } from './store';
import { chooseTool, setBrush, setEditorUI, showToast, useEditorUI, type PaintTarget, type Reach, type ToolId } from './runtime';
import { paletteOf } from './palettes';
import { neighbour, readText, removeText, targetKey, writeText, type TextPatch } from './textOps';
import { deleteLine, joinPicked, joinReach, updateLines } from './LineTool';
import { extended, lineFacts, parallelCopies, pickedSegments, throughCentre, triangleOfLines, withAngle, withLength, withOffset } from './lineOps';
import { newId } from '../presets';
import { NumberField } from './components/NumberField';
import { editText, finishText } from './TextTool';
import { useT } from './i18n';
import { useMediaQuery } from './hooks';
import { Icon, type IconName } from './components/Icon';
import { Segmented } from './components/Segmented';
import { toHex6 } from './components/ColorWell';
import { safeTransliterate } from './components/SanskritInput';
import { FONT_CSS } from './YantraView';

/* ---------------------------------------------------------- small parts */

function IconButton({ icon, label, on, onClick, disabled, danger, size = 20 }: { icon: IconName; label: string; on?: boolean; onClick(): void; disabled?: boolean; danger?: boolean; size?: number }) {
  return (
    <button type="button" className={`dock-btn${on ? ' is-on' : ''}${danger ? ' is-danger' : ''}`} onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={on} title={label}>
      <Icon name={icon} size={size} />
    </button>
  );
}

/** A row of round colours: any colour first, then the palette, then the ones used lately. */
export function SwatchRow({ value, onPick, extra, leading }: { value: string | null; onPick(c: string): void; extra?: string[]; leading?: ReactNode }) {
  const t = useT();
  const palette = useStudio((s) => s.settings.palette);
  const recent = useStudio((s) => s.settings.recent);
  const colors = paletteOf(palette).colors;
  const more = [...new Set([...(extra ?? []), ...recent])].filter((c) => !colors.includes(c)).slice(0, 8);
  const cur = value ? toHex6(value) : null;
  const dot = (c: string) => (
    <button key={c} type="button" className={`sw${cur === c ? ' is-on' : ''}`} style={{ background: c }} onClick={() => onPick(c)} aria-label={t('paint.colourN', { c })} aria-pressed={cur === c} title={c}>
      {cur === c && <Icon name="check" size={16} strokeWidth={3} className={lightness(c) > 0.6 ? 'is-dark' : 'is-light'} />}
    </button>
  );
  return (
    <div className="swatch-row" role="group" aria-label={t('paint.colour')}>
      {leading}
      <label className="sw sw--any" title={t('paint.anyColour')}>
        <input type="color" value={cur ?? '#b3261e'} aria-label={t('paint.anyColour')} onChange={(e) => onPick(e.target.value)} />
        <span className="sw-any-dot" style={{ background: cur ?? 'var(--surface)' }} aria-hidden="true" />
      </label>
      {colors.map(dot)}
      {more.length > 0 && <span className="sw-gap" aria-hidden="true" />}
      {more.map(dot)}
    </div>
  );
}

export const DASHES: Dash[] = ['solid', 'dash', 'dot', 'dashdot', 'none'];

export function DashIcon({ dash }: { dash: Dash }) {
  const arr: Record<Dash, string | undefined> = { solid: undefined, dash: '7 4', dot: '0.1 5', dashdot: '8 4 0.1 4', none: undefined };
  return (
    <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden="true">
      {dash === 'none' ? (
        <path d="M4 10h26M11 16 23 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.6" fill="none" />
      ) : (
        <path d="M3 10h28" stroke="currentColor" strokeWidth="2.6" strokeLinecap={dash === 'dash' ? 'butt' : 'round'} strokeDasharray={arr[dash]} fill="none" />
      )}
    </svg>
  );
}

export function DashPicker({ value, onChange, hide = true }: { value: Dash; onChange(d: Dash): void; hide?: boolean }) {
  const t = useT();
  return (
    <Segmented
      label={t('line.pattern')}
      value={value}
      onChange={onChange}
      options={DASHES.filter((d) => hide || d !== 'none').map((d) => ({ value: d, label: <DashIcon dash={d} />, aria: t(`line.${d}`) }))}
    />
  );
}

const REACHES: Reach[] = ['one', 'mirror', 'alike'];

export function ReachIcon({ reach }: { reach: Reach }) {
  const on = { fill: 'currentColor', stroke: 'currentColor' }, off = { fill: 'none', stroke: 'currentColor' };
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5 15.2 8H8.8Z" {...(reach === 'alike' ? on : off)} />
      <path d="M12 21.5 8.8 16h6.4Z" {...(reach === 'alike' ? on : off)} />
      <path d="M2.5 12 8 8.8v6.4Z" {...(reach === 'one' ? off : on)} />
      <path d="M21.5 12 16 15.2V8.8Z" {...on} />
    </svg>
  );
}

/* --------------------------------------------------------- colour strip */

function PaintStrip({ wide, inUse }: { wide: boolean; inUse: string[] }) {
  const t = useT();
  const target = useEditorUI((s) => s.paintTarget);
  const brush = useEditorUI((s) => s.brush);
  const erasing = useEditorUI((s) => s.erasing);
  const picking = useEditorUI((s) => s.picking);
  const panel = useEditorUI((s) => s.panel);
  return (
    <div className="strip material" role="toolbar" aria-label={t('tool.paint')}>
      <div className="strip-row">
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
        <IconButton icon="dropper" label={t('paint.pick')} on={picking} onClick={() => setEditorUI({ picking: !picking, erasing: false })} />
        <IconButton icon="eraser" label={t('paint.erase')} on={erasing} onClick={() => setEditorUI({ erasing: !erasing, picking: false })} />
        <IconButton icon="sliders" label={t('paint.more')} on={panel === 'paint'} onClick={() => setEditorUI({ panel: panel === 'paint' ? (wide ? 'shape' : null) : 'paint' })} />
      </div>
      <div className="strip-row">
        <SwatchRow
          value={erasing ? null : brush.color}
          onPick={(color) => setBrush({ color })}
          extra={inUse}
          leading={
            <button
              type="button"
              className={`reach-btn${brush.reach !== 'one' ? ' is-on' : ''}`}
              onClick={() => setBrush({ reach: REACHES[(REACHES.indexOf(brush.reach) + 1) % 3] })}
              title={t('paint.reachHint')}
              aria-label={`${t('paint.reach')}: ${t(`reach.${brush.reach}`)}`}
            >
              <ReachIcon reach={brush.reach} />
              <span>{t(`reach.${brush.reach}`)}</span>
            </button>
          }
        />
      </div>
      {(picking || erasing) && <p className="strip-hint">{t(picking ? 'paint.pickHint' : 'paint.eraseHint')}</p>}
    </div>
  );
}

/* ----------------------------------------------------------- line strip */

const MM_MIN = 0.05, MM_MAX = 5;

/** Shown in place of the line strip while three lines are being picked for a triangle. */
function JoinStrip({ design, scene }: { design: Design; scene: Scene }) {
  const t = useT();
  const picks = useEditorUI((s) => s.lineJoin) ?? [];
  const got = pickedSegments(design.lines, picks);
  const tri = got.length === 3 ? triangleOfLines(got.map((g) => g.seg), joinReach(scene)) : null;
  const problem = tri && 'problem' in tri ? tri.problem : null;
  return (
    <div className="strip material" role="toolbar" aria-label={t('line.join')}>
      <div className="strip-row">
        <p className="strip-title" role="status">{problem ? t(`line.join.${problem}`) : tri ? t('line.joinReady') : t('line.joinHint', { n: got.length })}</p>
        <button type="button" className="text-btn small" onClick={() => setEditorUI({ lineJoin: null })}>{t('common.cancel')}</button>
      </div>
      <div className="strip-row">
        <button
          type="button" className={`reach-btn${tri && !problem ? ' is-on' : ''}`} disabled={!tri || !!problem}
          onClick={() => { if (joinPicked(scene)) showToast(t('line.joined'), 'success', 2600); }}
        >
          <span>△ {t('line.joinMake')}</span>
        </button>
      </div>
    </div>
  );
}

function LineStrip({ design, scene }: { design: Design; scene: Scene }) {
  const t = useT();
  const sel = useEditorUI((s) => s.lineSel);
  const start = useEditorUI((s) => s.lineStart);
  const look = useEditorUI((s) => s.lineLook);
  const [colors, setColors] = useState(false);
  const [exact, setExact] = useState(false);
  const [copies, setCopies] = useState({ n: 3, gapMm: 10, sides: 'both' as 'both' | 'left' | 'right' });
  const line = sel ? (design.lines ?? []).find((l) => l.id === sel) : undefined;
  const cur = line
    ? { lineMm: line.lineMm, color: line.color ?? null, dash: line.dash ?? ('solid' as Dash), repeat: line.repeat, mirror: !!line.mirror, guide: !!line.guide }
    : { ...look, lineMm: look.lineMm ?? design.triangles.lineMm };
  const u = scene.unitMm;
  /** Replace the picked line's ends (as one step that can be undone). */
  const reshape = (fn: (l: DrawnLine) => DrawnLine) => {
    if (!line) return;
    const n = fn(line);
    updateLines(scene, (d) => {
      const l = (d.lines ?? []).find((q) => q.id === line.id);
      if (l) Object.assign(l, { ax: n.ax, ay: n.ay, bx: n.bx, by: n.by });
    });
  };
  const addParallel = () => {
    if (!line) return;
    const made = parallelCopies(line, copies.n, copies.gapMm / u, copies.sides).map((c) => ({ ...c, id: newId('l') }));
    if (!made.length) return;
    updateLines(scene, (d) => { d.lines = [...(d.lines ?? []), ...made]; });
    showToast(t('line.parallelMade', { n: made.length }), 'success', 2200);
  };
  const facts = line ? lineFacts(line) : null;
  const set = (p: Partial<typeof cur>, key?: string) => {
    // what is chosen here is also how the next line will look
    setEditorUI({ lineLook: { ...look, ...p } });
    if (!line) return;
    const again = p.repeat !== undefined || p.mirror !== undefined || p.guide !== undefined;
    updateLines(
      again ? scene : null,
      (d) => {
        const l = (d.lines ?? []).find((q) => q.id === line.id);
        if (l) Object.assign(l, p);
      },
      key && !again ? `line:${line.id}:${key}` : undefined,
    );
  };
  const length = line ? Math.hypot(line.ax - line.bx, line.ay - line.by) * scene.unitMm : 0;
  const pos = (Math.log(Math.min(MM_MAX, Math.max(MM_MIN, cur.lineMm)) / MM_MIN) / Math.log(MM_MAX / MM_MIN)) * 100;
  return (
    <div className="strip material" role="toolbar" aria-label={t('tool.line')}>
      <div className="strip-row">
        <p className="strip-title">{line ? t('line.selected', { mm: length.toFixed(1) }) : start ? t('line.second') : t('line.hint')}</p>
        {line && <IconButton icon="trash" label={t('common.delete')} danger onClick={() => deleteLine(line.id)} />}
        {line && (
          <button type="button" className="text-btn small" onClick={() => setEditorUI({ lineSel: null })}>
            {t('line.next')}
          </button>
        )}
      </div>
      <div className="strip-row">
        <button type="button" className={`color-btn${colors ? ' is-on' : ''}`} style={{ ['--c' as string]: cur.color ?? design.style.ink }} aria-expanded={colors} aria-label={t('paint.colour')} title={t('paint.colour')} onClick={() => setColors(!colors)} />
        <div className="mini-slider">
          <input
            type="range" className="slider" min={0} max={100} step={1} aria-label={t('common.lineWeight')} aria-valuetext={`${cur.lineMm.toFixed(2)} mm`}
            value={pos} style={{ ['--pct' as string]: `${pos}%` }}
            onChange={(e) => set({ lineMm: Math.round(MM_MIN * Math.pow(MM_MAX / MM_MIN, Number(e.target.value) / 100) * 100) / 100 }, 'mm')}
          />
          <span className="mini-value">{cur.lineMm.toFixed(2)} mm</span>
        </div>
        <button
          type="button" className="dock-btn dock-btn--wide" aria-label={`${t('line.pattern')}: ${t(`line.${cur.dash}`)}`} title={t('line.pattern')}
          onClick={() => {
            const D = DASHES.slice(0, 4);
            set({ dash: D[(D.indexOf(cur.dash) + 1) % 4] });
          }}
        >
          <DashIcon dash={cur.dash} />
        </button>
      </div>
      {colors && (
        <div className="strip-row">
          <SwatchRow
            value={cur.color}
            onPick={(c) => {
              studio.getState().useColour(c);
              set({ color: c }, 'color');
            }}
            leading={
              <button type="button" className={`reach-btn${cur.color ? '' : ' is-on'}`} onClick={() => set({ color: null })}>
                <span>{t('text.sameAsInk')}</span>
              </button>
            }
          />
        </div>
      )}
      <div className="strip-row">
        <span className="strip-label">{t('line.repeat')}</span>
        <div className="mini-step" role="group" aria-label={t('line.repeat')}>
          <button type="button" className="dock-btn" disabled={cur.repeat <= 1} onClick={() => set({ repeat: Math.max(1, cur.repeat - 1) })} aria-label={`${t('line.repeat')} −`}>−</button>
          <output>{cur.repeat}×</output>
          <button type="button" className="dock-btn" disabled={cur.repeat >= 64} onClick={() => set({ repeat: Math.min(64, cur.repeat + 1) })} aria-label={`${t('line.repeat')} +`}>+</button>
        </div>
        <button type="button" className={`reach-btn${cur.mirror ? ' is-on' : ''}`} aria-pressed={cur.mirror} onClick={() => set({ mirror: !cur.mirror })}>
          <Icon name="mirror" size={18} />
          <span>{t('line.mirror')}</span>
        </button>
      </div>
      <div className="strip-row">
        <button type="button" className={`reach-btn${cur.guide ? ' is-on' : ''}`} aria-pressed={cur.guide} onClick={() => set({ guide: !cur.guide })} title={t('line.guideSub')}>
          <Icon name="grid" size={18} />
          <span>{t('line.guide')}</span>
        </button>
        {(design.lines ?? []).reduce((n, l) => n + drawnCopies(l).length, 0) >= 3 && (
          <button type="button" className="reach-btn" title={t('line.joinSub')} onClick={() => setEditorUI({ lineJoin: line ? [{ id: line.id, copy: 0 }] : [], lineSel: null, lineStart: null })}>
            <span>△ {t('line.join')}</span>
          </button>
        )}
        <span className="strip-space" />
        {line && (
          <button type="button" className={`reach-btn${exact ? ' is-on' : ''}`} aria-expanded={exact} onClick={() => setExact(!exact)}>
            <Icon name="ruler" size={18} />
            <span>{t('line.exact')}</span>
          </button>
        )}
      </div>
      {line && exact && facts && (
        <>
          <div className="strip-row strip-row--scroll">
            <label className="strip-field">
              <span>{t('line.length')}</span>
              <NumberField label={t('line.length')} value={facts.length * u} min={0.1} max={5000} digits={2} suffix="mm" onChange={(v) => reshape((l) => withLength(l, v / u))} />
            </label>
            <label className="strip-field">
              <span>{t('line.angle')}</span>
              <NumberField label={t('line.angle')} value={((facts.angle % 360) + 360) % 360} min={-360} max={360} digits={3} suffix="°" onChange={(v) => reshape((l) => withAngle(l, v))} />
            </label>
            <label className="strip-field">
              <span>{t('line.fromCentre')}</span>
              <NumberField
                label={t('line.fromCentre')}
                value={Math.abs(facts.offset) * u}
                min={0}
                max={5000}
                digits={2}
                suffix="mm"
                onChange={(v) => reshape((l) => withOffset(l, (facts.offset < 0 ? -1 : 1) * (v / u)))}
              />
            </label>
          </div>
          <div className="strip-row strip-row--scroll">
            <button type="button" className="reach-btn" onClick={() => reshape((l) => extended(l, scene.extent))}>{t('line.extend')}</button>
            <button type="button" className="reach-btn" onClick={() => reshape(throughCentre)}>{t('line.throughCentre')}</button>
            <button type="button" className="reach-btn" onClick={() => reshape((l) => withAngle(l, 0))}>―</button>
            <button type="button" className="reach-btn" onClick={() => reshape((l) => withAngle(l, 90))}>|</button>
          </div>
          <div className="strip-row strip-row--scroll">
            <span className="strip-label">{t('line.parallel')}</span>
            <div className="mini-step" role="group" aria-label={t('line.parallelCount')}>
              <button type="button" className="dock-btn" disabled={copies.n <= 1} onClick={() => setCopies({ ...copies, n: copies.n - 1 })} aria-label={`${t('line.parallelCount')} −`}>−</button>
              <output>{copies.n}×</output>
              <button type="button" className="dock-btn" disabled={copies.n >= 40} onClick={() => setCopies({ ...copies, n: copies.n + 1 })} aria-label={`${t('line.parallelCount')} +`}>+</button>
            </div>
            <label className="strip-field strip-field--short">
              <NumberField label={t('line.parallelGap')} value={copies.gapMm} min={0.1} max={2000} digits={2} suffix="mm" onChange={(v) => setCopies({ ...copies, gapMm: v })} />
            </label>
            <button
              type="button"
              className="reach-btn"
              onClick={() => setCopies({ ...copies, sides: copies.sides === 'both' ? 'left' : copies.sides === 'left' ? 'right' : 'both' })}
              title={t('line.parallelSides')}
            >
              {copies.sides === 'both' ? '⇅' : copies.sides === 'left' ? '↑' : '↓'}
            </button>
            <button type="button" className="reach-btn is-on" onClick={addParallel}>{t('common.add')}</button>
          </div>
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- text strip */

function TextStrip({ design, scene, shaper }: { design: Design; scene: Scene; shaper: Shaper | null }) {
  const t = useT();
  const target = useEditorUI((s) => s.textEdit);
  const translit = useStudio((s) => s.settings.translit);
  const coarse = useMediaQuery('(pointer: coarse)');
  const ref = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState('');
  const [tab, setTab] = useState<'none' | 'color' | 'font'>('none');
  const state = target ? readText(design, scene, target) : null;
  const key = target ? (target.kind === 'new' ? `new:${target.x}:${target.y}` : targetKey(target)) : null;
  const born = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!target) return;
    // the place a new word was just started in has become a label: keep typing
    if (born.current === key) return;
    setRaw(state?.text ?? '');
    setTab('none');
    // on a phone, a letter that is already there does not bring up the keyboard by itself: it would hide the drawing
    if (!coarse || target.kind === 'new' || !state?.text) {
      ref.current?.focus({ preventScroll: true });
      if (state?.text) ref.current?.select();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (translit && state && safeTransliterate(raw) !== state.text) setRaw(state.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.text, translit]);

  if (!target || !state) {
    return (
      <div className="strip material" role="status">
        <p className="strip-title">{t('write.hint')}</p>
      </div>
    );
  }
  const shown = translit ? raw : state.text;
  const change = (p: TextPatch, k?: string) => {
    const next = writeText(scene, target, p, k ? `text:${target.kind === 'custom' ? target.id : key}:${k}` : undefined);
    if (next !== target) {
      born.current = targetKey(next);
      setEditorUI({ textEdit: next });
    }
  };
  const type = (v: string) => {
    if (translit) setRaw(v);
    change({ text: translit ? safeTransliterate(v) : v }, 'text');
  };
  const insert = (s: string) => {
    const el = ref.current;
    const focused = !!el && document.activeElement === el;
    const a = focused ? el.selectionStart ?? shown.length : shown.length;
    const b = focused ? el.selectionEnd ?? shown.length : shown.length;
    type(shown.slice(0, a) + s + shown.slice(b));
    if (focused) requestAnimationFrame(() => el.setSelectionRange(a + s.length, a + s.length));
  };
  const go = (step: 1 | -1) => {
    const n = neighbour(design, scene, target, step, shaper);
    if (!n) return false;
    born.current = null;
    editText(n);
    return true;
  };
  const hasNext = !!neighbour(design, scene, target, 1, shaper);
  const written = target.kind !== 'new';
  const turnable = target.kind === 'custom' || target.kind === 'set';
  const fonts = Object.keys(FONT_FILES) as FontId[];
  const grow = (k: number) => change({ sizeMm: Math.max(0.5, Math.round(state.sizeMm * k * 10) / 10) }, 'size');
  return (
    <div className="strip strip--text material" role="dialog" aria-label={t('tool.text')}>
      <div className="strip-row">
        <IconButton icon="back" label={t('write.prev')} disabled={!hasNext} onClick={() => go(-1)} />
        <input
          ref={ref}
          className={`text-input deva write-input${translit ? ' is-latin' : ''}`}
          value={shown}
          placeholder={t('write.placeholder')}
          aria-label={t('place.text')}
          lang={translit ? 'en' : 'sa'}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint={hasNext ? 'next' : 'done'}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.shiftKey || !go(1)) finishText();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              finishText();
            }
          }}
        />
        {translit && state.text && (
          <span className="write-preview deva" lang="sa">
            {state.text}
          </span>
        )}
        <IconButton icon="chevronRight" label={t('write.next')} disabled={!hasNext} onClick={() => go(1)} />
        <button type="button" className="text-btn is-strong" onClick={finishText}>
          {t('common.done')}
        </button>
      </div>
      <div className="strip-row strip-row--scroll" role="group" aria-label={t('skt.quick')}>
        <button
          type="button" className={`chip chip--small${translit ? ' is-on' : ''}`} aria-pressed={translit} title={t('skt.toggle')} aria-label={t('skt.toggle')}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setRaw(state.text);
            studio.getState().setTranslit(!translit);
          }}
        >
          abc→अ
        </button>
        {QUICK_INSERTS.map((q) => (
          <button key={q.label} type="button" className="chip chip--small deva" lang="sa" onPointerDown={(e) => e.preventDefault()} onClick={() => insert(q.text)}>
            {q.label}
          </button>
        ))}
      </div>
      <div className="strip-row">
        <div className="mini-step" role="group" aria-label={t('text.size')}>
          <button type="button" className="dock-btn" onClick={() => grow(1 / 1.12)} aria-label={t('write.smaller')} title={t('write.smaller')}>
            <span className="aa aa--s">A</span>
          </button>
          <output>{state.sizeMm.toFixed(1)}</output>
          <button type="button" className="dock-btn" onClick={() => grow(1.12)} aria-label={t('write.bigger')} title={t('write.bigger')}>
            <span className="aa">A</span>
          </button>
        </div>
        {turnable && <IconButton icon="rotateR" label={t('write.turn')} onClick={() => change({ angleDeg: ((state.angleDeg + 15 + 180) % 360) - 180 })} />}
        <button type="button" className={`color-btn${tab === 'color' ? ' is-on' : ''}`} disabled={!written} style={{ ['--c' as string]: state.color }} aria-expanded={tab === 'color'} aria-label={t('paint.colour')} title={t('paint.colour')} onClick={() => setTab(tab === 'color' ? 'none' : 'color')} />
        <button type="button" className={`dock-btn${tab === 'font' ? ' is-on' : ''}`} disabled={!written} aria-expanded={tab === 'font'} aria-label={t('text.font')} title={t('text.font')} onClick={() => setTab(tab === 'font' ? 'none' : 'font')}>
          <span className="aa deva">अ</span>
        </button>
        <span className="strip-space" />
        {written && state.removable && (
          <IconButton
            icon="trash" label={t('common.delete')} danger
            onClick={() => {
              removeText(target);
              setEditorUI({ textEdit: null });
            }}
          />
        )}
      </div>
      {tab === 'color' && (
        <div className="strip-row">
          <SwatchRow
            value={state.ownColor ? state.color : null}
            onPick={(c) => {
              studio.getState().useColour(c);
              change({ color: c }, 'color');
            }}
            leading={
              <button type="button" className={`reach-btn${state.ownColor ? '' : ' is-on'}`} onClick={() => change({ color: null })}>
                <span>{t('write.sameAsAll')}</span>
              </button>
            }
          />
        </div>
      )}
      {tab === 'font' && (
        <div className="strip-row strip-row--scroll">
          {fonts.map((f) => (
            <button key={f} type="button" className={`chip chip--small${state.font === f ? ' is-on' : ''}`} style={{ fontFamily: FONT_CSS[f] }} lang="sa" title={FONT_FILES[f].label} onClick={() => change({ font: f === design.text.font && target.kind !== 'ring' ? null : f })}>
              श्री ॐ
            </button>
          ))}
          {(turnable || target.kind === 'grid') && (
            <button type="button" className={`chip chip--small${state.outlineMm ? ' is-on' : ''}`} aria-pressed={!!state.outlineMm} onClick={() => change({ outlineMm: state.outlineMm ? null : Math.max(0.15, Math.round(state.sizeMm * 3) / 100) })}>
              {t('write.outline')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- the dock */

type DockTool = ToolId | 'measure';

/**
 * Working with shapes is what the drawing does when nothing else is on, so it has no button of its own:
 * each of these is switched on for a while and off again (tap it again, tap Done, or press Esc).
 * Lines are drawn from the Shape panel, next to the other shapes.
 */
const TOOLS: { id: Exclude<DockTool, 'select' | 'line'>; icon: IconName; key: 'tool.paint' | 'tool.text' | 'tool.measure'; hot: string }[] = [
  { id: 'paint', icon: 'bucket', key: 'tool.paint', hot: 'B' },
  { id: 'text', icon: 'tabText', key: 'tool.text', hot: 'T' },
  { id: 'measure', icon: 'ruler', key: 'tool.measure', hot: 'K' },
];

export function pickTool(id: DockTool): void {
  finishText();
  if (id === 'measure') chooseTool('select', { measure: [], sel: [], panel: null });
  else chooseTool(id, { panel: null });
}

export interface ToolDockProps {
  design: Design;
  scene: Scene;
  shaper: Shaper | null;
  /** free space needed below (tab bar, keyboard) */
  bottom: number;
  wide: boolean;
  /** the on-screen keyboard is up: only the writing strip stays */
  compact: boolean;
  inUse: string[];
  /** `key` names the tool the height belongs to; null while only the writing strip shows */
  onHeight(px: number, key: string | null): void;
}

export function ToolDock({ design, scene, shaper, bottom, wide, compact, inUse, onHeight }: ToolDockProps) {
  const t = useT();
  const tool = useEditorUI((s) => s.tool);
  const measure = useEditorUI((s) => s.measure);
  const joining = useEditorUI((s) => s.lineJoin !== null);
  const ref = useRef<HTMLDivElement>(null);
  const active: DockTool = measure ? 'measure' : tool;
  const key = useRef<string | null>(null);
  // the strip for joining is shorter; the drawing stays where it is while lines are picked
  key.current = compact || (active === 'line' && joining) ? null : active;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => onHeight(el.getBoundingClientRect().height, key.current);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => {
      ro.disconnect();
      onHeight(0, null);
    };
  }, [onHeight]);
  return (
    <div className="dock" ref={ref} style={{ bottom: bottom + (compact ? 6 : 12) }}>
      {active === 'paint' && <PaintStrip wide={wide} inUse={inUse} />}
      {active === 'line' && (joining ? <JoinStrip design={design} scene={scene} /> : <LineStrip design={design} scene={scene} />)}
      {active === 'text' && <TextStrip design={design} scene={scene} shaper={shaper} />}
      {!compact && (
        <div className="tools material" role="toolbar" aria-label={t('tool.tools')}>
          {TOOLS.map((x) => (
            <button key={x.id} type="button" className={`tool${active === x.id ? ' is-on' : ''}`} aria-pressed={active === x.id} title={`${t(x.key)} (${x.hot})`} onClick={() => pickTool(active === x.id ? 'select' : x.id)}>
              <Icon name={x.icon} size={22} />
              <span>{t(x.key)}</span>
            </button>
          ))}
          {active !== 'select' && (
            <button type="button" className="tool tool--done" title={t('tool.backHint')} aria-label={t('tool.backHint')} onClick={() => pickTool('select')}>
              <Icon name="check" size={22} strokeWidth={2.6} />
              <span>{t('common.done')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
