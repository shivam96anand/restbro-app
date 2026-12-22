import { Collection } from '../../../shared/types';
import { iconHtml } from '../../utils/icons';

/** Filtering waits for a pause in typing; each pass re-renders the tree. */
const SEARCH_DEBOUNCE_MS = 120;

export interface CollectionTreeState {
  expandedFolders: Set<string>;
  searchTerm: string;
  draggedItem?: string;
  /** Ids hidden from the tree and parked in the bottom tray. */
  hiddenCollections: Set<string>;
}

export class CollectionsSearch {
  private onTreeStateChange: (state: Partial<CollectionTreeState>) => void;
  private onShowKeyboardShortcuts: () => void;
  private savedExpandedFolders: Set<string> = new Set();
  private searching = false;
  private pendingSearch?: ReturnType<typeof setTimeout>;

  constructor(
    onTreeStateChange: (state: Partial<CollectionTreeState>) => void,
    onShowKeyboardShortcuts: () => void
  ) {
    this.onTreeStateChange = onTreeStateChange;
    this.onShowKeyboardShortcuts = onShowKeyboardShortcuts;
  }

  setupSearchFunctionality(getCurrentExpandedFolders: () => Set<string>): void {
    // Note: Import button is now defined in HTML, not created dynamically

    const collectionsTree = document.getElementById('collections-tree');
    if (!collectionsTree) return;

    // Get the toolbar and its buttons
    const toolbar = document.querySelector('.collections-toolbar');
    const importBtn = document.getElementById('btn-import');
    const addBtn = document.getElementById('add-collection');

    const searchContainer = document.createElement('div');
    searchContainer.className = 'search-container';
    searchContainer.innerHTML = `
      <div class="search-actions"></div>
    `;

    collectionsTree.parentNode?.insertBefore(searchContainer, collectionsTree);

    // The search input lives at the base of the collections panel (keeps the
    // action buttons at the top, search at the bottom for quick reach). No
    // strip/pane behind it — just the input sitting in the panel's empty base.
    const bottomBar = document.createElement('div');
    bottomBar.className = 'collections-bottom-bar';
    bottomBar.innerHTML = `
      <div class="search-input-wrapper">
        <input type="text" id="collections-search" class="search-input" placeholder="Search collections">
        ${iconHtml('search', 'search-icon')}
      </div>
    `;
    const collectionsPanel = collectionsTree.closest('.collections-panel');

    // Tray for hidden items sits between the tree and the search box.
    const hiddenTray = document.createElement('div');
    hiddenTray.className = 'hidden-tray';
    hiddenTray.id = 'collections-hidden-tray';
    hiddenTray.hidden = true;
    collectionsPanel?.appendChild(hiddenTray);

    collectionsPanel?.appendChild(bottomBar);

    // Move the toolbar buttons into the search container, in the new
    // Import / Export / New order, with text labels alongside icons.
    const searchActions = searchContainer.querySelector('.search-actions');
    if (searchActions && importBtn && addBtn) {
      // Re-label/re-decorate the existing import button.
      importBtn.classList.add('btn-toolbar');
      importBtn.title = 'Import Collection';
      importBtn.innerHTML = `${iconHtml('import', 'ui-icon')}<span class="btn-toolbar__label">Import</span>`;

      const exportBtn = document.createElement('button');
      exportBtn.id = 'btn-export-collections';
      exportBtn.className = 'btn-export btn-toolbar';
      exportBtn.title = 'Export Collections';
      exportBtn.innerHTML = `${iconHtml('export', 'ui-icon')}<span class="btn-toolbar__label">Export</span>`;

      // Re-label the existing add button as "New".
      addBtn.classList.add('btn-toolbar');
      addBtn.title = 'New Collection';
      addBtn.innerHTML = `<span class="btn-toolbar__plus" aria-hidden="true">+</span><span class="btn-toolbar__label">New</span>`;

      // History button \u2014 opens the history modal.
      const historyBtn = document.createElement('button');
      historyBtn.id = 'btn-open-history';
      historyBtn.className = 'btn-history btn-toolbar';
      historyBtn.title = 'Recent requests';
      historyBtn.setAttribute('aria-label', 'Open request history');
      historyBtn.innerHTML = `${iconHtml('clock', 'ui-icon')}<span class="btn-toolbar__label">History</span>`;
      historyBtn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('open-history'));
      });

      searchActions.appendChild(importBtn);
      searchActions.appendChild(exportBtn);
      searchActions.appendChild(addBtn);
      searchActions.appendChild(historyBtn);
    }

    // Hide the now-empty toolbar
    if (toolbar) {
      (toolbar as HTMLElement).style.display = 'none';
    }

    const searchInput = document.getElementById(
      'collections-search'
    ) as HTMLInputElement;
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const target = e.target as HTMLInputElement;
        // Each pass rebuilds the visible tree: filter once typing pauses.
        clearTimeout(this.pendingSearch);
        this.pendingSearch = setTimeout(
          () =>
            this.handleSearchInput(
              target.value.toLowerCase(),
              getCurrentExpandedFolders()
            ),
          SEARCH_DEBOUNCE_MS
        );
      });

      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          clearTimeout(this.pendingSearch);
          searchInput.value = '';
          this.handleSearchInput('', getCurrentExpandedFolders());
        }
      });
    }
  }

  private handleSearchInput(
    searchTerm: string,
    currentExpandedFolders?: Set<string>
  ): void {
    // Nothing to restore when no search is active.
    if (!searchTerm && !this.searching) return;
    // Save the user's folder state only when a search starts. Later keystrokes
    // see the temporary all-collapsed search state.
    if (searchTerm && !this.searching && currentExpandedFolders) {
      this.savedExpandedFolders = new Set(currentExpandedFolders);
    }
    this.searching = !!searchTerm;

    this.onTreeStateChange({
      expandedFolders: searchTerm ? new Set() : this.savedExpandedFolders,
      searchTerm,
      draggedItem: undefined,
    });
  }

  getFilteredCollections(
    collections: Collection[],
    searchTerm: string
  ): Collection[] {
    if (!searchTerm) return collections;

    const matchingCollections = collections.filter((collection) =>
      collection.name.toLowerCase().includes(searchTerm)
    );

    const byId = new Map(collections.map((c) => [c.id, c]));
    const result = new Set(matchingCollections);
    matchingCollections.forEach((collection) => {
      // `seen` guards against a corrupt or imported tree where parentId forms
      // a cycle, which would otherwise loop forever and freeze the sidebar.
      const seen = new Set<string>();
      let parent = byId.get(collection.parentId || '');
      while (parent && !seen.has(parent.id)) {
        seen.add(parent.id);
        result.add(parent);
        parent = byId.get(parent.parentId || '');
      }
    });

    return Array.from(result);
  }

  getVisibleCollections(
    collections: Collection[],
    expandedFolders: Set<string>
  ): Collection[] {
    const byParent = new Map<string | undefined, Collection[]>();
    collections.forEach((c) => {
      const siblings = byParent.get(c.parentId);
      if (siblings) siblings.push(c);
      else byParent.set(c.parentId, [c]);
    });
    const getCollectionsInOrder = (parentId?: string): Collection[] => {
      const items: Collection[] = [];
      const children = [...(byParent.get(parentId) ?? [])].sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === 'folder' ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });

      for (const child of children) {
        items.push(child);
        if (child.type === 'folder' && expandedFolders.has(child.id)) {
          items.push(...getCollectionsInOrder(child.id));
        }
      }

      return items;
    };

    return getCollectionsInOrder();
  }

  handleArrowNavigation(
    e: KeyboardEvent,
    collections: Collection[],
    expandedFolders: Set<string>,
    selectedCollectionId: string | undefined,
    onSelectCollection: (id: string) => void,
    onToggleFolder: (id: string) => void
  ): void {
    const visibleCollections = this.getVisibleCollections(
      collections,
      expandedFolders
    );
    const currentIndex = visibleCollections.findIndex(
      (c) => c.id === selectedCollectionId
    );

    if (currentIndex === -1 && visibleCollections.length > 0) {
      onSelectCollection(visibleCollections[0].id);
      e.preventDefault();
      return;
    }

    switch (e.key) {
      case 'ArrowUp':
        if (currentIndex > 0) {
          onSelectCollection(visibleCollections[currentIndex - 1].id);
          e.preventDefault();
        }
        break;

      case 'ArrowDown':
        if (currentIndex < visibleCollections.length - 1) {
          onSelectCollection(visibleCollections[currentIndex + 1].id);
          e.preventDefault();
        }
        break;

      case 'ArrowRight':
        const current = visibleCollections[currentIndex];
        if (
          current &&
          current.type === 'folder' &&
          !expandedFolders.has(current.id)
        ) {
          onToggleFolder(current.id);
          e.preventDefault();
        }
        break;

      case 'ArrowLeft':
        const currentFolder = visibleCollections[currentIndex];
        if (
          currentFolder &&
          currentFolder.type === 'folder' &&
          expandedFolders.has(currentFolder.id)
        ) {
          onToggleFolder(currentFolder.id);
          e.preventDefault();
        }
        break;
    }
  }
}
