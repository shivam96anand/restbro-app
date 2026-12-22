import { Collection } from '../../../shared/types';
import { CollectionTreeState } from './collections-search';
import { createIconElement, getMethodIcon, getIcon } from './collections-icons';
import { iconHtml, IconName } from '../../utils/icons';

/** Lookups for the rendered tree, so no row scans the whole collection list. */
interface TreeIndex {
  /** Visible (not hidden) children per parent id, in display order. */
  children: Map<string, Collection[]>;
  /** Ids kept by the active search filter. */
  matches?: Set<string>;
  treeState: CollectionTreeState;
  selectedCollectionId?: string;
  activeRequestId?: string;
}

const byOrder = (a: Collection, b: Collection): number =>
  (a.order ?? 0) - (b.order ?? 0);

const attr = (name: string, value: string): string =>
  `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`;

export class CollectionsRenderer {
  private findCollectionById: (id: string) => Collection | undefined;
  private onUnhide?: (id: string) => void;
  private onUnhideAll?: () => void;
  private trayExpanded = false;
  private index?: TreeIndex;

  constructor(findCollectionById: (id: string) => Collection | undefined) {
    this.findCollectionById = findCollectionById;
  }

  setHiddenHandlers(
    onUnhide: (id: string) => void,
    onUnhideAll: () => void
  ): void {
    this.onUnhide = onUnhide;
    this.onUnhideAll = onUnhideAll;
  }

  renderCollections(
    collections: Collection[],
    treeState: CollectionTreeState,
    selectedCollectionId: string | undefined,
    activeRequestId: string | undefined,
    filteredCollections?: Collection[]
  ): void {
    const tree = document.getElementById('collections-tree');
    if (!tree) return;

    const hidden = treeState.hiddenCollections ?? new Set<string>();
    this.renderHiddenTray(collections, hidden);

    const children = new Map<string, Collection[]>();
    for (const c of collections) {
      if (!c.parentId || hidden.has(c.id)) continue;
      const siblings = children.get(c.parentId);
      if (siblings) siblings.push(c);
      else children.set(c.parentId, [c]);
    }
    children.forEach((siblings) => siblings.sort(byOrder));
    const index: TreeIndex = {
      children,
      matches:
        filteredCollections && new Set(filteredCollections.map((c) => c.id)),
      treeState,
      selectedCollectionId,
      activeRequestId,
    };
    this.index = index;

    const rootCollections = (filteredCollections || collections)
      .filter((c) => !c.parentId && !hidden.has(c.id))
      .sort(byOrder);

    if (rootCollections.length === 0) {
      if (treeState.searchTerm) {
        tree.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">${iconHtml('search')}</div>
            <div class="empty-state-message">No collections match your search.</div>
          </div>
        `;
      } else {
        const emptyStateContainer = document.createElement('div');
        emptyStateContainer.className = 'empty-state';

        const icon = document.createElement('div');
        icon.className = 'empty-state-icon';
        const folderIcon = createIconElement('folder-closed', {
          style: { width: '48px', height: '48px', opacity: '0.3' },
        });
        icon.appendChild(folderIcon);

        const message = document.createElement('div');
        message.className = 'empty-state-message';
        message.textContent =
          'No collections yet. Get started by creating your first folder or request.';

        const ctaButton = document.createElement('button');
        ctaButton.className = 'empty-state-cta';
        ctaButton.id = 'empty-state-create-btn';
        const addIcon = createIconElement('add', {
          style: { width: '16px', height: '16px' },
        });
        ctaButton.appendChild(addIcon);
        const buttonText = document.createTextNode('Create Collection');
        ctaButton.appendChild(buttonText);

        emptyStateContainer.appendChild(icon);
        emptyStateContainer.appendChild(message);
        emptyStateContainer.appendChild(ctaButton);

        tree.innerHTML = '';
        tree.appendChild(emptyStateContainer);
      }
      return;
    }

    const fragment = document.createDocumentFragment();
    rootCollections.forEach((collection) =>
      fragment.appendChild(this.createCollectionElement(collection, 0, index))
    );
    tree.replaceChildren(fragment);
  }

  /**
   * Re-render only a folder's subtree after it was expanded or collapsed.
   * Returns false when the tree needs a full render instead.
   */
  toggleFolder(folderId: string, treeState: CollectionTreeState): boolean {
    const index = this.index;
    const tree = document.getElementById('collections-tree');
    if (!index || !tree || treeState.searchTerm) return false;
    const row = tree.querySelector<HTMLElement>(
      `.collection-item${attr('data-collection-id', folderId)}`
    );
    const container = row?.parentElement;
    const folder = this.findCollectionById(folderId);
    if (!row || !container || folder?.type !== 'folder') return false;
    index.treeState = treeState;
    container.replaceWith(
      this.createCollectionElement(
        folder,
        Number(row.dataset.depth) || 0,
        index
      )
    );
    return true;
  }

  /** Move the selection and active-request markers without rebuilding rows. */
  updateSelection(
    selectedCollectionId?: string,
    activeRequestId?: string
  ): void {
    const tree = document.getElementById('collections-tree');
    if (!tree) return;
    if (this.index) {
      this.index.selectedCollectionId = selectedCollectionId;
      this.index.activeRequestId = activeRequestId;
    }
    tree
      .querySelectorAll<HTMLElement>('.collection-item.selected')
      .forEach((row) => {
        if (row.dataset.collectionId !== selectedCollectionId)
          row.classList.remove('selected');
      });
    if (selectedCollectionId) {
      tree
        .querySelector(
          `.collection-item${attr('data-collection-id', selectedCollectionId)}`
        )
        ?.classList.add('selected');
    }
    tree
      .querySelectorAll<HTMLElement>('.active-request-indicator')
      .forEach((indicator) => {
        const row = indicator.closest<HTMLElement>('.collection-item');
        if (row?.dataset.requestId !== activeRequestId) indicator.remove();
      });
    if (!activeRequestId) return;
    const row = tree.querySelector(
      `.collection-item${attr('data-request-id', activeRequestId)}`
    );
    if (row && !row.querySelector('.active-request-indicator')) {
      row.querySelector('.method-badge')?.after(this.createActiveIndicator());
    }
  }

  private createActiveIndicator(): HTMLElement {
    const activeIndicator = document.createElement('span');
    activeIndicator.className = 'active-request-indicator';
    activeIndicator.title = 'Active request';
    return activeIndicator;
  }

  /**
   * Tray of hidden items that sits above the search box. The offset bars behind
   * the header are what make it read as a stack rather than another row.
   */
  private renderHiddenTray(
    collections: Collection[],
    hidden: Set<string>
  ): void {
    const tray = document.getElementById('collections-hidden-tray');
    if (!tray) return;

    const hiddenItems = collections.filter((c) => hidden.has(c.id));
    if (hiddenItems.length === 0) {
      tray.hidden = true;
      tray.innerHTML = '';
      this.trayExpanded = false;
      return;
    }

    tray.hidden = false;
    tray.innerHTML = '';
    tray.classList.toggle('is-expanded', this.trayExpanded);

    // Two ghost bars imply depth; capped at the number of hidden items so a
    // single hidden row doesn't pretend to be a pile.
    const ghostCount = Math.min(2, hiddenItems.length);
    for (let i = ghostCount; i > 0; i--) {
      const ghost = document.createElement('div');
      ghost.className = `hidden-tray__ghost hidden-tray__ghost--${i}`;
      tray.appendChild(ghost);
    }

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'hidden-tray__header';
    header.setAttribute('aria-expanded', String(this.trayExpanded));
    header.title = this.trayExpanded
      ? 'Collapse hidden items'
      : 'Show hidden items';

    const icon = document.createElement('span');
    icon.className = 'hidden-tray__icon';
    icon.innerHTML = iconHtml('layers');
    header.appendChild(icon);

    const count = document.createElement('span');
    count.className = 'hidden-tray__count';
    count.textContent = String(hiddenItems.length);
    header.appendChild(count);

    const label = document.createElement('span');
    label.className = 'hidden-tray__label';
    label.textContent =
      hiddenItems.length === 1 ? 'hidden item' : 'hidden items';
    header.appendChild(label);

    const chevron = document.createElement('span');
    chevron.className = 'hidden-tray__chevron';
    chevron.innerHTML = iconHtml('expand');
    header.appendChild(chevron);

    header.addEventListener('click', () => {
      this.trayExpanded = !this.trayExpanded;
      this.renderHiddenTray(collections, hidden);
    });
    tray.appendChild(header);

    if (!this.trayExpanded) return;

    const list = document.createElement('div');
    list.className = 'hidden-tray__list';

    hiddenItems.forEach((item) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'hidden-tray__item';
      row.title = `Restore "${item.name}"`;

      if (item.type === 'folder') {
        const folderIcon = createIconElement('folder-closed', {
          className: 'hidden-tray__item-icon',
        });
        row.appendChild(folderIcon);
      } else {
        const badge = document.createElement('span');
        badge.className = 'method-badge hidden-tray__item-badge';
        badge.textContent = item.request?.method ?? 'GET';
        row.appendChild(badge);
      }

      const name = document.createElement('span');
      name.className = 'hidden-tray__item-name';
      name.textContent = item.name;
      row.appendChild(name);

      const restore = document.createElement('span');
      restore.className = 'hidden-tray__restore';
      restore.innerHTML = iconHtml('eye');
      row.appendChild(restore);

      row.addEventListener('click', () => this.onUnhide?.(item.id));
      list.appendChild(row);
    });

    if (hiddenItems.length > 1) {
      const footer = document.createElement('div');
      footer.className = 'hidden-tray__footer';

      const showAll = document.createElement('button');
      showAll.type = 'button';
      showAll.className = 'hidden-tray__show-all';
      showAll.innerHTML = `${iconHtml('eye')}<span>Restore all</span>`;
      showAll.addEventListener('click', () => this.onUnhideAll?.());
      footer.appendChild(showAll);

      list.appendChild(footer);
    }

    tray.appendChild(list);
  }

  private createCollectionElement(
    collection: Collection,
    depth: number,
    index: TreeIndex
  ): HTMLElement {
    const { treeState, selectedCollectionId, activeRequestId } = index;
    const element = document.createElement('div');
    element.className = 'collection-item';
    element.dataset.collectionId = collection.id;
    element.dataset.depth = String(depth);
    element.draggable = true;

    const baseIndent = 4;
    const indentPerLevel = 20;
    element.style.paddingLeft = depth * indentPerLevel + baseIndent + 'px';

    if (collection.id === selectedCollectionId) {
      element.classList.add('selected');
    }

    if (collection.type === 'folder') {
      element.classList.add('folder');
    }

    const contentWrapper = document.createElement('div');
    contentWrapper.className = 'collection-content';

    if (collection.type === 'folder') {
      const isExpanded = treeState.expandedFolders.has(collection.id);
      const toggle = createIconElement(
        isExpanded ? 'chevron-down' : 'chevron-right',
        {
          className: 'folder-toggle',
          title: isExpanded ? 'Collapse folder' : 'Expand folder',
        }
      );
      toggle.dataset.folderId = collection.id;
      contentWrapper.appendChild(toggle);
    } else {
      if (depth > 0) {
        const spacer = document.createElement('span');
        spacer.className = 'folder-spacer';
        contentWrapper.appendChild(spacer);
      }
    }

    // Add icon (only for folders, not for requests)
    if (collection.type === 'folder') {
      const isExpanded = treeState.expandedFolders.has(collection.id);
      const icon = createIconElement(
        isExpanded ? 'folder-open' : 'folder-closed',
        { className: 'collection-icon' }
      );
      contentWrapper.appendChild(icon);
    }

    // Add method badge for requests (no icon, just badge)
    if (collection.type === 'request' && collection.request) {
      const methodBadge = document.createElement('span');
      methodBadge.className = 'method-badge'; // Remove method-specific class
      methodBadge.textContent = collection.request.method;
      methodBadge.title = `${collection.request.method} request`;
      contentWrapper.appendChild(methodBadge);
      element.dataset.requestId = collection.request.id;

      if (collection.request.id === activeRequestId) {
        contentWrapper.appendChild(this.createActiveIndicator());
      }
    }

    const name = document.createElement('span');
    name.className = 'collection-name';
    name.textContent = collection.name;
    name.title = collection.name; // Add tooltip for full name

    if (
      treeState.searchTerm &&
      collection.name.toLowerCase().includes(treeState.searchTerm)
    ) {
      name.classList.add('search-highlight');
    }

    contentWrapper.appendChild(name);

    // Add empty indicator for folders with no children
    if (collection.type === 'folder') {
      if (!index.children.get(collection.id)?.length) {
        const emptyIndicator = document.createElement('span');
        emptyIndicator.className = 'empty-folder-indicator';
        emptyIndicator.textContent = '(empty)';
        contentWrapper.appendChild(emptyIndicator);
      }
    }

    element.appendChild(contentWrapper);

    const container = document.createElement('div');
    container.className = 'collection-container';
    container.appendChild(element);

    if (collection.type === 'folder') {
      const isExpanded = treeState.expandedFolders.has(collection.id);
      const isSearching = treeState.searchTerm.length > 0;

      if (isExpanded || isSearching) {
        const children = index.children.get(collection.id) ?? [];
        const matches = index.matches;
        const childrenToShow =
          isSearching && matches
            ? children.filter((child) => matches.has(child.id))
            : children;

        if (childrenToShow.length > 0) {
          const childrenContainer = document.createElement('div');
          childrenContainer.className = 'collection-children';

          childrenToShow.forEach((child) => {
            const childElement = this.createCollectionElement(
              child,
              depth + 1,
              index
            );
            childrenContainer.appendChild(childElement);
          });

          container.appendChild(childrenContainer);
        }
      }
    }

    return container;
  }

  showCreateMenu(
    event: MouseEvent,
    onCreateFolder: () => void,
    onCreateRequest: () => void
  ): void {
    const button = event.target as HTMLElement;
    const rect = button.getBoundingClientRect();

    const menu = document.createElement('div');
    menu.className = 'create-menu';
    menu.style.position = 'fixed';
    menu.style.left = rect.left + 'px';
    menu.style.top = rect.bottom + 4 + 'px';
    menu.style.zIndex = '10000';

    const createOptions = [
      {
        label: 'New Folder',
        icon: 'folder-closed' as const,
        action: onCreateFolder,
        description: 'Create a new folder',
      },
      {
        label: 'New Request',
        icon: 'file' as const,
        action: onCreateRequest,
        description: 'Create a new API request',
      },
    ];

    createOptions.forEach((option) => {
      const item = document.createElement('div');
      item.className = 'create-menu-item';

      const icon = createIconElement(option.icon, {
        style: {
          width: '14px',
          height: '14px',
          display: 'inline-block',
          flexShrink: '0',
        },
      });
      item.appendChild(icon);

      const label = document.createElement('span');
      label.textContent = option.label;
      label.style.fontWeight = '500';

      item.appendChild(label);
      item.title = option.description;

      item.addEventListener('click', () => {
        option.action();
        if (document.body.contains(menu)) {
          document.body.removeChild(menu);
        }
      });

      menu.appendChild(item);
    });

    document.body.appendChild(menu);

    const handleClickOutside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node) && e.target !== button) {
        if (document.body.contains(menu)) {
          document.body.removeChild(menu);
        }
        document.removeEventListener('click', handleClickOutside);
      }
    };

    setTimeout(() => {
      document.addEventListener('click', handleClickOutside);
    }, 0);
  }

  showContextMenu(
    event: MouseEvent,
    collection: Collection,
    actions: Array<{
      label: string;
      action: (() => void) | null;
      destructive?: boolean;
      icon?: IconName;
    }>
  ): void {
    // Remove any existing context menus
    const existingMenus = document.querySelectorAll('.context-menu');
    existingMenus.forEach((menu) => menu.remove());

    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.position = 'fixed';
    menu.style.zIndex = '10000';
    menu.style.visibility = 'hidden'; // Hide initially to measure dimensions

    actions.forEach((action) => {
      const item = document.createElement('div');

      if (action.label === '---') {
        item.className = 'context-menu-separator';
      } else {
        item.className = 'context-menu-item';
        if (action.destructive) {
          item.classList.add('destructive');
        }

        if (action.icon) {
          const iconSpan = document.createElement('span');
          iconSpan.className = 'context-menu-icon';
          iconSpan.innerHTML = iconHtml(action.icon);
          item.appendChild(iconSpan);
        }

        const labelSpan = document.createElement('span');
        labelSpan.className = 'context-menu-label';
        labelSpan.textContent = action.label;
        item.appendChild(labelSpan);

        if (action.action) {
          item.addEventListener('click', () => {
            action.action!();
            if (document.body.contains(menu)) {
              document.body.removeChild(menu);
            }
          });
        }
      }

      menu.appendChild(item);
    });

    document.body.appendChild(menu);

    // Position menu with boundary detection
    const menuRect = menu.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = event.clientX;
    let top = event.clientY;

    // Check right boundary
    if (left + menuRect.width > viewportWidth) {
      left = viewportWidth - menuRect.width - 8; // 8px padding
    }

    // Check bottom boundary
    if (top + menuRect.height > viewportHeight) {
      top = viewportHeight - menuRect.height - 8; // 8px padding
    }

    // Ensure menu doesn't go off the left or top edge
    left = Math.max(8, left);
    top = Math.max(8, top);

    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.style.visibility = 'visible';

    const handleClickOutside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node)) {
        if (document.body.contains(menu)) {
          document.body.removeChild(menu);
        }
        document.removeEventListener('click', handleClickOutside);
      }
    };

    // Handle escape key
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.body.contains(menu)) {
          document.body.removeChild(menu);
        }
        document.removeEventListener('keydown', handleEscape);
        document.removeEventListener('click', handleClickOutside);
      }
    };

    setTimeout(() => {
      document.addEventListener('click', handleClickOutside);
      document.addEventListener('keydown', handleEscape);
    }, 0);
  }
}
