/**
 * Small runtime stores that are not persisted: the text shaper (HarfBuzz),
 * transient editor UI state and toasts.
 */
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { AreaStyle, Dash, LineStyle } from '../core/types';
import type { Shaper } from '../text';
import type { TextTarget } from './textOps';
import { loadShaper } from '../text';

/* ------------------------------------------------------------- shaper */

type ShaperStatus = 'loading' | 'ready' | 'failed';
interface ShaperState {
  shaper: Shaper | null;
  status: ShaperStatus;
}
const shaperStore = createStore<ShaperState>()(() => ({ shaper: null, status: 'loading' }));
let shaperPromise: Promise<Shaper | null> | null = null;

/** Load HarfBuzz + fonts once. Resolves to null if loading failed (the app keeps working with native text). */
export function ensureShaper(): Promise<Shaper | null> {
  if (shaperPromise) return shaperPromise;
  shaperStore.setState({ status: 'loading' });
  shaperPromise = (async () => {
    try {
      const shaper = await loadShaper();
      shaperStore.setState({ shaper, status: 'ready' });
      return shaper;
    } catch (e) {
      console.warn('Text shaper unavailable:', e);
      shaperStore.setState({ shaper: null, status: 'failed' });
      shaperPromise = null; // allow a retry later (e.g. on export)
      return null;
    }
  })();
  return shaperPromise;
}

export function useShaper(): Shaper | null {
  return useStore(shaperStore, (s) => s.shaper);
}

/* ------------------------------------------------------------ editor UI */

export type PanelId = 'shape' | 'rings' | 'text' | 'style' | 'paint';

/** What a tap on the drawing does. */
export type ToolId = 'select' | 'paint' | 'line' | 'text';
export type PaintTarget = 'areas' | 'lines' | 'letters';
/** 'alike' = every part of the same shape at the same distance from the centre (or the same ring of the Sri Yantra) */
export type Reach = 'one' | 'mirror' | 'alike';

export interface Brush {
  color: string;
  /** look of a coloured area, apart from its colour */
  area: Omit<AreaStyle, 'color'>;
  /** also style the lines around a coloured area */
  outline: LineStyle | null;
  /** thickness (absent = as drawn) and pattern of coloured lines */
  line: { mm?: number; dash: Dash };
  lineScope: 'piece' | 'line' | 'shape';
  reach: Reach;
}

interface EditorUIState {
  panel: PanelId | null;
  tool: ToolId;
  paintTarget: PaintTarget;
  /** the next tap picks up the look of what is tapped */
  picking: boolean;
  /** taps take colours away again */
  erasing: boolean;
  brush: Brush;
  /** first end of a line that is being tapped out */
  lineStart: { x: number; y: number } | null;
  /** the drawn line being changed */
  lineSel: string | null;
  /** lines picked to be joined into a triangle; null = not joining */
  lineJoin: import('./lineOps').LinePick[] | null;
  /** how the next drawn line looks */
  lineLook: { lineMm: number | null; color: string | null; dash: Dash; repeat: number; mirror: boolean; guide: boolean };
  /** the piece of lettering being written or changed */
  textEdit: TextTarget | null;
  /** id of the free shape that canvas taps are adding points to */
  drawFigureId: string | null;
  /** while drawing a free shape: keep each new line on a multiple of this many degrees (0 = off) */
  drawSnapDeg: number;
  /** points tapped with the measuring tool (scene units); null = the tool is off */
  measure: { x: number; y: number }[] | null;
  exportOpen: boolean;
  helpOpen: boolean;
  /** centre figures picked on the canvas or in the list */
  sel: string[];
  /** taps add to / remove from the selection instead of replacing it */
  multi: boolean;
  /** the "copies" sheet is open */
  arrangeOpen: boolean;
  /** outlines of copies about to be made, drawn faintly on the canvas */
  preview: import('../core/types').ShapeFigure[] | null;
  /** dragged sides, bases and apexes land on whole steps of this many millimetres from the centre (0 = anywhere) */
  stepMm: number;
  /** the "fit exactly" sheet is open */
  fitOpen: boolean;
  /** the next tap on the drawing picks a place for the fit sheet: the apex, the base, or the point a side goes through */
  fitPick: 'apex' | 'base' | 'through' | null;
  /** what the last such tap picked */
  fitPicked: { target: 'apex' | 'base' | 'through'; pick: import('../core').Picked } | null;
  /** a spacing (or line weight, or centre size) shown on the drawing for the inner outlines, not yet kept */
  insetTrial: import('./insetOps').InsetTrial | null;
  /** the cells that limit the inner outlines are pointed out on the drawing */
  insetSpot: boolean;
}

export const editorUI = createStore<EditorUIState>()(() => ({
  panel: null,
  tool: 'select',
  paintTarget: 'areas',
  picking: false,
  erasing: false,
  brush: { color: '#b3261e', area: { kind: 'solid' }, outline: null, line: { dash: 'solid' }, lineScope: 'piece', reach: 'one' },
  lineStart: null,
  lineSel: null,
  lineJoin: null,
  lineLook: { lineMm: null, color: null, dash: 'solid', repeat: 1, mirror: false, guide: false },
  textEdit: null,
  drawFigureId: null,
  drawSnapDeg: 0,
  measure: null,
  exportOpen: false,
  helpOpen: false,
  sel: [],
  multi: false,
  arrangeOpen: false,
  preview: null,
  stepMm: 0.5,
  fitOpen: false,
  fitPick: null,
  fitPicked: null,
  insetTrial: null,
  insetSpot: false,
}));

/** Figures copied with Ctrl+C / Copy, kept while the app is open (also across designs). */
export const clipboard: { figures: import('../core/types').CentreFigure[] } = { figures: [] };

export function useEditorUI<T>(sel: (s: EditorUIState) => T): T {
  return useStore(editorUI, sel);
}

export function setEditorUI(patch: Partial<EditorUIState>): void {
  editorUI.setState(patch);
}

export function setBrush(patch: Partial<Brush>): void {
  editorUI.setState((s) => ({ brush: { ...s.brush, ...patch }, erasing: false }));
}

/** Change tool; whatever the last tool was in the middle of is dropped. */
export function chooseTool(tool: ToolId, more: Partial<EditorUIState> = {}): void {
  editorUI.setState({
    tool, picking: false, erasing: false, lineStart: null, lineSel: null, lineJoin: null, textEdit: null, drawFigureId: null, measure: null,
    ...(tool === 'select' ? {} : { sel: [], multi: false, arrangeOpen: false, preview: null }),
    ...more,
  });
}

/* --------------------------------------------------------------- toasts */

export interface ToastMsg {
  id: number;
  text: string;
  kind: 'success' | 'error' | 'info';
}
const toastStore = createStore<{ toasts: ToastMsg[] }>()(() => ({ toasts: [] }));
let toastSeq = 0;

export function showToast(text: string, kind: ToastMsg['kind'] = 'info', ms = 3800): void {
  const id = ++toastSeq;
  toastStore.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, kind }] }));
  setTimeout(() => dismissToast(id), ms);
}

export function dismissToast(id: number): void {
  toastStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function useToasts(): ToastMsg[] {
  return useStore(toastStore, (s) => s.toasts);
}
