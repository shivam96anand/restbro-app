import { confirmTarget } from './environment-protection';
import { enabled, selectedEnvironment } from '../../shared/environment-values';
import { ApiRequest, ApiResponse } from '../../shared/types';
import { oauthManager } from './oauth';
import {
  composeFinalRequest,
  buildFolderVars,
  unresolvedInputs,
} from './variables';
import { storeManager } from './store-manager';
import { URL } from 'url';
import { RequestBuilder } from './request-builder';
import { RequestErrorFormatter } from './request-error-formatter';
import { parseRequestProxy } from './request-proxy';
import { sendHttpRequest } from './request-transport';
import { DEFAULT_REQUEST_TIMEOUT_MS } from '../../shared/constants';
import { ensureRequestOAuth } from './request-oauth';

/**
 * Decide the default scheme for a protocol-less URL.
 * Returns 'http' for loopback / private-LAN / `.local` hosts and any host
 * that explicitly carries a non-443 port; 'https' otherwise.
 */
function guessDefaultScheme(rawUrl: string): 'http' | 'https' {
  // Strip path/query/fragment — we only care about the authority component.
  const authority = rawUrl.split(/[/?#]/)[0] || '';
  if (!authority) return 'https';

  // Split off port. Bracketed IPv6: [::1]:8080
  let host = authority;
  const ipv6Match = authority.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (ipv6Match) {
    host = ipv6Match[1];
  } else {
    const colonIdx = authority.lastIndexOf(':');
    if (colonIdx > -1 && /^\d+$/.test(authority.slice(colonIdx + 1))) {
      host = authority.slice(0, colonIdx);
    }
  }

  const lowerHost = host.toLowerCase();

  // Loopback
  if (
    lowerHost === 'localhost' ||
    lowerHost === '0.0.0.0' ||
    lowerHost === '::1' ||
    lowerHost.endsWith('.localhost')
  ) {
    return 'http';
  }
  // mDNS / .local
  if (lowerHost.endsWith('.local')) return 'http';

  // IPv4 private ranges
  const ipv4 = lowerHost.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127) return 'http'; // loopback
    if (a === 10) return 'http'; // 10.0.0.0/8
    if (a === 192 && b === 168) return 'http'; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return 'http'; // 172.16.0.0/12
    if (a === 169 && b === 254) return 'http'; // link-local
  }

  return 'https';
}

/**
 * Leading `scheme://` of a URL, lowercased, or '' when the URL has none.
 * Requires the `//` so a protocol-less `localhost:8080` is still treated as
 * host:port rather than a "localhost" scheme.
 */
function detectScheme(rawUrl: string): string {
  const match = rawUrl.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  return match ? match[1].toLowerCase() : '';
}

class RequestManager {
  private preparingRequests = new Map<string, { cancelled: boolean }>();
  private activeRequests = new Map<string, AbortController>();

  async sendRequest(
    request: ApiRequest,
    options?: {
      environmentId?: string;
      timeoutMs?: number;
      prepared?: boolean;
      protectedTarget?: boolean;
    }
  ): Promise<ApiResponse> {
    const startTime = Date.now();
    const requestId = request.id || `request-${Date.now()}`;

    const state = storeManager.getState();
    let updatedRequest = request;
    const activeEnv = options?.prepared
      ? undefined
      : selectedEnvironment(
          state,
          request.collectionId,
          options?.environmentId
        );
    const protectedTarget = options?.protectedTarget || !!activeEnv?.protection;
    // Load test workers receive an already resolved, validated snapshot.
    // Ordinary sends continue to use the current variable context and OAuth.
    if (!options?.prepared) {
      const owner = request.collectionId
        ? state.collections.find((c) => c.id === request.collectionId)
        : undefined;
      const folderVars = buildFolderVars(
        owner?.type === 'request'
          ? (owner.parentId ?? owner.id)
          : request.collectionId,
        state.collections
      );
      const resolved = composeFinalRequest(
        request,
        activeEnv,
        enabled(state.globals),
        folderVars
      );
      updatedRequest = {
        ...request,
        ...resolved,
        body: resolved.body as ApiRequest['body'],
      };
      const unresolvedVars = unresolvedInputs(updatedRequest, {
        requestVars: request.variables,
        folderVars,
        envVars: activeEnv?.variables,
        globalVars: enabled(state.globals)?.variables,
      });
      if (unresolvedVars.length > 0) {
        const endTime = Date.now();
        const errorBody = RequestErrorFormatter.formatUnresolvedVariablesError(
          updatedRequest.url,
          unresolvedVars
        );
        return Promise.resolve({
          clientFailure: 'validation',
          status: 400,
          statusText: 'Unresolved Variables',
          headers: { 'Content-Type': 'application/json' },
          body: errorBody,
          time: endTime - startTime,
          size: Buffer.byteLength(errorBody),
          timestamp: endTime,
        });
      }
    }
    const proxy = parseRequestProxy(state.requestSettings);
    if (!options?.prepared) {
      const preparation = { cancelled: false };
      this.preparingRequests.set(requestId, preparation);
      try {
        if (activeEnv?.protection) {
          const raw = updatedRequest.url.trim();
          await confirmTarget(
            activeEnv,
            updatedRequest,
            detectScheme(raw) ? raw : guessDefaultScheme(raw) + '://' + raw
          );
          if (preparation.cancelled)
            throw new Error('Request cancelled by user');
        }
        updatedRequest = await ensureRequestOAuth(updatedRequest);
        if (preparation.cancelled) throw new Error('Request cancelled by user');
      } finally {
        this.preparingRequests.delete(requestId);
      }
    }

    const controller = new AbortController();
    this.activeRequests.set(requestId, controller);
    try {
      const authQueryParams =
        RequestBuilder.buildAuthQueryParams(updatedRequest);
      const mergedParams = RequestBuilder.mergeParams(
        updatedRequest.params,
        authQueryParams
      );
      const rawUrl = updatedRequest.url.trim();
      const scheme = detectScheme(rawUrl);
      if (scheme && scheme !== 'http' && scheme !== 'https') {
        throw new Error(
          `Unsupported protocol "${scheme}:". Restbro can only send http:// and https:// requests.`
        );
      }
      const normalizedUrl = scheme
        ? rawUrl
        : `${guessDefaultScheme(rawUrl)}://${rawUrl}`;
      const urlString = RequestBuilder.buildUrlWithParams(
        normalizedUrl,
        mergedParams
      );

      // Get request settings
      const settings =
        protectedTarget && state.requestSettings
          ? { ...state.requestSettings, followRedirects: false }
          : state.requestSettings;
      const timeoutMs =
        options?.timeoutMs ??
        settings?.defaultTimeoutMs ??
        DEFAULT_REQUEST_TIMEOUT_MS;

      return await sendHttpRequest({
        request: updatedRequest,
        target: new URL(urlString),
        settings,
        proxy,
        timeoutMs,
        startTime,
        signal: controller.signal,
      });
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      )
        throw error;
      const endTime = Date.now();
      const body = RequestErrorFormatter.formatGeneralError(
        error,
        updatedRequest.url
      );
      const status = RequestErrorFormatter.getErrorStatusCode(error);
      return {
        status,
        clientFailure:
          status === 408 ||
          (error as NodeJS.ErrnoException)?.code === 'ETIMEDOUT'
            ? 'timeout'
            : 'network',
        ...(status === 495 ? { certificateError: true } : {}),
        statusText: 'Request Failed',
        headers: { 'Content-Type': 'application/json' },
        body,
        time: endTime - startTime,
        size: Buffer.byteLength(body),
        timestamp: endTime,
      };
    } finally {
      if (this.activeRequests.get(requestId) === controller) {
        this.activeRequests.delete(requestId);
      }
    }
  }

  cancelRequest(requestId: string): boolean {
    const preparation = this.preparingRequests.get(requestId);
    if (preparation) {
      preparation.cancelled = true;
      oauthManager.cancelAll(requestId);
      return true;
    }
    const active = this.activeRequests.get(requestId);

    if (!active) return false;
    active.abort();
    return true;
  }
}

export const requestManager = new RequestManager();
