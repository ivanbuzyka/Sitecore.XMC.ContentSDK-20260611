/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server';
import { TimeoutRedirectsProxy } from '../../lib/redirects-proxy';

function createProxy() {
  return new TimeoutRedirectsProxy({
    sites: [{ name: 'test-site', hostName: 'head.example', language: 'en' }],
    contextId: 'test-context',
    clientContextId: 'test-client-context',
    edgeUrl: 'https://edge.example',
    enabled: true,
    locales: ['en'],
    appLocalePrefix: 'as-needed',
    skip: () => false,
  });
}

function request(path = '/old') {
  return new NextRequest(`https://head.example${path}`, {
    headers: { host: 'head.example' },
  });
}

function redirectsResponse(redirects: object[] = []) {
  return Response.json({ data: { site: { siteInfo: { redirects } } } });
}

describe('TimeoutRedirectsProxy', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('aborts a stalled lookup at 500ms and logs failure while allowing the original page response', async () => {
    let signal: AbortSignal | undefined;
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      signal = init?.signal ?? undefined;
      if (!signal) throw new Error('Expected an abort signal');
      const requestSignal = signal;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
      });
    });
    const proxy = createProxy();
    const response = NextResponse.next();
    let settled = false;
    const pending = proxy.handle(request(), response).then((result) => {
      settled = true;
      return result;
    });

    await jest.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    expect(signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await pending).toBe(response);
    expect(signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith('Redirect proxy failed:');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('also aborts when headers arrive but the response body stalls', async () => {
    let signal: AbortSignal | undefined;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      signal = init?.signal ?? undefined;
      if (!signal) throw new Error('Expected an abort signal');
      const requestSignal = signal;
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          requestSignal.addEventListener('abort', () => stream.error(requestSignal.reason), {
            once: true,
          });
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'application/json' } });
    });
    const response = NextResponse.next();
    const pending = createProxy().handle(request(), response);
    await jest.advanceTimersByTimeAsync(500);
    expect(await pending).toBe(response);
    expect(signal?.aborted).toBe(true);
    expect(console.log).toHaveBeenCalledWith('Redirect proxy failed:');
  });

  it('preserves successful redirects and the SDK redirect cache without leaving timeout timers', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      redirectsResponse([
        {
          pattern: '/old',
          target: 'https://head.example/new',
          redirectType: 'REDIRECT_301',
          isQueryStringPreserved: false,
          isLanguagePreserved: false,
          locale: 'en',
        },
      ])
    );
    const proxy = createProxy();
    const first = await proxy.handle(request(), NextResponse.next());
    expect(first.status).toBe(301);
    expect(first.headers.get('location')).toBe('https://head.example/new');
    const second = await proxy.handle(request(), NextResponse.next());
    expect(second.status).toBe(301);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The SDK memory cache may have its own expiry timer; our 500ms timer must be gone.
    await jest.advanceTimersByTimeAsync(500);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal?.aborted).toBe(false);
  });

  it('does not retry HTTP 503 or cache an unsuccessful redirect lookup', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(redirectsResponse());
    const proxy = createProxy();
    const response = NextResponse.next();
    expect(await proxy.handle(request(), response)).toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith('Redirect proxy failed:');
    expect(await proxy.handle(request(), response)).toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('preserves preview bypass without attempting a redirect lookup', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const preview = request();
    preview.cookies.set('__prerender_bypass', 'test-preview');
    const response = NextResponse.next();
    expect(await createProxy().handle(preview, response)).toBe(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
