import { formatResponseJson } from '../../../components/response-viewer/response-text';
import { checkDuplicateKeys } from './jsonDocument';

/** Strict input only. Never extract a JSON fragment from an invalid draft or
 * reserialize a rounded ID when opening a response, formatting or minifying. */
export function formatJson(text: string, pretty = true): string {
  try {
    JSON.parse(text);
    checkDuplicateKeys(text);
    return formatResponseJson(text, pretty) ?? text;
  } catch {
    return text;
  }
}
