/**
 * Application state (zustand): the open design with undo/redo, the saved
 * library (localStorage) and persisted UI settings.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { Design } from '../core/types';
import { extentOf } from '../core/scene';
import { heldSize } from '../core/size';
import type { ExportOptions } from '../export';
import { bodyOf, mergeLibraries, sameDesigns } from './mergeLibraries';
import { translate } from './i18n';

export type Lang = 'en' | 'hi';
export type Screen = 'gallery' | 'editor';

export interface Settings {
  lang: Lang;
  /** last export options used (merged over DEFAULT_EXPORT when read) */
  exportOptions: ExportOptions | null;
  /** "Type in English letters" helper on by default */
  translit: boolean;
  /** dragged corners and shapes jump onto corners, crossings, lines and circles */
  snap: boolean;
  /** palette shown in the colour tool */
  palette: string;
  /** colours used lately, newest first */
  recent: string[];
}

export interface KVStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DESIGNS_KEY = 'sriyantra.designs.v1';
export const SETTINGS_KEY = 'sriyantra.settings.v1';
export const UNDO_LIMIT = 100;
/** updates with the same coalesce key closer together than this form one undo step */
export const COALESCE_MS = 1200;
/** how many tabs' write counts are remembered beside the saved list */
const MAX_WRITERS = 200;

export interface UpdateOptions {
  /** consecutive updates with the same key (e.g. one slider drag) become a single undo step */
  coalesceKey?: string;
}

/** what another tab did that the person here should know about */
export interface TabNote {
  /** both tabs changed one design: the other version was kept as a copy with this name; or the open design was deleted there */
  kind: 'conflict' | 'deleted';
  name: string;
}

export interface StudioState {
  screen: Screen;
  design: Design | null;
  past: Design[];
  future: Design[];
  /** saved designs, most recently changed first */
  library: Design[];
  settings: Settings;
  /** the open design has unsaved changes */
  dirty: boolean;
  /** the last write to this device's storage did not go through (full, blocked or absent): work is only in memory */
  saveFailed: boolean;
  tabNote: TabNote | null;

  /** open a design in the editor (a fresh preset copy or a saved one) */
  open(design: Design): void;
  /** back to the gallery (saves first) */
  close(): void;
  /** apply an immutable change: the recipe mutates a deep copy */
  update(recipe: (draft: Design) => void, opts?: UpdateOptions): void;
  undo(): void;
  redo(): void;
  /** write the open design into the library right now */
  saveNow(): void;
  /** after a failed save: write the open design and the whole list again */
  retrySave(): void;
  duplicate(id: string): Design | null;
  rename(id: string, name: string): void;
  remove(id: string): void;
  setLang(lang: Lang): void;
  setExportOptions(opts: ExportOptions): void;
  setTranslit(on: boolean): void;
  setSnap(on: boolean): void;
  setPalette(id: string): void;
  /** remember a colour that was used */
  useColour(c: string): void;
  /** add designs read from a file; returns how many were added */
  importDesigns(list: unknown[]): Design[];
}

export interface StudioStoreOptions {
  storage?: KVStorage | null;
  autosaveMs?: number;
  now?: () => number;
}

export type StudioStore = StoreApi<StudioState> & {
  /** run any pending autosave immediately */
  flush(): void;
  /**
   * Take in what other tabs have saved. `live` is for the browser's storage event: a tab
   * still running a version without write counts saves its whole old list at every change,
   * so that is taken in later, once, instead of each time.
   */
  sync(opts?: { live?: boolean }): void;
};

const DEFAULT_SETTINGS: Settings = { lang: 'en', exportOptions: null, translit: false, snap: true, palette: 'tradition', recent: [] };

export function isDesign(v: unknown): v is Design {
  if (!v || typeof v !== 'object') return false;
  const d = v as Partial<Design>;
  return (
    d.schema === 1 &&
    typeof d.id === 'string' &&
    typeof d.name === 'string' &&
    typeof d.sizeMm === 'number' &&
    !!d.geometry &&
    typeof d.geometry === 'object' &&
    Array.isArray(d.bands) &&
    !!d.text &&
    Array.isArray(d.text.sets) &&
    !!d.style &&
    !!d.triangles &&
    !!d.cells &&
    !!d.bindu &&
    !!d.guides
  );
}

function readJson(storage: KVStorage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

/** true only when the value really reached storage */
function writeJson(storage: KVStorage | null, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    /* quota or private mode: keep working in memory, and say so */
    return false;
  }
}

/** The saved list as last read or written. */
interface Saved {
  raw: string | null;
  designs: Design[];
  /** how many times each tab had written when this list was made (null: written by a version that did not count) */
  writers: Record<string, number> | null;
}

function readRaw(storage: KVStorage | null): string | null {
  try {
    return storage?.getItem(DESIGNS_KEY) ?? null;
  } catch {
    return null;
  }
}

function parseSaved(raw: string | null): Saved {
  let data: unknown = null;
  try {
    data = raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    /* damaged: treated as an empty list */
  }
  const w = data && typeof data === 'object' ? (data as { writers?: unknown }).writers : null;
  const writers = w && typeof w === 'object' ? Object.fromEntries(Object.entries(w).filter((e): e is [string, number] => typeof e[1] === 'number')) : null;
  return { raw, designs: designsIn(data), writers };
}

/** `later` was made by a tab that had already seen everything in `earlier` */
function builtOn(later: Saved, earlier: Saved): boolean {
  const seen = later.writers;
  return !!seen && Object.entries(earlier.writers ?? {}).every(([tab, n]) => (seen[tab] ?? 0) >= n);
}

export function loadLibrary(storage: KVStorage | null): Design[] {
  return parseSaved(readRaw(storage)).designs;
}

function designsIn(data: unknown): Design[] {
  const list = Array.isArray(data) ? data : data && typeof data === 'object' ? (data as { designs?: unknown }).designs : null;
  if (!Array.isArray(list)) return [];
  // unknown schemas are ignored (never crash on old/foreign data)
  return list
    .filter(isDesign)
    .map((d) => (Array.isArray(d.centre) ? d : { ...d, centre: [{ id: 'sri', type: 'sri' as const, visible: true, radius: 1 }] }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadSettings(storage: KVStorage | null): Settings {
  const data = readJson(storage, SETTINGS_KEY);
  if (!data || typeof data !== 'object') return { ...DEFAULT_SETTINGS };
  const s = data as Partial<Settings>;
  return {
    lang: s.lang === 'hi' ? 'hi' : 'en',
    exportOptions: s.exportOptions && typeof s.exportOptions === 'object' ? s.exportOptions : null,
    translit: s.translit === true,
    snap: s.snap !== false,
    palette: typeof s.palette === 'string' ? s.palette : 'tradition',
    recent: Array.isArray(s.recent) ? s.recent.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 10) : [],
  };
}

export function safeLocalStorage(): KVStorage | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls) return null;
    const k = '__sy_probe__';
    ls.setItem(k, '1');
    ls.removeItem(k);
    return ls;
  } catch {
    return null;
  }
}

const clone = <T,>(v: T): T => structuredClone(v);

/** How far each design in the history reaches (designs are never changed once stored). */
const reach = new WeakMap<Design, number>();
function extentCached(d: Design): number {
  let e = reach.get(d);
  if (e === undefined) {
    e = extentOf(d);
    reach.set(d, e);
  }
  return e;
}

/** After an edit: keep a millimetre a millimetre, by letting the overall width follow the rings. */
function holdScale(before: Design, after: Design): void {
  if (after.keepWidth || after.sizeMm !== before.sizeMm) return;
  try {
    after.sizeMm = heldSize(before, after, extentCached(before), extentOf(after));
  } catch {
    /* a drawing that cannot be measured keeps its width */
  }
}

export function createStudioStore(options: StudioStoreOptions = {}): StudioStore {
  const storage = options.storage ?? null;
  const autosaveMs = options.autosaveMs ?? 500;
  const now = options.now ?? (() => Date.now());

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastKey: string | null = null;
  let lastTime = 0;

  /*
   * Other tabs write the same list. `last` is the list this tab has already taken in, so
   * anything else found in storage is news from another tab and is merged before writing.
   * Each list carries a count of every tab's writes; a list that lacks our own latest one
   * crossed with it, and is merged from `prev`, the list both writes started from.
   */
  const tabId = `t${Math.random().toString(36).slice(2, 10)}`;
  let writes = 0;
  let last = parseSaved(readRaw(storage));
  let prev: Saved | null = null;
  let writers: Record<string, number> = { ...last.writers };
  let sync: (live?: boolean) => void;

  const persistSettings = (settings: Settings) => writeJson(storage, SETTINGS_KEY, settings);

  const store = createStore<StudioState>()((set, get) => {
    /** write the list; the warning follows what really happened */
    const persistLibrary = (library: Design[]): boolean => {
      const next = { ...writers };
      delete next[tabId]; // re-added last: the longest silent tabs are forgotten first
      next[tabId] = ++writes;
      for (const old of Object.keys(next).slice(0, -MAX_WRITERS)) delete next[old];
      const ok = writeJson(storage, DESIGNS_KEY, { version: 1, designs: library, writers: next });
      if (ok) {
        prev = last;
        last = { raw: readRaw(storage), designs: library, writers: next };
        writers = next;
      }
      if (get().saveFailed === ok) set({ saveFailed: !ok });
      return ok;
    };
    /** the stored list, when another tab has changed it (an emptied or unreadable one is not news: ours is kept) */
    const news = (): Saved | null => {
      const raw = readRaw(storage);
      return raw === null || raw === last.raw ? null : parseSaved(raw);
    };
    /** this tab's list with another tab's changes merged in; the open design must be in it if it has unsaved changes */
    const mergeIn = (found: Saved, mine: Design[]): Design[] => {
      const base = builtOn(found, last) ? last : prev && builtOn(found, prev) ? prev : null;
      const lang = get().settings.lang;
      const { list, copies } = mergeLibraries(base?.designs ?? [], mine, found.designs, (name) => translate(lang, 'tabs.copyName', { name }));
      prev = last;
      last = found;
      writers = { ...writers };
      for (const [tab, n] of Object.entries(found.writers ?? {})) writers[tab] = Math.max(n, writers[tab] ?? 0);
      if (copies.length) set({ tabNote: { kind: 'conflict', name: copies[0].name } });
      return list;
    };
    /** show the merged version of the open design; undo goes back to what was here */
    const follow = (merged: Design) => {
      const { design, past } = get();
      if (!design || bodyOf(merged) === bodyOf(design)) return;
      breakCoalesce();
      set({ design: clone(merged), past: [...past, design].slice(-UNDO_LIMIT), future: [] });
    };
    sync = (live = false) => {
      const found = news();
      if (!found || (live && !found.writers)) return;
      const { design, dirty, library } = get();
      if (design && dirty) {
        save();
        return;
      }
      const next = mergeIn(found, library);
      set({ library: next });
      const open = design && next.find((d) => d.id === design.id);
      if (open) follow(open);
      else if (design && library.some((d) => d.id === design.id)) set({ tabNote: { kind: 'deleted', name: design.name } });
      // written again only when the stored list lacks something of ours
      if (!sameDesigns(next, found.designs)) persistLibrary(next);
      else if (get().saveFailed) set({ saveFailed: false });
    };
    const save = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const { design, library, dirty } = get();
      if (!design || !dirty) return;
      const copy = clone(design);
      const mine = [copy, ...library.filter((d) => d.id !== design.id)];
      const found = news();
      let next = found ? mergeIn(found, mine) : mine;
      let kept = next.find((d) => d.id === design.id);
      if (!kept) {
        // deleted in another tab, but saving it here asks for it to be kept
        kept = copy;
        next = [copy, ...next];
      }
      // the list in memory always has the latest version (still readable here); dirty clears only once it is written
      set({ library: next });
      const ok = persistLibrary(next);
      if (get().design !== design) return;
      follow(kept);
      if (ok) set({ dirty: false });
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, autosaveMs);
    };
    const breakCoalesce = () => {
      lastKey = null;
      lastTime = 0;
    };

    return {
      screen: 'gallery',
      design: null,
      past: [],
      future: [],
      library: last.designs,
      settings: loadSettings(storage),
      dirty: false,
      saveFailed: false,
      tabNote: null,

      open(design) {
        save();
        sync();
        breakCoalesce();
        // a saved design opens at its newest version, even from a list drawn before another tab changed it
        const newest = get().library.find((d) => d.id === design.id) ?? design;
        set({ design: clone(newest), past: [], future: [], screen: 'editor', dirty: false });
      },

      close() {
        save();
        breakCoalesce();
        set({ screen: 'gallery', design: null, past: [], future: [] });
      },

      update(recipe, opts) {
        const cur = get().design;
        if (!cur) return;
        const draft = clone(cur);
        recipe(draft);
        holdScale(cur, draft);
        draft.updatedAt = now();
        const t = now();
        const key = opts?.coalesceKey ?? null;
        const coalesce = key !== null && key === lastKey && t - lastTime < COALESCE_MS;
        lastKey = key;
        lastTime = t;
        if (coalesce) {
          set({ design: draft, future: [], dirty: true });
        } else {
          const past = [...get().past, cur];
          if (past.length > UNDO_LIMIT) past.splice(0, past.length - UNDO_LIMIT);
          set({ design: draft, past, future: [], dirty: true });
        }
        schedule();
      },

      undo() {
        const { past, design, future } = get();
        if (!design || past.length === 0) return;
        breakCoalesce();
        const prev = past[past.length - 1];
        set({ design: prev, past: past.slice(0, -1), future: [design, ...future].slice(0, UNDO_LIMIT), dirty: true });
        schedule();
      },

      redo() {
        const { past, design, future } = get();
        if (!design || future.length === 0) return;
        breakCoalesce();
        const next = future[0];
        set({ design: next, past: [...past, design].slice(-UNDO_LIMIT), future: future.slice(1), dirty: true });
        schedule();
      },

      saveNow() {
        if (get().design) set({ dirty: true });
        save();
      },

      retrySave() {
        if (get().design) {
          set({ dirty: true });
          save();
        } else {
          sync();
          persistLibrary(get().library);
        }
      },

      duplicate(id) {
        sync();
        const src = get().library.find((d) => d.id === id);
        if (!src) return null;
        const t = now();
        const copy: Design = {
          ...clone(src),
          id: `d${t.toString(36)}${Math.floor(Math.random() * 1e8).toString(36)}`,
          name: `${src.name} (2)`,
          createdAt: t,
          updatedAt: t,
        };
        const next = [copy, ...get().library];
        set({ library: next });
        persistLibrary(next);
        return copy;
      },

      rename(id, name) {
        const clean = name.trim();
        if (!clean) return;
        sync();
        const t = now();
        const next = get().library.map((d) => (d.id === id ? { ...d, name: clean, updatedAt: t } : d));
        set({ library: next });
        persistLibrary(next);
        const cur = get().design;
        if (cur && cur.id === id && cur.name !== clean) get().update((d) => { d.name = clean; });
      },

      remove(id) {
        const shown = get().library.find((d) => d.id === id);
        sync();
        const current = get().library.find((d) => d.id === id);
        // another tab changed it since it was shown here: that newer work was not what was meant
        if (!current || (shown && bodyOf(shown) !== bodyOf(current))) return;
        const next = get().library.filter((d) => d.id !== id);
        set({ library: next });
        persistLibrary(next);
      },

      setLang(lang) {
        const settings = { ...get().settings, lang };
        set({ settings });
        persistSettings(settings);
      },

      setExportOptions(exportOptions) {
        const settings = { ...get().settings, exportOptions };
        set({ settings });
        persistSettings(settings);
      },

      setTranslit(translit) {
        const settings = { ...get().settings, translit };
        set({ settings });
        persistSettings(settings);
      },

      setSnap(snap) {
        const settings = { ...get().settings, snap };
        set({ settings });
        persistSettings(settings);
      },

      setPalette(palette) {
        const settings = { ...get().settings, palette };
        set({ settings });
        persistSettings(settings);
      },

      useColour(c) {
        const cur = get().settings;
        if (cur.recent[0] === c) return;
        const settings = { ...cur, recent: [c, ...cur.recent.filter((x) => x !== c)].slice(0, 10) };
        set({ settings });
        persistSettings(settings);
      },

      importDesigns(list) {
        save();
        sync();
        const t = now();
        const lib = get().library;
        const added: Design[] = [];
        for (const raw of list) {
          if (!isDesign(raw)) continue;
          const d = clone(raw);
          if (!Array.isArray(d.centre)) d.centre = [{ id: 'sri', type: 'sri', visible: true, radius: 1 }];
          const same = lib.find((x) => x.id === d.id) ?? added.find((x) => x.id === d.id);
          if (same) {
            // never overwrite: an identical copy is skipped, a different one is kept beside it
            if (JSON.stringify({ ...same, updatedAt: 0 }) === JSON.stringify({ ...d, updatedAt: 0 })) continue;
            d.id = `d${t.toString(36)}${Math.floor(Math.random() * 1e8).toString(36)}${added.length}`;
            d.name = `${d.name} (2)`;
          }
          d.updatedAt = t;
          added.push(d);
        }
        if (added.length) {
          const next = [...added, ...lib];
          set({ library: next });
          persistLibrary(next);
        }
        return added;
      },
    };
  });

  return Object.assign(store, {
    flush() {
      const s = store.getState();
      if (s.design && s.dirty) s.saveNow();
      else sync();
    },
    sync(opts?: { live?: boolean }) {
      sync(opts?.live);
    },
  });
}

/** The app-wide store. */
export const studio: StudioStore = createStudioStore({ storage: safeLocalStorage() });

/** Shorthand for studio.getState().update. */
export const updateDesign: StudioState['update'] = (recipe, opts) => studio.getState().update(recipe, opts);

export function useStudio<T>(selector: (s: StudioState) => T): T {
  return useStore(studio, selector);
}
