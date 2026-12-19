/**
 * Maps a Notepad tab language to a built-in pretty-printer.
 *
 * Monaco only ships a formatter for JSON in this app's bundle, so the Notepad
 * provides its own pure formatters (JSON, XML/HTML). The toolbar hides Format for other languages.
 */
import { formatJson, JsonTransformResult } from './notepad-json';
import {
  BACKGROUND_TEXT_THRESHOLD,
  ResponseTextClient,
} from '../response-viewer/response-text-client';
import { formatXml } from './notepad-xml';

type Formatter = (text: string, indent: number) => JsonTransformResult;

const FORMATTERS: Record<string, Formatter> = {
  json: formatJson,
  xml: (text, indent) => formatXml(text, indent, true),
  html: formatXml,
};

/** True when the Notepad can pretty-print the given language itself. */
export function canFormatLanguage(language: string | undefined): boolean {
  return Boolean(language && language in FORMATTERS);
}

/**
 * Pretty-print `text` for the given language. Returns `ok: false` (with the
 * text unchanged) when the language has no formatter or the input is invalid.
 */
export function formatText(
  text: string,
  language: string | undefined,
  indent = 2
): JsonTransformResult {
  const formatter = language ? FORMATTERS[language] : undefined;
  if (!formatter) return { text, ok: false, error: 'No formatter available' };
  return preserveLineEnding(text, formatter(text, indent));
}

function preserveLineEnding(
  original: string,
  result: JsonTransformResult
): JsonTransformResult {
  if (result.ok && result.text !== original && original.includes('\r\n')) {
    return { ...result, text: result.text.replace(/\r?\n/g, '\r\n') };
  }
  return result;
}

/** Keep large response formatting off the renderer's input thread. */
export async function formatInBackground(
  text: string,
  language: string | undefined,
  indent: number
): Promise<JsonTransformResult> {
  if (language !== 'json' || text.length < BACKGROUND_TEXT_THRESHOLD)
    return formatText(text, language, indent);
  const worker = new ResponseTextClient(text);
  try {
    const formatted = await worker.run({ type: 'strictPretty', indent });
    return formatted == null
      ? { ok: false, text, error: 'Invalid JSON' }
      : preserveLineEnding(text, { ok: true, text: formatted });
  } finally {
    worker.dispose();
  }
}
