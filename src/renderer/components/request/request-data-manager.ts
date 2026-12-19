import {
  getEnvironmentVersion,
  clearGeneratedToken,
  assertEnvironmentUnchanged,
} from '../environments/environment-tokens';
import { cloneApiRequest } from '../../../shared/clone-request';
import { publishAuthUpdate } from './request-auth-update';
import { ApiRequest, ApiResponse, RequestMode } from '../../../shared/types';
import { RequestEditorsManager } from './request-editors-manager';
import { UIHelpers } from './UIHelpers';
import { buildCurlCommand, CurlPreviewError } from './curl-builder';
import { resolveRequestVariables } from './request-variable-resolver';
import { OAuthTokenManager } from './oauth-token-manager';
import {
  developmentSendButton,
  SEND_WITHOUT_VERIFICATION_ONCE,
} from './send-options-manager';
import {
  generateCodeSnippet,
  CODE_LANGUAGES,
  CodeLanguage,
  CodeGenRequest,
} from '../../../shared/code-generators';
import {
  buildHeaders,
  buildBody,
  buildUrlWithParams,
  buildAuthQueryParams,
} from './request-builder-utils';
import {
  redactSnippetCredentials,
  snippetContainsCredentials,
} from '../../../shared/redact-snippet';

type SendIntent = 'verified' | 'without-verification-once';

export class RequestDataManager {
  private currentRequest: ApiRequest | null = null;
  private onShowError: (message: string) => void;
  private editorsManager?: RequestEditorsManager;
  private oauthTokenManager?: OAuthTokenManager;
  private sendingRequestIds = new Set<string>();
  private cancelledRequestIds = new Set<string>();
  private emittedCancellationIds = new Set<string>();
  private uiHelpers = new UIHelpers();
  private curlPreviewUpdateTimeout?: number;
  private curlPreviewRenderToken = 0;
  private shareableCurl = '';
  private codePreviewUpdateTimeout?: number;
  private codePreviewRenderToken = 0;
  private selectedCodeLanguage: CodeLanguage | 'curl' = 'curl';
  private requestMode: RequestMode = 'rest';
  private isCurrentRequestValid = true;
  private currentInvalidReason = '';

  constructor(
    onShowError: (message: string) => void,
    editorsManager?: RequestEditorsManager,
    private readonly beforeSend?: (request: ApiRequest) => void
  ) {
    this.onShowError = onShowError;
    this.editorsManager = editorsManager;
    if (editorsManager) {
      this.oauthTokenManager = new OAuthTokenManager(
        editorsManager,
        publishAuthUpdate
      );
    }
  }

  setupSendButton(): void {
    const sendBtn = document.getElementById('send-request');

    if (sendBtn) {
      sendBtn.addEventListener('click', async () => {
        await this.sendRequest();
      });
      sendBtn.addEventListener(SEND_WITHOUT_VERIFICATION_ONCE, (event) => {
        const requestId = (event as CustomEvent<{ requestId: string }>).detail
          ?.requestId;
        if (
          !requestId ||
          this.currentRequest?.id !== requestId ||
          developmentSendButton() !== sendBtn ||
          sendBtn.matches(':disabled')
        )
          return;
        void this.sendRequest('without-verification-once');
      });
    }

    // Global keyboard shortcuts for the API tab:
    //   Cmd/Ctrl + Enter  -> Send the active request
    //   Escape            -> Cancel the active in-flight request
    // Both only fire when the API tab is active so they don't fight Notepad
    // or JSON Compare shortcuts.
    document.addEventListener('keydown', (e) => {
      const apiTab = document.getElementById('api-tab');
      if (!apiTab?.classList.contains('active')) return;

      const isSendCombo =
        (e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.shiftKey;

      if (isSendCombo) {
        e.preventDefault();
        void this.sendRequest();
        return;
      }

      if (e.key === 'Escape' && this.currentRequest) {
        const id = this.currentRequest.id;
        if (this.sendingRequestIds.has(id)) {
          e.preventDefault();
          void this.cancelRequest();
        }
      }
    });

    // Ensure buttons start in idle state
    this.toggleRequestButtons(false);
  }

  setupSwitchToSoapButton(): void {
    // Backed by a segmented [REST | SOAP] control. Clicking either segment
    // dispatches the legacy `request-mode-toggle-clicked` event when the
    // OTHER mode is selected, so the existing toggle handler in
    // RequestManager can stay as-is. The visual active state is updated by
    // RequestManager.applyModeUI().
    const restBtn = document.getElementById('mode-rest');
    const soapBtn = document.getElementById('mode-soap');

    const wire = (el: HTMLElement | null, targetMode: 'rest' | 'soap') => {
      if (!el) return;
      el.addEventListener('click', () => {
        if (this.requestMode === targetMode) return;
        document.dispatchEvent(new CustomEvent('request-mode-toggle-clicked'));
      });
    };
    wire(restBtn, 'rest');
    wire(soapBtn, 'soap');
  }

  setupCurlTab(): void {
    const copyBtn = document.getElementById('copy-curl-command');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        if (this.selectedCodeLanguage === 'curl') {
          await this.copyCurlFromTab();
        } else {
          await this.copyCodeSnippet();
        }
      });
    }

    const redactedBtn = document.getElementById('copy-curl-redacted');
    if (redactedBtn) {
      redactedBtn.addEventListener('click', async () => {
        const text = this.getCurlOutputElement()?.value?.trim();
        if (!text) {
          this.uiHelpers.showToast('No command to copy');
          return;
        }
        const safe =
          this.selectedCodeLanguage === 'curl'
            ? this.shareableCurl
            : redactSnippetCredentials(text);
        if (!safe) return;
        try {
          await navigator.clipboard.writeText(safe);
          this.uiHelpers.showToast('Copied with credentials redacted');
        } catch {
          this.uiHelpers.showToast('Failed to copy command');
        }
      });
    }

    const openInCurlBtn = document.getElementById('open-in-curl-tool');
    if (openInCurlBtn) {
      openInCurlBtn.addEventListener('click', async () => {
        await this.openInCurlTool();
      });
    }

    // Populate language dropdown with cURL + code languages
    const langSelect = document.getElementById(
      'code-language-select'
    ) as HTMLSelectElement | null;
    if (langSelect) {
      langSelect.innerHTML = '<option value="curl" selected>cURL</option>';
      const optGroup = document.createElement('optgroup');
      optGroup.label = 'Other Languages';
      CODE_LANGUAGES.forEach((lang) => {
        const opt = document.createElement('option');
        opt.value = lang.id;
        opt.textContent = lang.label;
        optGroup.appendChild(opt);
      });
      langSelect.appendChild(optGroup);
      langSelect.value = 'curl';
      this.selectedCodeLanguage = 'curl';

      langSelect.addEventListener('change', () => {
        this.selectedCodeLanguage = langSelect.value as CodeLanguage | 'curl';
        const openBtn = document.getElementById(
          'open-in-curl-tool'
        ) as HTMLButtonElement | null;
        if (openBtn) {
          const isCurl = langSelect.value === 'curl';
          openBtn.disabled = !isCurl;
          openBtn.style.opacity = isCurl ? '' : '0.4';
          openBtn.style.pointerEvents = isCurl ? '' : 'none';
        }
        this.scheduleUnifiedPreviewUpdate();
      });
    }

    document.addEventListener('active-details-tab-changed', () => {
      this.scheduleUnifiedPreviewUpdate();
    });
    this.scheduleUnifiedPreviewUpdate();
  }

  setupCancelButton(): void {
    const cancelBtn = document.getElementById('cancel-request');

    if (cancelBtn) {
      cancelBtn.addEventListener('click', async () => {
        await this.cancelRequest();
      });
    }
  }

  setupCancelEventListener(): void {
    document.addEventListener('request-cancel-trigger', async () => {
      await this.cancelRequest();
    });
  }

  setupTabChangeListener(): void {
    document.addEventListener('tab-changed', (e: Event) => {
      const customEvent = e as CustomEvent;
      const activeTab = customEvent.detail.activeTab;
      if (activeTab) {
        this.setCurrentRequest(activeTab.request);
        this.setRequestMode((activeTab.requestMode || 'rest') as RequestMode);
        const isActiveTabSending = this.sendingRequestIds.has(
          activeTab.request.id
        );
        this.toggleRequestButtons(isActiveTabSending);
      } else {
        this.setCurrentRequest(null);
        this.setRequestMode('rest');
        this.toggleRequestButtons(false);
      }
    });

    // Re-render cURL/code preview when environment or globals change
    document.addEventListener('environment-changed', () => {
      this.scheduleUnifiedPreviewUpdate();
    });
  }

  setCurrentRequest(request: ApiRequest | null): void {
    // Old saves and imported requests cannot opt in to a one-time exception.
    if (request && 'allowInsecureTls' in request) {
      request = { ...request };
      delete request.allowInsecureTls;
    }
    this.currentRequest = request;
    this.scheduleUnifiedPreviewUpdate();
  }

  setRequestMode(mode: RequestMode): void {
    this.requestMode = mode;
  }

  getRequestMode(): RequestMode {
    return this.requestMode;
  }

  setRequestValidity(isValid: boolean, reason = ''): void {
    if (
      isValid === this.isCurrentRequestValid &&
      reason === this.currentInvalidReason
    )
      return;
    this.isCurrentRequestValid = isValid;
    this.currentInvalidReason = reason;
    const isCurrentTabSending = this.currentRequest
      ? this.sendingRequestIds.has(this.currentRequest.id)
      : false;
    this.toggleRequestButtons(isCurrentTabSending);
  }

  getCurrentRequest(): ApiRequest | null {
    return this.currentRequest;
  }

  updateCurrentRequest(updates: Partial<ApiRequest>): void {
    if (!this.currentRequest) return;

    this.setCurrentRequest({ ...this.currentRequest, ...updates });

    const event = new CustomEvent('request-updated', {
      detail: { request: this.currentRequest, requestMode: this.requestMode },
    });
    document.dispatchEvent(event);
  }

  /**
   * Schedule a debounced re-render of the cURL / code preview. Single entry
   * point; the previous `scheduleCurlPreviewUpdate` and
   * `scheduleCodePreviewUpdate` aliases were dead code from an earlier split.
   */
  private scheduleUnifiedPreviewUpdate(): void {
    // Invalidate in-flight work immediately, including across language changes.
    this.curlPreviewRenderToken++;
    this.codePreviewRenderToken++;
    const output = this.getCurlOutputElement();
    if (output?.value) {
      output.value = '';
      this.refreshCredentialWarning();
    }
    if (this.curlPreviewUpdateTimeout) {
      window.clearTimeout(this.curlPreviewUpdateTimeout);
    }
    if (!document.getElementById('curl-section')?.classList.contains('active'))
      return;
    this.curlPreviewUpdateTimeout = window.setTimeout(() => {
      if (
        document.getElementById('curl-section')?.classList.contains('active')
      ) {
        void this.renderUnifiedPreview();
      }
    }, 120);
  }

  private async renderUnifiedPreview(): Promise<void> {
    const curlOutput = this.getCurlOutputElement();
    if (!curlOutput) return;

    if (!this.currentRequest) {
      curlOutput.value = '';
      this.refreshCredentialWarning();
      return;
    }

    if (this.selectedCodeLanguage === 'curl' || !this.selectedCodeLanguage) {
      await this.renderCurlPreview();
    } else {
      await this.renderCodePreviewInCurl();
    }
    this.refreshCredentialWarning();
  }

  private async renderCodePreviewInCurl(): Promise<void> {
    const output = this.getCurlOutputElement();
    if (!output) return;
    if (!this.currentRequest) {
      output.value = '';
      return;
    }

    const renderToken = ++this.codePreviewRenderToken;
    try {
      const codeReq = await this.buildCodeGenRequest();
      if (renderToken !== this.codePreviewRenderToken) return;
      if (!codeReq) {
        output.value = '';
        return;
      }
      output.value = generateCodeSnippet(
        this.selectedCodeLanguage as CodeLanguage,
        codeReq
      );
    } catch {
      if (renderToken !== this.codePreviewRenderToken) return;
      output.value = '';
    }
  }

  private getCurlOutputElement(): HTMLTextAreaElement | null {
    return document.getElementById(
      'curl-command-output'
    ) as HTMLTextAreaElement | null;
  }

  /** Warn before the user copies a snippet that carries a live credential. */
  private refreshCredentialWarning(): void {
    const snippet = this.getCurlOutputElement()?.value ?? '';
    if (!snippet) this.shareableCurl = '';
    const hasCredentials =
      this.selectedCodeLanguage === 'curl'
        ? !!this.shareableCurl && snippet !== this.shareableCurl
        : snippetContainsCredentials(snippet);
    const warning = document.getElementById('curl-credential-warning');
    const redactedBtn = document.getElementById('copy-curl-redacted');
    if (warning) warning.style.display = hasCredentials ? '' : 'none';
    if (redactedBtn) redactedBtn.style.display = hasCredentials ? '' : 'none';
  }

  private cloneRequestForCurl(request: ApiRequest): ApiRequest {
    return {
      ...request,
      params: Array.isArray(request.params)
        ? request.params.map((param) => ({ ...param }))
        : request.params
          ? { ...request.params }
          : request.params,
      headers: Array.isArray(request.headers)
        ? request.headers.map((header) => ({ ...header }))
        : { ...request.headers },
      body: request.body ? { ...request.body } : request.body,
      auth: request.auth
        ? { ...request.auth, config: { ...request.auth.config } }
        : request.auth,
    };
  }

  private async buildCurlForCurrentRequest(
    onResolved?: (request: ApiRequest) => void
  ): Promise<string | null> {
    if (!this.currentRequest) {
      return null;
    }

    if (!this.currentRequest.url?.trim()) {
      return '';
    }

    const requestSnapshot = this.cloneRequestForCurl(this.currentRequest);
    const resolvedRequest = await resolveRequestVariables(requestSnapshot);
    const command = buildCurlCommand(resolvedRequest);
    onResolved?.(resolvedRequest);
    return command;
  }

  private async renderCurlPreview(): Promise<void> {
    const curlOutput = this.getCurlOutputElement();
    if (!curlOutput) return;

    if (!this.currentRequest) {
      curlOutput.value = '';
      return;
    }

    const renderToken = ++this.curlPreviewRenderToken;

    try {
      let safe = '';
      const curlCommand = await this.buildCurlForCurrentRequest((request) => {
        if (renderToken === this.curlPreviewRenderToken)
          safe = buildCurlCommand(request, true);
      });
      if (renderToken !== this.curlPreviewRenderToken) return;
      this.shareableCurl = safe;
      curlOutput.placeholder = '';
      curlOutput.value = curlCommand || '';
    } catch (error) {
      if (renderToken !== this.curlPreviewRenderToken) return;
      curlOutput.placeholder =
        error instanceof CurlPreviewError
          ? error.message
          : 'Could not generate a cURL command.';
      curlOutput.value = '';
    }
  }

  private async buildCodeGenRequest(): Promise<CodeGenRequest | null> {
    if (!this.currentRequest || !this.currentRequest.url?.trim()) return null;
    const requestSnapshot = this.cloneRequestForCurl(this.currentRequest);
    const resolved = await resolveRequestVariables(requestSnapshot);
    const headers = buildHeaders(resolved);
    const { bodyData, contentType } = buildBody(resolved);

    if (
      contentType &&
      !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')
    ) {
      headers['Content-Type'] = contentType;
    }

    const url = buildUrlWithParams(
      resolved.url,
      resolved.params,
      buildAuthQueryParams(resolved)
    );

    return {
      method: resolved.method || 'GET',
      url,
      headers,
      body: bodyData || undefined,
      contentType: contentType || undefined,
    };
  }

  private async copyCodeSnippet(): Promise<void> {
    const output = this.getCurlOutputElement();
    const text = output?.value?.trim();
    if (!text) {
      this.uiHelpers.showToast('No code snippet to copy');
      return;
    }
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      this.uiHelpers.showToast('Code copied to clipboard');
    } catch {
      this.uiHelpers.showToast('Failed to copy code');
    }
  }

  private async currentCurl(): Promise<{
    curlCommand: string;
    sensitiveKey?: string;
  } | null> {
    try {
      let sensitiveKey: string | undefined;
      const curlCommand = await this.buildCurlForCurrentRequest((request) => {
        if (request.auth?.type === 'api-key')
          sensitiveKey = request.auth.config.key;
      });
      if (curlCommand) return { curlCommand, sensitiveKey };
      this.uiHelpers.showToast('Request URL is empty');
    } catch (error) {
      this.uiHelpers.showToast(
        error instanceof CurlPreviewError
          ? error.message
          : 'Could not generate a cURL command.'
      );
    }
    return null;
  }

  private async copyCurlFromTab(): Promise<void> {
    if (!this.currentRequest) {
      this.uiHelpers.showToast('No request to copy');
      return;
    }

    // Always freshly resolve variables to ensure copied curl has current values
    const detail = await this.currentCurl();
    if (!detail) return;

    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(detail.curlCommand);
      }
      this.uiHelpers.showToast('cURL copied to clipboard');
    } catch (error) {
      console.error('Failed to copy cURL:', error);
      this.uiHelpers.showToast('Failed to copy cURL');
    }
  }

  private async openInCurlTool(): Promise<void> {
    if (!this.currentRequest) {
      this.uiHelpers.showToast('No request to open');
      return;
    }

    // Always freshly resolve variables to ensure the curl command is up-to-date
    // with the current active environment and folder variables.
    const detail = await this.currentCurl();
    if (!detail) return;

    document.dispatchEvent(new CustomEvent('open-in-curl-tool', { detail }));
  }

  private async sendRequest(intent: SendIntent = 'verified'): Promise<void> {
    if (!this.currentRequest) return;
    this.beforeSend?.(this.currentRequest);
    if (!this.isCurrentRequestValid) {
      this.uiHelpers.showToast(
        this.currentInvalidReason || 'Request is invalid'
      );
      return;
    }

    // Capture request at send time — tab switches must not change what we're sending
    const sendingEnvironmentVersion = getEnvironmentVersion();
    const sendingRequest = cloneApiRequest(this.currentRequest);
    delete sendingRequest.allowInsecureTls;
    if (this.requestMode === 'soap') {
      sendingRequest.method = 'POST';
    }
    const requestId = sendingRequest.id;
    if (this.sendingRequestIds.has(requestId)) return;
    const sendingRequestMode = this.requestMode;

    this.sendingRequestIds.add(requestId);
    this.toggleRequestButtons(true);

    // Dispatch event to show loading state in response panel
    const sendingEvent = new CustomEvent('request-sending', {
      detail: {
        timestamp: Date.now(),
        requestId,
        requestMode: sendingRequestMode,
      },
    });
    document.dispatchEvent(sendingEvent);

    try {
      const response = await this.sendRequestWithAuth(sendingRequest, intent);

      if (this.cancelledRequestIds.has(requestId)) {
        this.emitCancellationEvent(requestId);
        return;
      }

      const event = new CustomEvent('response-received', {
        detail: {
          response,
          request:
            sendingEnvironmentVersion === getEnvironmentVersion()
              ? sendingRequest
              : clearGeneratedToken(sendingRequest),
          requestMode: sendingRequestMode,
        },
      });
      document.dispatchEvent(event);
    } catch (error) {
      console.error('Request failed:', error);
      const message = (error as Error).message || '';

      if (
        this.cancelledRequestIds.has(requestId) ||
        message.toLowerCase().includes('cancel')
      ) {
        this.emitCancellationEvent(requestId);
      } else {
        this.onShowError('Request failed: ' + message);

        // Dispatch event to hide loading state
        const failedEvent = new CustomEvent('request-failed', {
          detail: { error: message, requestId },
        });
        document.dispatchEvent(failedEvent);
      }
    } finally {
      this.sendingRequestIds.delete(requestId);
      this.cancelledRequestIds.delete(requestId);
      this.emittedCancellationIds.delete(requestId);
      // Update button state for the tab the user is currently viewing
      const isCurrentTabSending = this.currentRequest
        ? this.sendingRequestIds.has(this.currentRequest.id)
        : false;
      this.toggleRequestButtons(isCurrentTabSending);
    }
  }

  private async sendRequestWithAuth(
    request: ApiRequest,
    attempt: SendIntent | 'retry'
  ): Promise<ApiResponse> {
    const environmentVersion = getEnvironmentVersion();
    let requestToSend = { ...request };

    const assertNotCancelled = (): void => {
      if (this.cancelledRequestIds.has(request.id))
        throw new Error('Request cancelled by user');
      assertEnvironmentUnchanged(environmentVersion);
    };
    // A retry already carries the replacement token: acquire exactly once.
    assertNotCancelled();
    if (
      attempt !== 'retry' &&
      this.oauthTokenManager?.canManageToken(requestToSend)
    ) {
      requestToSend = await this.oauthTokenManager.ensureValidToken(
        requestToSend,
        false,
        assertNotCancelled
      );
    }
    assertNotCancelled();
    // Keep the send snapshot and its history aligned with the token actually used.
    request.auth = requestToSend.auth;
    // Only the final IPC copy asks for confirmation. The editor, history and
    // token exchange stay verified, and this send cannot enter either retry path.
    if (attempt === 'without-verification-once') {
      return window.restbro.request.send({
        ...requestToSend,
        allowInsecureTls: true,
      });
    }
    let response;
    try {
      response = await window.restbro.request.send(requestToSend);
    } catch (error) {
      assertNotCancelled();
      if (
        attempt === 'retry' ||
        !this.oauthTokenManager?.canManageToken(requestToSend) ||
        !this.oauthTokenManager.isAuthError((error as Error).message || '')
      )
        throw error;
      return this.retryWithFreshToken(
        request,
        requestToSend,
        assertNotCancelled
      );
    }
    if (
      response.status === 401 &&
      attempt !== 'retry' &&
      this.oauthTokenManager?.canManageToken(requestToSend)
    ) {
      assertNotCancelled();
      return this.retryWithFreshToken(
        request,
        requestToSend,
        assertNotCancelled
      );
    }
    return response;
  }

  private async retryWithFreshToken(
    request: ApiRequest,
    sent: ApiRequest,
    assertNotCancelled: () => void
  ): Promise<ApiResponse> {
    const fresh = await this.oauthTokenManager!.forceRefresh(
      sent,
      assertNotCancelled
    );
    assertNotCancelled();
    if (!fresh) throw new Error('Failed to obtain a replacement OAuth token.');
    request.auth = fresh.auth;
    return this.sendRequestWithAuth(fresh, 'retry');
  }

  private async cancelRequest(): Promise<void> {
    if (!this.currentRequest) return;
    const requestId = this.currentRequest.id;
    if (
      !this.sendingRequestIds.has(requestId) ||
      this.cancelledRequestIds.has(requestId)
    )
      return;

    this.cancelledRequestIds.add(requestId);
    this.toggleRequestButtons(true);

    // Mark cancellation immediately, including time spent resolving variables.
    // Only abort token exchanges owned by this request.
    const results = await Promise.allSettled([
      window.restbro.oauth.cancelAll(requestId),
      window.restbro.request.cancel(requestId),
    ]);
    for (const result of results) {
      if (result.status === 'rejected')
        console.warn('Cancellation failed:', result.reason);
    }
  }

  private toggleRequestButtons(isSending: boolean): void {
    const sendBtn = document.getElementById(
      'send-request'
    ) as HTMLButtonElement | null;
    const cancelBtn = document.getElementById(
      'cancel-request'
    ) as HTMLButtonElement | null;
    const isCancelling = this.currentRequest
      ? this.cancelledRequestIds.has(this.currentRequest.id)
      : false;

    if (sendBtn) {
      sendBtn.textContent = isSending ? 'Sending...' : 'Send';
      sendBtn.disabled = isSending || !this.isCurrentRequestValid;
      sendBtn.title = !this.isCurrentRequestValid
        ? this.currentInvalidReason || 'Request is invalid'
        : '';
    }

    if (cancelBtn) {
      cancelBtn.style.display = isSending ? 'inline-flex' : 'none';
      cancelBtn.classList.toggle('visible', isSending);
      cancelBtn.textContent = isCancelling ? 'Cancelling...' : 'Cancel';
      cancelBtn.disabled = isCancelling;
    }
  }

  private emitCancellationEvent(requestId: string): void {
    if (this.emittedCancellationIds.has(requestId)) return;
    this.emittedCancellationIds.add(requestId);

    const cancelledEvent = new CustomEvent('request-cancelled', {
      detail: { requestId },
    });
    document.dispatchEvent(cancelledEvent);
  }
}
