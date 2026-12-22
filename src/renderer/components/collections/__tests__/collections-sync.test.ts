import { describe, expect, it } from 'vitest';
import { CollectionsSync } from '../collections-sync';

const changed = (target: EventTarget, detail: object = {}): boolean =>
  target.dispatchEvent(new CustomEvent('collections-changed', { detail }));

describe('CollectionsSync', () => {
  it('sends request edits as items and anything else as the whole list', () => {
    const target = new EventTarget();
    const sync = new CollectionsSync(target);
    expect(sync.take()).toEqual({ full: false, edited: [] });

    changed(target, { editedId: 'a' });
    changed(target, { editedId: 'a' });
    changed(target, { editedId: 'b' });
    expect(sync.take()).toEqual({ full: false, edited: ['a', 'b'] });
    expect(sync.take()).toEqual({ full: false, edited: [] });

    changed(target);
    expect(sync.take().full).toBe(true);
  });

  it('keeps changes from a failed save for the next one', () => {
    const target = new EventTarget();
    const sync = new CollectionsSync(target);
    changed(target, { editedId: 'a' });
    const pending = sync.take();
    changed(target, { editedId: 'b' });

    sync.restore(pending);

    expect(sync.take()).toEqual({ full: false, edited: ['b', 'a'] });
  });
});
