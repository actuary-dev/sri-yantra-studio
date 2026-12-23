import { describe, expect, it } from 'vitest';
import { createStudioStore, DESIGNS_KEY, SETTINGS_KEY, UNDO_LIMIT, type KVStorage } from './store';
import { createDesign } from '../presets';

class FakeStorage implements KVStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

/** a controllable clock */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('undo / redo', () => {
  it('coalesces rapid changes from the same control into one undo step', () => {
    const c = clock();
    const store = createStudioStore({ storage: null, now: c.now });
    const s = () => store.getState();
    s().open(createDesign({ sizeMm: 300 }));

    // one slider drag: many updates with the same key in quick succession
    for (let i = 1; i <= 20; i++) {
      c.advance(16);
      s().update((d) => { d.sizeMm = 300 + i; }, { coalesceKey: 'size' });
    }
    expect(s().design!.sizeMm).toBe(320);
    expect(s().past.length).toBe(1);

    // a different control is a new step
    c.advance(16);
    s().update((d) => { d.triangles.lineMm = 1; }, { coalesceKey: 'line' });
    expect(s().past.length).toBe(2);

    // the same key after a pause is a new step too
    c.advance(5000);
    s().update((d) => { d.triangles.lineMm = 2; }, { coalesceKey: 'line' });
    expect(s().past.length).toBe(3);

    s().undo();
    expect(s().design!.triangles.lineMm).toBe(1);
    s().undo();
    expect(s().design!.triangles.lineMm).toBe(0.5);
    expect(s().design!.sizeMm).toBe(320);
    s().undo();
    expect(s().design!.sizeMm).toBe(300);
    expect(s().past.length).toBe(0);

    s().redo();
    expect(s().design!.sizeMm).toBe(320);
    s().redo();
    s().redo();
    expect(s().design!.triangles.lineMm).toBe(2);
    expect(s().future.length).toBe(0);
  });

  it('never mutates earlier states and caps the history', () => {
    const c = clock();
    const store = createStudioStore({ storage: null, now: c.now });
    const s = () => store.getState();
    s().open(createDesign());
    const first = s().design!;
    s().update((d) => { d.bands.pop(); });
    expect(first.bands.length).toBe(s().design!.bands.length + 1);

    for (let i = 0; i < UNDO_LIMIT + 30; i++) {
      c.advance(10);
      s().update((d) => { d.sizeMm = 100 + i; });
    }
    expect(s().past.length).toBe(UNDO_LIMIT);
  });

  it('a new change clears the redo stack', () => {
    const store = createStudioStore({ storage: null });
    const s = () => store.getState();
    s().open(createDesign());
    s().update((d) => { d.name = 'A'; });
    s().undo();
    expect(s().future.length).toBe(1);
    s().update((d) => { d.name = 'B'; });
    expect(s().future.length).toBe(0);
  });
});

describe('library persistence', () => {
  it('autosaves the open design and loads it back in a new session', () => {
    const storage = new FakeStorage();
    const a = createStudioStore({ storage });
    a.getState().open(createDesign({ name: 'Temple plate', sizeMm: 222 }));
    a.getState().update((d) => { d.guides.marma = true; });
    a.flush();

    const raw = storage.getItem(DESIGNS_KEY);
    expect(raw).toBeTruthy();

    const b = createStudioStore({ storage });
    const lib = b.getState().library;
    expect(lib.length).toBe(1);
    expect(lib[0].name).toBe('Temple plate');
    expect(lib[0].sizeMm).toBe(222);
    expect(lib[0].guides.marma).toBe(true);
    expect(lib[0]).toEqual(a.getState().design);
  });

  it('renames, duplicates and deletes saved designs', () => {
    const storage = new FakeStorage();
    const a = createStudioStore({ storage });
    a.getState().open(createDesign({ name: 'One' }));
    a.getState().saveNow();
    const id = a.getState().library[0].id;
    a.getState().rename(id, '  Two  ');
    expect(a.getState().library[0].name).toBe('Two');
    const copy = a.getState().duplicate(id)!;
    expect(copy.id).not.toBe(id);
    expect(a.getState().library.length).toBe(2);
    a.getState().remove(id);
    const b = createStudioStore({ storage });
    expect(b.getState().library.map((d) => d.id)).toEqual([copy.id]);
  });

  it('survives corrupt JSON and ignores unknown schemas', () => {
    const storage = new FakeStorage();
    storage.setItem(SETTINGS_KEY, '{not json');
    storage.setItem(DESIGNS_KEY, JSON.stringify({ version: 1, designs: [{ schema: 99, id: 'x' }, createDesign({ name: 'Good' }), null, 'junk'] }));
    const s = createStudioStore({ storage }).getState();
    expect(s.settings.lang).toBe('en');
    expect(s.library.map((d) => d.name)).toEqual(['Good']);

    storage.setItem(DESIGNS_KEY, 'garbage{');
    expect(createStudioStore({ storage }).getState().library).toEqual([]);
  });

  it('persists settings', () => {
    const storage = new FakeStorage();
    createStudioStore({ storage }).getState().setLang('hi');
    expect(createStudioStore({ storage }).getState().settings.lang).toBe('hi');
  });
});

describe('a save that does not reach storage', () => {
  /** storage that refuses writes until `ok` is set (quota full, private mode, blocked) */
  class FlakyStorage extends FakeStorage {
    ok = false;
    setItem(k: string, v: string) {
      if (!this.ok) throw new Error('QuotaExceededError');
      super.setItem(k, v);
    }
  }

  it('keeps the work marked unsaved and says so, instead of claiming it was saved', () => {
    const storage = new FlakyStorage();
    const store = createStudioStore({ storage });
    const s = () => store.getState();
    s().open(createDesign({ name: 'Master' }));
    s().update((d) => { d.name = 'Unwritten'; });
    store.flush();
    expect(s().dirty).toBe(true);
    expect(s().saveFailed).toBe(true);
    // still readable in this tab
    expect(s().library.map((d) => d.name)).toEqual(['Unwritten']);
    expect(storage.getItem(DESIGNS_KEY)).toBeNull();
  });

  it('a retry once storage works again writes the latest version and clears the warning', () => {
    const storage = new FlakyStorage();
    const store = createStudioStore({ storage });
    const s = () => store.getState();
    s().open(createDesign({ name: 'Master' }));
    s().update((d) => { d.name = 'First'; });
    store.flush();
    s().update((d) => { d.name = 'Newer'; });
    storage.ok = true;
    s().retrySave();
    expect(s().dirty).toBe(false);
    expect(s().saveFailed).toBe(false);
    expect(createStudioStore({ storage }).getState().library.map((d) => d.name)).toEqual(['Newer']);
  });

  it('closing after a failed save keeps the design in the list and the warning up; a retry from the list saves it', () => {
    const storage = new FlakyStorage();
    const store = createStudioStore({ storage });
    const s = () => store.getState();
    s().open(createDesign({ name: 'Kept' }));
    s().update((d) => { d.name = 'Kept still'; });
    s().close();
    expect(s().saveFailed).toBe(true);
    expect(s().library.map((d) => d.name)).toEqual(['Kept still']);
    storage.ok = true;
    s().retrySave();
    expect(s().saveFailed).toBe(false);
    expect(createStudioStore({ storage }).getState().library.map((d) => d.name)).toEqual(['Kept still']);
  });

  it('with no storage at all the work is never reported as saved', () => {
    const store = createStudioStore({ storage: null });
    const s = () => store.getState();
    s().open(createDesign({ name: 'Nowhere' }));
    s().update((d) => { d.name = 'Nowhere yet'; });
    store.flush();
    expect(s().dirty).toBe(true);
    expect(s().saveFailed).toBe(true);
  });

  it('a successful save clears dirty as before', () => {
    const storage = new FakeStorage();
    const store = createStudioStore({ storage });
    const s = () => store.getState();
    s().open(createDesign({ name: 'Fine' }));
    s().update((d) => { d.name = 'Fine too'; });
    store.flush();
    expect(s().dirty).toBe(false);
    expect(s().saveFailed).toBe(false);
  });
});

describe('the app open in two tabs', () => {
  const names = (list: { name: string }[]) => list.map((d) => d.name).sort();
  const fresh = (storage: KVStorage) => createStudioStore({ storage }).getState().library;
  /** storage already holding these designs, and two tabs that have both read it */
  function twoTabs(...saved: string[]) {
    const storage = new FakeStorage();
    const designs = saved.map((name) => createDesign({ name }));
    storage.setItem(DESIGNS_KEY, JSON.stringify({ version: 1, designs }));
    const c = clock(Date.now() + 1000);
    const tab = () => createStudioStore({ storage, now: () => c.advance(1000) });
    return { storage, designs, a: tab(), b: tab() };
  }

  it('keeps a different new design made in each tab', () => {
    const storage = new FakeStorage();
    const a = createStudioStore({ storage });
    const b = createStudioStore({ storage });
    a.getState().open(createDesign({ name: 'New A' }));
    a.getState().update((d) => { d.name = 'From tab A'; });
    b.getState().open(createDesign({ name: 'New B' }));
    b.getState().update((d) => { d.name = 'From tab B'; });
    a.flush();
    b.flush();
    expect(names(fresh(storage))).toEqual(['From tab A', 'From tab B']);
    expect(b.getState().tabNote).toBeNull();
  });

  it('keeps an edit to a different saved design made in each tab', () => {
    const { storage, designs, a, b } = twoTabs('One', 'Two');
    a.getState().open(designs[0]);
    b.getState().open(designs[1]);
    a.getState().update((d) => { d.guides.marma = true; });
    b.getState().update((d) => { d.guides.axes = true; });
    a.flush();
    b.flush();
    const lib = fresh(storage);
    expect(lib.length).toBe(2);
    expect(lib.find((d) => d.id === designs[0].id)!.guides.marma).toBe(true);
    expect(lib.find((d) => d.id === designs[1].id)!.guides.axes).toBe(true);
  });

  it('keeps both versions when the same design is edited in both tabs', () => {
    const { storage, designs, a, b } = twoTabs('Master');
    a.getState().open(designs[0]);
    b.getState().open(designs[0]);
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    b.getState().update((d) => { d.triangles.lineMm = 2.5; });
    a.flush();
    b.flush();
    const lib = fresh(storage);
    expect(lib.length).toBe(2);
    const kept = lib.find((d) => d.id === designs[0].id)!;
    const copy = lib.find((d) => d.id !== designs[0].id)!;
    // the tab that saves keeps its own; the other tab's becomes the copy
    expect([kept.name, kept.triangles.lineMm]).toEqual(['Master', 2.5]);
    expect([copy.name, copy.triangles.lineMm]).toEqual(['Master (from another tab)', 1.25]);
    expect(b.getState().tabNote).toEqual({ kind: 'conflict', name: 'Master (from another tab)' });
    expect(b.getState().dirty).toBe(false);
    expect(b.getState().design).toEqual(kept);

    // more saves of the same work do not add more copies
    b.getState().update((d) => { d.triangles.lineMm = 3; });
    b.flush();
    expect(fresh(storage).length).toBe(2);
  });

  it('names the kept copy in Hindi when the app is in Hindi', () => {
    const { storage, designs, a, b } = twoTabs('Master');
    b.getState().setLang('hi');
    a.getState().open(designs[0]);
    b.getState().open(designs[0]);
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    b.getState().update((d) => { d.triangles.lineMm = 2.5; });
    a.flush();
    b.flush();
    expect(names(fresh(storage))).toEqual(['Master', 'Master (दूसरे टैब से)']);
  });

  it('a design deleted in one tab does not come back when the other tab saves something else', () => {
    const { storage, designs, a, b } = twoTabs('Deleted', 'Edited');
    a.getState().remove(designs[0].id);
    b.getState().open(designs[1]);
    b.getState().update((d) => { d.guides.marma = true; });
    b.flush();
    expect(names(fresh(storage))).toEqual(['Edited']);
    expect(names(b.getState().library)).toEqual(['Edited']);
  });

  it('work on a design that was deleted in the other tab is kept', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    b.getState().open(designs[0]);
    b.getState().update((d) => { d.guides.marma = true; });
    a.getState().remove(designs[0].id);
    b.flush();
    expect(fresh(storage).map((d) => [d.name, d.guides.marma])).toEqual([['Shared', true]]);
  });

  it('deleting from a list that is out of date does not delete newer work', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    b.getState().open(designs[0]);
    b.getState().update((d) => { d.guides.marma = true; });
    b.flush();
    a.getState().remove(designs[0].id);
    expect(fresh(storage).map((d) => d.guides.marma)).toEqual([true]);
    // the list now shows that newer version, and deleting it works
    a.getState().remove(designs[0].id);
    expect(fresh(storage)).toEqual([]);
  });

  it('a rename in one tab and an edit in the other end up in one design', () => {
    for (const renameFirst of [true, false]) {
      const { storage, designs, a, b } = twoTabs('Old name');
      b.getState().open(designs[0]);
      b.getState().update((d) => { d.guides.marma = true; });
      if (renameFirst) a.getState().rename(designs[0].id, 'New name');
      b.flush();
      if (!renameFirst) a.getState().rename(designs[0].id, 'New name');
      expect(fresh(storage).map((d) => [d.name, d.guides.marma])).toEqual([['New name', true]]);

      // the open design took the new name too, so its next save does not undo the rename
      b.sync();
      b.getState().update((d) => { d.guides.axes = true; });
      b.flush();
      expect(fresh(storage).map((d) => [d.name, d.guides.axes])).toEqual([['New name', true]]);
    }
  });

  it('renaming in one tab and again in the other keeps the later name, without a second drawing', () => {
    const { storage, designs, a, b } = twoTabs('Old');
    a.getState().rename(designs[0].id, 'First');
    b.getState().rename(designs[0].id, 'Second');
    expect(names(fresh(storage))).toEqual(['Second']);
  });

  it('duplicates and imported designs from both tabs are kept', () => {
    const { storage, designs, a, b } = twoTabs('One');
    a.getState().duplicate(designs[0].id);
    b.getState().importDesigns([createDesign({ name: 'Imported' })]);
    expect(names(fresh(storage))).toEqual(['Imported', 'One', 'One (2)']);
  });

  it('an open list shows what the other tab saved, renamed and deleted', () => {
    const { designs, a, b } = twoTabs('One', 'Two');
    a.getState().open(createDesign({ name: 'Three' }));
    a.getState().saveNow();
    a.getState().rename(designs[0].id, 'Uno');
    a.getState().remove(designs[1].id);
    b.sync();
    expect(names(b.getState().library)).toEqual(['Three', 'Uno']);
  });

  it('a design open and unchanged here follows the other tab, as one undo step, and is not written again', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    b.getState().open(designs[0]);
    a.getState().open(designs[0]);
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    a.flush();
    const raw = storage.getItem(DESIGNS_KEY);
    b.sync();
    expect(b.getState().design!.triangles.lineMm).toBe(1.25);
    expect(b.getState().dirty).toBe(false);
    expect(storage.getItem(DESIGNS_KEY)).toBe(raw);
    // editing here now builds on the other tab's version: no copy
    b.getState().update((d) => { d.guides.marma = true; });
    b.flush();
    expect(fresh(storage).map((d) => [d.triangles.lineMm, d.guides.marma])).toEqual([[1.25, true]]);
    b.getState().undo();
    b.getState().undo();
    expect(b.getState().design!.triangles.lineMm).toBe(0.5);
  });

  it('unsaved work here is saved, not replaced, when the other tab changes the same design', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    a.getState().open(designs[0]);
    b.getState().open(designs[0]);
    b.getState().update((d) => { d.triangles.lineMm = 2.5; });
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    a.flush();
    b.sync();
    expect(b.getState().design!.triangles.lineMm).toBe(2.5);
    expect(new Map(fresh(storage).map((d) => [d.name, d.triangles.lineMm]))).toEqual(new Map([['Shared', 2.5], ['Shared (from another tab)', 1.25]]));
    // the first tab moves on to the version that kept the name, and finds its own in the list
    a.sync();
    expect(a.getState().design!.triangles.lineMm).toBe(2.5);
    expect(a.getState().library.length).toBe(2);
  });

  it('says so when the open design was deleted in the other tab, and keeps it open', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    b.getState().open(designs[0]);
    a.getState().remove(designs[0].id);
    b.sync();
    expect(b.getState().design!.name).toBe('Shared');
    expect(b.getState().tabNote).toEqual({ kind: 'deleted', name: 'Shared' });
    b.getState().close();
    expect(fresh(storage)).toEqual([]);
  });

  it('opening from a list entry that is out of date opens the newest version', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    a.getState().open(designs[0]);
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    a.flush();
    b.getState().open(designs[0]);
    expect(b.getState().design!.triangles.lineMm).toBe(1.25);
    b.getState().update((d) => { d.guides.marma = true; });
    b.flush();
    expect(fresh(storage).length).toBe(1);
  });

  it('a failed write keeps both tabs’ work in memory and a retry saves both', () => {
    const { storage, designs, a, b } = twoTabs('Shared');
    a.getState().open(designs[0]);
    a.getState().update((d) => { d.triangles.lineMm = 1.25; });
    a.flush();
    const setItem = storage.setItem.bind(storage);
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    const before = storage.getItem(DESIGNS_KEY);
    b.getState().open(createDesign({ name: 'Unwritten' }));
    b.getState().saveNow();
    expect(b.getState().saveFailed).toBe(true);
    expect(b.getState().dirty).toBe(true);
    expect(names(b.getState().library)).toEqual(['Shared', 'Unwritten']);
    expect(storage.getItem(DESIGNS_KEY)).toBe(before);

    storage.setItem = setItem;
    b.getState().retrySave();
    expect(b.getState().saveFailed).toBe(false);
    expect(b.getState().dirty).toBe(false);
    expect(names(fresh(storage))).toEqual(['Shared', 'Unwritten']);
    expect(fresh(storage).find((d) => d.name === 'Shared')!.triangles.lineMm).toBe(1.25);
  });

  it('a list emptied or damaged from outside does not empty this tab', () => {
    for (const bad of [null, 'garbage{']) {
      const { storage, a } = twoTabs('One', 'Two');
      if (bad === null) storage.data.delete(DESIGNS_KEY);
      else storage.data.set(DESIGNS_KEY, bad);
      a.sync();
      expect(names(a.getState().library)).toEqual(['One', 'Two']);
      a.getState().open(createDesign({ name: 'Three' }));
      a.getState().saveNow();
      expect(names(fresh(storage))).toEqual(['One', 'Three', 'Two']);
    }
  });

  it('a tab still running the old version, writing its whole list, does not wipe out newer work', () => {
    const { storage, designs, a } = twoTabs('One', 'Two');
    a.getState().open(createDesign({ name: 'Made in the new version' }));
    a.getState().saveNow();
    a.getState().rename(designs[0].id, 'Renamed');
    // the old version knows nothing of the new design or the rename, and writes no `writers`
    const old = [{ ...designs[1], guides: { ...designs[1].guides, marma: true } }, designs[0]];
    storage.setItem(DESIGNS_KEY, JSON.stringify({ version: 1, designs: old }));
    a.sync({ live: true }); // waits: an old tab writes again at every change
    a.sync();
    const lib = fresh(storage);
    expect(names(lib)).toContain('Made in the new version');
    expect(names(lib)).toContain('Renamed');
    expect(lib.some((d) => d.guides.marma)).toBe(true);
  });

  it('loads a list saved before this version unchanged, and the old version can still read what is written', () => {
    const { storage, designs, a } = twoTabs('One', 'Two');
    expect([...a.getState().library].sort((x, y) => x.name.localeCompare(y.name))).toEqual(designs);
    a.getState().rename(designs[0].id, 'Uno');
    const data = JSON.parse(storage.getItem(DESIGNS_KEY)!) as { version: number; designs: unknown[] };
    expect(data.version).toBe(1);
    expect(data.designs.length).toBe(2);
  });
});

describe('two tabs writing at the same moment', () => {
  /**
   * Browsers give each tab its own view of localStorage: a write shows at once in
   * the tab that made it, and reaches the others a moment later. Writes that cross
   * leave the last one in storage.
   */
  class Shared {
    value: string | null = null;
    views: { seen: string | null; pending: string | null }[] = [];
    view(): KVStorage {
      const v = { seen: this.value, pending: null as string | null };
      this.views.push(v);
      return {
        getItem: (k) => (k === DESIGNS_KEY ? v.seen : null),
        setItem: (k, s) => {
          if (k === DESIGNS_KEY) v.seen = v.pending = s;
        },
      };
    }
    /** let every waiting write through, in tab order */
    settle() {
      for (const v of this.views) {
        if (v.pending !== null) this.value = v.pending;
        v.pending = null;
      }
      for (const v of this.views) v.seen = this.value;
    }
    names() {
      return (JSON.parse(this.value!) as { designs: { name: string }[] }).designs.map((d) => d.name).sort();
    }
  }
  function crossed(tabs: number, saved: ReturnType<typeof createDesign>[]) {
    const shared = new Shared();
    shared.value = JSON.stringify({ version: 1, designs: saved });
    const c = clock(Date.now() + 1000);
    const stores = Array.from({ length: tabs }, () => createStudioStore({ storage: shared.view(), now: () => c.advance(1000) }));
    /** pass changes round until nobody writes any more */
    const settle = () => {
      for (let i = 0; i < 6; i++) {
        shared.settle();
        stores.forEach((s) => s.sync({ live: true }));
        if (shared.views.every((v) => v.pending === null)) return i;
      }
      throw new Error('the tabs keep writing');
    };
    return { shared, stores, settle };
  }

  it('the tab whose write was lost puts its work back', () => {
    const saved = [createDesign({ name: 'One' }), createDesign({ name: 'Two' })];
    const { shared, stores: [a, b], settle } = crossed(2, saved);
    // an earlier write each, so both have a history
    a.getState().rename(saved[0].id, 'One.');
    settle();
    b.getState().rename(saved[1].id, 'Two.');
    settle();
    a.getState().rename(saved[0].id, 'One from A');
    b.getState().rename(saved[1].id, 'Two from B');
    settle();
    expect(shared.names()).toEqual(['One from A', 'Two from B']);
    expect(a.getState().library.map((d) => d.name).sort()).toEqual(['One from A', 'Two from B']);
    expect(b.getState().library.map((d) => d.name).sort()).toEqual(['One from A', 'Two from B']);
  });

  it('keeps both versions of one design, and a deletion, with a third tab watching', () => {
    const saved = [createDesign({ name: 'Same' }), createDesign({ name: 'Gone' })];
    const { shared, stores: [a, b, watcher], settle } = crossed(3, saved);
    a.getState().rename(saved[0].id, 'Same A');
    a.getState().remove(saved[1].id);
    settle();
    a.getState().rename(saved[0].id, 'Same A2');
    b.getState().rename(saved[0].id, 'Same B');
    settle();
    expect(shared.names()).toEqual(['Same A2', 'Same B (from another tab)']);
    for (const s of [a, b, watcher]) expect(s.getState().library.map((d) => d.name).sort()).toEqual(shared.names());
  });
});
