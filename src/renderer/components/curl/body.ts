import type { CurlExecuteResponse } from '../../../shared/types';
import { MonacoJsonEditor } from '../request/MonacoJsonEditor';
import { MonacoXmlEditor } from '../request/MonacoXmlEditor';
import { parseXml, prettyPrintXml } from '../request/soap-xml-helpers';
import { LargeJsonEditor } from '../response-viewer/LargeJsonEditor';
import { RawResponseEditor } from '../response-viewer/RawResponseEditor';
import { PrettyJsonLayout } from '../response-viewer/pretty-json-layout';
import { formatResponseJson } from '../response-viewer/response-text';
import {
  ResponseTextClient,
  BACKGROUND_TEXT_THRESHOLD,
} from '../response-viewer/response-text-client';
import { setupHtmlPreview } from './html';

/** The source stays on the snapshot. Editors only own a disposable view. */
export class CurlBody {
  private result?: CurlExecuteResponse;
  private editor?: { dispose(): void };
  private client?: ResponseTextClient;
  private mounted = false;
  private bodyTab = true;
  private readonly host: HTMLElement;
  // Cache one layout without retaining an evicted history snapshot.
  private layouts = new WeakMap<CurlExecuteResponse, PrettyJsonLayout>();

  constructor(private readonly root: HTMLElement) {
    this.host = root.querySelector<HTMLElement>('#curl-response-body-content')!;
    new MutationObserver(() => this.refresh()).observe(root, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }

  show(result: CurlExecuteResponse): void {
    this.unmount();
    this.result = result;
    this.bodyTab = true;
    this.refresh();
  }

  selectBody(visible: boolean): void {
    this.bodyTab = visible;
    this.refresh();
  }

  clear(): void {
    this.result = undefined;
    this.unmount();
  }

  forgetHistory(): void {
    this.layouts = new WeakMap();
  }

  private unmount(): void {
    this.mounted = false;
    this.client?.dispose();
    this.client = undefined;
    this.editor?.dispose();
    this.editor = undefined;
    this.host.replaceChildren();
  }

  private refresh(): void {
    if (
      !this.bodyTab ||
      (this.root.classList.contains('tab-content') &&
        !this.root.classList.contains('active'))
    ) {
      if (this.mounted) this.unmount();
      return;
    }
    if (this.mounted || !this.result) return;
    this.mounted = true;
    const { body, headers, bodyNotice } = this.result;
    if (!body || bodyNotice) {
      this.plain(bodyNotice || 'No response body');
      return;
    }
    const type = headers['content-type'] || headers['Content-Type'] || '';
    const json = /\bjson\b/i.test(type) || /^\s*[[{]/.test(body.slice(0, 64));
    const xml = /\bxml\b/i.test(type);
    if (body.length >= BACKGROUND_TEXT_THRESHOLD) {
      void this.large(this.result, json, xml);
      return;
    }
    try {
      if (json) {
        const formatted = formatResponseJson(body, true, true);
        if (formatted !== null) {
          this.editor = new MonacoJsonEditor({
            container: this.host,
            value: formatted,
            onChange: (): void => {},
            readOnly: true,
          });
          return;
        }
      }
      if (xml) {
        const parsed = parseXml(body);
        if (parsed.valid && parsed.document) {
          this.editor = new MonacoXmlEditor({
            container: this.host,
            value: prettyPrintXml(parsed.document, body),
            onChange: (): void => {},
            readOnly: true,
          });
          return;
        }
      }
      if (/\btext\/html\b/i.test(type)) {
        setupHtmlPreview(this.host, body);
        return;
      }
    } catch {
      /* Keep the source accessible if an optional formatter fails. */
    }
    this.plain(body);
  }

  private plain(text: string): void {
    const pre = document.createElement('pre');
    pre.className = 'curl-tool__response-body';
    pre.textContent = text;
    this.host.replaceChildren(pre);
  }

  private async large(
    result: CurlExecuteResponse,
    json: boolean,
    xml: boolean
  ): Promise<void> {
    const client = new ResponseTextClient(result.body);
    this.client = client;
    const current = (): boolean => this.client === client;
    this.plain('Preparing response…');
    const container = document.createElement('div');
    container.style.height = '100%';
    try {
      if (json) {
        let layout = this.layouts.get(result) ?? null;
        if (!layout) {
          const formatted = await client.run({ type: 'strictPretty' });
          if (!current()) return;
          if (formatted)
            layout = await PrettyJsonLayout.prepare(formatted, current);
        }
        if (!current()) return;
        if (layout) {
          this.layouts = new WeakMap([[result, layout]]);
          this.host.replaceChildren(container);
          this.editor = new LargeJsonEditor(
            container,
            layout,
            client,
            false,
            13
          );
          return;
        }
      }
      this.host.replaceChildren(container);
      this.editor = new RawResponseEditor(
        container,
        result.body,
        client,
        false,
        13,
        xml ? 'xml' : json ? 'json' : 'plain'
      );
    } catch {
      if (current())
        this.plain(
          'Preview unavailable. Copy still contains the original response.'
        );
    }
  }
}
