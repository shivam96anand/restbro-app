import { bindFullscreenDialog } from './fullscreen-dialog';

/** Reuse the displayed editor and its complete selection/search state. A
 * second editor would double the work and memory for a large response. */
export function expandResponsePanel(
  panel: HTMLElement,
  onClose: () => void,
  preserveScroll?: () => (() => void) | undefined
): () => void {
  const position = document.createComment('response panel');
  panel.before(position);
  const modal = document.createElement('div');
  modal.className = 'json-fullscreen-modal';
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <div class="modal-title">Response - Full Screen</div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const restore = preserveScroll?.();
  modal.firstElementChild!.appendChild(panel);
  restore?.();
  return bindFullscreenDialog(modal, () => {
    const restore = preserveScroll?.();
    position.replaceWith(panel);
    restore?.();
    onClose();
    panel
      .querySelector<HTMLElement>('#enlarge-btn')
      ?.focus({ preventScroll: true });
  });
}
