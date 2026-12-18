# SYNC - Demo Site (NextJS) - kit-nextjs-product-starter

## Table of Contents

- [Overview](#overview)
- [Developer Expectations](#developer-expectations)
- [Preconditions](#preconditions)
- [Build and run site locally](#build-and-run-site-locally)
- [Incremental Static Regeneration](#incremental-static-regeneration)
- [Add Editing host to XM Cloud](#add-editing-host-to-xm-cloud)
- [Documentation](#documentation)

## Overview

SYNC is a clean, bold, product-focused site template with a homepage, subpage, navigation, and footer. It showcases a company offering speakers, headphones and other audio gear. This demo site is built to showcase XM Cloud capabilities using the Content SDK.

## Developer Expectations

* Tailwind-based styling (Shadcn)
* Personalized homepage via URL parameters
* Modular components for reuse
* Localization support for English (en) and Canadian English (en-CA)

## Preconditions

1. You have deployed your XM Cloud environment already. If not follow this link: [Deploy a Project and Environment](https://doc.sitecore.com/xmc/en/developers/xm-cloud/deploy-a-project-and-environment.html)

## Build and run site locally

1. Clone the repository (if not yet done)
    ```git clone https://github.com/Sitecore/xmcloud-starter-js```
2. Starting from the root of the repository navigate to site app folder
    ```cd examples\kit-nextjs-product-listing\```
3. Copy the environment file ```.env.remote.example```
4. Rename the copied file to ```.env.local```
5. Edit ```.env.local``` and provide a value for ```SITECORE_EDGE_CONTEXT_ID```, ```NEXT_PUBLIC_DEFAULT_SITE_NAME```, ```NEXT_PUBLIC_SITECORE_EDGE_CONTEXT_ID```, ```SITECORE_EDITING_SECRET```. (More info: [Environment variables in XM Cloud](https://doc.sitecore.com/xmc/en/developers/xm-cloud/get-the-environment-variables-for-a-site.html)) Optionally set ```NEXT_PUBLIC_SITE_URL``` or ```NEXT_PUBLIC_BASE_URL``` to your public site origin when server-rendered code must build absolute URLs without the request ```Host``` header (see ```.env.remote.example```).

6. Install dependencies:
   from ```kit-nextjs-product-listing``` run ```npm install```
7. Run the site locally:
    ```npm run dev```
8. Access the site:
Visit http://localhost:3000 in your browser.

## Incremental Static Regeneration

The [Sitecore page route](src/app/[site]/[locale]/[[...path]]/page.tsx) exports `revalidate = 60`, enabling a one-minute revalidation interval for normal cached content pages. This short interval supports live Vercel testing; increase it after testing to suit your content freshness requirements.

Revalidation is request-driven, not a scheduled refresh. After 60 seconds, the next request serves the cached page while Next.js regenerates it in the background. Successful regeneration replaces the cached page; if generation throws because Experience Edge fails, the last successfully generated page remains available. Preview/editing requests and pages without a cached version do not have this protection.

To test on Vercel:

1. Deploy with Experience Edge healthy, then request the normal published page to ensure it is cached.
2. Wait more than 60 seconds, request the page, and verify that a published content change appears after background regeneration completes.
3. In an isolated test environment, simulate an Edge failure after warming the page. Wait more than 60 seconds and confirm repeated requests still return the previous content.
4. Restore Edge access, request the page again, and verify that content updates after a successful regeneration.

For fault injection without redeploying this head, deploy the separate [Experience Edge test proxy](../experience-edge-test-proxy/README.md) and set `SITECORE_EDGE_TEST_PROXY_URL` to its origin in an isolated test deployment. Leave it unset for normal Edge access. Configure a future UTC start time and duration in minutes on the proxy, then warm this head's cache before the window starts. The proxy automatically injects faults during the window and recovers afterward, without storage or runtime controls.

Redirect and personalization proxies can contact Edge before a cached page is served. Redirect lookups have a 500 ms HTTP deadline, including response body consumption, and do not retry failed requests. On timeout or upstream failure, the SDK logs the failure and continues with the originally requested page rather than blocking cached content. Successful redirect rules still use the SDK's existing cache. Personalization retains its existing default 400 ms Edge timeout; these sequential steps can add to request latency independently of ISR.

During a redirect outage, URLs that normally redirect may serve their original page or return 404. Redirect rules must not be used as access control. This timeout does not apply to layout/dictionary fetching during page generation, and uncached pages still require successful generation. Cached HTML also does not guarantee availability of uncached Edge media or styles.

For local production-mode testing, run `npm run build` followed by `npm run next:start`; `npm run dev` does not demonstrate production ISR behavior.

## Add Editing host to XM Cloud

If you have not enabled the split deployment feature your editing hosts are automatically created based on the xmcloud.build.json if enabled is set to true. The following steps are not required. Only if you have enabled the split deployment feature, continue with the next steps.

1. Go to Sitecore Cloud Portal https://portal.sitecorecloud.io
2. Open XM Cloud Deploy
3. Select Project that has been deployed
4. Switch to tab "Editing Hosts"
5. Click "Add editing host"
6. Provide Editing host name  ```kit-nextjs-product-starter``` as per xmcloud.build.json
7. Check if the link to authoring environment is set correctly (should be by default)
8.  Check if the source code provider is set correctly (should be by default)
9. Check if the GitHub Account is set correctly (should be by default)
10. Check if repository is set correctly (should be by default)
11. Check if Branch is set correctly (should be by default)
12. Set the Auto deploy option (recommended)
13. No custom environment variables are required
14. Click "Save"
15. On the new editing host click the ... and hit "Build and deploy"

Additional Info: You do not have to create rendering host items in XM Cloud as those are created automatically for you when creating a rendering host. Mapping of sites using site templates to editing hosts is also done automatically.

## Documentation

- [Experience Edge outage behavior](EDGE-OUTAGE-BEHAVIOR.md) - Proxy-mode observations, ISR behavior, and the redirect-timeout improvement for 44-second GraphQL delays.
- [Skills: capability map for this starter](Skills.md) — High-level capability groupings; see also the repo [docs/Skills.md](../../docs/Skills.md).
- [Sitecore Content SDK for XM Cloud](https://doc.sitecore.com/xmc/en/developers/content-sdk/sitecore-content-sdk-for-xm-cloud.html)
