/**
 * Manager for variable tables (environments + globals).
 *
 * Renders a full-height table with a sticky column header, scrollable rows,
 * and a pinned "Add Variable" button. The VALUE column is the widest so long
 * URLs and tokens stay readable.
 */

import { action, node } from './controls';
import { editBulk } from './bulk-editor';
import { validVariableKey } from '../../../shared/environment-bulk';
import { attachThemedSelect } from '../../utils/themed-select';
import { Environment } from '../../../shared/types';
import { iconHtml } from '../../utils/icons';
import { DRAFT_PREFIX } from './environment-drafts';
import { EnvironmentDialogStyles } from './EnvironmentDialogStyles';

/**
 * Renames a key while keeping its position. Objects iterate in insertion
 * order, so a plain delete + re-add would move the row to the bottom of the
 * table while the user is editing it.
 */
function renameKeyPreservingOrder<T>(
  record: Record<string, T>,
  oldKey: string,
  newKey: string
): void {
  if (oldKey === newKey || !(oldKey in record)) return;
  const rebuilt: Record<string, T> = {};
  Object.keys(record).forEach((k) => {
    if (k === oldKey) rebuilt[newKey] = record[oldKey];
    else rebuilt[k] = record[k];
  });
  Object.keys(record).forEach((k) => delete record[k]);
  Object.assign(record, rebuilt);
}

/** Briefly highlight an input to explain a rejected edit. */
function flagInvalid(input: HTMLInputElement, message: string): void {
  const previousBorder = input.style.borderColor;
  input.style.borderColor = 'var(--error-color)';
  input.title = message;
  setTimeout(() => {
    input.style.borderColor = previousBorder;
    input.title = '';
  }, 2000);
}

interface VariableTableOptions {
  title: string;
  variables: Record<string, string>;
  descriptions: Record<string, string>;
  /** Per-variable secret flag (true = masked). Mutated in place. */
  secrets: Record<string, boolean>;
  disabled?: Record<string, boolean>;
  guardDelete?: (key: string) => Promise<boolean> | undefined;
  emptyText?: string;
  /** Fired after every edit that changes persisted data. */
  onChange?: () => void;
}

export class EnvironmentVariablesManager {
  /**
   * Renders the variables section for an environment.
   */
  static renderVariablesSection(
    selectedEnv: Environment,
    onChange?: () => void,
    guardDelete?: VariableTableOptions['guardDelete']
  ): HTMLDivElement {
    selectedEnv.variableDescriptions ??= {};
    selectedEnv.variableSecrets ??= {};
    return this.renderVariableTable({
      title: 'Variables',
      variables: selectedEnv.variables,
      descriptions: selectedEnv.variableDescriptions,
      secrets: selectedEnv.variableSecrets,
      disabled: (selectedEnv.variableDisabled ??= {}),
      guardDelete,
      onChange,
    });
  }

  /**
   * Generic variable table shared by environments and globals.
   * Mutates the provided `variables` / `descriptions` records in place.
   */
  static renderVariableTable(options: VariableTableOptions): HTMLDivElement {
    const {
      title,
      variables,
      descriptions,
      secrets,
      disabled = {},
      onChange,
    } = options;
    const emptyText =
      options.emptyText ??
      'No variables yet. Click "Add Variable" to create one.';

    const section = document.createElement('div');
    section.style.cssText = EnvironmentDialogStyles.varsSection;

    // Section header: title + live count
    const header = document.createElement('div');
    header.style.cssText = EnvironmentDialogStyles.varsHeader;

    const titleEl = document.createElement('div');
    titleEl.textContent = title;
    titleEl.style.cssText = EnvironmentDialogStyles.varsTitle;

    const countEl = document.createElement('div');
    countEl.style.cssText = EnvironmentDialogStyles.varsCount;

    header.appendChild(titleEl);
    header.appendChild(countEl);
    const search = node('input', 'env-filter');
    search.type = 'search';
    search.placeholder = 'Filter variables…';
    search.setAttribute('aria-label', 'Filter variables');
    const scope = {
      variables,
      variableDescriptions: descriptions,
      variableSecrets: secrets,
      variableDisabled: disabled,
    };
    const refresh = (): void => {
      render();
      onChange?.();
    };
    const filter = (): void => {
      const q = search.value.trim().toLowerCase();
      let count = 0;
      for (const row of Array.from(
        rowsBody.querySelectorAll<HTMLElement>('.env-row')
      )) {
        const inputs =
          row.querySelectorAll<HTMLInputElement>('input[placeholder]');
        const key = inputs[0].value;
        const match =
          !q ||
          [key, inputs[2].value, secrets[key] ? '' : inputs[1].value].some(
            (v) => v.toLowerCase().includes(q)
          );
        row.hidden = !match;
        if (match) count++;
      }
      countEl.textContent =
        (q ? count + ' / ' : '') + Object.keys(variables).length;
    };
    search.oninput = filter;
    header.append(
      search,
      action('JSON', () => editBulk(scope, 'JSON', refresh)),
      action('.env', () => editBulk(scope, '.env', refresh))
    );

    // Scroll container with a sticky header row and a rebuildable rows body
    const container = document.createElement('div');
    container.style.cssText = EnvironmentDialogStyles.varsContainer;

    container.appendChild(this.createHeaderRow());

    const rowsBody = document.createElement('div');
    rowsBody.style.cssText = EnvironmentDialogStyles.varsBody;
    container.appendChild(rowsBody);

    const render = (): void => {
      rowsBody.innerHTML = '';
      const keys = Object.keys(variables);
      countEl.textContent = `${keys.length}`;

      if (keys.length === 0) {
        const empty = document.createElement('div');
        empty.textContent = emptyText;
        empty.style.cssText = EnvironmentDialogStyles.varsEmpty;
        rowsBody.appendChild(empty);
        return;
      }

      keys.forEach((key) => {
        const row = this.createVariableRow(
          key,
          variables[key],
          variables,
          descriptions,
          secrets,
          disabled,
          render,
          onChange,
          options.guardDelete
        );
        rowsBody.appendChild(row);
      });
      filter();
    };

    render();

    // Pinned "Add Variable" button below the scroll area
    const addBtn = document.createElement('button');
    addBtn.textContent = '+ Add Variable';
    addBtn.style.cssText = EnvironmentDialogStyles.addVarButton;
    addBtn.addEventListener('mouseenter', () => {
      addBtn.style.background = 'rgba(var(--primary-color-rgb), 0.18)';
    });
    addBtn.addEventListener('mouseleave', () => {
      addBtn.style.background = 'rgba(var(--primary-color-rgb), 0.1)';
    });
    addBtn.addEventListener('click', () => {
      search.value = '';
      const newKey = this.createDraftKey(variables);
      variables[newKey] = '';
      descriptions[newKey] = '';
      render();
      container.scrollTop = container.scrollHeight;
      const lastRow = rowsBody.lastElementChild as HTMLElement | null;
      (
        lastRow?.querySelector(
          'input[placeholder=Key]'
        ) as HTMLInputElement | null
      )?.focus();
    });

    section.appendChild(header);
    section.appendChild(container);
    section.appendChild(addBtn);

    return section;
  }

  private static createHeaderRow(): HTMLDivElement {
    const headerRow = document.createElement('div');
    headerRow.style.cssText = EnvironmentDialogStyles.varHeaderRow;
    ['On', 'Key', 'Value', 'Description', 'Type', ''].forEach((labelText) => {
      const cell = document.createElement('div');
      cell.textContent = labelText;
      cell.style.cssText = EnvironmentDialogStyles.varHeaderCell;
      headerRow.appendChild(cell);
    });
    return headerRow;
  }

  /**
   * Creates a single variable row (key, value, description, type, delete).
   * The "Type" dropdown controls whether the value is treated as a secret.
   */
  private static createVariableRow(
    key: string,
    value: string,
    variables: Record<string, string>,
    descriptions: Record<string, string>,
    secrets: Record<string, boolean>,
    disabled: Record<string, boolean>,
    render: () => void,
    onChange?: () => void,
    guardDelete?: VariableTableOptions['guardDelete']
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'env-row';
    row.style.cssText = EnvironmentDialogStyles.varRow;
    row.addEventListener('mouseenter', () => {
      row.style.background = 'rgba(255, 255, 255, 0.02)';
    });
    row.addEventListener('mouseleave', () => {
      row.style.background = 'transparent';
    });

    // Tracks renames so the value/description listeners keep writing to the
    // right record without the table being rebuilt underneath the user.
    let currentKey = key;
    let isDraftRow = currentKey.startsWith(DRAFT_PREFIX);

    const keyInput = this.createInput(
      isDraftRow ? '' : currentKey,
      'Key',
      EnvironmentDialogStyles.varInput
    );
    const isSecret = secrets[currentKey] === true;
    const valueInput = this.createInput(
      value,
      'Value',
      isSecret
        ? EnvironmentDialogStyles.varInputSecret
        : EnvironmentDialogStyles.varInput
    );
    const valueCell = isSecret ? this.wrapSecretValue(valueInput) : valueInput;
    const descriptionInput = this.createInput(
      descriptions[currentKey] || '',
      'Description',
      EnvironmentDialogStyles.varInputDescription
    );

    const typeSelect = this.createTypeSelect(isSecret, (nextSecret) => {
      if (nextSecret) {
        secrets[currentKey] = true;
      } else {
        delete secrets[currentKey];
      }
      render();
      onChange?.();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.innerHTML = iconHtml('close');
    deleteBtn.style.cssText = EnvironmentDialogStyles.deleteVarButton;
    deleteBtn.title = 'Delete variable';
    deleteBtn.addEventListener('mouseenter', () => {
      deleteBtn.style.background = 'rgba(var(--error-color-rgb), 0.18)';
    });
    deleteBtn.addEventListener('mouseleave', () => {
      deleteBtn.style.background = 'rgba(var(--error-color-rgb), 0.08)';
    });
    deleteBtn.addEventListener('click', async () => {
      const pending = guardDelete?.(currentKey);
      if (pending && !(await pending)) return;
      delete variables[currentKey];
      delete descriptions[currentKey];
      delete secrets[currentKey];
      delete disabled[currentKey];
      render();
      onChange?.();
    });

    // Rename on blur, in place. Re-rendering here would destroy the input the
    // user is moving focus into, losing both the focus and the next keystrokes.
    keyInput.addEventListener('blur', () => {
      const nextKey = keyInput.value.trim();

      if (!nextKey) {
        // A never-named draft row is left alone; it is stripped on save.
        if (isDraftRow) return;
        if (guardDelete) {
          keyInput.value = currentKey;
          deleteBtn.click();
          return;
        }
        delete variables[currentKey];
        delete descriptions[currentKey];
        delete secrets[currentKey];
        delete disabled[currentKey];
        render();
        onChange?.();
        return;
      }

      if (nextKey === currentKey) return;
      if (!validVariableKey(nextKey)) {
        keyInput.value = isDraftRow ? '' : currentKey;
        flagInvalid(
          keyInput,
          'Use letters, digits, underscores, dots and hyphens.'
        );
        return;
      }

      if (Object.prototype.hasOwnProperty.call(variables, nextKey)) {
        keyInput.value = isDraftRow ? '' : currentKey;
        flagInvalid(keyInput, `"${nextKey}" already exists in this list.`);
        return;
      }

      renameKeyPreservingOrder(variables, currentKey, nextKey);
      renameKeyPreservingOrder(descriptions, currentKey, nextKey);
      renameKeyPreservingOrder(secrets, currentKey, nextKey);
      renameKeyPreservingOrder(disabled, currentKey, nextKey);
      currentKey = nextKey;
      isDraftRow = false;
      onChange?.();
    });

    valueInput.addEventListener('input', () => {
      variables[currentKey] = valueInput.value;
      onChange?.();
    });
    descriptionInput.addEventListener('input', () => {
      descriptions[currentKey] = descriptionInput.value;
      onChange?.();
    });

    const toggle = node('input');
    toggle.type = 'checkbox';
    toggle.title = 'Enable variable';
    toggle.setAttribute('aria-label', 'Enable variable');
    toggle.checked = !disabled[currentKey];
    toggle.onchange = (): void => {
      if (toggle.checked) delete disabled[currentKey];
      else disabled[currentKey] = true;
      onChange?.();
    };
    row.append(toggle);
    row.appendChild(keyInput);
    row.appendChild(valueCell);
    row.appendChild(descriptionInput);
    row.appendChild(typeSelect);
    row.appendChild(deleteBtn);

    return row;
  }

  /**
   * Builds the per-row "Type" dropdown (Default / Secret). Choosing "Secret"
   * masks the value input; choosing "Default" reveals it.
   */
  private static createTypeSelect(
    isSecret: boolean,
    onChange: (nextSecret: boolean) => void
  ): HTMLSelectElement {
    const select = document.createElement('select');
    select.title = 'Variable type';
    select.style.cssText = EnvironmentDialogStyles.typeSelect;

    const defaultOption = document.createElement('option');
    defaultOption.value = 'default';
    defaultOption.textContent = 'Default';

    const secretOption = document.createElement('option');
    secretOption.value = 'secret';
    secretOption.textContent = 'Secret';

    select.appendChild(defaultOption);
    select.appendChild(secretOption);
    select.value = isSecret ? 'secret' : 'default';

    select.addEventListener('change', () => {
      onChange(select.value === 'secret');
    });
    select.addEventListener('focus', () => {
      select.style.borderColor = 'var(--primary-color)';
    });
    select.addEventListener('blur', () => {
      select.style.borderColor = 'rgba(255, 255, 255, 0.08)';
    });

    attachThemedSelect(select);
    return select;
  }

  /**
   * Creates a text input with the shared focus/blur highlight behaviour.
   */
  private static createInput(
    value: string,
    placeholder: string,
    cssText: string
  ): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.style.cssText = cssText;
    input.addEventListener('focus', () => {
      input.style.borderColor = 'var(--primary-color)';
      input.style.boxShadow = '0 0 0 2px rgba(var(--primary-color-rgb), 0.12)';
    });
    input.addEventListener('blur', () => {
      input.style.borderColor = 'rgba(255, 255, 255, 0.08)';
      input.style.boxShadow = 'none';
    });
    return input;
  }

  /**
   * Masks a secret value input and adds a reveal (eye) toggle. The reveal state
   * is per-row and resets whenever the table re-renders (it is never persisted).
   */
  private static wrapSecretValue(valueInput: HTMLInputElement): HTMLDivElement {
    valueInput.type = 'password';
    valueInput.autocomplete = 'off';

    const wrap = document.createElement('div');
    wrap.style.cssText = EnvironmentDialogStyles.valueWrap;
    wrap.appendChild(valueInput);

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.innerHTML = iconHtml('eye');
    eyeBtn.title = 'Show value';
    eyeBtn.style.cssText = EnvironmentDialogStyles.eyeButton;
    eyeBtn.addEventListener('mouseenter', () => {
      eyeBtn.style.color = 'var(--text-primary)';
      eyeBtn.style.background = 'rgba(255, 255, 255, 0.06)';
    });
    eyeBtn.addEventListener('mouseleave', () => {
      eyeBtn.style.color = 'var(--text-secondary)';
      eyeBtn.style.background = 'transparent';
    });
    eyeBtn.addEventListener('click', () => {
      const revealed = valueInput.type === 'text';
      valueInput.type = revealed ? 'password' : 'text';
      eyeBtn.innerHTML = iconHtml(revealed ? 'eye' : 'eye-off');
      eyeBtn.title = revealed ? 'Show value' : 'Hide value';
    });
    wrap.appendChild(eyeBtn);

    return wrap;
  }

  private static createDraftKey(existing: Record<string, string>): string {
    let draftKey = `${DRAFT_PREFIX}${crypto.randomUUID()}`;
    while (draftKey in existing) {
      draftKey = `${DRAFT_PREFIX}${crypto.randomUUID()}`;
    }
    return draftKey;
  }
}
