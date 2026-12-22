// Event listeners for RestbroRenderer
import { selectedEnvironment } from '../shared/environment-values';
import { isBodyDetached } from '../shared/response-body';
import type { ApiResponse } from '../shared/types';
import { responseBodies } from './utils/response-bodies';
import { TabsManager } from './components/tabs-manager';
import { CollectionsManager } from './components/collections-manager';
import { HistoryManager } from './components/history-manager';
import { EnvironmentManager } from './components/environments/environment-manager';
import { AskAiTab } from './components/AskAiTab';
import { VariableEditDialog } from './components/request/variable-edit-dialog';
import {
  clearEnvironmentTokens,
  clearGeneratedToken,
} from './components/environments/environment-tokens';

interface EventListenersDeps {
  tabsManager: TabsManager;
  collectionsManager: CollectionsManager;
  historyManager: HistoryManager;
  environmentManager: EnvironmentManager;
  askAiTab: AskAiTab;
  saveState: () => Promise<void>;
}

/**
 * Sets up all event listeners for the RestbroRenderer
 */
export function setupEventListeners(deps: EventListenersDeps): void {
  const {
    tabsManager,
    collectionsManager,
    historyManager,
    environmentManager,
    askAiTab,
  } = deps;

  // An edit updates the tab and collection synchronously. Send their latest
  // state across the Electron bridge together after a pause in typing.
  let pendingSave: number | undefined;
  const saveState = () => {
    window.clearTimeout(pendingSave);
    pendingSave = undefined;
    return deps.saveState();
  };
  const persistChange = (event: Event) => {
    if (!(event as CustomEvent).detail?.deferSave) {
      void saveState();
      return;
    }
    window.clearTimeout(pendingSave);
    pendingSave = window.setTimeout(saveState, 350);
  };
  document.addEventListener('tabs-changed', persistChange);
  document.addEventListener('collections-changed', persistChange);
  document.addEventListener('focusout', (event) => {
    if (pendingSave === undefined) return;
    const host = document.getElementById('request-body-editor-host');
    if (
      host?.contains(event.target as Node) &&
      !host.contains(event.relatedTarget as Node)
    ) {
      void saveState();
    }
  });

  document.addEventListener('environment-tokens-invalidated', () => {
    clearEnvironmentTokens(
      collectionsManager.getCollections(),
      tabsManager.getTabs()
    );
    // Saved requests changed in place: persist the whole collection list.
    document.dispatchEvent(
      new CustomEvent('collections-changed', {
        detail: { collections: collectionsManager.getCollections() },
      })
    );
    historyManager.updateRequests((request) => clearGeneratedToken(request)!);
    void saveState();
  });

  // Prevent Cmd/Ctrl +/-/0 from zooming the entire page.
  // The notepad keyboard handler intercepts these when the notepad is active
  // and adjusts editor font size instead.
  document.addEventListener('keydown', (e) => {
    const cmd = navigator.platform.includes('Mac') ? e.metaKey : e.ctrlKey;
    if (
      cmd &&
      (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')
    ) {
      e.preventDefault();
    }
  });

  // Force plain-text copying everywhere. Syntax-highlighted views (response
  // body, JSON tree, headers tables, etc.) put a styled `text/html` payload on
  // the clipboard alongside the plain text, so pasting into other apps carries
  // over colors/fonts. Strip the rich representation and copy only plain text.
  document.addEventListener('copy', (e: ClipboardEvent) => {
    // Respect specialized handlers that already populated the clipboard
    // (e.g. JsonViewer's full-node JSON reconstruction calls preventDefault).
    if (e.defaultPrevented || !e.clipboardData) return;

    // Monaco/CodeMirror and <input>/<textarea> keep their selection in a hidden
    // field, so window.getSelection() is empty there — let them copy natively.
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    const text = selection.toString();
    if (!text) return;

    // Write only plain text; omit the styled text/html representation.
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
  });

  // Save state on page unload
  window.addEventListener('beforeunload', () => {
    saveState();
  });

  // Save state when tab becomes hidden
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveState();
    }
  });

  // Listen for requests to be opened in tabs. A large last response loads
  // from the body store first; later opens wait so tabs keep click order.
  let pendingOpen: Promise<void> | null = null;
  document.addEventListener('open-request-in-tab', (e: Event) => {
    const customEvent = e as CustomEvent;
    const request = customEvent.detail.request;
    const collectionId = customEvent.detail.collectionId;
    if (!request) return;

    const open = (lastResponse?: ApiResponse): void => {
      if (lastResponse?.body) {
        // Restore the response alongside the current saved request. History's
        // request snapshot may predate edits to its URL, headers, or body.
        tabsManager.openRequestInTabWithResponse(
          request,
          lastResponse,
          collectionId
        );
      } else {
        // Open tab with just the request
        tabsManager.openRequestInTab(request, collectionId);
      }
    };

    // Check if we have a previous response for this request
    const lastData = historyManager.getLastResponseForRequest(request.id);
    if (!pendingOpen && !isBodyDetached(lastData?.response)) {
      open(lastData?.response);
      return;
    }
    const run: Promise<void> = (pendingOpen ?? Promise.resolve())
      .then(async () => {
        const response = lastData
          ? await responseBodies
              .hydrate(lastData.response)
              .catch(() => undefined)
          : undefined;
        open(response);
      })
      .catch((error) => console.error('Failed to open request:', error))
      .finally(() => {
        if (pendingOpen === run) pendingOpen = null;
      });
    pendingOpen = run;
  });

  // History modal: clicking a row opens a tab with the historical
  // request + its response so the user can re-send / inspect / clone it.
  document.addEventListener('open-request-from-history', (e: Event) => {
    const customEvent = e as CustomEvent;
    const request = customEvent.detail?.request;
    const response = customEvent.detail?.response;
    if (!request) return;
    if (response) {
      tabsManager.openRequestInTabWithResponse(request, response);
    } else {
      tabsManager.openRequestInTab(request);
    }
  });

  // Response panel "previous responses" dropdown: "Open" restores a stored
  // request + response snapshot into the active tab (same request, so opening
  // a new tab would be confusing). Without this listener the button did
  // nothing for history items that carry their request.
  document.addEventListener('open-previous-request-response', (e: Event) => {
    const customEvent = e as CustomEvent;
    const request = customEvent.detail?.request;
    const response = customEvent.detail?.response;
    if (!request || !response) return;

    if (tabsManager.getActiveTab()) {
      tabsManager.loadHistorySnapshotIntoActiveTab(request, response);
    } else {
      tabsManager.openRequestInTabWithResponse(request, response);
    }
  });

  // Listen for history changes to trigger state saves
  document.addEventListener('history-changed', persistChange);

  // Listen for request updates to save back to collection
  document.addEventListener('request-updated', (e: Event) => {
    const customEvent = e as CustomEvent;
    const updatedRequest = customEvent.detail.request;

    if (updatedRequest) {
      const ownerTab = tabsManager
        .getTabs()
        .find((tab) => tab.request.id === updatedRequest.id);

      // Async updates belong to their request, even while another tab is active.
      if (ownerTab?.collectionId) {
        collectionsManager.updateCollectionRequest(
          ownerTab.collectionId,
          updatedRequest
        );
      }
    }
  });

  document.addEventListener('nav-order-changed', () => {
    saveState();
  });

  // Listen for tab changes to update collection selection
  document.addEventListener('tab-changed', (e: Event) => {
    const customEvent = e as CustomEvent;
    const activeTab = customEvent.detail.activeTab;

    // If the active tab belongs to a collection, select that collection
    if (activeTab && activeTab.collectionId) {
      collectionsManager.setSelectedCollection(activeTab.collectionId);
      collectionsManager.setActiveRequest(activeTab.request?.id);
    } else if (!activeTab) {
      // If no active tab, clear collection selection
      collectionsManager.clearSelection();
      collectionsManager.setActiveRequest(undefined);
    }
  });

  // Listen for Ask AI requests - open with context from response viewer
  document.addEventListener('open-ask-ai', (e: Event) => {
    const customEvent = e as CustomEvent;
    const response = customEvent.detail?.response;
    // Get the current request from tabs manager
    const activeTab = tabsManager.getActiveTab();
    const request = activeTab?.request;
    askAiTab.openWithContext(request, response);
  });

  // Listen for variable edit requests from tooltips
  document.addEventListener('edit-variable-requested', async (e: Event) => {
    const customEvent = e as CustomEvent;
    const { variableName, value, source } = customEvent.detail;

    // Get current state to populate the dialog
    const state = await window.restbro.store.get();
    const activeTab = tabsManager.getActiveTab();
    const collectionId = activeTab?.collectionId;

    const result = await VariableEditDialog.show(
      variableName,
      value,
      source,
      state.environments || [],
      selectedEnvironment(state, collectionId)?.id,
      state.globals || { variables: {} },
      collectionId,
      state.collections || []
    );

    if (result) {
      try {
        if (result.source === 'environment' && result.environmentId) {
          // Update environment variable
          const envIndex = state.environments.findIndex(
            (e: any) => e.id === result.environmentId
          );
          if (envIndex !== -1) {
            state.environments[envIndex].variables[result.variableName] =
              result.newValue;
            await window.restbro.store.set({
              environments: state.environments,
            });
            environmentManager.setEnvironments(state.environments);
            document.dispatchEvent(new CustomEvent('environment-changed'));
          }
        } else if (result.source === 'globals') {
          // Update global variable
          const globals = state.globals || { variables: {} };
          globals.variables[result.variableName] = result.newValue;
          await window.restbro.store.set({ globals });
          document.dispatchEvent(new CustomEvent('globals-updated'));
        } else if (result.source === 'folder' && result.folderId) {
          // Update folder variable
          await window.restbro.collection.update(result.folderId, {
            variables: {
              ...(collectionsManager
                .getCollections()
                .find((c) => c.id === result.folderId)?.variables || {}),
              [result.variableName]: result.newValue,
            },
          });
          // Refresh collections
          const updatedState = await window.restbro.store.get();
          await collectionsManager.setCollections(updatedState.collections);
          document.dispatchEvent(
            new CustomEvent('folder-variables-changed', {
              detail: { folderId: result.folderId },
            })
          );
        }
      } catch (error) {
        console.error('Failed to save variable:', error);
      }
    }
  });
}
