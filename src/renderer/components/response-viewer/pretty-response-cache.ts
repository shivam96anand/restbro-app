import type { LargeJsonEditor } from './LargeJsonEditor';
import type { MonacoJsonEditor } from '../request/MonacoJsonEditor';
import type { ResponseTextClient } from './response-text-client';
import type { BodyStats } from './response-text';

export interface PrettyResponseView {
  tabId: string;
  timestamp: number;
  raw: string;
  formatted: string;
  editor: MonacoJsonEditor | LargeJsonEditor;
  host: HTMLElement;
  restoreScroll?: () => void;
  client: ResponseTextClient;
  stats: BodyStats;
  large: boolean;
}

/** Only inactive, already-formatted editors live here. Count and text budgets
 * bound the number of editors and the size of the responses retained. */
export class PrettyResponseCache {
  private views = new Map<string, PrettyResponseView>();

  constructor(
    private maxViews = 3,
    private maxChars = 24 * 1024 * 1024
  ) {}

  store(key: string, view: PrettyResponseView): void {
    this.remove(key);
    this.views.set(key, view);
    let chars = 0;
    for (const item of this.views.values())
      chars += item.raw.length + item.formatted.length;
    for (const [oldest, item] of this.views) {
      if (this.views.size <= this.maxViews && chars <= this.maxChars) break;
      chars -= item.raw.length + item.formatted.length;
      this.remove(oldest);
    }
  }

  take(
    key: string,
    timestamp: number,
    raw: string
  ): PrettyResponseView | undefined {
    const view = this.views.get(key);
    if (!view) return;
    this.views.delete(key);
    if (view.timestamp === timestamp && view.raw === raw) return view;
    view.editor.dispose();
    view.client.dispose();
  }

  keepTabs(open: Set<string>): void {
    for (const [key, view] of this.views) {
      if (!open.has(view.tabId)) this.remove(key);
    }
  }

  private remove(key: string): void {
    const view = this.views.get(key);
    view?.editor.dispose();
    view?.client.dispose();
    this.views.delete(key);
  }
}
