import {
  ApiResponse,
  RequestMode,
  ResponseViewState,
} from '../../shared/types';
import { ResponseState, ResponseManagerConfig } from '../types/response-types';
import { ResponseViewer } from './response-viewer/ResponseViewer';
import { ResponseTabs } from './response-viewer/ResponseTabs';
import { ResponseActions } from './response-viewer/ResponseActions';
import { ResponseControlsBar } from './response-viewer/ResponseControlsBar';

export class ResponseManager {
  private viewer!: ResponseViewer;
  private tabs!: ResponseTabs;
  private actions!: ResponseActions;
  private controlsBar!: ResponseControlsBar;
  private state: ResponseState;
  private container: HTMLElement;
  private loadingElement: HTMLElement | null = null;
  private loadingElements: HTMLElement[] = [];
  private loadingTimers: HTMLElement[] = [];
  private loadingStartTime: number = 0;
  private loadingTimerInterval: number | null = null;
  private currentRequestId: string = 'default';
  private displayRevision = 0;
  private pendingRequests = new Map<
    string,
    { startTime: number; mode: RequestMode }
  >();
  private activeTabRequestId: string | null = null;
  private activeTabRequestMode: RequestMode = 'rest';

  constructor(container: HTMLElement) {
    this.container = container;
    this.state = {
      currentResponse: null,
      activeTab: 'body',
      searchQuery: '',
      viewPreferences: {},
      isFloatingSearchVisible: false,
    };

    this.initializeComponents();
  }

  private initializeComponents(): void {
    const config: ResponseManagerConfig = {
      viewerConfig: {
        prettyConfig: {},
        rawConfig: { wrapLines: true, fontSize: 12 },
        headersConfig: { showSize: true, groupByType: false },
      },
      tabsConfig: {
        defaultTab: 'body',
        enabledTabs: ['body', 'headers', 'meta'],
      },
      exportConfig: {
        defaultFormat: 'json',
        enabledFormats: ['json', 'text', 'csv'],
      },
      searchConfig: {
        caseSensitive: false,
        regex: false,
      },
    };

    this.viewer = new ResponseViewer(this.container, config.viewerConfig);
    this.tabs = new ResponseTabs(this.container, config.tabsConfig);
    this.actions = new ResponseActions(this.container);
    this.controlsBar = new ResponseControlsBar(this.viewer);

    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.tabs.onTabChange((tab) => this.handleTabChange(tab));
    this.tabs.onSearch(() => this.toggleMonacoSearch());
    this.tabs.onCopy(() => this.copyJsonResponse());
    this.tabs.onExport(() => this.exportJsonResponse());

    this.actions.onFullscreen(() => this.toggleFullscreen());
    this.actions.onCollapse(() => this.collapseAll());
    this.actions.onExpand(() => this.expandAll());
    this.actions.onScrollTop(() => this.scrollToTop());
    this.actions.onScrollBottom(() => this.scrollToBottom());
    this.actions.onClear(() => this.handleClearRequested());
    this.actions.onAskAi(() => this.handleAskAI());
    this.actions.onOpenInNotepad(() => this.openResponseInNotepad());

    this.listenToResponses();
    this.listenToTabChanges();
    this.listenForSearchTrigger();
    this.listenForViewerModeChanges();
    this.listenForLargeJsonPreferenceChanges();
  }

  selectedText(): string {
    const selection = window.getSelection();
    if (
      selection?.anchorNode &&
      document
        .querySelector('.response-section.active')
        ?.contains(selection.anchorNode) &&
      !selection.isCollapsed
    )
      return selection.toString();
    return this.state.activeTab === 'body' ? this.viewer.selectedText() : '';
  }

  initialize(): void {
    // Backward compatibility - components are initialized in constructor now
  }

  private handleTabChange(tab: string): void {
    this.state.activeTab = tab;
    this.viewer.switchTab(tab);
    this.controlsBar.setActiveTab(tab);
    this.actions.updateVisibility(
      this.state.currentResponse,
      tab,
      this.viewer.isJsonBody(),
      this.viewer.isXmlBody(),
      this.viewer.canFold()
    );
  }

  private listenToResponses(): void {
    document.addEventListener('request-sending', (e: Event) => {
      const customEvent = e as CustomEvent;
      const startTime = customEvent.detail.timestamp;
      const requestId = customEvent.detail.requestId;

      if (!requestId) return;
      const mode = customEvent.detail.requestMode ?? this.activeTabRequestMode;
      this.pendingRequests.set(requestId, { startTime, mode });
      if (
        requestId === this.activeTabRequestId &&
        mode === this.activeTabRequestMode
      ) {
        this.showLoadingState(startTime);
      }
    });

    document.addEventListener('response-received', async (e: Event) => {
      const customEvent = e as CustomEvent;
      const response = customEvent.detail.response;
      const requestId = customEvent.detail.request?.id;
      if (
        this.finishPendingRequest(requestId, customEvent.detail.requestMode)
      ) {
        this.hideLoadingState();
        await this.displayResponse(response, this.activeTabRequestMode);
      }
    });

    document.addEventListener('request-failed', (e: Event) => {
      const customEvent = e as CustomEvent;
      const requestId = customEvent.detail.requestId;

      if (this.finishPendingRequest(requestId)) {
        this.hideLoadingState();
        this.state.currentResponse = null;
        this.viewer.clear();
        this.actions.hide();
        this.tabs.setPrevResponsesContext(this.activeTabRequestId, null);
      }
    });

    // View a previous response in the response viewer without adding it to
    // history or overwriting the tab's stored response.
    document.addEventListener('display-previous-response', async (e: Event) => {
      const customEvent = e as CustomEvent;
      const response = customEvent.detail?.response;
      if (response) {
        this.hideLoadingState();
        await this.displayResponse(response, this.activeTabRequestMode);
      }
    });

    document.addEventListener('request-cancelled', (e: Event) => {
      const customEvent = e as CustomEvent;
      const requestId = customEvent.detail.requestId;

      if (this.finishPendingRequest(requestId)) {
        this.handleRequestCancelled();
      }
    });

    // When the user toggles REST <-> SOAP the previously displayed response is
    // no longer meaningful for the new protocol. The tabs subsystem stashes it
    // per-mode and emits `mode-response-restored` with whatever response was
    // previously captured for the mode we're entering (or none). Show that
    // response so switching back to a mode restores its earlier result instead
    // of silently discarding it.
    document.addEventListener('mode-response-restored', async (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const requestId = detail.requestId as string | undefined;

      // Ignore swaps for tabs other than the one currently on screen.
      if (requestId && requestId !== this.activeTabRequestId) return;

      this.activeTabRequestMode = (detail.requestMode as RequestMode) || 'rest';

      const response = detail.response as ApiResponse | undefined;
      const viewState = detail.responseViewState as
        | ResponseViewState
        | undefined;

      await this.restoreResponse(response, viewState);
    });
  }

  private finishPendingRequest(
    requestId?: string,
    sentMode?: RequestMode
  ): boolean {
    if (!requestId) return false;
    const mode =
      sentMode ??
      this.pendingRequests.get(requestId)?.mode ??
      this.activeTabRequestMode;
    this.pendingRequests.delete(requestId);
    return (
      requestId === this.activeTabRequestId &&
      mode === this.activeTabRequestMode
    );
  }

  private async restoreResponse(
    response?: ApiResponse,
    viewState?: ResponseViewState
  ): Promise<void> {
    this.viewer.suspendPrettyView();
    this.viewer.setLargeJsonPrettySelection(
      this.currentRequestId,
      viewState?.largeJsonPrettyResponseTimestamp
    );
    this.viewer.setMonacoViewStateSelection(
      this.currentRequestId,
      viewState?.monacoViewStateResponseTimestamp,
      viewState?.monacoViewState
    );
    const pending = this.activeTabRequestId
      ? this.pendingRequests.get(this.activeTabRequestId)
      : undefined;
    if (pending?.mode === this.activeTabRequestMode) {
      this.showLoadingState(pending.startTime);
    } else if (response) {
      this.hideLoadingState();
      await this.displayResponse(response, this.activeTabRequestMode);
    } else {
      this.clearResponse();
    }
  }

  private listenToTabChanges(): void {
    document.addEventListener('tab-changed', async (e: Event) => {
      this.persistCurrentResponseViewState();

      const customEvent = e as CustomEvent;
      const activeTab = customEvent.detail.activeTab;

      if (activeTab) {
        this.activeTabRequestId = activeTab.request?.id || null;
        this.activeTabRequestMode = (activeTab.requestMode ||
          'rest') as RequestMode;
        this.currentRequestId = activeTab.id || 'default';
        await this.restoreResponse(
          activeTab.response,
          activeTab.responseViewState
        );
      } else {
        this.activeTabRequestId = null;
        this.activeTabRequestMode = 'rest';
        this.currentRequestId = 'default';
        this.viewer.setLargeJsonPrettySelection('default');
        this.viewer.setMonacoViewStateSelection('default');
        this.clearResponse();
      }
    });
  }

  private listenForSearchTrigger(): void {
    document.addEventListener('trigger-response-search', () => {
      if (this.state.currentResponse) {
        this.toggleMonacoSearch();
      }
    });
  }

  private listenForViewerModeChanges(): void {
    document.addEventListener('response-viewer-mode-changed', () => {
      this.actions.updateVisibility(
        this.state.currentResponse,
        this.state.activeTab,
        this.viewer.isJsonBody(),
        this.viewer.isXmlBody(),
        this.viewer.canFold()
      );
      this.tabs.updateActionButtons(
        !!this.state.currentResponse,
        this.viewer.isJsonBody(),
        this.viewer.isXmlBody(),
        this.viewer.canSearch()
      );
    });
  }

  private listenForLargeJsonPreferenceChanges(): void {
    document.addEventListener(
      'response-large-json-pretty-selected',
      (e: Event) => {
        const customEvent = e as CustomEvent;
        const tabId = customEvent.detail?.tabId as string | undefined;
        const responseTimestamp = customEvent.detail?.responseTimestamp as
          | number
          | undefined;

        if (!tabId || typeof responseTimestamp !== 'number') return;
        if (!this.activeTabRequestId) return;

        document.dispatchEvent(
          new CustomEvent('response-view-preference-updated', {
            detail: {
              tabId,
              requestId: this.activeTabRequestId,
              responseViewState: {
                largeJsonPrettyResponseTimestamp:
                  customEvent.detail.selected === false
                    ? undefined
                    : responseTimestamp,
              },
            },
          })
        );
      }
    );
  }

  private persistCurrentResponseViewState(): void {
    if (!this.activeTabRequestId || this.currentRequestId === 'default') return;

    const monacoSnapshot = this.viewer.captureMonacoViewState();
    if (!monacoSnapshot) return;

    document.dispatchEvent(
      new CustomEvent('response-view-preference-updated', {
        detail: {
          tabId: this.currentRequestId,
          requestId: this.activeTabRequestId,
          responseViewState: {
            monacoViewStateResponseTimestamp: monacoSnapshot.responseTimestamp,
            monacoViewState: monacoSnapshot.viewState,
          },
        },
      })
    );
  }

  private async displayResponse(
    response: ApiResponse,
    requestMode: RequestMode = 'rest'
  ): Promise<void> {
    const revision = ++this.displayRevision;
    this.state.currentResponse = response;
    this.viewer.setRequestId(this.currentRequestId);
    await this.viewer.displayResponse(response, requestMode);
    if (
      revision !== this.displayRevision ||
      this.state.currentResponse !== response
    )
      return;
    this.tabs.updateTabs(response);
    this.tabs.setPrevResponsesContext(this.activeTabRequestId, response);
    this.tabs.updateActionButtons(
      true,
      this.viewer.isJsonBody(),
      this.viewer.isXmlBody(),
      this.viewer.canSearch()
    );
    this.actions.updateVisibility(
      response,
      this.state.activeTab,
      this.viewer.isJsonBody(),
      this.viewer.isXmlBody(),
      this.viewer.canFold()
    );
  }

  getCurrentResponse(): ApiResponse | null {
    return this.state.currentResponse;
  }

  /**
   * User pressed "Clear". Besides wiping the panel we tell the tabs subsystem
   * to forget the tab's stored response, otherwise switching tabs and coming
   * back re-displays it. The response is still reachable from the
   * previous-responses dropdown, which reads from history.
   */
  private handleClearRequested(): void {
    const requestId = this.activeTabRequestId;
    this.clearResponse();

    if (requestId) {
      document.dispatchEvent(
        new CustomEvent('response-cleared', { detail: { requestId } })
      );
    }
  }

  clearResponse(): void {
    this.state.currentResponse = null;
    this.viewer.clear();
    this.actions.hide();
    this.tabs.updateActionButtons(false, false);
    // Keep the request context so the previous-responses dropdown stays
    // available — a cleared panel can still be repopulated from history.
    this.tabs.setPrevResponsesContext(this.activeTabRequestId, null);
    this.hideLoadingState();
  }

  private showLoadingState(startTime: number): void {
    ++this.displayRevision;
    this.state.currentResponse = null;
    this.loadingStartTime = startTime;
    this.hideLoadingState();

    // Hide any existing response
    this.viewer.clear();
    this.actions.hide();
    this.tabs.updateActionButtons(false, false);

    ['response-body', 'response-headers'].forEach((sectionId) => {
      const section = this.container.querySelector(`#${sectionId}`);
      if (!section) {
        console.error(
          `${sectionId} element not found - spinner cannot be displayed`
        );
        return;
      }

      const { wrapper, timer } = this.createLoadingOverlay();
      section.innerHTML = '';
      section.appendChild(wrapper);
      this.loadingElements.push(wrapper);
      this.loadingTimers.push(timer);
    });

    this.loadingElement = this.loadingElements[0] || null;

    // Start timer
    this.loadingTimerInterval = window.setInterval(() => {
      const elapsed = (Date.now() - this.loadingStartTime) / 1000;
      this.loadingTimers.forEach((timer) => {
        timer.textContent = `${elapsed.toFixed(1)}s`;
      });
    }, 100);

    this.ensureSpinnerAnimation();
  }

  private createLoadingOverlay(): { wrapper: HTMLElement; timer: HTMLElement } {
    const wrapper = document.createElement('div');
    wrapper.className = 'response-loading-overlay';
    wrapper.style.cssText = `
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      width: 100%;
      color: var(--text-secondary);
      font-size: 14px;
    `;

    const spinner = document.createElement('div');
    spinner.className = 'response-loading-spinner';
    spinner.style.cssText = `
      width: 40px;
      height: 40px;
      border: 3px solid var(--border-color);
      border-top-color: var(--primary-color);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin-bottom: 16px;
    `;

    const statusText = document.createElement('div');
    statusText.textContent = 'Sending request...';
    statusText.style.cssText = `
      font-size: 14px;
      color: var(--text-primary);
      margin-bottom: 8px;
      font-weight: 500;
    `;

    const timer = document.createElement('div');
    timer.className = 'request-timer';
    timer.textContent = '0.0s';
    timer.style.cssText = `
      font-size: 12px;
      color: var(--text-secondary);
      font-family: var(--font-mono);
    `;

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'cancel-btn visible';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.marginTop = '12px';
    cancelBtn.style.paddingLeft = '18px';
    cancelBtn.style.paddingRight = '18px';
    cancelBtn.addEventListener('click', () => {
      cancelBtn.textContent = 'Cancelling...';
      cancelBtn.disabled = true;
      const cancelEvent = new CustomEvent('request-cancel-trigger');
      document.dispatchEvent(cancelEvent);
    });

    wrapper.appendChild(spinner);
    wrapper.appendChild(statusText);
    wrapper.appendChild(timer);
    wrapper.appendChild(cancelBtn);

    return { wrapper, timer };
  }

  private ensureSpinnerAnimation(): void {
    if (document.getElementById('loading-spinner-style')) return;

    const style = document.createElement('style');
    style.id = 'loading-spinner-style';
    style.textContent = `
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
    `;
    document.head.appendChild(style);
  }

  private hideLoadingState(): void {
    if (this.loadingTimerInterval) {
      clearInterval(this.loadingTimerInterval);
      this.loadingTimerInterval = null;
    }

    if (this.loadingElement && this.loadingElement.parentNode) {
      this.loadingElement.remove();
      this.loadingElement = null;
    }

    this.loadingElements.forEach((el) => el.remove());
    this.loadingElements = [];
    this.loadingTimers = [];
  }

  private handleRequestCancelled(): void {
    this.hideLoadingState();
    this.state.currentResponse = null;
    this.viewer.clear();
    this.actions.hide();
    this.tabs.updateActionButtons(false, false);
    this.tabs.setPrevResponsesContext(this.activeTabRequestId, null);
  }

  // Action button implementations
  private toggleFullscreen(): void {
    this.viewer.openFullscreen();
  }

  private copyJsonResponse(): void {
    if (!this.state.currentResponse || !this.state.currentResponse.body) return;

    try {
      const textToCopy =
        this.viewer.getJsonText() ?? this.state.currentResponse.body;
      navigator.clipboard
        .writeText(textToCopy)
        .then(() => {
          this.showToast('Response copied to clipboard');
        })
        .catch(() => {
          this.showToast('Failed to copy response');
        });
    } catch (error) {
      this.showToast('Failed to copy response');
    }
  }

  private exportJsonResponse(): void {
    if (!this.state.currentResponse || !this.isJsonResponse()) {
      this.showToast('No JSON response to export');
      return;
    }

    this.viewer.exportJson();
  }

  /**
   * Open the current response as a pretty-printed Notepad tab. Replaces the old
   * "send to JSON Viewer" affordance now that the standalone viewer is gone.
   */
  private openResponseInNotepad(): void {
    const xml = this.viewer.getPrettyXml();
    if (xml) {
      document.dispatchEvent(
        new CustomEvent('open-in-notepad', {
          detail: { text: xml, title: 'response.xml', language: 'xml' },
        })
      );
      return;
    }
    const text = this.viewer.getJsonText();
    if (text === null) {
      this.showToast('No response body to open');
      return;
    }
    document.dispatchEvent(
      new CustomEvent('open-in-notepad', {
        detail: {
          text,
          title: 'response.json',
          language: 'json',
        },
      })
    );
  }

  private toggleMonacoSearch(): void {
    this.viewer.toggleMonacoSearch();
  }

  private collapseAll(): void {
    this.viewer.collapseAll();
  }

  private expandAll(): void {
    this.viewer.expandAll();
  }

  private scrollToTop(): void {
    this.viewer.scrollToTop();
  }

  private scrollToBottom(): void {
    this.viewer.scrollToBottom();
  }

  private handleAskAI(): void {
    if (!this.state.currentResponse) {
      this.showToast('No response to analyze');
      return;
    }

    // Get current active tab to access request data
    const event = new CustomEvent('get-active-tab-data');
    document.dispatchEvent(event);

    // We'll get the response via a custom event since we need to access TabsManager
    const askAiEvent = new CustomEvent('open-ask-ai', {
      detail: {
        response: this.state.currentResponse,
      },
    });
    document.dispatchEvent(askAiEvent);
  }

  private isJsonResponse(): boolean {
    if (!this.state.currentResponse) return false;
    return this.viewer.isJsonBody();
  }

  private showToast(message: string): void {
    // Create a simple toast notification
    const toast = document.createElement('div');
    toast.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      background-color: var(--primary-color);
      color: white;
      padding: 12px 16px;
      border-radius: 6px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
      z-index: 1000;
      font-size: 12px;
      animation: slideInFromTop 0.3s ease;
    `;
    toast.textContent = message;

    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.animation = 'fadeOut 0.3s ease';
      setTimeout(() => {
        document.body.removeChild(toast);
      }, 300);
    }, 2000);
  }
}
