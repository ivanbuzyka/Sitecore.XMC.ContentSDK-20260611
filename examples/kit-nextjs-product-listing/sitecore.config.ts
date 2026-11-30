import { defineConfig } from '@sitecore-content-sdk/nextjs/config';

const customExperienceEdgeUrl = (() => {
  const value = process.env.SITECORE_EXPERIENCE_EDGE_HOSTNAME?.trim();
  if (!value) return undefined;
  return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
})();

const rewriteMediaUrl = (value: string): string =>
  value.replace(/https?:\/\/[^"'<> \t\r\n]+/gi, (urlValue) => {
    let url: URL;
    try {
      url = new URL(urlValue);
    } catch {
      return urlValue;
    }

    const isDefaultEdgeHost = url.hostname.toLowerCase() === 'edge.sitecorecloud.io';
    const isCustomEdgeHost =
      customExperienceEdgeUrl &&
      url.hostname.toLowerCase() === customExperienceEdgeUrl.hostname.toLowerCase();

    if (!isDefaultEdgeHost && !isCustomEdgeHost) return urlValue;

    let changed = false;
    if (isDefaultEdgeHost && customExperienceEdgeUrl) {
      url.protocol = customExperienceEdgeUrl.protocol;
      url.host = customExperienceEdgeUrl.host;
      changed = true;
    }

    const tenantMediaPath = url.pathname.match(/^\/([^/]+)\/media(?=\/|$)/);
    if (
      tenantMediaPath &&
      tenantMediaPath[1] !== '-' &&
      !url.pathname.startsWith('/v1/media/edge/images/')
    ) {
      const mediaPath = url.pathname.slice(tenantMediaPath[0].length);
      url.pathname = `/v1/media/edge/images${mediaPath}`;
      changed = true;
    }

    return changed ? url.toString() : urlValue;
  });

/**
 * @type {import('@sitecore-content-sdk/nextjs/config').SitecoreConfig}
 * See the documentation for `defineConfig`:
 * https://doc.sitecore.com/xmc/en/developers/content-sdk/the-sitecore-configuration-file.html
 */
export default defineConfig({
  rewriteMediaUrls: rewriteMediaUrl,
});
