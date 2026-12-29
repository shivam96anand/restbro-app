/** A titled checkbox list with a tri-state "select all" and a live count. */
export class SelectionPane {
  readonly element = document.createElement('section');
  private readonly list = document.createElement('div');
  private readonly count = document.createElement('span');
  private readonly inputs: { input: HTMLInputElement; ids: string[] }[] = [];

  constructor(
    title: string,
    private readonly allIds: string[],
    private readonly selected: ReadonlySet<string>,
    private readonly onToggle: (ids: string[], on: boolean) => void
  ) {
    this.element.className = 'import-dialog__pane';
    this.list.className = 'import-dialog__list';
    this.count.className = 'import-dialog__count';

    const heading = document.createElement('h3');
    heading.className = 'import-dialog__pane-title';
    heading.textContent = title;

    const selectAll = document.createElement('label');
    selectAll.className = 'import-dialog__select-all';
    selectAll.title = `Select or deselect all ${title.toLowerCase()}`;
    const input = this.createCheckbox(allIds);
    input.setAttribute('aria-label', `Select all ${title.toLowerCase()}`);
    selectAll.append(input, heading);

    const header = document.createElement('div');
    header.className = 'import-dialog__pane-header';
    header.append(selectAll, this.count);
    this.element.append(header, this.list);
  }

  /** `ids` are the items the row controls: one, or a folder's descendants. */
  addRow(ids: string[], content: Node[], level = 0): void {
    const row = document.createElement('label');
    row.className = 'import-dialog__row';
    row.style.setProperty('--level', String(level));
    row.append(this.createCheckbox(ids), ...content);
    this.list.appendChild(row);
  }

  sync(): void {
    for (const { input, ids } of this.inputs) {
      const present = ids.filter((id) => this.selected.has(id)).length;
      input.checked = present > 0 && present === ids.length;
      input.indeterminate = present > 0 && present < ids.length;
    }
    this.count.textContent = `${this.selected.size} of ${this.allIds.length} selected`;
  }

  private createCheckbox(ids: string[]): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => this.onToggle(ids, input.checked));
    this.inputs.push({ input, ids });
    return input;
  }
}
