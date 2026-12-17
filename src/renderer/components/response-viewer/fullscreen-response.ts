import { bindFullscreenDialog } from './fullscreen-dialog';

/** Reuse the displayed editor and its complete selection/search state. A
 * second editor would double the work and memory for a large response. */
export function expandResponsePanel(
  panel: HTMLElement,
  onClose: () => void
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
  modal.firstElementChild!.appendChild(panel);
  return bindFullscreenDialog(modal, () => {
    position.replaceWith(panel);
    onClose();
    panel
      .querySelector<HTMLElement>('#enlarge-btn')
      ?.focus({ preventScroll: true });
  });
}
