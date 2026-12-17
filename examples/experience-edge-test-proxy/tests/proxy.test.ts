import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandler } from '../src/proxy.ts';
import { config, graphql, graphqlUrl, layoutQuery, noLog, scheduledConfig, unexpectedFetch } from './helpers.ts';

test('healthy forwarding preserves query, body and response, and strips unrelated credentials', async () => {
  const body = JSON.stringify({ query: layoutQuery, variables: { path: '/' } });
  const request = new Request(`${graphqlUrl}?test=1`, {
    method: 'POST',
    headers: {
      'x-sitecore-contextid': 'test-context', 'Content-Type': 'application/json',
      Cookie: 'private=cookie', Authorization: 'Bearer do-not-forward',
    },
    body,
  });
  let calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://edge-platform.sitecorecloud.io/v1/content/api/graphql/v1?test=1');
    assert.equal(init?.body, body);
    assert.equal(init?.redirect, 'manual');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('x-sitecore-contextid'), 'test-context');
    assert.equal(headers.get('authorization'), null);
    assert.equal(headers.get('cookie'), null);
    return new Response('{"data":{"layout":null}}', {
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'upstream=private' },
    });
  };
  const response = await createHandler(config, fetcher)(request);
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '{"data":{"layout":null}}');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});

test('layout-500 affects layout generation but not personalization queries', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return Response.json({ data: {} });
  };
  const handler = createHandler(scheduledConfig('layout-500'), fetcher, () => 1000, undefined, noLog);
  assert.equal((await handler(graphql())).status, 500);
  assert.equal((await handler(graphql('query { layout { item { personalization { variantIds } } } }'))).status, 200);
  assert.equal(calls, 1);
});

test('graphql-500 blocks every GraphQL query and does not contact upstream', async () => {
  const handler = createHandler(
    scheduledConfig('graphql-500'), unexpectedFetch, () => 1000, undefined, noLog,
  );
  const response = await handler(graphql('query DictionarySiteQuery { site { siteInfo { name } } }'));
  assert.equal(response.status, 500);
  assert.match(await response.text(), /Simulated Experience Edge outage/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('one deployment forwards before the start, fails during the window, and recovers at the end', async () => {
  let time = 999;
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ data: {} }); };
  const handler = createHandler(scheduledConfig('graphql-500'), fetcher, () => time, undefined, noLog);
  assert.equal((await handler(graphql())).status, 200);
  time = 1000;
  assert.equal((await handler(graphql())).status, 500);
  time = 9999;
  assert.equal((await handler(graphql())).status, 500);
  time = 10000;
  assert.equal((await handler(graphql())).status, 200);
  assert.equal(calls, 2);
});

test('independent and newly created handlers agree without shared storage', async () => {
  const handler = () => createHandler(scheduledConfig('graphql-500'), unexpectedFetch, () => 2000, undefined, noLog);
  assert.equal((await handler()(graphql())).status, 500);
  assert.equal((await handler()(graphql())).status, 500);
});

test('delay mode waits before forwarding and respects client cancellation', async () => {
  const events: string[] = [];
  const handler = createHandler(
    scheduledConfig('graphql-delay', 800),
    async () => { events.push('forward'); return Response.json({ data: {} }); },
    () => 1000,
    async (ms, signal) => { assert.equal(ms, 800); assert.equal(signal.aborted, false); events.push('delay'); },
    noLog,
  );
  assert.equal((await handler(graphql())).status, 200);
  assert.deepEqual(events, ['delay', 'forward']);

  const cancelHandler = createHandler(
    scheduledConfig('graphql-delay', 45000),
    unexpectedFetch, () => 1000,
    async (_, signal) => { signal.throwIfAborted(); }, noLog,
  );
  const controller = new AbortController();
  controller.abort();
  const request = new Request(graphqlUrl, {
    method: 'POST', headers: { 'x-sitecore-contextid': 'test-context' },
    body: JSON.stringify({ query: layoutQuery }), signal: controller.signal,
  });
  assert.equal((await cancelHandler(request)).status, 503);
});

test('the native delay does not forward before the requested interval', async () => {
  const start = performance.now();
  let forwardedAt = 0;
  const handler = createHandler(
    { ...config, schedule: { mode: 'graphql-delay', startsAt: Date.now() - 1000, endsAt: Date.now() + 10000, delayMs: 60 } },
    async () => { forwardedAt = performance.now(); return Response.json({ data: {} }); },
    undefined, undefined, noLog,
  );
  assert.equal((await handler(graphql())).status, 200);
  assert.ok(forwardedAt - start >= 55, `Forwarded after ${forwardedAt - start}ms`);
});

test('healthz reports the configured schedule and current phase without network access', async () => {
  let time = 999;
  const handler = createHandler(scheduledConfig('graphql-500'), unexpectedFetch, () => time);
  const request = () => new Request('https://proxy.example/healthz');
  const scheduled = await handler(request());
  assert.equal(scheduled.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await scheduled.json(), {
    service: 'experience-edge-test-proxy',
    enabled: true,
    fault: {
      phase: 'scheduled', mode: 'healthy', configuredMode: 'graphql-500',
      startsAt: '1970-01-01T00:00:01.000Z', endsAt: '1970-01-01T00:00:10.000Z', delayMs: 0,
    },
  });
  time = 1000;
  assert.equal((await (await handler(request())).json()).fault.phase, 'active');
  time = 10000;
  assert.equal((await (await handler(request())).json()).fault.phase, 'finished');
});

test('runtime mutation controls are removed and unauthorized GraphQL cannot forward', async () => {
  const handler = createHandler(config, unexpectedFetch, undefined, undefined, noLog);
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.equal((await handler(new Request('https://proxy.example/api/fault', { method }))).status, 404);
  }
  assert.equal((await handler(new Request(graphqlUrl, {
    method: 'POST', body: JSON.stringify({ query: layoutQuery }),
  }))).status, 403);
});

test('browser origins are restricted and allowed preflights do not forward', async () => {
  const handler = createHandler(config, unexpectedFetch, undefined, undefined, noLog);
  const good = await handler(new Request(graphqlUrl, {
    method: 'OPTIONS', headers: { Origin: 'https://head.example' },
  }));
  assert.equal(good.status, 204);
  assert.equal(good.headers.get('access-control-allow-origin'), 'https://head.example');
  const bad = await handler(new Request(graphqlUrl, {
    method: 'OPTIONS', headers: { Origin: 'https://attacker.example' },
  }));
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('disabled proxy and unsupported paths/methods never forward', async () => {
  const disabled = createHandler({ ...scheduledConfig('graphql-500'), enabled: false }, unexpectedFetch, () => 1000);
  assert.equal((await disabled(graphql())).status, 503);
  const health = await disabled(new Request('https://proxy.example/healthz'));
  assert.equal(health.status, 200);
  assert.equal((await health.json()).fault.phase, 'disabled');
  const handler = createHandler(config, unexpectedFetch);
  assert.equal((await handler(new Request('https://proxy.example/other?url=https://attacker.example'))).status, 404);
  assert.equal((await handler(new Request(graphqlUrl, { method: 'DELETE' }))).status, 405);
});

test('malformed and oversized GraphQL bodies are rejected before forwarding', async () => {
  const handler = createHandler(config, unexpectedFetch);
  for (const body of ['{', '[]', '{"query":""}']) {
    const request = new Request(graphqlUrl, {
      method: 'POST', headers: { 'x-sitecore-contextid': 'test-context' }, body,
    });
    assert.equal((await handler(request)).status, 400);
  }
  const oversized = new Request(graphqlUrl, {
    method: 'POST', headers: { 'x-sitecore-contextid': 'test-context' }, body: 'a'.repeat(1024 * 1024 + 1),
  });
  assert.equal((await handler(oversized)).status, 413);
});

test('GET GraphQL requests are affected by faults too', async () => {
  const handler = createHandler(
    scheduledConfig('graphql-500'), unexpectedFetch, () => 1000, undefined, noLog,
  );
  const request = new Request(`${graphqlUrl}?query=${encodeURIComponent(layoutQuery)}`, {
    headers: { 'x-sitecore-contextid': 'test-context' },
  });
  assert.equal((await handler(request)).status, 500);
});

test('static styles remain available during a GraphQL outage and preserve query parameters', async () => {
  const fetcher: typeof fetch = async (input) => {
    assert.equal(String(input), 'https://edge-platform.sitecorecloud.io/v1/files/pages/styles/content-styles.css?sitecoreContextId=test-context');
    return new Response('body{}', { headers: { 'Content-Type': 'text/css' } });
  };
  const handler = createHandler(scheduledConfig('graphql-500'), fetcher, () => 1000);
  const response = await handler(new Request('https://proxy.example/v1/files/pages/styles/content-styles.css?sitecoreContextId=test-context'));
  assert.equal(await response.text(), 'body{}');
});

test('real upstream 500s are preserved, transport errors and redirects are not successful responses', async () => {
  const handler500 = createHandler(config, async () => new Response('real outage', { status: 500 }));
  const response = await handler500(graphql());
  assert.equal(response.status, 500);
  assert.equal(await response.text(), 'real outage');
  const handlerNetwork = createHandler(config, async () => {
    throw new TypeError('network failure with sensitive details');
  }, undefined, undefined, noLog);
  const network = await handlerNetwork(graphql());
  assert.equal(network.status, 502);
  assert.doesNotMatch(await network.text(), /sensitive/);
  const handlerRedirect = createHandler(config, async () => new Response(null, {
    status: 302, headers: { Location: 'https://attacker.example' },
  }), undefined, undefined, noLog);
  const redirect = await handlerRedirect(graphql());
  assert.equal(redirect.status, 502);
  assert.equal(redirect.headers.get('location'), null);
});
