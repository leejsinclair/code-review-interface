// The read-only HTTP layer every adapter call goes through (constitution VIII.3, FR-027, VO-039).
// Any method but GET is refused before the network is touched; failures map to neutral AdapterError codes. The one
// exception is `createReadOnlyQuery`: a fixed query document, which a query endpoint only takes by POST.

import { AdapterError, type PlatformId, type ReadOnlyFetch, type ReadOnlyQuery } from '../contracts/shared.ts';
import { memoGet, memoKey } from './request-memo.ts';

/** The network fetch the layer wraps; injected so tests replay recorded fixtures. */
export type NetworkFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type ReadOnlyFetchOptions = {
  platform: PlatformId;
  fetch: NetworkFetch;
};

/** Thrown when anything other than GET reaches the layer. */
export class ReadOnlyViolationError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(`${method} refused: platform access is read-only (GET only)`);
    this.name = 'ReadOnlyViolationError';
    this.method = method;
  }
}

function requestedMethod(input: unknown, init: unknown): string {
  const fromInit = init !== null && typeof init === 'object' ? (init as { method?: unknown }).method : undefined;
  if (typeof fromInit === 'string') return fromInit;
  if (input instanceof Request) return input.method;
  return 'GET';
}

/** Maps a status to an AdapterError code; null for 2xx, which is passed through as is. */
function codeForStatus(status: number): 'unauthorized' | 'not_found' | 'unavailable' | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not_found';
  // 5xx, and any other status a read cannot use (rate limits, unexpected 4xx), is a gap, not data.
  return 'unavailable';
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

export function createReadOnlyFetch(options: ReadOnlyFetchOptions): ReadOnlyFetch {
  const { platform, fetch: network } = options;

  const send = async (target: string, headers: HeadersInit | undefined): Promise<Response> => {
    const init: RequestInit = { method: 'GET', redirect: 'manual' };
    if (headers !== undefined) init.headers = headers;
    try {
      return await network(target, init);
    } catch (cause) {
      throw new AdapterError('unavailable', platform, `${platform}: network request failed`, { cause });
    }
  };

  const read = async (url: string | URL | Request, init: RequestInit | undefined): Promise<Response> => {
    const input: unknown = url;
    let target = input instanceof Request ? input.url : String(input);
    const headers = init?.headers;
    let response: Response;
    for (let hop = 0; ; hop += 1) {
      response = await send(target, headers);
      if (!REDIRECT_STATUSES.has(response.status)) break;
      await response.body?.cancel().catch(() => undefined);
      // ADR 0002: follow only a same-origin Location, so the credential header never leaves the origin.
      const location = response.headers.get('location');
      if (location === null) {
        throw new AdapterError('unavailable', platform, `${platform}: HTTP ${response.status} without a Location`);
      }
      let next: URL;
      try {
        next = new URL(location, target);
      } catch {
        throw new AdapterError('unavailable', platform, `${platform}: HTTP ${response.status} with an invalid Location`);
      }
      if (next.origin !== new URL(target).origin) {
        throw new AdapterError('unavailable', platform, `${platform}: redirect to another origin refused`);
      }
      if (hop + 1 > MAX_REDIRECTS) {
        throw new AdapterError('unavailable', platform, `${platform}: more than ${MAX_REDIRECTS} redirects`);
      }
      target = next.href;
    }

    const code = codeForStatus(response.status);
    if (code !== null) {
      await response.body?.cancel().catch(() => undefined);
      throw new AdapterError(code, platform, `${platform}: HTTP ${response.status}`);
    }
    return response;
  };

  // Inside a request scope a repeated GET shares one network read (FR-017). The body is read once and
  // replayed as a fresh Response to each caller, so no caller consumes another's stream.
  return async (url, init) => {
    const method = requestedMethod(url, init);
    if (method.toUpperCase() !== 'GET') throw new ReadOnlyViolationError(method);
    const asInput: unknown = url;
    const target = asInput instanceof Request ? asInput.url : String(url);
    // The same URL answers differently by `Accept` (a pull request as JSON or as a diff), so it is part of the key.
    const sent = new Headers(init?.headers);
    const credential = `${sent.get('authorization') ?? ''}\n${sent.get('accept') ?? ''}`;
    const shared = await memoGet(memoKey(target, credential), async () => {
      const response = await read(url, init);
      return { body: await response.arrayBuffer(), status: response.status, statusText: response.statusText, headers: [...response.headers] };
    });
    // 204 and 205 may not carry a body, not even an empty one.
    const body = shared.status === 204 || shared.status === 205 ? null : shared.body.slice(0);
    return new Response(body, { status: shared.status, statusText: shared.statusText, headers: shared.headers });
  };
}

/** A document with one `query` operation and nothing that could be run as a change. */
const isQuery = (document: string): boolean => /^\s*query\b/.test(document) && !/\b(mutation|subscription)\b/i.test(document) && document.match(/\bquery\b/g)?.length === 1;

/** Sends one read-only query. Redirects are refused: the credential goes to the address asked for and no other. */
export function createReadOnlyQuery(options: ReadOnlyFetchOptions): ReadOnlyQuery {
  const { platform, fetch: network } = options;
  return async (url, document, variables, init) => {
    if (!isQuery(document)) throw new ReadOnlyViolationError('A document that is not a single query');
    let response: Response;
    try {
      response = await network(url, { method: 'POST', redirect: 'manual', headers: { ...init?.headers, 'content-type': 'application/json' }, body: JSON.stringify({ query: document, variables }) });
    } catch (cause) {
      throw new AdapterError('unavailable', platform, `${platform}: network request failed`, { cause });
    }
    const code = codeForStatus(response.status);
    if (code !== null) {
      await response.body?.cancel().catch(() => undefined);
      throw new AdapterError(code, platform, `${platform}: HTTP ${response.status}`);
    }
    const body = (await response.json()) as { data?: unknown; errors?: unknown };
    // A query endpoint answers 200 with `errors` when it refuses part of the question.
    if (Array.isArray(body.errors) && body.errors.length > 0) throw new AdapterError('unavailable', platform, `${platform}: the query was refused`);
    return body.data;
  };
}
