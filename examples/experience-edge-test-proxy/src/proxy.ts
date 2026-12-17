import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ProxyConfig } from './config.ts';
import { getFaultState, isRecord } from './fault-schedule.ts';

const upstreamOrigin = 'https://edge-platform.sitecorecloud.io';
const graphqlPath = '/v1/content/api/graphql/v1';

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function secretMatches(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readBody(request: Request, limit: number): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new HttpError(413, 'Request body too large');
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export function createHandler(
  config: ProxyConfig,
  fetcher: typeof fetch = fetch,
  now = Date.now,
  delay: (ms: number, signal: AbortSignal) => Promise<void> =
    (ms, signal) => sleep(ms, undefined, { signal }),
  log: (message: string) => void = console.error,
): (request: Request) => Promise<Response> {
  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/healthz') {
      if (request.method !== 'GET') throw new HttpError(405, 'Use GET');
      return json({
        service: 'experience-edge-test-proxy',
        enabled: config.enabled,
        fault: getFaultState(config.schedule, now(), config.enabled),
      });
    }
    if (!config.enabled) throw new HttpError(503, 'Test proxy is disabled');

    const isGraphql = url.pathname === graphqlPath;
    const isStaticFile = url.pathname.startsWith('/v1/files/');
    if (!isGraphql && !isStaticFile) throw new HttpError(404, 'Unsupported Edge endpoint');
    const origin = request.headers.get('origin');
    if (origin && !config.allowedOrigins.includes(origin)) throw new HttpError(403, 'Origin not allowed');
    if (request.method === 'OPTIONS') {
      if (!origin) throw new HttpError(400, 'Origin required for preflight');
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': isGraphql ? 'GET, POST, OPTIONS' : 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'content-type, x-sitecore-contextid',
          'Cache-Control': 'no-store',
        },
      });
    }
    if (
      isGraphql ? !['GET', 'POST'].includes(request.method) : !['GET', 'HEAD'].includes(request.method)
    ) {
      throw new HttpError(405, 'Method not allowed');
    }
    if (isGraphql) {
      const contextId = request.headers.get('x-sitecore-contextid') || '';
      if (!config.contextIds.some((id) => secretMatches(contextId, id))) {
        throw new HttpError(403, 'Sitecore context ID not allowed');
      }
    }

    const body = request.method === 'POST' ? await readBody(request, 1024 * 1024) : undefined;
    let query = '';
    if (isGraphql) {
      if (body !== undefined) {
        const payload = parseJson(body);
        if (!isRecord(payload) || typeof payload.query !== 'string' || !payload.query.trim()) {
          throw new HttpError(400, 'Expected a GraphQL query object');
        }
        query = payload.query;
      } else {
        query = url.searchParams.get('query') || '';
        if (!query.trim()) throw new HttpError(400, 'GraphQL query required');
      }
      const state = getFaultState(config.schedule, now());
      if (
        state.mode === 'graphql-500' ||
        (state.mode === 'layout-500' && /\bquery\s+ContentSdkLayoutQuery\b/.test(query))
      ) {
        log(`[edge-test-proxy] injecting ${state.mode}`);
        return json({ errors: [{ message: `Simulated Experience Edge outage (${state.mode})` }] }, 500);
      }
      if (state.mode === 'graphql-delay') {
        log(`[edge-test-proxy] injecting ${state.mode}: ${state.delayMs}ms`);
        await delay(state.delayMs, request.signal);
      }
    }

    const headers = new Headers();
    for (const name of ['accept', 'content-type', 'x-sitecore-contextid']) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json');
    const target = new URL(url.pathname + url.search, upstreamOrigin);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    let upstream: Response;
    try {
      upstream = await fetcher(target, {
        method: request.method, headers, body,
        redirect: 'manual', cache: 'no-store', signal,
      });
      // Buffer within the timeout; do not return success headers before the upstream body completes.
      const responseBody = request.method === 'HEAD' ? null : await upstream.arrayBuffer();
      if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
        log('[edge-test-proxy] upstream redirect rejected');
        return json({ error: 'Unexpected upstream redirect' }, 502);
      }
      const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
      const contentType = upstream.headers.get('content-type');
      if (contentType) responseHeaders.set('content-type', contentType);
      return new Response([204, 205, 304].includes(upstream.status) ? null : responseBody, {
        status: upstream.status, headers: responseHeaders,
      });
    } catch {
      log('[edge-test-proxy] upstream transport failure');
      return json({ error: 'Experience Edge transport failure' }, signal.aborted ? 504 : 502);
    }
  }

  return async (request) => {
    let response: Response;
    try {
      response = await handle(request);
    } catch (error) {
      if (error instanceof HttpError) {
        response = json({ error: error.message }, error.status);
      } else {
        log('[edge-test-proxy] request failed; inspect request cancellation and configuration');
        response = json({ error: 'Test proxy failed; check its server logs' }, 503);
      }
    }
    const origin = request.headers.get('origin');
    if (origin && config.allowedOrigins.includes(origin)) {
      response.headers.set('Access-Control-Allow-Origin', origin);
      response.headers.set('Vary', 'Origin');
    }
    return response;
  };
}
