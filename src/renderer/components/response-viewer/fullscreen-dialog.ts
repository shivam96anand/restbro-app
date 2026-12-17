import { createIconElement } from '../../utils/icons';

/** Give the response, XML and standalone JSON viewers the same dismissal behavior. */
export function bindFullscreenDialog(
  modal: HTMLElement,
  cleanup?: () => void
): () => void {
  const opener = document.activeElement;
  const dialog = modal.querySelector<HTMLElement>('.modal-content')!;
  const header = dialog.querySelector<HTMLElement>('.modal-header')!;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute(
    'aria-label',
    header.querySelector('.modal-title')!.textContent!
  );

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'close-btn';
  button.title = 'Close full screen (Esc)';
  button.setAttribute('aria-label', 'Close fullscreen response');
  button.setAttribute('aria-keyshortcuts', 'Escape');
  button.appendChild(createIconElement('close', { className: 'ui-icon--lg' }));
  (header.querySelector('.modal-actions') ?? header).appendChild(button);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', escape, true);
    cleanup?.();
    modal.remove();
    if (
      opener instanceof HTMLElement &&
      opener !== document.body &&
      opener.isConnected
    )
      opener.focus({ preventScroll: true });
  };
  // Capture before Monaco consumes Escape or the API shortcut cancels a send.
  // Let the innermost search, menu or export dialog handle its own Escape first.
  const escape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented)
      return;
    if (
      document.querySelector(
        '.export-modal-overlay, .response-history-dropdown-menu'
      ) ||
      modal.querySelector('.find-widget.visible, .context-view .monaco-menu') ||
      (event.target instanceof Element &&
        event.target.closest('.floating-search-bar'))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  window.addEventListener('keydown', escape, true);
  button.addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  button.focus({ preventScroll: true });
  return close;
}
