/**
 * Tracks collection changes the main process has not received yet, so saves
 * send only what changed. A request edit announces its collection id and is
 * sent as a single-item update; any other `collections-changed` event (moves,
 * duplicates, bulk token clearing, …) sends the whole list on the next save.
 */
export interface PendingCollectionChanges {
  full: boolean;
  edited: string[];
}

export class CollectionsSync {
  private full = false;
  private edited = new Set<string>();

  constructor(target: EventTarget = document) {
    target.addEventListener('collections-changed', (event) => {
      const id = (event as CustomEvent).detail?.editedId;
      if (typeof id === 'string') this.edited.add(id);
      else this.full = true;
    });
  }

  /** Changes to send now; hand them back to `restore` if the save fails. */
  take(): PendingCollectionChanges {
    const pending = { full: this.full, edited: [...this.edited] };
    this.full = false;
    this.edited.clear();
    return pending;
  }

  restore(pending: PendingCollectionChanges): void {
    if (pending.full) this.full = true;
    pending.edited.forEach((id) => this.edited.add(id));
  }
}
