export class ResizeManager {
  private drag?: {
    handle: HTMLElement;
    panel: HTMLElement;
    otherPanel?: HTMLElement | null;
    axis: 'width' | 'height';
    startPointer: number;
    startSize: number;
    min: number;
    max: number;
    next: number;
  };
  private frame?: number;

  initialize(): void {
    document
      .querySelectorAll<HTMLElement>('.resize-handle')
      .forEach((handle) => {
        handle.addEventListener('mousedown', (event) =>
          this.startResize(event, handle)
        );
      });
    document.addEventListener('mousemove', (event) =>
      this.scheduleResize(event)
    );
    document.addEventListener('mouseup', (event) => {
      if (this.drag) {
        this.scheduleResize(event);
        this.stopResize();
      }
    });
    window.addEventListener('blur', () => this.stopResize());
    window.addEventListener('resize', () => this.rebalanceLayoutWidths());
  }

  /** Bind a divider in a dynamically mounted layout. Report the lower pane's share. */
  bindHorizontalSplit(
    handle: HTMLElement,
    container: HTMLElement,
    onPreview: (percent: number | null) => void,
    onCommit: (percent: number) => void
  ): () => void {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let offset = 0;
    const percentAt = (y: number) => {
      const bounds = container.getBoundingClientRect();
      const available = Math.max(1, bounds.height - handle.offsetHeight);
      return Math.round(100 * (1 - (y - bounds.top - offset) / available));
    };

    handle.addEventListener(
      'pointerdown',
      (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        offset = event.clientY - handle.getBoundingClientRect().top;
        handle.setPointerCapture(event.pointerId);
      },
      options
    );
    handle.addEventListener(
      'pointermove',
      (event) => {
        if (handle.hasPointerCapture(event.pointerId))
          onPreview(percentAt(event.clientY));
      },
      options
    );
    handle.addEventListener(
      'pointerup',
      (event) => {
        if (!handle.hasPointerCapture(event.pointerId)) return;
        onCommit(percentAt(event.clientY));
        handle.releasePointerCapture(event.pointerId);
      },
      options
    );
    handle.addEventListener(
      'lostpointercapture',
      () => onPreview(null),
      options
    );
    return () => listeners.abort();
  }

  private startResize(event: MouseEvent, handle: HTMLElement): void {
    if (event.button !== 0) return;
    const panel = handle.closest<HTMLElement>(
      '.collections-panel, .request-panel, .json-input-panel'
    );
    if (!panel) return;
    event.preventDefault();
    const type = handle.dataset.panel;
    const layout = panel.closest<HTMLElement>('.api-layout');
    const workspace = panel.closest<HTMLElement>('.workspace-area');
    const vertical =
      type === 'request' && workspace?.classList.contains('layout-vertical');
    const axis = vertical ? 'height' : 'width';
    const startSize = vertical ? panel.offsetHeight : panel.offsetWidth;
    let min: number, max: number;
    let otherPanel: HTMLElement | null = null;

    // Measure bounds once per drag. Pointer moves only write the latest size on a frame.
    if (vertical) {
      min = 150;
      max = workspace!.clientHeight - 150;
    } else if (type === 'request') {
      min = this.getMinWidth(panel, 300);
      const available = workspace?.clientWidth ?? window.innerWidth - 200;
      max =
        available -
        this.getMinWidth(layout?.querySelector('.response-panel') ?? null, 300);
    } else if (type === 'collections') {
      min = this.getMinWidth(panel, 200);
      max = this.getMaxWidth(panel, 400);
      if (layout) {
        const requestMin = this.getMinWidth(
          layout.querySelector('.request-panel'),
          300
        );
        const responseMin = this.getMinWidth(
          layout.querySelector('.response-panel'),
          300
        );
        const verticalLayout = layout.querySelector(
          '.workspace-area.layout-vertical'
        );
        const spaceForEditors = verticalLayout
          ? Math.max(300, requestMin, responseMin)
          : requestMin + responseMin;
        max = Math.min(max, layout.clientWidth - spaceForEditors);
      }
    } else if (type === 'json-input') {
      min = this.getMinWidth(panel, 250);
      otherPanel =
        panel.parentElement?.querySelector('.json-viewer-panel') ?? null;
      max =
        (panel.parentElement?.clientWidth ?? window.innerWidth) -
        this.getMinWidth(otherPanel, 300);
    } else {
      return;
    }

    this.drag = {
      handle,
      panel,
      otherPanel,
      axis,
      min,
      max: Math.max(min, max),
      startPointer: vertical ? event.clientY : event.clientX,
      startSize,
      next: startSize,
    };
    handle.classList.add('resizing');
    document.body.style.cursor = vertical ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
  }

  private scheduleResize(event: MouseEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const pointer = drag.axis === 'height' ? event.clientY : event.clientX;
    drag.next = this.clamp(
      drag.startSize + pointer - drag.startPointer,
      drag.min,
      drag.max
    );
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined;
      this.applyResize();
    });
  }

  private applyResize(): void {
    const drag = this.drag;
    if (!drag) return;
    drag.panel.style[drag.axis] = drag.next + 'px';
    drag.panel.style.flex = 'none';
    if (drag.otherPanel) {
      drag.otherPanel.style.width = `calc(100% - ${drag.next}px)`;
      drag.otherPanel.style.flex = 'none';
    }
  }

  private stopResize(): void {
    if (!this.drag) return;
    if (this.frame !== undefined) {
      cancelAnimationFrame(this.frame);
      this.frame = undefined;
      this.applyResize();
    }
    this.drag.handle.classList.remove('resizing');
    this.drag = undefined;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.dispatchEvent(new Event('resize'));
  }

  private rebalanceLayoutWidths(): void {
    const layout = document.querySelector('.api-layout') as HTMLElement | null;
    if (!layout) return;

    const collectionsPanel = layout.querySelector(
      '.collections-panel'
    ) as HTMLElement | null;
    const requestPanel = layout.querySelector(
      '.request-panel'
    ) as HTMLElement | null;
    const responsePanel = layout.querySelector(
      '.response-panel'
    ) as HTMLElement | null;
    if (!collectionsPanel || !requestPanel || !responsePanel) return;

    const layoutWidth = layout.clientWidth;
    const collectionsMinWidth = this.getMinWidth(collectionsPanel, 200);
    const collectionsMaxWidth = this.getMaxWidth(collectionsPanel, 500);
    const requestMinWidth = this.getMinWidth(requestPanel, 300);
    const responseMinWidth = this.getMinWidth(responsePanel, 300);

    const stacked = requestPanel.closest<HTMLElement>(
      '.workspace-area.layout-vertical'
    );
    const editorMinWidth = stacked
      ? Math.max(300, requestMinWidth, responseMinWidth)
      : requestMinWidth + responseMinWidth;
    const maxCollectionsByLayout = layoutWidth - editorMinWidth;
    const collectionsMax = Math.max(
      collectionsMinWidth,
      Math.min(collectionsMaxWidth, maxCollectionsByLayout)
    );
    if (collectionsPanel.offsetWidth > collectionsMax) {
      collectionsPanel.style.width = `${collectionsMax}px`;
      collectionsPanel.style.flex = 'none';
    }

    // Stacked panels take the full width. Their splitter owns height only.
    if (stacked) {
      const maxHeight = Math.max(150, stacked.clientHeight - 150);
      if (requestPanel.style.height && requestPanel.offsetHeight > maxHeight) {
        requestPanel.style.height = `${maxHeight}px`;
      }
      return;
    }
    const requestMax = Math.max(
      requestMinWidth,
      layoutWidth - collectionsPanel.offsetWidth - responseMinWidth
    );
    if (requestPanel.offsetWidth > requestMax) {
      requestPanel.style.width = `${requestMax}px`;
      requestPanel.style.flex = 'none';
    }
  }

  private getMinWidth(element: HTMLElement | null, fallback: number): number {
    if (!element) return fallback;
    const value = parseFloat(getComputedStyle(element).minWidth);
    return Number.isFinite(value) ? value : fallback;
  }

  private getMaxWidth(element: HTMLElement | null, fallback: number): number {
    if (!element) return fallback;
    const rawMaxWidth = getComputedStyle(element).maxWidth;
    if (rawMaxWidth === 'none') {
      return Number.POSITIVE_INFINITY;
    }
    const value = parseFloat(rawMaxWidth);
    return Number.isFinite(value) ? value : fallback;
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
  }
}

export const resizeManager = new ResizeManager();
