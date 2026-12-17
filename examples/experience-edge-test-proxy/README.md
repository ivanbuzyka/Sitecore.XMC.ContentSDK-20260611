# Experience Edge test proxy

A standalone, test-only Vercel application for simulating Experience Edge GraphQL outages during a scheduled time window, without redeploying the consuming head application or discarding its warmed ISR cache.

No Redis, database, session storage, additional account or external control service is required. There are no runtime npm dependencies. TypeScript and Node types are development dependencies. Node 22.18+ is required; use Node 24 on Vercel. The TypeScript root includes both `api/` (Vercel's entry point) and `src/`.

## Behavior

| Mode | GraphQL behavior |
| --- | --- |
| `healthy` | Forward to the fixed upstream `https://edge-platform.sitecorecloud.io`. |
| `layout-500` | Return HTTP 500 for the product kit SDK's named `ContentSdkLayoutQuery`; forward dictionary, redirect and personalization queries. Custom layout query names are not matched. |
| `graphql-500` | Return HTTP 500 for all GraphQL requests. |
| `graphql-delay` | Delay every GraphQL request, then forward it. Default delay: 10 seconds; maximum: 45 seconds. |

Every GraphQL request compares the current time with the configured absolute UTC window:

- **Before the start:** forward normally.
- **From the start, inclusive, until the end, exclusive:** inject the configured fault.
- **At and after the end:** automatically resume normal forwarding.

All instances, including cold starts, calculate the same window without storing session state. The delay mode decides whether to delay when a request reaches the fault check; an already-delayed request finishes its delay even if the window ends meanwhile.

Only `/v1/content/api/graphql/v1` and `/v1/files/*` are forwarded. Sitecore styles under `/v1/files/*` bypass GraphQL faults. This is not a general Edge gateway: forms, media, analytics and unrelated endpoints are not supported. Responses use `Cache-Control: no-store`, so this proxy never masks failures with its own response cache.

Real upstream status codes and response bodies are preserved. Unexpected redirects are rejected. Upstream transport failures return 502 or 504; invalid configuration returns 503, not a misleading healthy fallback. Real upstream requests have a 10-second timeout, separate from the injected delay.

## Configure the interval

Only a **start time and a duration in minutes** are needed, in addition to the fault mode:

| Environment variable | Value |
| --- | --- |
| `EDGE_TEST_PROXY_FAULT_MODE` | `healthy` (default), `layout-500`, `graphql-500`, or `graphql-delay`. |
| `EDGE_TEST_PROXY_FAULT_START` | Absolute UTC ISO timestamp ending in `Z`, required for non-healthy modes. Minutes-only timestamps such as `2026-12-16T18:30Z` are accepted, as are seconds and milliseconds. |
| `EDGE_TEST_PROXY_FAULT_DURATION_MINUTES` | Whole minutes from 1 to 1440; default: **10**. The end time is calculated automatically. |
| `EDGE_TEST_PROXY_FAULT_DELAY_MS` | Milliseconds from 1 to 45000 for `graphql-delay`; default: **10000**. |

Generate a ready-to-copy interval starting 30 minutes from now in PowerShell:

```powershell
$start = [DateTime]::UtcNow.AddMinutes(30).ToString("yyyy-MM-ddTHH:mm:ss'Z'")
"EDGE_TEST_PROXY_FAULT_MODE=layout-500"
"EDGE_TEST_PROXY_FAULT_START=$start"
"EDGE_TEST_PROXY_FAULT_DURATION_MINUTES=10"
```

Paste these values into the proxy project's Vercel environment settings before deployment. Choose a later start if you need more time to deploy both applications and warm the head's pages. The timestamp is absolute, not "minutes since this instance started", so cold starts do not change the window.

Set the mode to `healthy` to disable fault injection. Changing the schedule or mode requires a new proxy deployment, but **automatic activation and recovery within an already-configured window require no redeployment**. Never redeploy the head during a cache-preservation test.

## Setup and deployment

1. Create a separate Vercel project from this repository with **Root Directory** `examples/experience-edge-test-proxy` and **Framework Preset** Other. Select Node 24. The included `vercel.json` supplies the build, static output and function rewrites.
2. Set the environment variables documented in [.env.example](.env.example):
   - `EDGE_TEST_PROXY_ENABLED=true`: explicit opt-in for this isolated test deployment.
   - `EDGE_TEST_PROXY_CONTEXT_IDS`: comma-separated allowed server/client Sitecore context IDs.
   - `EDGE_TEST_PROXY_ALLOWED_ORIGINS`: exact browser origins of the head's test deployment.
   - The mode, start time and duration described above.
3. Deploy the proxy and check `/healthz`. It returns the effective mode, configured mode, start/end timestamps, and phase (`disabled`, `scheduled`, `active`, or `finished`). It checks configuration, not upstream connectivity, and makes no external requests.
4. In a dedicated product kit test deployment, set `SITECORE_EDGE_TEST_PROXY_URL` to the proxy origin (for example, `https://your-proxy.vercel.app`, with no path). Build/deploy before the fault window starts. The SDK appends its GraphQL path automatically. Leave this variable unset in normal deployments.

If Vercel Deployment Protection covers the proxy, the head must be allowed through it. This app does not inject Vercel bypass credentials. Use a dedicated reachable test deployment with the context-ID restrictions below, and configure Vercel Firewall rate limits appropriate to your test traffic.

## Read-only schedule status

```powershell
Invoke-RestMethod "$proxy/healthz" | ConvertTo-Json -Depth 4
```

`/healthz` is public and read-only; it does not expose context IDs or other credentials. `/api/fault` and its mutation controls have been removed. There are no admin secrets or runtime toggles.

## ISR outage test

The product kit page route uses a 60-second revalidation interval.

1. Schedule a future `layout-500` window of 10 minutes. Before it starts, deploy the head and visit the normal published page (not preview/editing). Record its content.
2. When `/healthz` reports `active`, wait more than 60 seconds, then request the same page repeatedly.
3. Verify the previous page remains available and background generation fails in the head logs. Proxy logs show the injected mode without request bodies or credentials.
4. When `/healthz` reports `finished`, normal forwarding has resumed automatically. Publish a visible content change and request the page again. Allow the revalidation/retry window and background generation to complete, then verify the updated content.
5. For another test, redeploy only the proxy with a new future window, using `graphql-500` or `graphql-delay`. These also affect request-time redirect/personalization lookups, so a delay or timeout before the cached page is served is a distinct availability issue, not evidence that ISR discarded the page.

The delay mode deliberately models slow/non-responsive GraphQL calls for a bounded period, not an infinite hang. For uncached pages or personalization variants, there is no previous page to serve. Upstream media availability is outside this test.

## Local development and verification

From this application's directory:

```powershell
npm install --package-lock=false
npm run build
npm run type-check
npm test
```

For a local server, copy [.env.example](.env.example) to `.env.local`, fill it in privately, and run:

```powershell
node --env-file=.env.local src/server.ts
```

Node does not automatically load local environment files. The local server binds only to `127.0.0.1:3100`; `PORT` overrides the port. Unit tests mock Edge and the clock and need no credentials or network access.

## Safety and limits

- Use only an isolated test head and dedicated proxy, never a customer-facing production deployment.
- GraphQL access requires an allowed `x-sitecore-contextid`. Client context IDs can be public; this is a traffic restriction, not strong user authentication. Browser origins are checked when present; CORS is not a substitute for authentication or rate limiting.
- The upstream is fixed; callers cannot choose another host. Incoming cookies and authorization headers are not forwarded. Credential-bearing request bodies, URLs and headers are not logged.
- JSON request bodies are capped at 1 MiB; GraphQL batching is not supported.
- No resources are provisioned and no deployments are performed by this repository.
