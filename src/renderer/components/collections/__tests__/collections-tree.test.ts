/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollectionsRenderer } from '../collections-renderer';
import { CollectionsSearch, CollectionTreeState } from '../collections-search';
import { Collection } from '../../../../shared/types';

const collections = [
  { id: 'root', name: 'Root', type: 'folder', order: 1 },
  { id: 'empty', name: 'Empty', type: 'folder', order: 0 },
  { id: 'sub', name: 'Sub', type: 'folder', parentId: 'root', order: 1 },
  {
    id: 'get',
    name: 'Get item',
    type: 'request',
    parentId: 'root',
    order: 0,
    request: { id: 'req-get', method: 'GET', url: '/', name: 'Get item' },
  },
  {
    id: 'post',
    name: 'Create item',
    type: 'request',
    parentId: 'sub',
    order: 0,
    request: { id: 'req-post', method: 'POST', url: '/', name: 'Create item' },
  },
  { id: 'gone', name: 'Hidden', type: 'request', parentId: 'empty' },
] as unknown as Collection[];

const state = (
  expanded: string[] = [],
  searchTerm = ''
): CollectionTreeState => ({
  expandedFolders: new Set(expanded),
  searchTerm,
  hiddenCollections: new Set(['gone']),
});

const rows = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.collection-item')].map(
    (row) => row.dataset.collectionId!
  );
const row = (id: string): HTMLElement =>
  document.querySelector(`[data-collection-id="${id}"]`) as HTMLElement;

describe('CollectionsRenderer', () => {
  let renderer: CollectionsRenderer;

  beforeEach(() => {
    document.body.innerHTML = '<div id="collections-tree"></div>';
    renderer = new CollectionsRenderer((id) =>
      collections.find((c) => c.id === id)
    );
  });

  it('renders expanded folders in order and marks empty folders', () => {
    renderer.renderCollections(
      collections,
      state(['root', 'sub']),
      'get',
      'req-get'
    );

    expect(rows()).toEqual(['empty', 'root', 'get', 'sub', 'post']);
    // A folder whose only child is hidden counts as empty.
    expect(
      row('empty').querySelector('.empty-folder-indicator')
    ).not.toBeNull();
    expect(row('root').querySelector('.empty-folder-indicator')).toBeNull();
    expect(row('get').classList.contains('selected')).toBe(true);
    expect(
      row('get').querySelector('.active-request-indicator')
    ).not.toBeNull();
  });

  it('shows only matches and their ancestors while searching', () => {
    const matches = new CollectionsSearch(
      vi.fn(),
      vi.fn()
    ).getFilteredCollections(collections, 'create');
    renderer.renderCollections(
      collections,
      state([], 'create'),
      undefined,
      undefined,
      matches
    );

    expect(rows()).toEqual(['root', 'sub', 'post']);
    expect(row('post').querySelector('.search-highlight')).not.toBeNull();
  });

  it('expands a folder without rebuilding the rest of the tree', () => {
    const tree = state([]);
    renderer.renderCollections(collections, tree, undefined, undefined);
    const untouched = row('empty');

    tree.expandedFolders.add('root');
    expect(renderer.toggleFolder('root', tree)).toBe(true);
    expect(rows()).toEqual(['empty', 'root', 'get', 'sub']);
    expect(row('empty')).toBe(untouched);

    tree.expandedFolders.delete('root');
    renderer.toggleFolder('root', tree);
    expect(rows()).toEqual(['empty', 'root']);
    // Search results need the full filtered render.
    expect(renderer.toggleFolder('root', state([], 'x'))).toBe(false);
  });

  it('moves the selection and active markers without rebuilding rows', () => {
    renderer.renderCollections(
      collections,
      state(['root', 'sub']),
      'get',
      'req-get'
    );
    const before = row('post');

    renderer.updateSelection('post', 'req-post');

    expect(row('post')).toBe(before);
    expect(row('post').classList.contains('selected')).toBe(true);
    expect(row('get').classList.contains('selected')).toBe(false);
    expect(row('get').querySelector('.active-request-indicator')).toBeNull();
    const badge = row('post').querySelector('.method-badge');
    expect(badge?.nextElementSibling?.className).toBe(
      'active-request-indicator'
    );

    // Rows rendered later keep the current selection.
    renderer.toggleFolder('sub', state(['root', 'sub']));
    expect(row('post').classList.contains('selected')).toBe(true);
  });
});

describe('CollectionsSearch input', () => {
  let changes: Partial<CollectionTreeState>[];
  let expanded: Set<string>;
  let input: HTMLInputElement;

  const type = (value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div class="collections-panel"><div id="collections-tree"></div></div>';
    changes = [];
    expanded = new Set(['root', 'sub']);
    const search = new CollectionsSearch((change) => {
      changes.push(change);
      if (change.expandedFolders) expanded = change.expandedFolders;
    }, vi.fn());
    search.setupSearchFunctionality(() => expanded);
    input = document.getElementById('collections-search') as HTMLInputElement;
  });

  afterEach(() => vi.useRealTimers());

  it('filters once typing pauses', () => {
    type('c');
    type('cr');
    type('cre');
    expect(changes).toHaveLength(0);

    vi.advanceTimersByTime(150);

    expect(changes).toHaveLength(1);
    expect(changes[0].searchTerm).toBe('cre');
  });

  it('restores the expanded folders after a multi-step search is cleared', () => {
    for (const value of ['c', 'cr', 'cre']) {
      type(value);
      vi.advanceTimersByTime(150);
    }
    type('');
    vi.advanceTimersByTime(150);

    expect([...changes.at(-1)!.expandedFolders!]).toEqual(['root', 'sub']);
  });

  it('clears immediately on Escape and ignores Escape without a search', () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(changes).toHaveLength(0);

    type('cr');
    vi.advanceTimersByTime(150);
    type('cre');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    vi.advanceTimersByTime(150);

    expect(changes.map((c) => c.searchTerm)).toEqual(['cr', '']);
    expect([...expanded]).toEqual(['root', 'sub']);
  });
});
