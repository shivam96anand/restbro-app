/**
 * Swagger/OpenAPI preview renderer for the notepad preview pane.
 *
 * Parses YAML/JSON specs with js-yaml and renders them via SwaggerUI in an
 * iframe. The parsed spec is published over a loopback HTTP URL in the main
 * process so SwaggerUI can resolve recursive internal $ref values against a
 * normal hierarchical URL instead of a viewer document or file URL.
 */
import jsyaml from 'js-yaml';

interface SwaggerSpec {
  openapi?: string;
  swagger?: string;
  [key: string]: unknown;
}

const activeRenders = new WeakMap<HTMLElement, symbol>();

export function cancelSwagger(container: HTMLElement): void {
  activeRenders.delete(container);
}

/**
 * Parse YAML or JSON content to a Swagger spec object.
 *
 * Real-world specs are messy: JSON with a BOM, YAML with duplicate keys, or a
 * file with leading `---`/multiple documents. js-yaml parses JSON too, so YAML
 * is the fallback for anything `JSON.parse` rejects.
 */
function parseSwaggerContent(content: string): SwaggerSpec | null {
  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as SwaggerSpec;
    } catch {
      // Fall through to YAML
    }
  }

  try {
    // `json: true` downgrades duplicate keys from an error to an override, and
    // loadAll copes with multi-document files (`---` separated).
    const docs: unknown[] = [];
    jsyaml.loadAll(trimmed, (doc) => docs.push(doc), { json: true });
    const spec = docs.find(
      (doc) => doc && typeof doc === 'object' && !Array.isArray(doc)
    );
    if (spec) return spec as SwaggerSpec;
  } catch {
    // YAML errors can contain the source line, including credentials.
    return null;
  }

  return null;
}

function renderSwaggerError(container: HTMLElement, message: string): void {
  const pre = document.createElement('pre');
  pre.className = 'swagger-error';
  pre.textContent = message;
  container.replaceChildren(pre);
}

/**
 * Check if the content is a valid Swagger/OpenAPI spec.
 */
export function isSwaggerContent(content: string): boolean {
  const spec = parseSwaggerContent(content);
  if (!spec) return false;
  return !!(spec.openapi || spec.swagger);
}

/**
 * Render the Swagger preview by loading swagger-viewer.html in an iframe and
 * passing the parsed spec via postMessage.
 *
 * swagger-viewer.html has its own CSP that allows inline scripts, so it is
 * not subject to the parent page's strict `script-src 'self'` policy.
 * SwaggerUI is NOT initialized until it receives the spec via postMessage,
 * preventing any spurious fetch attempts.
 */
export async function renderSwagger(
  source: string,
  container: HTMLElement
): Promise<void> {
  const renderId = Symbol();
  activeRenders.set(container, renderId);
  container.innerHTML = '';

  const spec = parseSwaggerContent(source);
  if (!spec) {
    renderSwaggerError(
      container,
      source.trim()
        ? 'Could not parse this file as YAML or JSON — check the syntax.'
        : 'Nothing to preview yet.'
    );
    return;
  }
  if (!spec.openapi && !spec.swagger) {
    renderSwaggerError(
      container,
      'Parsed successfully, but no top-level "openapi" or "swagger" version field was found.'
    );
    return;
  }

  let previewResult:
    | {
        ok?: boolean;
        error?: string;
        previewUrl?: string;
      }
    | undefined;

  try {
    previewResult = await window.restbro.notepad.prepareSwaggerPreview(
      JSON.stringify(spec)
    );
  } catch {
    previewResult = {
      ok: false,
      error: 'Failed to prepare Swagger preview',
    };
  }

  if (renderId !== activeRenders.get(container)) {
    return;
  }

  if (!previewResult?.ok || !previewResult.previewUrl) {
    renderSwaggerError(
      container,
      previewResult?.error || 'Failed to prepare Swagger preview'
    );
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.className = 'notepad-swagger-iframe';
  iframe.src = 'swagger-viewer.html';

  // Once the iframe document is ready, post the spec so SwaggerUI can render.
  iframe.addEventListener('load', () => {
    if (renderId !== activeRenders.get(container)) {
      return;
    }

    try {
      iframe.contentWindow?.postMessage(
        { type: 'swagger-preview-url', url: previewResult.previewUrl },
        '*'
      );
    } catch {
      // Silently ignore if the iframe window is unavailable.
    }
  });

  container.appendChild(iframe);
}
