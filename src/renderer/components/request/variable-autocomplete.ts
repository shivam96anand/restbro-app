/**
 * Variable Autocomplete - Provides suggestions when typing "{{" in input fields
 * Shows suggestions from folder variables, environment variables, and global variables
 */

import { Environment, Globals } from '../../../shared/types';
import {
  getAllVariables,
  filterOptions,
  variableCompletionAt,
  type AutocompleteOption,
} from './variable-options';

type VariableInput = HTMLInputElement | HTMLTextAreaElement;

let globalAutocompleteBox: HTMLDivElement | null = null;
let currentInputElement: VariableInput | null = null;
let selectedIndex = -1;
let filteredOptions: AutocompleteOption[] = [];

function onOutsideClick(event: Event): void {
  const target = event.target as Node;
  if (
    !currentInputElement?.contains(target) &&
    !globalAutocompleteBox?.contains(target)
  )
    removeAutocompleteBox();
}

/**
 * Removes the global autocomplete box if it exists
 */
function removeAutocompleteBox(): void {
  if (globalAutocompleteBox) {
    globalAutocompleteBox.remove();
    document.removeEventListener('click', onOutsideClick);
    globalAutocompleteBox = null;
    currentInputElement = null;
    selectedIndex = -1;
    filteredOptions = [];
  }
}

/**
 * Creates the autocomplete dropdown
 */
function createAutocompleteBox(
  inputElement: VariableInput,
  options: AutocompleteOption[]
): HTMLDivElement {
  const box = document.createElement('div');
  box.className = 'variable-autocomplete-box';

  if (options.length === 0) {
    const emptyItem = document.createElement('div');
    emptyItem.className = 'variable-autocomplete-item empty';
    emptyItem.textContent = 'No variables found';
    box.appendChild(emptyItem);
    return box;
  }

  options.forEach((option, index) => {
    const item = document.createElement('div');
    item.className = 'variable-autocomplete-item';
    if (index === selectedIndex) {
      item.classList.add('selected');
    }

    // Left side: Name + Value
    const leftSide = document.createElement('div');
    leftSide.className = 'variable-info';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'variable-name';
    nameSpan.textContent = option.name;

    // Badge inside name span
    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'variable-badge';
    badgeSpan.textContent = `[${option.source}]`;

    nameSpan.appendChild(badgeSpan);

    const valueSpan = document.createElement('span');
    valueSpan.className = 'variable-value';
    valueSpan.textContent = option.value;

    leftSide.appendChild(nameSpan);
    leftSide.appendChild(valueSpan);

    item.appendChild(leftSide);

    // Mouse click to select
    item.addEventListener('mousedown', (e) => {
      e.preventDefault(); // Prevent input blur
      selectOption(inputElement, option);
    });

    // Mouse hover to highlight
    item.addEventListener('mouseenter', () => {
      selectedIndex = index;
      updateSelection();
    });

    box.appendChild(item);
  });

  return box;
}

/**
 * Positions the autocomplete box below the input
 */
function positionAutocompleteBox(
  inputElement: VariableInput,
  box: HTMLDivElement
): void {
  const inputRect = inputElement.getBoundingClientRect();

  box.style.position = 'fixed';
  box.style.left = `${inputRect.left}px`;
  box.style.top = `${inputRect.bottom + 4}px`; // 4px gap below input
  box.style.width = `${inputRect.width}px`;
  box.style.zIndex = '10000';
}

/**
 * Updates the selected item highlighting
 */
function updateSelection(): void {
  if (!globalAutocompleteBox) return;

  const items = globalAutocompleteBox.querySelectorAll(
    '.variable-autocomplete-item:not(.empty)'
  );
  items.forEach((item, index) => {
    if (index === selectedIndex) {
      item.classList.add('selected');
      // Scroll into view if needed
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('selected');
    }
  });
}

/**
 * Selects an option and inserts it into the input
 */
function selectOption(
  inputElement: VariableInput,
  option: AutocompleteOption
): void {
  const context = variableCompletionAt(
    inputElement.value,
    inputElement.selectionStart ?? 0
  );
  if (!context) return;
  const token = `{{${option.reference}${context.fallback}}}`;
  inputElement.value =
    inputElement.value.slice(0, context.from) +
    token +
    inputElement.value.slice(context.to);
  const newCursorPos = context.from + token.length;
  inputElement.setSelectionRange(newCursorPos, newCursorPos);

  // Trigger input event to update highlighting
  inputElement.dispatchEvent(new Event('input', { bubbles: true }));

  // Close the autocomplete box
  removeAutocompleteBox();
}

/**
 * Shows or updates the autocomplete box
 */
export function showAutocomplete(
  inputElement: VariableInput,
  activeEnvironment: Environment | undefined,
  globals: Globals,
  folderVars: Record<string, string>
): void {
  const context = variableCompletionAt(
    inputElement.value,
    inputElement.selectionStart ?? 0
  );

  // If not in variable context, hide autocomplete
  if (!context) {
    removeAutocompleteBox();
    return;
  }

  // Get all variables
  const allOptions = getAllVariables(activeEnvironment, globals, folderVars);

  // Filter based on query
  filteredOptions = filterOptions(allOptions, context.query);

  // Remove existing box
  if (globalAutocompleteBox) {
    globalAutocompleteBox.remove();
  }

  // Reset selection
  selectedIndex = filteredOptions.length > 0 ? 0 : -1;

  // Create new box
  globalAutocompleteBox = createAutocompleteBox(inputElement, filteredOptions);
  document.body.appendChild(globalAutocompleteBox);
  document.addEventListener('click', onOutsideClick);

  // Position it
  positionAutocompleteBox(inputElement, globalAutocompleteBox);

  // Store current input
  currentInputElement = inputElement;
}

/**
 * Handles keyboard navigation
 */
export function handleAutocompleteKeydown(
  event: KeyboardEvent,
  inputElement: VariableInput
): boolean {
  if (currentInputElement !== inputElement || !globalAutocompleteBox)
    return false;
  if (!filteredOptions.length && event.key !== 'Escape') return false;

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, filteredOptions.length - 1);
      updateSelection();
      return true;

    case 'ArrowUp':
      event.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, 0);
      updateSelection();
      return true;

    case 'Enter':
      event.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < filteredOptions.length) {
        selectOption(inputElement, filteredOptions[selectedIndex]);
      }
      return true;

    case 'Tab':
      event.preventDefault();
      // Select first item or currently selected item
      const indexToSelect = selectedIndex >= 0 ? selectedIndex : 0;
      if (indexToSelect < filteredOptions.length) {
        selectOption(inputElement, filteredOptions[indexToSelect]);
      }
      return true;

    case 'Escape':
      event.preventDefault();
      removeAutocompleteBox();
      return true;

    default:
      return false;
  }
}

/**
 * Sets up autocomplete for an input element
 */
export function setupAutocomplete(
  inputElement: VariableInput,
  getContext: () => {
    activeEnvironment?: Environment;
    globals: Globals;
    folderVars: Record<string, string>;
  }
): void {
  // Prevent duplicate setup
  if ((inputElement as any).__autocompleteSetup) {
    return;
  }
  (inputElement as any).__autocompleteSetup = true;

  // Handle input changes
  const showChoices = () => {
    const context = getContext();
    showAutocomplete(
      inputElement,
      context.activeEnvironment,
      context.globals,
      context.folderVars
    );
  };
  inputElement.addEventListener('input', showChoices);
  inputElement.addEventListener('click', showChoices);

  // Handle keyboard navigation
  const keyboardTarget: HTMLElement = inputElement;
  keyboardTarget.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    handleAutocompleteKeydown(event, inputElement);
  });

  // Close on blur
  inputElement.addEventListener('blur', () => {
    // Delay to allow click events on autocomplete items
    setTimeout(() => {
      if (currentInputElement === inputElement) {
        removeAutocompleteBox();
      }
    }, 200);
  });
}

/**
 * Cleanup autocomplete (call when input is removed)
 */
export function cleanupAutocomplete(inputElement: VariableInput): void {
  if (currentInputElement === inputElement) {
    removeAutocompleteBox();
  }
  (inputElement as any).__autocompleteSetup = false;
}
