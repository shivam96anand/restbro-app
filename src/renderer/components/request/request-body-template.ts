export const requestBodyTemplate = `
  <div class="body-type-row">
    <label class="body-format-label" for="body-type-select">
      Body type
      <select id="body-type-select" class="body-type-select">
        <option value="none" selected>None</option>
        <option value="json">JSON</option>
        <option value="xml">XML</option>
        <option value="yaml">YAML</option>
        <option value="text">Plain text</option>
        <option value="form-urlencoded">Form URL encoded</option>
        <option value="form-data">Form data</option>
      </select>
    </label>
    <div class="body-tools">
      <button id="body-format-btn" class="body-format-btn" type="button"
        title="Format JSON" aria-label="Format JSON" style="display: none;">Format</button>
      <span id="body-font-controls" class="body-font-controls" role="group"
        aria-label="Editor text size" style="display: none;">
        <button id="body-font-dec" class="body-font-btn" type="button"
          title="Decrease text size" aria-label="Decrease text size">A&minus;</button>
        <button id="body-font-inc" class="body-font-btn" type="button"
          title="Increase text size" aria-label="Increase text size">A+</button>
      </span>
    </div>
  </div>
  <div class="body-method-warning" id="body-method-warning" style="display: none;">
    <span class="body-method-warning__text"></span>
    <label class="body-method-warning__optin">
      <input type="checkbox" id="body-method-optin"> Send it anyway
    </label>
  </div>
  <div class="body-editor-container" id="body-editor-container" style="display: none;">
    <div class="body-editor-wrapper">
      <div id="monaco-json-editor" class="monaco-json-editor-container" style="display: none;"></div>
      <div class="syntax-highlight-overlay" id="syntax-highlight-overlay" aria-hidden="true"></div>
      <textarea id="request-body" class="body-editor" aria-label="Request body"
        placeholder="Enter request body" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
    </div>
    <div class="body-status" id="body-status" role="status" aria-atomic="true"></div>
  </div>
  <div class="form-data-container" id="form-data-container" style="display: none;">
    <div class="form-data-fields" id="form-data-fields"></div>
    <button class="form-data-add-btn" id="form-data-add-btn" type="button">
      <span class="form-data-add-icon" aria-hidden="true">+</span> Add field
    </button>
  </div>
`;
