import type { Collection, Environment } from '../../../shared/types';
import { createIconElement } from '../../utils/icons';
import {
  ImportPreview,
  buildImportPayload,
  collectRequestIds,
  filterTree,
  setEnvironmentSelected,
} from './import-selection';
import { SelectionPane } from './import-selection-pane';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = ''
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export class ImportDialog {
  constructor(
    private readonly onImport: (preview: ImportPreview) => Promise<boolean>
  ) {}

  async show(preview: ImportPreview): Promise<void> {
    return new Promise((resolve) => {
      const { rootFolder, environments } = preview;
      const allRequestIds = collectRequestIds(rootFolder);
      const allEnvironmentIds = environments.map((env) => env.id);
      const requestIds = new Set(allRequestIds);
      const environmentIds = new Set(allEnvironmentIds);
      const hasChoices = allRequestIds.length + allEnvironmentIds.length > 0;

      const overlay = el('div', 'import-dialog-overlay');
      const dialog = el('div', 'import-dialog');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Import Preview');

      const header = el('div', 'import-dialog__header');
      header.append(
        el('h2', 'import-dialog__title', 'Import Preview'),
        el('div', 'import-dialog__subtitle', preview.name)
      );

      const body = el('div', 'import-dialog__body');
      const status = el('div', 'import-dialog__status');
      status.setAttribute('aria-live', 'polite');
      const cancelBtn = el('button', 'import-dialog__btn', 'Cancel');
      const importBtn = el(
        'button',
        'import-dialog__btn import-dialog__btn--primary',
        'Import'
      );
      cancelBtn.type = importBtn.type = 'button';

      const panes: SelectionPane[] = [];
      const refresh = (): void => {
        panes.forEach((pane) => pane.sync());
        const parts = [
          requestIds.size && plural(requestIds.size, 'request'),
          environmentIds.size && plural(environmentIds.size, 'environment'),
        ].filter(Boolean);
        importBtn.disabled = hasChoices && parts.length === 0;
        status.textContent = parts.length
          ? `Will import ${parts.join(' and ')}`
          : hasChoices
            ? 'Select at least one request or environment'
            : 'This file has no requests or environments';
      };

      if (rootFolder && allRequestIds.length > 0) {
        const pane = new SelectionPane(
          'Requests',
          allRequestIds,
          requestIds,
          (ids, on) => {
            ids.forEach((id) =>
              on ? requestIds.add(id) : requestIds.delete(id)
            );
            refresh();
          }
        );
        this.renderRequests(pane, rootFolder, new Set(allRequestIds));
        panes.push(pane);
      }

      if (environments.length > 0) {
        const pane = new SelectionPane(
          'Environments',
          allEnvironmentIds,
          environmentIds,
          (ids, on) => {
            ids.forEach((id) =>
              setEnvironmentSelected(environments, environmentIds, id, on)
            );
            refresh();
          }
        );
        this.renderEnvironments(pane, environments);
        panes.push(pane);
      }

      if (panes.length > 1) dialog.classList.add('import-dialog--split');
      body.append(...panes.map((pane) => pane.element));
      body.hidden = panes.length === 0;

      const close = (): void => {
        overlay.remove();
        resolve();
      };
      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
      });

      importBtn.addEventListener('click', async () => {
        importBtn.disabled = true;
        importBtn.textContent = 'Importing...';
        const success = await this.onImport(
          buildImportPayload(preview, requestIds, environmentIds)
        );
        if (success) {
          close();
        } else {
          importBtn.textContent = 'Import';
          refresh();
        }
      });

      const footer = el('div', 'import-dialog__footer');
      footer.append(status, cancelBtn, importBtn);
      dialog.append(header, body, footer);
      overlay.appendChild(dialog);
      refresh();
      document.body.appendChild(overlay);
    });
  }

  private renderRequests(
    pane: SelectionPane,
    root: Collection,
    allIds: ReadonlySet<string>
  ): void {
    const addItem = (item: Collection, level: number): void => {
      const isFolder = item.type === 'folder';
      const name = el('span', 'import-dialog__name', item.name);
      name.title = item.name;
      const content: Node[] = [
        createIconElement(isFolder ? 'folder' : 'file', {
          style: { width: '14px', height: '14px' },
        }),
        name,
      ];
      if (!isFolder) {
        content.push(el('span', 'method-badge', item.request?.method || 'GET'));
      }
      pane.addRow(collectRequestIds(item), content, level);
      item.children?.forEach((child) => addItem(child, level + 1));
    };

    // Folders without requests are never imported, so leave them out here too.
    const tree = filterTree(root, allIds);
    if (tree) addItem(tree, 0);
  }

  private renderEnvironments(
    pane: SelectionPane,
    environments: Environment[]
  ): void {
    for (const env of environments) {
      const parent = environments.find((other) => other.id === env.parentId);
      const variables = plural(
        Object.keys(env.variables || {}).length,
        'variable'
      );
      const text = el('span', 'import-dialog__env');
      text.append(
        el('span', 'import-dialog__env-name', env.name),
        el(
          'span',
          'import-dialog__meta',
          parent ? `${variables} · inherits ${parent.name}` : variables
        )
      );
      pane.addRow(
        [env.id],
        [
          createIconElement('globe', {
            style: { width: '14px', height: '14px' },
          }),
          text,
        ]
      );
    }
  }
}
