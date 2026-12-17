import type { Environment, Globals, VariableContext } from './variable-context';
export type { Environment, Globals, VariableContext } from './variable-context';

export interface Collection {
  id: string;
  name: string;
  type: 'folder' | 'request';
  parentId?: string;
  order?: number; // Order within parent level (0-based)
  children?: Collection[];
  request?: ApiRequest;
  variables?: Record<string, string>; // folder-scoped variables (for folders only)
  createdAt: Date;
  updatedAt: Date;
}

export interface KeyValuePair {
  key: string;
  value: string;
  enabled: boolean;
}

export type RequestMode = 'rest' | 'soap';

export interface SoapRequestConfig {
  version: '1.1' | '1.2';
  action?: string;
}

export interface SoapCertEntry {
  source: 'text' | 'file';
  content: string; // PEM text for certs/keys, base64 for PFX/P12 binary
  filePath?: string; // display only
}

export interface SoapCerts {
  mode: 'jks' | 'pem';
  // JKS mode
  keystoreJks?: string; // base64-encoded .jks binary
  keystoreSource?: 'text' | 'file';
  keystorePassword?: string;
  keystoreFilePath?: string; // display only (file mode)
  truststoreJks?: string; // base64-encoded .jks binary
  truststoreSource?: 'text' | 'file';
  truststorePassword?: string;
  truststoreFilePath?: string; // display only (file mode)
  // PEM mode
  clientCert?: SoapCertEntry;
  clientKey?: SoapCertEntry;
  caCert?: SoapCertEntry;
  pfx?: SoapCertEntry; // base64-encoded binary
  passphrase?: string;
}

export interface FormDataField {
  key: string;
  value: string; // text value or file path
  type: 'text' | 'file';
  enabled: boolean;
  fileName?: string; // original filename for display
  contentType?: string; // MIME type for file fields
}

export interface ApiRequest {
  id: string;
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  url: string;
  params?: KeyValuePair[] | Record<string, string>; // Support both formats for backward compatibility
  headers: KeyValuePair[] | Record<string, string>; // Support both formats for backward compatibility
  body?: {
    type: 'none' | 'json' | 'raw' | 'form-data' | 'form-urlencoded';
    content: string;
    format?: 'json' | 'xml' | 'yaml' | 'text' | 'form-urlencoded' | 'form-data';
    contentType?: string;
    formDataFields?: FormDataField[];
  };
  auth?: {
    type: 'none' | 'basic' | 'bearer' | 'api-key' | 'oauth2';
    config: Record<string, string>;
  };
  soap?: SoapRequestConfig;
  soapCerts?: SoapCerts;
  /**
   * When true, this request will skip TLS certificate verification (sets
   * `rejectUnauthorized: false` on the https.Agent). Per-request, opt-in,
   * stored next to the request itself so users can flag a single sandbox
   * endpoint without globally weakening security. **Use with care.**
   */
  allowInsecureTls?: boolean;
  /**
   * Send the body even though the method (GET/HEAD) has no defined body
   * semantics. Off by default because many proxies and servers drop or reject
   * such requests, which makes them behave differently from plain `curl`.
   */
  allowBodyOnBodylessMethod?: boolean;
  variables?: Record<string, string>; // request-local variables
  collectionId?: string; // track which collection/folder this request belongs to
}

export interface ApiResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  timestamp: number; // Unix timestamp in milliseconds when response was received
  /**
   * Set to true when the response body was cut off because it exceeded the
   * configured size limit. The renderer should surface a non-destructive
   * banner instead of mutating `body` (mutation would corrupt JSON/XML).
   */
  truncated?: boolean;
  /** Original (uncompressed) body size when `truncated` is true. */
  truncatedSize?: number;
}

export interface ResponseViewState {
  largeJsonPrettyResponseTimestamp?: number;
  monacoViewStateResponseTimestamp?: number;
  monacoViewState?: Record<string, unknown>;
}

export interface RequestTab {
  id: string;
  name: string;
  request: ApiRequest;
  response?: ApiResponse;
  isModified: boolean;
  collectionId?: string; // Track which collection this tab belongs to
  requestMode?: RequestMode; // Tracks protocol mode for this tab
  restDraft?: ApiRequest; // Preserved REST draft for mode switching
  soapDraft?: ApiRequest; // Preserved SOAP draft for mode switching
  // Per-mode response stashes so toggling REST <-> SOAP doesn't lose the
  // response captured in the other mode. The active `response` mirrors the
  // stash for the current `requestMode`.
  restResponse?: ApiResponse;
  soapResponse?: ApiResponse;
  restResponseViewState?: ResponseViewState;
  soapResponseViewState?: ResponseViewState;
  activeDetailsTab?: string; // Track active tab (params/body/auth/headers/curl) for this request tab
  responseViewState?: ResponseViewState;
}

export interface HistoryItem {
  id: string;
  request: ApiRequest;
  response: ApiResponse;
  timestamp: Date;
}

export interface AppTheme {
  name: string;
  primaryColor: string;
  accentColor: string;
}

export interface CollectionsUIState {
  expandedFolderIds: string[];
  /** Collections the user has hidden from the tree; restorable from the tray. */
  hiddenCollectionIds?: string[];
}

/**
 * UI state for JSON response viewer
 * Stores expanded node paths per request ID with LRU eviction
 */
export interface JsonViewerUIState {
  expandedNodesByRequest: Record<string, string[]>;
  requestAccessOrder: string[]; // LRU: most recent access at the end
}

export type JsonCompareChangeType = 'added' | 'removed' | 'changed';

/**
 * UI state and options for the JSON Compare tab.
 * Persisted via StoreManager (NEVER localStorage).
 */
export interface JsonCompareUIState {
  /** Left JSON text. Truncated if larger than the cap (see store-manager). */
  leftJson: string;
  /** Right JSON text. Truncated if larger than the cap. */
  rightJson: string;
  /** True when leftJson was truncated on persist. */
  leftTruncated?: boolean;
  /** True when rightJson was truncated on persist. */
  rightTruncated?: boolean;
  /** Path-keyword filter for the diff table. */
  tableFilter: string;
  /** Free-text value search (matches inside left/right values). */
  valueFilter?: string;
  /** Active change-type filters. */
  selectedTypes: JsonCompareChangeType[];
  /** User-friendly side labels (defaults: "Left" / "Right"). */
  leftLabel?: string;
  rightLabel?: string;
  /** Set after applying the one-time ignore-array-order default. */
  arrayOrderDefaultApplied?: boolean;
  /** Percentage of the workspace height allocated to differences. */
  differencesPercent?: number;
  /** Comparison options. */
  options?: JsonCompareOptions;
}

export interface JsonCompareOptions {
  /** Sort object keys recursively before diffing (canonicalize). */
  sortKeys?: boolean;
  /** Ignore array element order (uses jsondiffpatch detectMove). */
  ignoreArrayOrder?: boolean;
  /** Compare strings case-insensitively. */
  caseInsensitive?: boolean;
  /** Ignore whitespace differences inside string values. */
  ignoreStringWhitespace?: boolean;
  /** Glob-ish patterns of JSON Pointer paths to ignore (e.g. "/*\/createdAt"). */
  ignorePaths?: string[];
}

export interface NotepadTab {
  id: string;
  title: string;
  content: string;
  /** The content as it exists on disk (or empty for new tabs). Used to compute dirty. */
  savedContent?: string;
  filePath?: string;
  isDirty: boolean;
  /** Monaco language id (e.g. 'plaintext', 'json', 'markdown'). Auto-detected on open. */
  language?: string;
  /** A user-selected language must survive edits, clearing, and reopening. */
  languageManuallySelected?: boolean;
  /** Serialized Monaco editor view state (cursor + scroll + folds). */
  viewState?: unknown;
  /** Whether the markdown preview pane is visible for this tab. */
  previewMode?: boolean;
  /** Which split pane owns this tab: 0 = left/primary, 1 = right. Default 0. */
  paneId?: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotepadSettings {
  fontSize: number;
  wordWrap: 'on' | 'off';
  tabSize: number;
  formatOnSave: boolean;
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  /** Show modal asking to save unsaved tabs when the app is closing. */
  promptOnExit: boolean;
}

export interface NotepadState {
  tabs: NotepadTab[];
  activeTabId?: string;
  untitledCounter: number;
  /** User preferences. Persisted across sessions. */
  settings?: NotepadSettings;
  /** Whether the notepad is split into two side-by-side panes. */
  splitEnabled?: boolean;
  /** Which pane currently has focus (drives global actions + status bar). 0 or 1. */
  activePaneId?: number;
  /** Active tab id per pane, indexed by paneId. `activeTabId` mirrors the focused pane's. */
  paneActiveTabIds?: (string | undefined)[];
  /** Left-pane width as a fraction (0..1) of the split; default 0.5. */
  splitRatio?: number;
}

export interface RequestSettings {
  defaultTimeoutMs: number; // Default request timeout in ms (0 = no timeout)
  followRedirects: boolean; // Whether to follow 3xx redirects
  maxRedirects: number; // Maximum redirect hops
  maxResponseSizeBytes: number; // Max response body size to buffer
  proxyEnabled?: boolean; // Whether to route through proxy
  proxyUrl?: string; // Proxy URL e.g. http://proxy.example.com:8080
}

export interface EditorSettings {
  /** Font size (px) shared by the request and response body editors. */
  bodyFontSize: number;
}

export interface AppState {
  collections: Collection[];
  openTabs: RequestTab[];
  history: HistoryItem[];
  activeTabId?: string;
  selectedCollectionId?: string;
  theme: AppTheme;
  navOrder: string[];
  environments: Environment[];
  activeEnvironmentId?: string;
  globals: Globals;
  collectionsUIState?: CollectionsUIState;
  jsonViewerUIState?: JsonViewerUIState;
  jsonCompareUIState?: JsonCompareUIState;
  notepad?: NotepadState;
  mockServers?: MockServersState;
  hasCompletedThemeOnboarding?: boolean;
  requestSettings?: RequestSettings;
  editorSettings?: EditorSettings;
  hasSeededDefaults?: boolean;
  layoutMode?: 'horizontal' | 'vertical';
  loadTestHistory?: LoadTestHistoryEntry[];
  speedTestHistory?: SpeedTestHistoryEntry[];
  /**
   * requestId → epoch ms when the user last pressed "Clear" in the response
   * panel. Responses recorded at or before that moment are not auto-restored
   * when the request is reopened; they stay reachable from the response
   * panel's previous-responses dropdown and the History panel.
   */
  clearedResponses?: Record<string, number>;
}

/**
 * One persisted network speed-test run, shown in the Speed Test popup's
 * "Recent runs" list. Capped at the 5 most recent entries.
 */
export interface SpeedTestHistoryEntry {
  id: string;
  timestamp: number; // epoch ms when the run finished
  downloadMbps: number;
  uploadMbps: number;
  pingMs: number;
}

// Load Testing Types
export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

export interface RequestBody {
  type: 'none' | 'json' | 'raw' | 'form-data' | 'form-urlencoded';
  content: string;
  format?: 'json' | 'xml' | 'yaml' | 'text' | 'form-urlencoded';
  contentType?: string;
}

export interface LoadTestTargetFromCollection {
  kind: 'collection';
  requestId: string; // reference to saved request
}

export interface LoadTestTargetAdHoc {
  kind: 'adhoc';
  method: HttpMethod;
  url: string;
  params?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  auth?: {
    type: 'none' | 'basic' | 'bearer' | 'apikey' | 'oauth2';
    data?: unknown;
  };
  body?: RequestBody;
  collectionId?: string;
}

export type LoadTestTarget = LoadTestTargetFromCollection | LoadTestTargetAdHoc;

export interface LoadTestConfig {
  rpm: number; // requests per minute
  durationSec: number; // total duration in seconds
  target: LoadTestTarget;
  /**
   * Environment used to resolve {{variables}} and OAuth credentials for the
   * target request. `undefined` falls back to the globally-active environment;
   * an empty string means "No Environment" (resolve without one).
   */
  environmentId?: string;
  followRedirects?: boolean;
  insecureTLS?: boolean;
  requestTimeoutMs?: number; // default to same as app default
}

export interface LoadTestProgressTick {
  runId: string;
  scheduled: number; // requests scheduled so far
  sent: number; // requests actually dispatched
  completed: number; // responses received (success + error)
  inFlight: number;
  elapsedSec: number;
}

export interface LoadSample {
  t0: number; // ms epoch when request started
  durationMs: number; // total time
  status?: number; // undefined if network error
  bytes?: number;
  error?: string | null;
}

export interface LoadTestSummary {
  runId: string;
  totalPlanned: number; // rpm * duration
  sent: number;
  completed: number;
  success: number;
  error: number;
  codeCounts: Record<string, number>;
  minMs: number;
  maxMs: number;
  avgMs: number;
  p50: number;
  p95: number;
  p99: number;
  throughputRps: number;
  wallTimeMs: number;
  startedAt: number;
  finishedAt: number;
}

/**
 * A persisted record of a completed load test run, shown in the History table.
 * Stores the full summary plus enough metadata to re-display and label it.
 */
export interface LoadTestHistoryEntry {
  id: string; // runId
  startedAt: number;
  finishedAt: number;
  rpm: number;
  durationSec: number;
  targetKind: 'collection' | 'adhoc';
  targetLabel: string; // request name or "METHOD url"
  environmentName?: string;
  summary: LoadTestSummary;
}

// OAuth 2.0 Types
export interface OAuthConfig {
  grantType: 'authorization_code' | 'client_credentials' | 'device_code';
  clientId: string;
  clientSecret?: string;
  authUrl: string;
  tokenUrl: string;
  scope?: string;
  redirectUri: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  issuedAt?: string;
  /** 'headers' and older configs use RFC 6749 form encoding before Basic auth. */
  credentials?: 'basic' | 'headers' | 'body';
  resource?: string;
  audience?: string;
}

export interface OAuthOperationOptions {
  requestId?: string;
  timeoutMs?: number;
}

export interface OAuthTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  issuedAt?: string;
  tokenType: string;
  scope?: string;
}

export interface OAuthResult {
  success: boolean;
  data?: OAuthTokenResponse;
  error?: string;
}

export interface IpcChannels {
  'store:get': () => AppState;
  'store:get-variable-context': (collectionId?: string) => VariableContext;
  'store:set': (state: Partial<AppState>) => void;
  'request:send': (request: ApiRequest) => ApiResponse;
  'request:cancel': (requestId: string) => boolean;
  'collection:create': (
    collection: Omit<Collection, 'id' | 'createdAt' | 'updatedAt'>
  ) => Collection;
  'collection:update': (id: string, updates: Partial<Collection>) => void;
  'collection:delete': (id: string) => void;
  'oauth:start-flow': (
    config: OAuthConfig,
    options?: OAuthOperationOptions
  ) => OAuthResult;
  'oauth:refresh-token': (
    config: OAuthConfig,
    options?: OAuthOperationOptions
  ) => OAuthResult;
  'oauth:get-token-info': (config: OAuthConfig) => {
    isValid: boolean;
    expiresIn?: number;
  };
}

// AI Chat Types
export interface AiMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}

export interface AiContext {
  request?: ApiRequest;
  response?: ApiResponse;
  fileContent?: string;
  fileName?: string;
}

export interface AiSession {
  id: string;
  title: string;
  messages: AiMessage[];
  context?: AiContext;
  createdAt: number;
  updatedAt: number;
}

export interface AiSendMessageParams {
  sessionId: string;
  message: string;
  context?: AiContext;
}

export interface AiSendMessageResult {
  success: boolean;
  message?: AiMessage;
  error?: string;
  tokenLimitExceeded?: boolean;
}

export interface AiSessionsState {
  sessions: AiSession[];
  activeSessionId?: string;
}

// Token limit for Qwen 7B model (conservative estimate: ~12K chars ≈ 4K tokens)
export const AI_MAX_CONTEXT_CHARS = 12000;

// =====================================
// Mock Server Types
// =====================================

export type MockResponseType = 'json' | 'text' | 'binary' | 'file';

export type MockHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Path matching strategies for mock routes:
 * - 'exact': Path must match exactly (default)
 * - 'prefix': Path must start with the specified prefix
 * - 'wildcard': Supports * for single segment and ** for multiple segments
 * - 'regex': Path is treated as a regular expression pattern
 */
export type MockPathMatchType = 'exact' | 'prefix' | 'wildcard' | 'regex';

export interface MockRouteHeader {
  key: string;
  value: string;
  enabled: boolean;
}

export interface MockRoute {
  id: string;
  enabled: boolean;
  method: MockHttpMethod;
  path: string; // path pattern based on pathMatchType
  pathMatchType?: MockPathMatchType; // defaults to 'exact' if not specified
  statusCode: number;
  headers: MockRouteHeader[];
  delayMs?: number;
  responseType: MockResponseType;
  body: string; // JSON string, plain text, base64 for binary, or file path for file
  contentType?: string; // optional override for content-type header
}

export interface MockServerDefinition {
  id: string;
  name: string;
  host: string; // default "127.0.0.1"
  port: number | null; // null until user sets it
  routes: MockRoute[];
  /**
   * Emit permissive CORS headers and answer OPTIONS preflights. Off by
   * default; existing servers load without it and behave exactly as before.
   */
  cors?: boolean;
  createdAt: number;
  updatedAt: number;
}

// Runtime status (not persisted)
export interface MockServerRuntimeStatus {
  serverId: string;
  isRunning: boolean;
  error?: string;
}

// Store state for mock servers
export interface MockServersState {
  servers: MockServerDefinition[];
}

// IPC DTOs
export interface MockServerIpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  details?: unknown;
}

export interface MockServerListResponse {
  servers: MockServerDefinition[];
  runtimeStatus: MockServerRuntimeStatus[];
}

export interface MockServerCreateParams {
  name: string;
  host?: string;
  port?: number | null;
  cors?: boolean;
}

export interface MockServerUpdateParams {
  serverId: string;
  name?: string;
  host?: string;
  port?: number | null;
  cors?: boolean;
}

export interface MockRouteCreateParams {
  serverId: string;
  route: Omit<MockRoute, 'id'>;
}

export interface MockRouteUpdateParams {
  serverId: string;
  routeId: string;
  updates: Partial<Omit<MockRoute, 'id'>>;
}

export interface MockRouteDeleteParams {
  serverId: string;
  routeId: string;
}

export interface MockRouteToggleParams {
  serverId: string;
  routeId: string;
  enabled: boolean;
}

export interface MockServerStatusChangedEvent {
  serverId: string;
  isRunning: boolean;
  error?: string;
}

// =====================================
// Application Menu
// =====================================

/**
 * Message pushed from the native application menu (main process) to the
 * renderer. `action` names the command; `theme` / `view` carry the argument
 * for the `set-theme` / `navigate` actions respectively.
 */
export interface MenuActionMessage {
  action:
    | 'new-request'
    | 'save'
    | 'save-as'
    | 'close-tab'
    | 'import'
    | 'open-file'
    | 'export'
    | 'backups'
    | 'settings'
    | 'history'
    | 'toggle-layout'
    | 'choose-theme'
    | 'set-theme'
    | 'navigate';
  theme?: string;
  view?: string;
}

// ─── cURL Tab types ─────────────────────────────────────────────────────────

export interface CurlExecuteRequest {
  id: string;
  rawCommand: string;
}

export interface CurlExecuteResponse {
  id: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  parsed: CurlParsed;
  /** Native cURL exit status, independent of the HTTP status. */
  exitCode?: number;
  error?: string;
}

export interface CurlParsed {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  flags: string[];
}
