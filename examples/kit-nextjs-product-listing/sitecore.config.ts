import { defineConfig } from '@sitecore-content-sdk/nextjs/config';
import { createMediaUrlRewriter, getMediaUrlRewriteConfig } from './src/lib/media-url-rewrite';

// Rewrites Edge media URLs to the custom hostname; with SITECORE_EDGE_MEDIA_TENANT and
// SITECORE_MEDIA_PUBLIC_ORIGIN set they become `<app origin>/-/media/<media library path>` URLs
// served by the proxy in next.config.ts.
const rewriteMediaUrl = createMediaUrlRewriter(getMediaUrlRewriteConfig());

/**
 * @type {import('@sitecore-content-sdk/nextjs/config').SitecoreConfig}
 * See the documentation for `defineConfig`:
 * https://doc.sitecore.com/xmc/en/developers/content-sdk/the-sitecore-configuration-file.html
 */
export default defineConfig({
  rewriteMediaUrls: rewriteMediaUrl,
  api: {
    edge: {
      contextId: process.env.SITECORE_EDGE_CONTEXT_ID || '',
      edgeUrl: process.env.SITECORE_EDGE_TEST_PROXY_URL,
    },
  },
});
