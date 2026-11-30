import { defineConfig } from '@sitecore-content-sdk/nextjs/config';
/**
 * @type {import('@sitecore-content-sdk/nextjs/config').SitecoreConfig}
 * See the documentation for `defineConfig`:
 * https://doc.sitecore.com/xmc/en/developers/content-sdk/the-sitecore-configuration-file.html
 */
export default defineConfig({
  // Rewrites Experience Edge media URLs (edge.sitecorecloud.io) in layout and GraphQL data
  // to the custom hostname set in SITECORE_EXPERIENCE_EDGE_HOSTNAME.
  // Can also be a function `(value: string) => string` for custom rewrite logic.
  rewriteMediaUrls: true,
});
