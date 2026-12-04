// SOAP / XML pure helpers extracted from request-manager.ts
// Keeps the renderer-side request manager focused on UI orchestration.

export const SOAP_CONTENT_TYPE_11 = 'text/xml; charset=utf-8';
export const SOAP_CONTENT_TYPE_12 = 'application/soap+xml; charset=utf-8';

export const SOAP_ENVELOPE_NS_11 = 'http://schemas.xmlsoap.org/soap/envelope/';
export const SOAP_ENVELOPE_NS_12 = 'http://www.w3.org/2003/05/soap-envelope';

export const AUTO_SOAP_CONTENT_TYPES = new Set([
  SOAP_CONTENT_TYPE_11,
  SOAP_CONTENT_TYPE_12,
  'text/xml',
  'application/xml',
  'application/json',
]);

export function getSoapContentType(version: '1.1' | '1.2'): string {
  return version === '1.1' ? SOAP_CONTENT_TYPE_11 : SOAP_CONTENT_TYPE_12;
}

export function buildSoapEnvelopeTemplate(
  version: '1.1' | '1.2',
  action: string
): string {
  const envelopeNamespace =
    version === '1.2' ? SOAP_ENVELOPE_NS_12 : SOAP_ENVELOPE_NS_11;
  const actionComment = action
    ? `<!-- SOAPAction: ${action} -->`
    : '<!-- SOAPAction -->';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="${envelopeNamespace}">\n  <soap:Header>\n    ${actionComment}\n  </soap:Header>\n  <soap:Body>\n    <m:Operation xmlns:m="http://tempuri.org/">\n      <m:Value></m:Value>\n    </m:Operation>\n  </soap:Body>\n</soap:Envelope>`;
}

export function syncSoapEnvelopeNamespace(
  xml: string,
  version: '1.1' | '1.2'
): string {
  const targetNamespace =
    version === '1.2' ? SOAP_ENVELOPE_NS_12 : SOAP_ENVELOPE_NS_11;
  if (!xml.trim()) return xml;

  const envelopeTagMatch = xml.match(/<([\w.-]+:)?Envelope\b[^>]*>/i);
  if (!envelopeTagMatch) return xml;

  const openingTag = envelopeTagMatch[0];
  const normalizedTag = openingTag
    .replace(
      new RegExp(
        SOAP_ENVELOPE_NS_11.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'g'
      ),
      targetNamespace
    )
    .replace(
      new RegExp(
        SOAP_ENVELOPE_NS_12.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'g'
      ),
      targetNamespace
    );

  if (normalizedTag === openingTag) {
    return xml;
  }

  return xml.replace(openingTag, normalizedTag);
}

export interface ParsedXml {
  valid: boolean;
  document?: Document;
  error?: string;
}

export function parseXml(xml: string): ParsedXml {
  try {
    const parser = new DOMParser();
    const documentNode = parser.parseFromString(xml, 'application/xml');
    const parserError = documentNode.querySelector('parsererror');
    if (parserError) {
      return {
        valid: false,
        error: 'Invalid XML body. Check tags, attributes, and namespaces.',
      };
    }
    return { valid: true, document: documentNode };
  } catch {
    return { valid: false, error: 'Invalid XML body.' };
  }
}

export function prettyPrintXml(documentNode: Document, source: string): string {
  // A browser's XMLSerializer omits internal DTD subsets. Keep the original
  // source when present rather than dropping entity or attribute definitions.
  if (documentNode.doctype) return source;
  const formatted = documentNode.cloneNode(true) as Document;
  const serializer = new XMLSerializer();
  function indentElement(element: Element, depth: number): void {
    const children = Array.from(element.childNodes);
    // Whitespace inside mixed content, CDATA and xml:space="preserve" can be
    // meaningful to the API. Never insert indentation into these subtrees.
    if (
      !children.length ||
      element.getAttribute('xml:space') === 'preserve' ||
      children.some(
        (child) =>
          child.nodeType === Node.CDATA_SECTION_NODE ||
          (child.nodeType === Node.TEXT_NODE &&
            /[^\t\r\n ]/.test(child.textContent || ''))
      )
    )
      return;
    // Preserve text-only elements verbatim, including significant whitespace.
    if (children.every((child) => child.nodeType === Node.TEXT_NODE)) return;
    for (const child of children) {
      if (child.nodeType === Node.TEXT_NODE) {
        element.removeChild(child);
        continue;
      }
      element.insertBefore(
        formatted.createTextNode('\n' + '  '.repeat(depth + 1)),
        child
      );
      if (child.nodeType === Node.ELEMENT_NODE)
        indentElement(child as Element, depth + 1);
    }
    element.appendChild(formatted.createTextNode('\n' + '  '.repeat(depth)));
  }

  indentElement(formatted.documentElement, 0);
  const declaration = source.match(/^\s*(<\?xml\s[\s\S]*?\?>)/)?.[1];
  return [
    declaration,
    ...Array.from(formatted.childNodes, (child) =>
      serializer.serializeToString(child)
    ),
  ]
    .filter(Boolean)
    .join('\n');
}
