# Restbro renderer — CustomEvent catalog

Events are dispatched on `document` unless otherwise noted. Reuse one of these before adding a new
name. Regenerate with:

```bash
grep -rhoE "new CustomEvent\('[a-z0-9-]+'" src/renderer | sort -u
```

## App shell / navigation

| Event | `detail` | Emitted by → consumed by |
|---|---|---|
| `nav-tab-switched` | `{ tab }` | `app-manager` → `index.ts` lazy init |
| `switch-to-tab` | `{ tab }` | anywhere → `app-manager` (key is `tab`, **not** `tabName`) |
| `nav-order-changed` | `{ order }` | `app-manager` → persistence |
| `theme-changed` | `{ theme }` | `theme-manager` → Monaco editors |
| `show-toast` | `{ type, message, durationMs? }` | anywhere → `toast-manager` |
| `open-certificate-settings` | — | response banner → Settings security tab |
| `open-history` | — | search toolbar / menu → `history-panel` |

## Collections

| Event | `detail` |
|---|---|
| `collections-changed` | `{ collections, deferSave?, editedId? }` — request edits share a debounced workspace save with tab edits. `editedId` marks a single request edit (saved as one item); without it the next save sends the whole list. Every renderer-only change to collections must dispatch it. |
| `collection-renamed` | `{ collectionId, name }` |
| `collection-start-inline-rename` | `{ collectionId }` |
| `open-request-in-tab` | `{ request, collectionId }` |
| `request-saved` / `request-deleted` | `{ request }` / `{ requestId }` |
| `folder-variables-changed` | `{ collectionId }` |

## Request / response lifecycle

| Event | `detail` |
|---|---|
| `request-updated` | `{ request, requestMode? }` — routed by `request.id` to the owning tab and collection |
| `request-auth-updated` | `{ requestId, previousAuth, auth }` — asynchronous OAuth result; merged into the owner only if its auth is unchanged |
| `send-without-verification-once` | `{ requestId }` on `#send-request` only — main confirms the resolved HTTPS host |
| `request-sending` | `{ requestId, requestMode, timestamp }` |
| `response-received` | `{ request, response, requestMode }` (mode at send time) |
| `request-failed` | `{ requestId, error }` |
| `request-cancelled` / `request-cancel-trigger` | `{ requestId }` / — |
| `request-save-tab` | `{ tabId }` |
| `request-method-changed` | — |
| `request-mode-changed` / `request-mode-switched` / `request-mode-toggle-clicked` | mode payloads |
| `url-query-extracted` | `{ params }` |
| `params-editor-mutated` | — (bubbles) |
| `active-details-tab-changed` | `{ activeDetailsTab }` |
| `body-on-bodyless-method-toggled` | `{ enabled }` |
| `auth-inputs-rendered` / `oauth-advanced-toggled` | — |

## Response viewer

| Event | `detail` |
|---|---|
| `response-cleared` | `{ requestId }` |
| `response-view-preference-updated` | `{ … }` |
| `response-viewer-mode-changed` | `{ mode }` |
| `response-json-path-changed` | `{ path }` |
| `response-controls-state` | `{ … }` |
| `response-large-json-pretty-selected` | `{ tabId, responseTimestamp, selected }` records whether this large JSON response should reopen in Pretty. |
| `trigger-response-search` | — |
| `request-previous-responses` | `{ requestId }` |
| `display-previous-response` / `open-previous-request-response` | response payloads |

## Tabs

| Event | `detail` |
|---|---|
| `tabs-changed` | `{ tabs, activeTabId, deferSave? }` |
| `tab-changed` | `{ tabId }` |
| `tab-reorder` | `{ from, to }` |
| `tab-rename` | `{ tabId, name }` |
| `tab-closed-with-response` | `{ … }` |
| `mode-response-restored` | `{ … }` |
| `get-active-tab-data` | — (query pattern) |

## Environments

| Event | `detail` |
|---|---|
| `environment-changed` | — |
| `globals-updated` | — |
| `edit-variable-requested` | `{ variableName, value, source }` |

## Cross-tool bridges

| Event | `detail` |
|---|---|
| `open-ask-ai` | `{ context }` |
| `open-in-notepad` | `{ text, title?, language? }` |
| `open-in-curl-tool` | `{ curlCommand, sensitiveKey? }` |
| `json-compare-load` | `{ left, right, … }` |
| `loadtest-prefill-request` | `{ request, collectionId? }` replaces the whole target. During an active run, keep progress and Cancel visible and decline the handoff. |
| `open-request-from-history` | `{ entry }` |

- `environment-tokens-invalidated`: emitted synchronously when the user switches environments or edits environment settings and values. It clears generated OAuth tokens in open tabs, saved requests, and history before persistence. Pending OAuth work uses an environment generation to reject old results.
