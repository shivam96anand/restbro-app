/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { ResizeManager } from '../resize-manager';

it('applies the latest drag position once per frame and flushes release in either layout', () => {
  document.body.innerHTML = `
    <div class="api-layout">
      <div class="collections-panel"></div>
      <div class="workspace-area">
        <div class="request-panel"><div class="resize-handle" data-panel="request"></div></div>
        <div class="response-panel"></div>
      </div>
    </div>`;
  const workspace = document.querySelector<HTMLElement>('.workspace-area')!;
  const panel = document.querySelector<HTMLElement>('.request-panel')!;
  const handle = document.querySelector<HTMLElement>('.resize-handle')!;
  Object.defineProperty(workspace.parentElement!, 'clientWidth', {
    value: 1200,
  });
  Object.defineProperty(workspace, 'clientWidth', { value: 950 });
  Object.defineProperty(workspace, 'clientHeight', { value: 700 });
  const readWidth = vi.fn(() => 450);
  Object.defineProperty(panel, 'offsetWidth', { get: readWidth });
  Object.defineProperty(panel, 'offsetHeight', { get: () => 350 });
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const cancel = vi
    .spyOn(window, 'cancelAnimationFrame')
    .mockImplementation(() => {});
  function mouse(type: string, x: number, y: number) {
    (type === 'mousedown' ? handle : document).dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })
    );
  }
  try {
    new ResizeManager().initialize();
    mouse('mousedown', 450, 50);
    mouse('mousemove', 460, 50);
    mouse('mousemove', 475, 50);
    expect(frame).toHaveBeenCalledTimes(1);
    expect(readWidth).toHaveBeenCalledTimes(1);
    expect(panel.style.width).toBe('');
    frame.mock.calls[0][0](0);
    expect(panel.style.width).toBe('475px');
    mouse('mouseup', 480, 50);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(panel.style.width).toBe('480px');

    workspace.classList.add('layout-vertical');
    panel.style.width = '';
    mouse('mousedown', 100, 350);
    mouse('mousemove', 550, 400);
    mouse('mouseup', 600, 650);
    expect(panel.style.height).toBe('550px');
    expect(panel.style.width).toBe('');
    expect(document.body.style.cursor).toBe('');
  } finally {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  }
});
