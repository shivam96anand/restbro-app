export function renderCurl(container: HTMLElement): void {
  container.innerHTML = `
      <div class="curl-tool">
        <div class="curl-tool__sidebar">
          <div class="curl-tool__sidebar-header">
            <h3>History</h3>
            <button class="curl-tool__clear-btn" id="curl-clear-history" title="Clear History">Clear</button>
          </div>
          <div class="curl-tool__history" id="curl-history-list">
            <div class="curl-tool__empty-history">No history yet</div>
          </div>
        </div>
        <div class="curl-tool__main">
          <div class="curl-tool__input-area">
            <div class="curl-tool__input-header">
              <h3>cURL Command <span id="curl-edit-state" role="status"></span></h3>
              <div class="curl-tool__input-actions">
                <button class="curl-tool__action-btn curl-tool__action-btn--primary" id="curl-new-btn" title="Start a new request (saves current to history)">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="currentColor" d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
                  </svg>
                  New
                </button>
                <button class="curl-tool__action-btn" id="curl-pin-btn" title="Pin current command to history">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="currentColor" d="M16 3a1 1 0 0 1 .707 1.707L15.414 6l2.293 2.293a1 1 0 0 1-1.414 1.414L14 7.414l-4.293 4.293.707.707a1 1 0 0 1-1.414 1.414l-.707-.707-3 3a1 1 0 0 1-1.414-1.414l3-3-.707-.707a1 1 0 0 1 1.414-1.414l.707.707L12.586 8l-1.293-1.293A1 1 0 0 1 12.707 5.293L15 7.586l1.293-1.293A1 1 0 0 1 16 3z"/>
                  </svg>
                  Pin
                </button>
                <button class="curl-tool__action-btn" id="curl-clear-btn" title="Clear input">
                  <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                    <path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/>
                  </svg>
                  Clear
                </button>
              </div>
            </div>
            <div class="curl-tool__editor-wrapper">
              <textarea
                id="curl-tool-input"
                class="curl-tool__input"
                spellcheck="false"
                aria-label="cURL command"
                title="Runs one HTTP(S) request using system cURL. Response headers appear below. Shell pipelines and file options require a terminal."
                placeholder="Paste your cURL command here...&#10;&#10;Example:&#10;curl -X GET https://jsonplaceholder.typicode.com/posts/1 \\&#10;  -H 'Accept: application/json'"
              ></textarea>
            </div>
            <div class="curl-tool__controls">
              <button class="curl-tool__send-btn" id="curl-execute-btn">
                <svg class="curl-tool__send-icon" viewBox="0 0 24 24" width="16" height="16">
                  <polygon points="5,3 19,12 5,21"/>
                </svg>
                Execute
              </button>
              <button class="curl-tool__cancel-btn" id="curl-cancel-btn" style="display:none;">Cancel</button>
            </div>
          </div>

          <div class="curl-tool__parsed" id="curl-parsed-section" style="display:none;">
            <div class="curl-tool__parsed-header">
              <h3>Parsed Breakdown</h3>
              <button class="curl-tool__toggle-btn" id="curl-toggle-parsed">Hide</button>
            </div>
            <div class="curl-tool__parsed-body" id="curl-parsed-body" tabindex="0" aria-label="Parsed request details" role="region">
              <div class="curl-tool__parsed-row">
                <span class="curl-tool__parsed-label">Method</span>
                <span class="curl-tool__parsed-value" id="curl-parsed-method"></span>
              </div>
              <div class="curl-tool__parsed-row">
                <span class="curl-tool__parsed-label">URL</span>
                <span class="curl-tool__parsed-value curl-tool__parsed-url" id="curl-parsed-url"></span>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-headers-row" style="display:none;">
                <span class="curl-tool__parsed-label">Headers</span>
                <div class="curl-tool__parsed-headers" id="curl-parsed-headers"></div>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-body-row" style="display:none;">
                <span class="curl-tool__parsed-label">Body</span>
                <pre class="curl-tool__parsed-body-content" id="curl-parsed-body-content"></pre>
              </div>
              <div class="curl-tool__parsed-row" id="curl-parsed-flags-row" style="display:none;">
                <span class="curl-tool__parsed-label">Flags</span>
                <span class="curl-tool__parsed-value" id="curl-parsed-flags"></span>
              </div>
            </div>
          </div>

          <div class="curl-tool__response" id="curl-response-section" style="display:none;">
            <div class="curl-tool__response-header">
              <div class="curl-tool__response-tabs">
                <button class="curl-tool__resp-tab active" data-resp-tab="body">Body</button>
                <button class="curl-tool__resp-tab" data-resp-tab="headers">Headers</button>
              </div>
              <div class="curl-tool__response-meta" id="curl-response-meta">
                <span class="curl-tool__meta-chip curl-tool__meta-chip--status" id="curl-meta-status"></span>
                <span class="curl-tool__meta-chip curl-tool__meta-chip--time" id="curl-meta-time"></span>
                <span class="curl-tool__meta-chip curl-tool__meta-chip--size" id="curl-meta-size"></span>
              </div>
              <div class="curl-tool__response-actions">
                <button class="curl-tool__action-btn" id="curl-copy-response">Copy</button>
              </div>
            </div>
            <div class="curl-tool__resp-content" id="curl-resp-body" data-resp-content="body">
              <div class="curl-tool__response-body-container" id="curl-response-body-content"></div>
            </div>
            <div class="curl-tool__resp-content" id="curl-resp-headers" data-resp-content="headers" style="display:none;">
              <div class="curl-tool__response-headers-table" id="curl-response-headers-content"></div>
            </div>
          </div>

          <div class="curl-tool__loading" id="curl-loading" style="display:none;">
            <div class="curl-tool__spinner"></div>
            <span>Executing request...</span>
          </div>

          <div class="curl-tool__error" id="curl-error-section" style="display:none;">
            <div class="curl-tool__error-content" id="curl-error-content"></div>
          </div>
        </div>
      </div>
    `;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function getStatusClass(status: number): string {
  if (status >= 200 && status < 300) return 'curl-tool__status--success';
  if (status >= 300 && status < 400) return 'curl-tool__status--redirect';
  if (status >= 400 && status < 500) return 'curl-tool__status--client-error';
  if (status >= 500) return 'curl-tool__status--server-error';
  return 'curl-tool__status--error';
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function notify(message: string): void {
  document.dispatchEvent(
    new CustomEvent('show-toast', { detail: { message } })
  );
}
