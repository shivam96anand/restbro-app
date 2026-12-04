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
    <div class="modal-content" role="dialog" aria-modal="true" aria-label="Fullscreen response">
      <div class="modal-header">
        <div class="modal-title">Response - Full Screen</div>
        <button type="button" class="close-btn" aria-label="Close fullscreen response">&times;</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  modal.firstElementChild!.appendChild(panel);
  const close = (): void => {
    position.replaceWith(panel);
    modal.remove();
    document.removeEventListener('keydown', escape);
    onClose();
    panel.querySelector<HTMLElement>('#enlarge-btn')?.focus();
  };
  const escape = (e: KeyboardEvent): void => {
    if (
      e.key === 'Escape' &&
      !e.defaultPrevented &&
      !document.querySelector('.export-modal-overlay')
    )
      close();
  };
  const button = modal.querySelector<HTMLButtonElement>('.close-btn')!;
  button.addEventListener('click', close);
  button.focus();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  document.addEventListener('keydown', escape);
  return close;
}
