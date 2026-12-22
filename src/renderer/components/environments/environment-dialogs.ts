import { integrations, collectionDefaults } from './environment-integrations';
import {
  requestList,
  usesKey,
  Workspace,
} from '../../../shared/environment-usage';
import { showConfirmDialog } from '../../utils/confirm-dialog';
import { action } from './controls';
import { compareEnvironments } from './environment-compare';
import { showUsages } from './environment-usage';
import { Environment, Globals } from '../../../shared/types';
import { modal } from '../../utils/modal';
import {
  buildDialogResult,
  EnvironmentDialogResult,
} from './environment-drafts';
import { EnvironmentDialogStyles } from './EnvironmentDialogStyles';
import {
  EnvironmentDialogUI,
  EnvironmentDialogState,
  DialogTab,
} from './EnvironmentDialogUI';

/** Debounce for autosave, so typing a value is not one store write per keystroke. */
const AUTO_SAVE_DELAY_MS = 400;

export class EnvironmentDialogs {
  workspace?: () => Workspace;
  private onShowError: (message: string) => void;

  constructor(onShowError: (message: string) => void) {
    this.onShowError = onShowError;
  }

  async promptEnvironmentName(
    defaultValue: string = ''
  ): Promise<string | null> {
    return modal.show(
      'Environment Name',
      'Enter environment name',
      defaultValue
    );
  }

  /**
   * @param onEnvironmentsDeleted Commits a confirmed deletion right away, so it
   * is not lost when the dialog is dismissed.
   * @param onAutoSave Persists edits while the dialog stays open (debounced).
   * @returns The final state when it has not been autosaved yet, otherwise null.
   */
  async showManageDialog(
    environments: Environment[],
    activeEnvironmentId?: string,
    onEnvironmentsDeleted?: (deletedIds: string[]) => void | Promise<void>,
    onAutoSave?: (
      result: EnvironmentDialogResult
    ) => void | Promise<void | boolean>
  ): Promise<EnvironmentDialogResult | null> {
    // Load globals from store
    let loadedGlobals: Globals = { variables: {}, variableDescriptions: {} };
    try {
      const storeState = await window.restbro.store.get();
      loadedGlobals = storeState.globals || {
        variables: {},
        variableDescriptions: {},
      };
    } catch (error) {
      console.error('Failed to load globals:', error);
    }

    return new Promise((resolve) => {
      // Create overlay and dialog containers
      const { overlay, dialog, body } = this.createDialogStructure();

      // Initialize state
      const state: EnvironmentDialogState = {
        workingEnvs: [
          ...environments.map((e) => ({
            ...structuredClone(e),
            variables: { ...e.variables },
            variableDescriptions: { ...(e.variableDescriptions || {}) },
            variableSecrets: { ...(e.variableSecrets || {}) },
            variableDisabled: { ...e.variableDisabled },
          })),
        ],
        workingActiveId: activeEnvironmentId,
        selectedEnvId:
          environments.find((env) => env.id === activeEnvironmentId)?.id ??
          environments[0]?.id ??
          null,
        workingGlobals: {
          variables: { ...loadedGlobals.variables },
          variableDescriptions: {
            ...(loadedGlobals.variableDescriptions || {}),
          },
          variableSecrets: { ...(loadedGlobals.variableSecrets || {}) },
          variableDisabled: { ...loadedGlobals.variableDisabled },
        },
        activeTab: 'environments',
      };

      let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = (): void => {
        if (autoSaveTimer !== null) {
          clearTimeout(autoSaveTimer);
        }
        if (document.body.contains(overlay)) {
          document.body.removeChild(overlay);
        }
      };

      const snapshot = (): EnvironmentDialogResult =>
        buildDialogResult(
          state.workingEnvs,
          state.workingActiveId,
          state.workingGlobals
        );

      const scheduleAutoSave = (): void => {
        if (autoSaveTimer !== null) {
          clearTimeout(autoSaveTimer);
        }
        autoSaveTimer = setTimeout(() => {
          autoSaveTimer = null;
          void onAutoSave?.(snapshot());
        }, AUTO_SAVE_DELAY_MS);
      };

      const handleClose = (): void => {
        // A pending timer means the latest edits are not persisted yet; hand
        // them back so the caller saves them one final time.
        const pending = autoSaveTimer !== null;
        cleanup();
        resolve(pending ? snapshot() : null);
      };

      const setActive = (env: Environment): void => {
        state.workingActiveId = env.id;
        renderBody();
        scheduleAutoSave();
      };

      const duplicateEnv = (env: Environment): void => {
        const copy: Environment = {
          parentId: env.parentId,
          protection: env.protection,
          id: crypto.randomUUID(),
          name: `${env.name} Copy`,
          variables: { ...env.variables },
          variableDescriptions: { ...env.variableDescriptions },
          variableSecrets: { ...env.variableSecrets },
          variableDisabled: { ...env.variableDisabled },
          color: env.color,
        };
        state.workingEnvs.push(copy);
        state.selectedEnvId = copy.id;
        renderBody();
        scheduleAutoSave();
      };

      const deleteEnv = async (env: Environment): Promise<void> => {
        if (state.workingEnvs.some((e) => e.parentId === env.id)) {
          this.onShowError(
            'Choose a different parent for child environments first.'
          );
          return;
        }
        if (
          !(await showConfirmDialog({
            title: 'Delete environment?',
            message: env.name,
            destructive: true,
            confirmLabel: 'Delete',
          }))
        )
          return;
        state.workingEnvs = state.workingEnvs.filter(
          (item) => item.id !== env.id
        );
        if (state.workingActiveId === env.id) {
          state.workingActiveId = undefined;
        }
        state.selectedEnvId = state.workingEnvs[0]?.id ?? null;
        renderBody();
        void onEnvironmentsDeleted?.([env.id]);
      };

      const refresh = (): void => {
        renderBody();
        scheduleAutoSave();
      };
      state.guardDelete = (key): Promise<boolean> | undefined => {
        const workspace = this.workspace?.();
        if (!workspace) return;
        const count = new Set(
          requestList(workspace)
            .filter((r) =>
              usesKey(
                r.request,
                key,
                state.activeTab === 'globals' ? 'global' : 'env'
              )
            )
            .map((r) => r.request.id)
        ).size;
        if (count)
          return showConfirmDialog({
            title: 'Variable in use',
            message:
              key + ' is referenced by ' + count + ' requests. Delete it?',
            confirmLabel: 'Delete',
            destructive: true,
          });
      };
      // Render function
      const renderBody = (): void => {
        body.innerHTML = '';

        const selectedEnv = state.workingEnvs.find(
          (env) => env.id === state.selectedEnvId
        );
        const tabsRow = EnvironmentDialogUI.createTabsRow(
          state.activeTab,
          (tab: DialogTab) => {
            state.activeTab = tab;
            renderBody();
          },
          handleClose,
          selectedEnv && state.activeTab === 'environments'
            ? {
                setActive:
                  state.workingActiveId === selectedEnv.id
                    ? undefined
                    : (): void => setActive(selectedEnv),
                duplicate: () => duplicateEnv(selectedEnv),
                delete: () => deleteEnv(selectedEnv),
              }
            : undefined
        );
        body.appendChild(tabsRow);

        if (state.activeTab === 'globals') {
          // Render globals panel
          const globalsPanel = EnvironmentDialogUI.createGlobalsPanel(
            state.workingGlobals,
            scheduleAutoSave,
            state.guardDelete
          );
          body.appendChild(globalsPanel);
          return;
        }

        // Render environments tab
        if (state.workingEnvs.length === 0) {
          body.appendChild(EnvironmentDialogUI.createEmptyState());
          return;
        }

        const layout = EnvironmentDialogUI.createLayout(
          state,
          (envId) => {
            state.selectedEnvId = envId;
            renderBody();
          },
          (newName) => {
            if (selectedEnv) {
              selectedEnv.name = newName;
              scheduleAutoSave();
            }
          },
          scheduleAutoSave
        );

        body.appendChild(layout);
      };

      // Create header with handlers
      const header = EnvironmentDialogUI.createHeader(
        async () => {
          const name = await this.promptEnvironmentName();
          if (!overlay.isConnected) return;
          dialog.focus({ preventScroll: true });
          if (name) {
            const newEnv: Environment = {
              id: crypto.randomUUID(),
              name,
              variables: {},
            };
            state.workingEnvs.push(newEnv);
            state.selectedEnvId = newEnv.id;
            renderBody();
            scheduleAutoSave();
          }
        },
        async () => {
          if (state.workingEnvs.length === 0) return;

          const confirmed = await showConfirmDialog({
            title: 'Delete all environments?',
            message:
              'Remove ' +
              state.workingEnvs.length +
              ' environments permanently?',
            destructive: true,
            confirmLabel: 'Delete all',
          });
          if (confirmed) {
            const deletedIds = state.workingEnvs.map((e) => e.id);
            state.workingEnvs = [];
            state.selectedEnvId = null;
            state.workingActiveId = undefined;
            renderBody();
            void onEnvironmentsDeleted?.(deletedIds);
          }
        }
      );

      const tools = header.lastElementChild!;
      const compare = action('Compare', () => {
        if (state.workingEnvs.length < 2) {
          this.onShowError('Create a second environment to compare.');
          return;
        }
        compareEnvironments(state.workingEnvs, state.selectedEnvId, refresh);
      });
      if (this.workspace)
        tools.prepend(
          action('Find usages', () =>
            showUsages(state, this.workspace!(), refresh, handleClose)
          )
        );
      tools.prepend(compare);
      if (this.workspace)
        tools.prepend(
          action(
            'Defaults',
            () =>
              collectionDefaults(state, this.workspace!().collections, refresh),
            'Collection defaults'
          )
        );
      tools.prepend(
        action('Import / Export', () => {
          if (state.activeTab === 'environments' && !state.selectedEnvId) {
            this.onShowError('Create an environment first.');
            return;
          }
          integrations(state, refresh, async () => {
            if (autoSaveTimer !== null) {
              clearTimeout(autoSaveTimer);
              autoSaveTimer = null;
            }
            if ((await onAutoSave?.(snapshot())) === false)
              throw new Error('Save failed.');
          });
        })
      );
      // Handle overlay click to close
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          handleClose();
        }
      });

      // Bound to the overlay rather than the document so a nested prompt
      // ("Environment Name") swallows its own Escape instead of closing both.
      overlay.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        handleClose();
      });

      // Assemble dialog
      dialog.appendChild(header);
      dialog.appendChild(body);
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      dialog.focus({ preventScroll: true });

      // Initial render
      renderBody();
    });
  }

  /**
   * Creates the basic dialog structure (overlay, dialog, body)
   */
  private createDialogStructure(): {
    overlay: HTMLDivElement;
    dialog: HTMLDivElement;
    body: HTMLDivElement;
  } {
    EnvironmentDialogStyles.ensureAnimations();

    const overlay = document.createElement('div');
    overlay.style.cssText = EnvironmentDialogStyles.overlay;

    const dialog = document.createElement('div');
    dialog.style.cssText = EnvironmentDialogStyles.dialog;
    dialog.className = 'env-manager';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-label', 'Manage Environments');
    // Focusable so Escape reaches the overlay listener even before the user
    // interacts with any field inside the dialog.
    dialog.tabIndex = -1;

    const body = document.createElement('div');
    body.style.cssText = EnvironmentDialogStyles.body;

    return { overlay, dialog, body };
  }
}
