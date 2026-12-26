/** The editor screen: top bar, live canvas, panels (bottom sheets or inspector). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { angleAt, lineDirection } from '../core';
import type { Design, Scene } from '../core/types';
import { Canvas, type Insets } from './Canvas';
import { studio, useStudio } from './store';
import { chooseTool, editorUI, setBrush, setEditorUI, showToast, useEditorUI, useShaper, type PanelId } from './runtime';
import { placeAnchors, safeBuildScene } from './sceneUtil';
import { useT } from './i18n';
import { useElementHeight, useKeyboardInset, useMediaQuery, usePacedValue } from './hooks';
import { Icon, type IconName } from './components/Icon';
import { Sheet } from './components/Sheet';
import { Segmented } from './components/Segmented';
import { PromptDialog } from './components/PromptDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CentrePanel } from './panels/CentrePanel';
import { RingsPanel } from './panels/RingsPanel';
import { TextPanel } from './panels/TextPanel';
import { StylePanel } from './panels/StylePanel';
import { PaintPanel } from './panels/PaintPanel';
import { usePaintTool } from './PaintTool';
import { useLineTool, deleteLine } from './LineTool';
import { finishText, useTextTool } from './TextTool';
import { pickTool, ToolDock } from './ToolDock';
import { coloursInUse } from './paintOps';
import { paletteOf } from './palettes';
import { readText, targetKey } from './textOps';
import { ExportSheet, loadExportModule } from './ExportSheet';
import { HelpSheet } from './HelpSheet';
import { ArrangeSheet, SelectionBar, useShapeTools } from './ShapeTools';
import { spotCells, useInsetCheck, withInsetTrial } from './insetOps';
import { InsetSpot, SPOT_ROOM } from './InsetSpot';
import { FitSheet, pickAt } from './FitSheet';
import { ALL_TOL_MM, applyExact, exactJob, exactSummary, jobCount, useExactAll } from './exactOps';
import {
  copySelection, deleteSelection, duplicateSelection, flipSelection, mirrorSelection, nudgeSelection, pasteClipboard, rotateSelection, selectAllShapes,
} from './shapeOps';

export interface PanelProps {
  design: Design;
  scene: Scene;
}

const TABS: { id: PanelId; icon: IconName; key: 'tab.shape' | 'tab.rings' | 'tab.text' | 'tab.style' }[] = [
  { id: 'shape', icon: 'tabShape', key: 'tab.shape' },
  { id: 'rings', icon: 'tabRings', key: 'tab.rings' },
  { id: 'text', icon: 'tabText', key: 'tab.text' },
  { id: 'style', icon: 'tabStyle', key: 'tab.style' },
];

function PanelContent({ id, design, scene }: PanelProps & { id: PanelId }) {
  const t = useT();
  return (
    <ErrorBoundary
      resetKey={id}
      fallback={(_e, reset) => (
        <div className="panel-error">
          <p>{t('error.panel')}</p>
          <button type="button" className="btn btn--tinted" onClick={reset}>
            {t('common.retry')}
          </button>
        </div>
      )}
    >
      <div className="panel">
        {id === 'shape' && <CentrePanel design={design} scene={scene} />}
        {id === 'rings' && <RingsPanel design={design} scene={scene} />}
        {id === 'text' && <TextPanel design={design} scene={scene} />}
        {id === 'style' && <StylePanel design={design} scene={scene} />}
        {id === 'paint' && <PaintPanel design={design} scene={scene} />}
      </div>
    </ErrorBoundary>
  );
}

export function Editor() {
  const t = useT();
  const design = useStudio((s) => s.design) as Design;
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const shaper = useShaper();
  const wide = useMediaQuery('(min-width: 900px)');
  const panel = useEditorUI((s) => s.panel);
  const tool = useEditorUI((s) => s.tool);
  const textEdit = useEditorUI((s) => s.textEdit);
  const drawId = useEditorUI((s) => s.drawFigureId);
  const measure = useEditorUI((s) => s.measure);
  const exportOpen = useEditorUI((s) => s.exportOpen);
  const arrangeOpen = useEditorUI((s) => s.arrangeOpen);
  const fitOpen = useEditorUI((s) => s.fitOpen);
  const fitPick = useEditorUI((s) => s.fitPick);
  const selCount = useEditorUI((s) => s.sel.length);
  const snapOn = useStudio((s) => s.settings.snap);
  const helpOpen = useEditorUI((s) => s.helpOpen);
  const [renaming, setRenaming] = useState(false);
  const lastGrid = useRef(10);
  const [topEl, setTopEl] = useState<HTMLElement | null>(null);
  const [tabEl, setTabEl] = useState<HTMLElement | null>(null);
  const topH = useElementHeight(topEl);
  const tabH = useElementHeight(tabEl);
  const [sheetH, setSheetH] = useState(0);
  const [dockH, setDockH] = useState(0);
  // the drawing is fitted above the strip as it first shows, so that it stays still when more rows open
  const [fitDock, setFitDock] = useState({ key: '', h: 0 });
  const onDockHeight = useCallback((h: number, key: string | null) => {
    setDockH(h);
    if (key !== null) setFitDock((f) => (f.key === key ? (h < f.h ? { key, h } : f) : { key, h }));
  }, []);

  // a spacing being tried for the inner outlines is drawn but not yet part of the design
  const insetTrial = useEditorUI((s) => s.insetTrial);
  const insetSpot = useEditorUI((s) => s.insetSpot);
  const shown = useMemo(() => (insetTrial ? withInsetTrial(design, insetTrial) : design), [design, insetTrial]);
  // the design that feeds the (expensive) scene may skip some steps of a fast slider drag
  const deferred = usePacedValue(shown);
  const built = useMemo(() => safeBuildScene(deferred, shaper), [deferred, shaper]);
  const lastGood = useRef<Scene | null>(null);
  if (built.scene && built.scene.report.ok) lastGood.current = built.scene;
  const scene = built.scene && built.scene.report.ok ? built.scene : lastGood.current ?? built.scene;
  const invalid = !!built.scene && !built.scene.report.ok;

  // the colour panel belongs to the colour tool
  const wanted: PanelId | null = panel === 'paint' && tool !== 'paint' ? null : panel;
  const activePanel: PanelId | null = wide ? wanted ?? 'shape' : wanted;
  const sheetOpen = !wide && wanted !== null && !textEdit && !drawId && !measure && !arrangeOpen && !fitOpen;
  const keyboard = useKeyboardInset(!!textEdit);

  // warm up the export module in the background
  useEffect(() => {
    const id = setTimeout(() => loadExportModule().catch(() => undefined), 2500);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => () => chooseTool('select', { panel: null, exportOpen: false, helpOpen: false, sel: [], multi: false, arrangeOpen: false, preview: null, insetTrial: null, insetSpot: false }), []);

  // picking a shape anywhere (adding one, tapping it in the list, pasting, Ctrl+A) always goes back to
  // working with shapes, so that colouring, a line, writing or measuring never takes over the next tap
  useEffect(
    () =>
      editorUI.subscribe((s, prev) => {
        if (!s.sel.length || s.sel === prev.sel) return;
        if (s.tool === 'select' && !s.measure && !s.drawFigureId) return;
        finishText();
        chooseTool('select');
      }),
    [],
  );

  // keyboard shortcuts: undo / redo, and working with the picked shapes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const ui = editorUI.getState();
      const has = ui.sel.length > 0;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (mod) {
        if (k === 'z' && !e.shiftKey) { done(); studio.getState().undo(); }
        else if ((k === 'z' && e.shiftKey) || k === 'y') { done(); studio.getState().redo(); }
        else if (k === 'd' && has) { done(); duplicateSelection(); }
        else if (k === 'c' && has) { done(); const n = copySelection(); if (n) showToast(t('sel.copiedN', { n }), 'info', 1800); }
        else if (k === 'x' && has) { done(); copySelection(); deleteSelection(); }
        else if (k === 'v') { if (pasteClipboard()) done(); }
        else if (k === 'a') { done(); selectAllShapes(); }
        return;
      }
      if (ui.exportOpen || ui.helpOpen) return;
      if (k === 'escape' && ui.fitPick) { done(); setEditorUI({ fitPick: null }); return; }
      if (k === 'escape' && (ui.textEdit || ui.lineStart || ui.lineSel || ui.lineJoin || ui.picking || ui.erasing)) {
        done();
        finishText();
        setEditorUI({ lineStart: null, lineSel: null, lineJoin: null, picking: false, erasing: false });
        return;
      }
      if (k === 'escape' && (ui.tool !== 'select' || ui.measure)) { done(); pickTool('select'); return; }
      if (!e.altKey && !e.shiftKey) {
        const hot = ({ v: 'select', b: 'paint', l: 'line', t: 'text', k: 'measure' } as const)[k as 'v'];
        if (hot) { done(); pickTool(hot); return; }
        if (ui.tool === 'paint' && /^[1-9]$/.test(k)) {
          const c = paletteOf(studio.getState().settings.palette).colors[Number(k) - 1];
          if (c) { done(); setBrush({ color: c }); }
          return;
        }
      }
      if (ui.tool === 'line' && ui.lineSel && (k === 'delete' || k === 'backspace')) { done(); deleteLine(ui.lineSel); return; }
      if (k === 'escape' && (ui.insetTrial || ui.insetSpot)) { done(); setEditorUI({ insetTrial: null, insetSpot: false }); return; }
      if (k === 'escape' && has) { done(); setEditorUI({ sel: [], multi: false, arrangeOpen: false, preview: null }); return; }
      if (!has) return;
      if (k === 'delete' || k === 'backspace') { done(); deleteSelection(); }
      else if (k.startsWith('arrow')) {
        const u = 1 / (lastGood.current?.unitMm ?? 1);
        const step = (e.shiftKey ? 5 : e.altKey ? 0.1 : 0.5) * u;
        done();
        nudgeSelection(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
      } else if (k === 'r' || k === ']') { done(); rotateSelection(e.shiftKey ? -15 : 15); }
      else if (k === '[') { done(); rotateSelection(-15); }
      else if (k === 'f') { done(); flipSelection(); }
      else if (k === 'm') { done(); mirrorSelection(e.shiftKey ? 'tb' : 'lr'); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [t]);

  const insets: Insets = useMemo(
    () => ({ top: topH, right: 0, left: 0, bottom: (wide ? 0 : tabH + (sheetOpen ? sheetH : 0)) + (dockH ? fitDock.h + 20 : 0) }),
    [topH, tabH, sheetH, sheetOpen, wide, dockH, fitDock.h],
  );
  const cover = (keyboard || (wide ? 0 : tabH + (sheetOpen ? sheetH : 0))) + (dockH ? dockH + 20 : 0);
  const dockBottom = keyboard || (wide ? 0 : tabH);
  const inUse = useMemo(() => coloursInUse(design), [design]);

  const anchors = useMemo(() => (scene ? placeAnchors(scene.anchors) : []), [scene]);
  const insetCheck = useInsetCheck(shown, insetSpot ? scene : null);
  const spot = useMemo(() => (insetCheck ? spotCells(insetCheck) : []), [insetCheck]);
  // what is being tried is never exported: the export sheet works on the design itself
  useEffect(() => {
    if (exportOpen) setEditorUI({ insetTrial: null, insetSpot: false });
  }, [exportOpen]);
  const toolsActive = tool === 'select' && !drawId && !measure;
  const tools = useShapeTools({ design, scene, active: toolsActive });
  const paint = usePaintTool({ design, scene, active: tool === 'paint' });
  const line = useLineTool({ design, scene, active: tool === 'line' });
  const text = useTextTool({ design, scene, active: tool === 'text', shaper });
  const held = tool === 'line' ? line : tool === 'text' ? text : null;

  // near misses anywhere in the drawing, made exact with one tap
  const builtOk = !!built.scene && built.scene.report.ok;
  const exactAll = useExactAll(builtOk ? deferred : null, builtOk ? built.scene : null, toolsActive);
  const exactN = jobCount(exactAll);
  const makeAllExact = useCallback(() => {
    if (!built.scene || !built.scene.report.ok) return;
    const r = applyExact(exactJob(deferred, built.scene, null, ALL_TOL_MM));
    showToast(exactSummary(r, t), r.left.length ? 'info' : 'success', 4200);
  }, [built.scene, deferred, t]);

  const unitMm = scene?.unitMm ?? 1;
  const onTap = useCallback(
    (x: number, y: number, s: number) => {
      const ui = editorUI.getState();
      if (ui.fitPick) {
        // the fit sheet asked for a place: a crossing or corner, or (for the apex and the base) a line
        const d = studio.getState().design;
        const sc = lastGood.current;
        const pick = d && sc ? pickAt(d, sc, x, y, s, ui.fitPick === 'through') : null;
        if (!pick) { showToast(t(ui.fitPick === 'through' ? 'fit.nothingPoint' : 'fit.nothingThere'), 'info', 2200); return; }
        setEditorUI({ fitPicked: { target: ui.fitPick, pick }, fitPick: null });
        return;
      }
      if (ui.measure) {
        // measuring: each tap takes the nearest exact corner or crossing when there is one close by
        let near: { x: number; y: number; d: number } | null = null;
        for (const a of anchors) {
          const d = Math.hypot(a.x - x, a.y - y);
          if (!near || d < near.d) near = { x: a.x, y: a.y, d };
        }
        const pt = near && near.d <= 20 / s ? { x: near.x, y: near.y } : { x, y };
        setEditorUI({ measure: ui.measure.length >= 3 ? [pt] : [...ui.measure, pt] });
        return;
      }
      if (ui.drawFigureId) {
        // drawing a free shape: each tap adds a point, joining to a nearby corner or crossing when there is one
        let near: { x: number; y: number; d: number } | null = null;
        for (const a of anchors) {
          const d = Math.hypot(a.x - x, a.y - y);
          if (!near || d < near.d) near = { x: a.x, y: a.y, d };
        }
        let pt = near && near.d <= 20 / s ? { x: near.x, y: near.y } : { x, y };
        const fid = ui.drawFigureId;
        const snapDeg = ui.drawSnapDeg;
        studio.getState().update((d) => {
          const f = (d.centre ?? []).find((q) => q.id === fid);
          if (!f || f.type !== 'free') return;
          const last = f.points[f.points.length - 1];
          if (last && snapDeg > 0 && !(near && near.d <= 20 / s)) {
            // keep the new line on an exact multiple of the chosen angle, at the length that was tapped
            const len = Math.hypot(pt.x - last.x, pt.y - last.y);
            const step = (snapDeg * Math.PI) / 180;
            const a = Math.round(Math.atan2(pt.y - last.y, pt.x - last.x) / step) * step;
            pt = { x: last.x + len * Math.cos(a), y: last.y + len * Math.sin(a) };
          }
          f.points.push(pt);
        });
        return;
      }
      if (ui.tool === 'paint') paint.onTap(x, y, s);
      else if (ui.tool === 'line') line.onTap(x, y, s);
      else if (ui.tool === 'text') text.onTap(x, y, s);
      else tools.tapSelect(x, y, s);
    },
    [anchors, tools, paint, line, text, t],
  );

  const dragging = useRef<typeof held | typeof tools | null>(null);
  const dragTest = useCallback(
    (x: number, y: number, s: number) => {
      const t0 = drawId || measure || editorUI.getState().fitPick ? null : held ?? (tool === 'select' ? tools : null);
      dragging.current = t0?.dragTest(x, y, s) ? t0 : null;
      return !!dragging.current;
    },
    [held, tool, tools, drawId, measure],
  );
  const onDrag = useCallback((x: number, y: number, s: number) => (tool === 'line' ? line : tool === 'text' ? text : tools).onDrag(x, y, s), [tool, line, text, tools]);
  const onDragEnd = useCallback(
    (cancelled: boolean) => {
      dragging.current = null;
      if (tool === 'line') line.onDragEnd(cancelled);
      else if (tool === 'text') text.onDragEnd();
      else tools.onDragEnd();
    },
    [tool, line, text, tools],
  );
  const onHover = tool === 'paint' ? paint.onHover : tool === 'line' ? line.onHover : tool === 'text' ? text.onHover : undefined;

  const drawFig = drawId ? (design.centre ?? []).find((f) => f.id === drawId) : undefined;
  const drawPoints = useMemo(() => (drawFig && drawFig.type === 'free' ? drawFig.points : []), [drawFig]);
  const overlay = useCallback(
    (s: number) => (
      <g className="overlay">
        {tool === 'select' && tools.overlay(s)}
        {paint.overlay(s)}
        {line.overlay(s)}
        {text.overlay(s)}
        {insetSpot && scene && insetCheck && <InsetSpot scene={scene} check={insetCheck} cells={spot} s={s} />}
        {(drawId || measure) &&
          anchors.map((a) => (
            <circle key={a.id} cx={a.x} cy={a.y} r={3.5 / s} fill="var(--accent)" stroke="#fff" strokeWidth={1.5 / s} opacity={0.55} />
          ))}
        {measure && measure.length > 1 && (
          <polyline points={measure.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke="#e67e22" strokeWidth={2.5 / s} strokeLinejoin="round" />
        )}
        {measure?.map((q, i) => (
          <circle key={`mp${i}`} cx={q.x} cy={q.y} r={6 / s} fill="#fff" stroke="#e67e22" strokeWidth={2.5 / s} />
        ))}
        {drawPoints.map((q, i) => (
          <circle key={`dp${i}`} cx={q.x} cy={q.y} r={6 / s} fill="#fff" stroke="var(--accent)" strokeWidth={2.5 / s} />
        ))}
      </g>
    ),
    [tool, drawId, measure, drawPoints, anchors, tools, paint, line, text, insetSpot, scene, insetCheck, spot],
  );

  const hud = tools.hudText ?? line.hudText ?? text.hudText;
  const spotAt = insetSpot && scene?.cells ? scene.cells.find((c) => spot.some((x) => x.ring === c.ring && x.index === c.index)) : undefined;
  const spotKey = spotAt ? `inset:${spotAt.ring}:${spotAt.index}` : null;
  const reveal = useMemo(() => {
    if (!textEdit && spotAt) return { x: spotAt.incenter.x, y: spotAt.incenter.y, key: spotKey!, ...SPOT_ROOM };
    if (!textEdit || !scene) return null;
    const st = readText(design, scene, textEdit);
    return st && textEdit.kind !== 'ring' ? { x: st.x, y: st.y, key: textEdit.kind === 'new' ? `${textEdit.x},${textEdit.y}` : targetKey(textEdit) } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textEdit, spotKey]);

  const toggleText = () => {
    const on = !design.text.visible;
    studio.getState().update((d) => {
      d.text.visible = on;
    });
    showToast(on ? t('editor.textShown') : t('editor.textHidden'), 'info', 1800);
  };

  const onTab = (id: PanelId) => {
    finishText();
    if (panel === id) setEditorUI({ panel: null });
    else chooseTool('select', { panel: id });
  };

  // what the measuring tool reads: a position, a length with its slope, or an angle between two lengths
  const mmN = (v: number, digits = 2) => (v * unitMm).toFixed(digits);
  const measureText = !measure
    ? ''
    : measure.length === 0
      ? t('measure.banner')
      : measure.length === 1
        ? t('measure.point', { x: mmN(measure[0].x), y: mmN(-measure[0].y), r: mmN(Math.hypot(measure[0].x, measure[0].y)) })
        : measure.length === 2
          ? t('measure.length', { len: mmN(Math.hypot(measure[1].x - measure[0].x, measure[1].y - measure[0].y), 3), dir: lineDirection(measure[0], measure[1]).toFixed(3) })
          : t('measure.angle', {
              deg: angleAt(measure[1], measure[0], measure[2]).toFixed(3),
              a: mmN(Math.hypot(measure[1].x - measure[0].x, measure[1].y - measure[0].y)),
              b: mmN(Math.hypot(measure[2].x - measure[1].x, measure[2].y - measure[1].y)),
            });

  const panelName = activePanel === 'paint' ? t('tool.paint') : activePanel ? t(TABS.find((x) => x.id === activePanel)!.key) : '';

  return (
    <div className={`editor${wide ? ' editor--wide' : ''}`}>
      <header className="topbar material" ref={setTopEl}>
        <button type="button" className="icon-btn topbar-back" onClick={() => studio.getState().close()} aria-label={t('editor.back')}>
          <Icon name="back" />
          {wide && <span className="topbar-back-text">{t('editor.gallery')}</span>}
        </button>
        <button type="button" className="topbar-title" onClick={() => setRenaming(true)} aria-label={t('editor.renameAria', { name: design.name })}>
          <span className="topbar-title-text">{design.name}</span>
        </button>
        <div className="topbar-actions">
          <button type="button" className="icon-btn" onClick={() => studio.getState().undo()} disabled={!canUndo} aria-label={t('editor.undo')}>
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-btn" onClick={() => studio.getState().redo()} disabled={!canRedo} aria-label={t('editor.redo')}>
            <Icon name="redo" />
          </button>
          <button
            type="button"
            className={`text-toggle${design.text.visible ? ' is-on' : ''}`}
            onClick={toggleText}
            aria-pressed={design.text.visible}
            aria-label={t('editor.textToggle')}
            title={design.text.visible ? t('editor.textShown') : t('editor.textHidden')}
          >
            <span className="text-toggle-glyph" lang="hi">
              अ
            </span>
          </button>
          <button type="button" className={`icon-btn export-btn${wide ? ' has-label' : ''}`} onClick={() => setEditorUI({ exportOpen: true })} aria-label={t('editor.export')}>
            <Icon name="share" />
            {wide && <span>{t('editor.export')}</span>}
          </button>
        </div>
      </header>

      <div className="editor-canvas">
        {scene ? (
          <ErrorBoundary
            resetKey={scene}
            fallback={() => (
              <div className="canvas-error">
                <p>{t('error.canvas')}</p>
              </div>
            )}
          >
            <Canvas
              scene={scene}
              insets={insets}
              cover={cover}
              overlay={overlay}
              onTap={onTap}
              dragTest={dragTest}
              onDrag={onDrag}
              onDragEnd={onDragEnd}
              resetKey={design.id}
              onHover={onHover}
              doubleTapFit={tool === 'select' && !measure && !drawId}
              cursor={tool === 'paint' ? 'crosshair' : tool === 'line' || measure || drawId ? 'crosshair' : tool === 'text' ? 'text' : undefined}
              reveal={reveal}
              controlsBottom={wide ? 0 : tabH + (sheetOpen ? sheetH : 0)}
              extraControls={keyboard ? undefined :
                <>
                  {exactN > 0 && (
                    <button type="button" className="float-btn float-btn--round float-btn--exact" onClick={makeAllExact} aria-label={t('exact.allN', { n: exactN })} title={t('exact.allN', { n: exactN })}>
                      <Icon name="sparkle" size={20} />
                      <span className="float-btn-badge">{exactN}</span>
                    </button>
                  )}
                  {(wide || tool === 'select') && (
                    <button type="button" className="float-btn float-btn--round" onClick={() => setEditorUI({ helpOpen: true })} aria-label={t('help.open')} title={t('help.open')}>
                      <Icon name="help" size={20} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={`float-btn float-btn--round${(design.guides.gridMm ?? 0) > 0 ? ' is-on' : ''}`}
                    onClick={() => {
                      const on = !((design.guides.gridMm ?? 0) > 0);
                      if (!on) lastGrid.current = design.guides.gridMm ?? 10;
                      studio.getState().update((d) => { d.guides.gridMm = on ? lastGrid.current : 0; });
                      showToast(on ? t('guides.gridOn', { n: lastGrid.current }) : t('guides.gridOff'), 'info', 1800);
                    }}
                    aria-pressed={(design.guides.gridMm ?? 0) > 0}
                    aria-label={t('guides.toggle')}
                    title={t('guides.toggle')}
                  >
                    <Icon name="grid" size={20} />
                  </button>
                  <button
                    type="button"
                    className={`float-btn float-btn--round${snapOn ? ' is-on' : ''}`}
                    onClick={() => {
                      studio.getState().setSnap(!snapOn);
                      showToast(!snapOn ? t('snap.on') : t('snap.off'), 'info', 1600);
                    }}
                    aria-pressed={snapOn}
                    aria-label={t('snap.toggle')}
                    title={t('snap.toggle')}
                  >
                    <Icon name="magnet" size={20} />
                  </button>
                </>
              }
            />
          </ErrorBoundary>
        ) : (
          <div className="canvas-error">
            <p>{t('error.canvas')}</p>
            {built.error && <p className="muted small">{built.error}</p>}
          </div>
        )}

        {(invalid || drawId || measure || fitPick || (toolsActive && selCount > 0 && !sheetOpen) || hud) && (
          <div className="canvas-banners" style={{ top: topH + 8 }}>
            {fitPick && (
              <div className="banner banner--accent" role="status">
                <Icon name="target" size={20} />
                <span>{t(fitPick === 'apex' ? 'fit.bannerApex' : fitPick === 'base' ? 'fit.bannerBase' : 'fit.bannerThrough')}</span>
                <button type="button" className="text-btn" onClick={() => setEditorUI({ fitPick: null })}>
                  {t('common.cancel')}
                </button>
              </div>
            )}
            {toolsActive && selCount > 0 && !hud && !sheetOpen && !fitOpen && (
              <SelectionBar design={design} nearMisses={tools.nearMisses} onFix={tools.fixNow} onEdit={() => setEditorUI({ panel: 'shape', arrangeOpen: false })} />
            )}
            {hud && (
              <div className="banner banner--hud" role="status" aria-live="polite">
                <span>{hud}</span>
              </div>
            )}
            {invalid && (
              <div className="banner banner--warn" role="status">
                <Icon name="warn" size={20} />
                <span>{t('shape.invalid')}</span>
              </div>
            )}
            {measure && (
              <div className="banner banner--accent banner--measure" role="status">
                <Icon name="ruler" size={20} />
                <span>{measureText}</span>
                <button type="button" className="text-btn" disabled={measure.length === 0} onClick={() => setEditorUI({ measure: [] })}>
                  {t('measure.clear')}
                </button>
                <button type="button" className="text-btn" onClick={() => setEditorUI({ measure: null })}>
                  {t('common.done')}
                </button>
              </div>
            )}
            {drawId && (
              <div className="banner banner--accent" role="status">
                <Icon name="pin" size={20} />
                <span>{t('free.banner')}</span>
                <button
                  type="button"
                  className="text-btn"
                  disabled={drawPoints.length === 0}
                  onClick={() =>
                    studio.getState().update((d) => {
                      const f = (d.centre ?? []).find((q) => q.id === drawId);
                      if (f && f.type === 'free') f.points.pop();
                    })
                  }
                >
                  {t('editor.undo')}
                </button>
                <button type="button" className="text-btn" onClick={() => setEditorUI({ drawFigureId: null, panel: 'shape' })}>
                  {t('common.done')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {wide && activePanel && scene && (
        <aside className="inspector material" aria-label={t('editor.inspector')} style={{ paddingTop: topH }}>
          <div className="inspector-head">
            {activePanel === 'paint' ? (
              <div className="inspector-title">
                <h2>{t('tool.paint')}</h2>
                <button type="button" className="text-btn" onClick={() => setEditorUI({ panel: 'shape' })}>
                  {t('common.done')}
                </button>
              </div>
            ) : (
              <Segmented
                label={t('editor.panels')}
                value={activePanel}
                onChange={(id) => setEditorUI({ panel: id })}
                options={TABS.map((tb) => ({ value: tb.id, label: t(tb.key) }))}
              />
            )}
          </div>
          <div className="inspector-body">
            <PanelContent id={activePanel} design={design} scene={scene} />
          </div>
        </aside>
      )}

      {!wide && scene && (
        <>
          <Sheet
            open={sheetOpen}
            onClose={() => setEditorUI({ panel: null })}
            label={panelName}
            title={panelName}
            bottomOffset={tabH}
            topReserve={topH}
            onHeightChange={setSheetH}
          >
            {activePanel && <PanelContent id={activePanel} design={design} scene={scene} />}
          </Sheet>
          <nav className="tabbar material" ref={setTabEl} aria-label={t('editor.panels')}>
            {TABS.map((tb) => (
              <button key={tb.id} type="button" className={`tab${panel === tb.id && sheetOpen ? ' is-active' : ''}`} aria-pressed={panel === tb.id && sheetOpen} onClick={() => onTab(tb.id)}>
                <Icon name={tb.icon} size={26} />
                <span>{t(tb.key)}</span>
              </button>
            ))}
          </nav>
        </>
      )}

      {scene && !sheetOpen && !arrangeOpen && !fitOpen && !drawId && (
        <ToolDock design={design} scene={scene} shaper={shaper} bottom={dockBottom} wide={wide} compact={keyboard > 0} inUse={inUse} onHeight={onDockHeight} />
      )}
      <ArrangeSheet design={design} scene={scene} bottomOffset={wide ? 0 : tabH} topReserve={topH} />
      <FitSheet design={design} scene={scene} bottomOffset={wide ? 0 : tabH} topReserve={topH} />
      <ExportSheet open={exportOpen} onClose={() => setEditorUI({ exportOpen: false })} design={design} scene={scene} />
      <HelpSheet open={helpOpen} onClose={() => setEditorUI({ helpOpen: false })} />
      <PromptDialog
        open={renaming}
        title={t('mine.renameTitle')}
        initial={design.name}
        okLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onSubmit={(v) => studio.getState().rename(design.id, v)}
        onClose={() => setRenaming(false)}
      />
    </div>
  );
}
