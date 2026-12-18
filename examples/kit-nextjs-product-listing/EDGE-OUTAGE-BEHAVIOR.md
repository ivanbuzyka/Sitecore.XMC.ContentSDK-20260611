# Product head behavior during Experience Edge outages

## Scope and evidence

This report describes `kit-nextjs-product-listing` with 60-second Incremental Static Regeneration (ISR), tested through the separate [Experience Edge test proxy](../experience-edge-test-proxy/README.md).

During manual Vercel testing, the tester reported:

- `layout-500` and `graphql-500` were handled well: the product app continued serving cached pages.
- `graphql-delay` with a **44000 ms (44-second) injected delay per GraphQL request** caused noticeably slow page loading before the redirect-timeout fix.
- After the fix, loading was subjectively better, although still slower than normal.

These are browser observations, not measured performance results. No before/after TTFB measurements, latency percentiles, or production request traces were supplied. The remaining delay is consistent with the configured request-time timeouts, but its exact cause and duration have not been measured.

## Two separate layers determine availability

### Page cache and background regeneration

The [Sitecore catch-all page](src/app/[site]/[locale]/[[...path]]/page.tsx) exports:

```typescript
export const revalidate = 60;
```

This applies to normally cached Sitecore pages handled by that route, with separate cache entries for each site, locale and path. It is not a timer that rebuilds every page together.

1. A previously generated page is served from cache.
2. The first request after its 60-second revalidation interval can receive the stale page while regeneration runs in the background.
3. Successful regeneration replaces the cached page.
4. If regeneration throws, Next.js retains the previous successful page and retries on subsequent requests according to its revalidation behavior.

The page and metadata functions fetch layout data; page rendering also obtains the dictionary and any component data it needs. Upstream HTTP/GraphQL errors propagate rather than being deliberately converted into a successful empty page. A successful response indicating missing content is different: it can result in `notFound()`.

### Request-time proxy processing

Before reaching the cached page, the head runs the chain in [src/proxy.ts](src/proxy.ts):

```text
preview -> locale -> multisite -> redirects -> personalize -> page/cache
```

Redirect and personalization lookups can contact Edge even when page HTML is already cached. Their SDK in-memory caches can avoid some requests, but do not guarantee a cache hit across Vercel instances or cold starts.

Consequently, a page can remain safely cached while visitors still wait for request-time processing. ISR's stale-page preservation does not bypass this processing.

## Behavior by test-proxy mode

| Mode | What the proxy does during the window | Effect on the product head |
| --- | --- | --- |
| `healthy` | Forwards GraphQL normally. | Normal redirects, personalization and page generation. The extra proxy hop can add latency compared with direct Edge access. |
| `layout-500` | Immediately returns HTTP 500 for the SDK's named `ContentSdkLayoutQuery`; forwards other GraphQL queries. | Layout-dependent regeneration fails. A previously cached page can continue to be served. Redirect and personalization lookups are not deliberately failed by this mode. This is the most focused ISR failure test. |
| `graphql-500` | Immediately returns HTTP 500 for every GraphQL request. | Page regeneration can fail; existing cached pages remain available. Request-time redirect/personalization failures are handled by their SDK fallback paths, allowing processing to continue without a successful new lookup. Fast failures avoid a long network wait. |
| `graphql-delay` with `44000` | Waits 44 seconds before forwarding each affected GraphQL request, unless cancellation interrupts the request. | Before the fix, a redirect-cache miss could hold up access to cached HTML while awaiting Edge. After the fix, redirect HTTP work is aborted after approximately 500 ms and processing continues. Personalization keeps its separate timeout. Background generation and uncached pages can still wait for delayed layout/dictionary requests. |

`graphql-delay` is a latency simulation, not an automatic HTTP 500: after the delay, Edge may return valid data and generation may eventually succeed. Multiple GraphQL calls and platform execution limits can affect the outcome; 44 seconds is not a guaranteed total page-load duration.

The proxy's real upstream fetch has its own 10-second timeout, which starts after the injected delay. The product head's new 500 ms redirect deadline runs independently and does not wait for that proxy-side timeout.

## Improvement implemented for the 44-second delay scenario

Commit `8c3af08` introduced [TimeoutRedirectsProxy](src/lib/redirects-proxy.ts) and wired it into the head's existing proxy chain.

| Before | After |
| --- | --- |
| Redirect HTTP calls had no application-configured deadline. | Each redirect HTTP call has a **500 ms abort deadline**. |
| A slow redirect lookup could delay access to an otherwise cached page. | An expired lookup rejects; the existing SDK catch logs the failure and continues with the original page response. |
| Retryable failures could add more attempts and backoff. | Redirect requests use a retry strategy that never retries. |

Implementation details:

- An `AbortController` cancels the HTTP operation rather than merely abandoning a `Promise.race`.
- The deadline includes response-body consumption, so receiving headers does not end timeout protection.
- Any existing request/init abort signals are combined with the deadline signal.
- The timer is cleared after success or failure.
- The SDK's redirect matching and successful-rule cache remain in use. Failed lookups are not cached as successful empty redirect rules.
- Preview redirect bypass remains unchanged.

The SDK already logged redirect failures and continued; the change makes stalled requests reach that existing fallback promptly.

## Why loading can still feel slower

The change is not a whole-page 500 ms service-level guarantee:

- A redirect-cache miss can still use roughly its 500 ms budget before the request continues.
- Personalization runs afterward and retains its default **400 ms Edge lookup timeout**, unless overridden by configuration. Other personalization work and normal network/compute overhead are separate.
- Cold starts, the test proxy hop, response transfer, browser resources, and client-side work add their own latency.
- Layout/dictionary fetching during generation has not received a new timeout in this change. Uncached paths and personalization variants need generation and cannot fall back to a page that does not exist in cache.
- Preview/editing requests are not protected by the normal published-page cache.

For a warmed, cacheable published page, slow layout regeneration should ordinarily be background work rather than a reason to block that visitor. If long stalls persist, inspect request-time processing, cache misses and dynamic rendering before attributing the delay to ISR.

## Validation and logging

Implementation validation completed when the fix was introduced:

- `npm run build`: passed; generated Sitecore routes retained one-minute revalidation.
- `npm run type-check`: passed.
- `npm run test:unit -- --runInBand`: passed, **110 suites / 2118 tests**.
- `npm run lint`: blocked by the existing ESLint configuration circular-serialization error.

The five focused [redirect tests](src/__tests__/lib/redirects-proxy.test.ts) verify abort at 500 ms, stalled-body cancellation, successful redirect/cache preservation, no retries or failed-result caching, and preview bypass. Timeout boundaries were tested with Jest's simulated clock, not a live Vercel timing benchmark.

In the **test proxy's** Vercel logs, look for `[edge-test-proxy] injecting graphql-delay: 44000ms`. In the **product head's** logs, look for the SDK's `Redirect proxy failed:` and associated timeout error. Healthy forwarding does not emit a custom proxy log. The proxy's `/healthz` reports the schedule phase, not upstream availability.

## Repeating and measuring the test

1. Keep the product head deployment unchanged throughout each warm-cache test. Configure the proxy with a future UTC window, `EDGE_TEST_PROXY_FAULT_MODE=graphql-delay`, and `EDGE_TEST_PROXY_FAULT_DELAY_MS=44000`.
2. Before the window, warm the exact published paths/locales under test and record baseline TTFB with the proxy healthy.
3. During the window, wait beyond the page's 60-second ISR interval, then repeat requests to those same pages. Compare hard navigations separately from client-side transitions and account for prefetch/browser caching.
4. Capture TTFB, status, relevant cache headers when present, and timestamps correlated with both projects' logs. Take multiple samples: SDK cache hits, misses and cold starts can differ.
5. After the window, verify normal forwarding and eventual content refresh resume. Generation already in progress may still finish after the window ends.

Example PowerShell measurement for a normal published page (substitute its URL):

```powershell
curl.exe --silent --show-error --output NUL --write-out "status=%{http_code} ttfb=%{time_starttransfer}s total=%{time_total}s\n" "https://your-product-head.vercel.app/"
```

## Remaining trade-offs

- Fail-open redirect processing prioritizes page availability: a URL that normally redirects may instead serve its original content or return 404. Redirects must not be used as access control.
- There is no new shared last-known-good redirect store, circuit breaker, or layout/dictionary deadline.
- Cached HTML does not ensure uncached media, styles, forms or other external resources are available. The test proxy only faults GraphQL; supported static-file forwarding remains unaffected.
- The 60-second interval is for testing and content freshness, not a fix for slow request-time middleware. Changing it does not remove a redirect lookup from the critical path.
