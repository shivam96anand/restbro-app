import type { NotepadFileInfo } from './notepad';
import type { ApiRequest, ApiResponse, RequestMode } from './http';
export type * from './http';
import type { Environment, Globals, VariableContext } from './variable-context';
export type {
  Environment,
  Globals,
  VariableContext,
  VaultImport,
  EnvironmentResult,
  DotenvImport,
} from './variable-context';

export type * from './certificates';
import type { LoadTestHistoryEntry } from './loadtest';
export type * from './loadtest';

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

/** Replacement request for an existing history entry. */
export interface HistoryRequestPatch {
  id: string;
  request: ApiRequest;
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
  /** Left JSON text. */
  leftJson: string;
  /** Right JSON text. */
  rightJson: string;
  /** True when leftJson was truncated by an older version. */
  leftTruncated?: boolean;
  /** True when rightJson was truncated by an older version. */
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
  /** Sort object keys recursively when listing differences. */
  sortKeys?: boolean;
  /** Match array entries by value and stable record ID regardless of position. */
  ignoreArrayOrder?: boolean;
  /** Compare strings case-insensitively. */
  caseInsensitive?: boolean;
  /** Ignore whitespace differences inside string values. */
  ignoreStringWhitespace?: boolean;
  /** Glob-ish patterns of JSON Pointer paths to ignore (e.g. "/*\/createdAt"). */
  ignorePaths?: string[];
}

export interface NotepadTab extends NotepadFileInfo {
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
  /** Ask about unsaved tabs on quit. When off, they are kept as drafts. */
  askBeforeQuit: boolean;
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
  environmentBackupsProtected?: boolean;
  collections: Collection[];
  openTabs: RequestTab[];
  /**
   * Newest-first request history with large bodies detached to the response
   * body store. Main keeps it in its own file and serves it through the
   * `history:*` channels; `store:get` never returns it.
   */
  history?: HistoryItem[];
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
export interface RequestBody {
  type: 'none' | 'json' | 'raw' | 'form-data' | 'form-urlencoded';
  content: string;
  format?: 'json' | 'xml' | 'yaml' | 'text' | 'form-urlencoded';
  contentType?: string;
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
  'store:import-dotenv': () => Promise<
    import('./variable-context').DotenvImport
  >;
  'store:export-dotenv': (
    scope: Globals
  ) => Promise<import('./variable-context').EnvironmentResult>;
  'store:import-vault': (
    input: import('./variable-context').VaultImport
  ) => Promise<import('./variable-context').EnvironmentResult>;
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

export type {
  CurlExecuteRequest,
  CurlExecuteResponse,
  CurlParsed,
} from './curl';
