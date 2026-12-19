import type { WebContents } from 'electron';
import type {
  CurlExecuteRequest,
  CurlExecuteResponse,
} from '../../../shared/types';
import { executeCurl, cancelCurl } from '../curl-executor';

const owners = new Map<string, WebContents>();

export function cancelOwnedCurl(sender: WebContents, id: string): boolean {
  return owners.get(id) === sender && cancelCurl(id);
}

/** A top-level document owns the Cancel control. Subframes and same-document
 * navigation (including tab switches) must leave its transfer alone. */
export async function executeOwnedCurl(
  sender: WebContents,
  request: CurlExecuteRequest
): Promise<CurlExecuteResponse> {
  if (
    !request ||
    typeof request.id !== 'string' ||
    !request.id ||
    typeof request.rawCommand !== 'string' ||
    (request.sensitiveKey !== undefined &&
      typeof request.sensitiveKey !== 'string') ||
    sender.isDestroyed() ||
    owners.has(request.id)
  )
    throw new Error('Invalid or duplicate cURL request.');
  const { id } = request;
  const cancel = (): void => {
    cancelOwnedCurl(sender, id);
  };
  const navigate = (
    event: Electron.WebContentsDidStartNavigationEventParams
  ): void => {
    if (event.isMainFrame && !event.isSameDocument) cancel();
  };
  owners.set(id, sender);
  sender.once('destroyed', cancel);
  sender.once('render-process-gone', cancel);
  sender.on('did-start-navigation', navigate);
  try {
    return await executeCurl(request);
  } finally {
    owners.delete(id);
    sender.removeListener('destroyed', cancel);
    sender.removeListener('render-process-gone', cancel);
    sender.removeListener('did-start-navigation', navigate);
  }
}
