/** Combine the lists of two tabs that share one storage, so that neither tab's work is lost. */
import type { Design } from '../core/types';

/** a design's content, without the time it was changed */
export const bodyOf = (d: Design): string => JSON.stringify({ ...d, updatedAt: 0 });
const bodyButName = (d: Design): string => JSON.stringify({ ...d, updatedAt: 0, name: '' });

const byId = (list: Design[]) => new Map(list.map((d) => [d.id, d]));

/** both lists hold the same designs, in any order */
export function sameDesigns(a: Design[], b: Design[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const other = byId(b);
  return a.every((d) => {
    const o = other.get(d.id);
    return !!o && (o === d || bodyOf(o) === bodyOf(d));
  });
}

/** short fingerprint (cyrb53): two tabs that keep the same version give the copy the same id */
function fingerprint(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export interface MergedLibrary {
  /** most recently changed first */
  list: Design[];
  /** versions from the other tab kept beside this tab's, because both had changed the same design */
  copies: Design[];
}

/**
 * Three-way merge by design id. `base` is the list both tabs started from: a design
 * that differs from it was changed, one missing from it is new, and one that is only
 * in it was deleted. With an empty base nothing counts as deleted and every
 * difference is kept.
 */
export function mergeLibraries(base: Design[], mine: Design[], theirs: Design[], copyName: (name: string) => string): MergedLibrary {
  const before = byId(base);
  const here = byId(mine);
  const there = byId(theirs);
  const list: Design[] = [];
  const clashes: Design[] = [];

  for (const d of mine) {
    const was = before.get(d.id);
    const other = there.get(d.id);
    const changedHere = !was || bodyOf(was) !== bodyOf(d);
    if (!other) {
      // deleted in the other tab: stays deleted, unless it is new or was changed here
      if (changedHere) list.push(d);
      continue;
    }
    if (!changedHere) list.push(other);
    else if (bodyOf(other) === bodyOf(d) || (was && bodyOf(was) === bodyOf(other))) list.push(d);
    else {
      // both changed. A rename on one side and an edit on the other fit together in one design
      const updatedAt = Math.max(d.updatedAt, other.updatedAt) + 1;
      if (was && d.name === was.name && bodyButName(other) === bodyButName(was)) list.push({ ...d, name: other.name, updatedAt });
      else if (was && other.name === was.name && bodyButName(d) === bodyButName(was)) list.push({ ...other, name: d.name, updatedAt });
      else {
        list.push(d);
        clashes.push(other);
      }
    }
  }

  for (const d of theirs) {
    if (here.has(d.id)) continue;
    const was = before.get(d.id);
    // deleted here: stays deleted, unless the other tab changed it since
    if (!was || bodyOf(was) !== bodyOf(d)) list.push(d);
  }

  const copies = clashes
    .map((d) => ({ ...d, id: `${d.id}-${fingerprint(bodyOf(d))}`, name: copyName(d.name) }))
    .filter((c) => !here.has(c.id) && !there.has(c.id));
  list.push(...copies);
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return { list, copies };
}
