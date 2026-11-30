/**
 * XP-style media URLs (`/-/media/<media library path>`) for Experience Edge media.
 *
 * Shared by `sitecore.config.ts` (the `rewriteMediaUrls` string transformer) and
 * `next.config.ts` (the `/-/media/*` proxy rewrite). Keep this module free of
 * Next.js / Content SDK imports so it can be loaded from both config files.
 */

export const DEFAULT_EDGE_HOSTNAME = 'edge.sitecorecloud.io';
export const DEFAULT_EDGE_MEDIA_PATH_PREFIX = 'media';
export const XP_MEDIA_PATH_PREFIX = '/-/media';
export const SDK_JSS_MEDIA_PATH_PREFIX = '/-/jssmedia';

export type MediaUrlRewriteEnv = {
  SITECORE_EXPERIENCE_EDGE_HOSTNAME?: string;
  SITECORE_EDGE_MEDIA_TENANT?: string;
  SITECORE_EDGE_MEDIA_PATH_PREFIX?: string;
  SITECORE_EDGE_MEDIA_UPSTREAM_URL?: string;
  SITECORE_MEDIA_PUBLIC_ORIGIN?: string;
};

export interface MediaUrlRewriteConfig {
  /** Custom hostname (with protocol) that Edge URLs are rewritten to. */
  customEdgeUrl?: URL;
  /** Tenant segment of upstream Edge media URLs. XP-style media URLs are enabled only when set. */
  mediaTenant?: string;
  /** Media path prefix that follows the tenant segment in incoming Edge media URLs (e.g. `media`). */
  mediaPathPrefix: string;
  /** Public origin of this app; XP-style media URLs are rendered on it. */
  publicOrigin?: string;
  /** Base URL (no trailing slash) the `/-/media/*` proxy fetches from. Never taken from the request. */
  upstreamBase: string;
}

export interface MediaProxyRewrite {
  source: string;
  destination: string;
  locale: false;
}

const PATH_SEGMENT = /^[a-z\d._~-]+$/i;
const GUID_MEDIA_ITEM =
  /^(?:[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})(?:\.[a-z\d]+)?$/i;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isGuidOnlyMediaPath = (pathname: string, mediaPathPrefix: string): boolean => {
  const prefix = `/${mediaPathPrefix}/`;
  const prefixIndex = pathname.toLowerCase().lastIndexOf(prefix.toLowerCase());
  if (prefixIndex < 0) return false;

  const mediaItemPath = pathname.slice(prefixIndex + prefix.length);
  return !mediaItemPath.includes('/') && GUID_MEDIA_ITEM.test(mediaItemPath);
};

const parsePath = (name: string, value: string, allowMultipleSegments: boolean): string => {
  const segments = value.split('/').filter(Boolean);
  const isValid =
    segments.length > 0 &&
    (allowMultipleSegments || segments.length === 1) &&
    segments.every((segment) => PATH_SEGMENT.test(segment) && segment !== '.' && segment !== '..');
  if (!isValid) {
    throw new Error(`Invalid ${name} value "${value}".`);
  }
  return segments.join('/');
};

/** Parses a hostname or full URL (e.g. `media.example.com` or `https://media.example.com`). */
export const parseCustomEdgeUrl = (value?: string): URL | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
};

// Literal `process.env.X` access so values are resolved in every Next.js runtime.
const readProcessEnv = (): MediaUrlRewriteEnv => ({
  SITECORE_EXPERIENCE_EDGE_HOSTNAME: process.env.SITECORE_EXPERIENCE_EDGE_HOSTNAME,
  SITECORE_EDGE_MEDIA_TENANT: process.env.SITECORE_EDGE_MEDIA_TENANT,
  SITECORE_EDGE_MEDIA_PATH_PREFIX: process.env.SITECORE_EDGE_MEDIA_PATH_PREFIX,
  SITECORE_EDGE_MEDIA_UPSTREAM_URL: process.env.SITECORE_EDGE_MEDIA_UPSTREAM_URL,
  SITECORE_MEDIA_PUBLIC_ORIGIN: process.env.SITECORE_MEDIA_PUBLIC_ORIGIN,
});

const parseHttpUrl = (name: string, value: string): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid ${name} value "${value}".`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Invalid ${name} value "${value}".`);
  }
  return url;
};

export const getMediaUrlRewriteConfig = (
  env: MediaUrlRewriteEnv = readProcessEnv()
): MediaUrlRewriteConfig => {
  const tenant = env.SITECORE_EDGE_MEDIA_TENANT?.trim();
  const prefix = env.SITECORE_EDGE_MEDIA_PATH_PREFIX?.trim();
  const upstream = env.SITECORE_EDGE_MEDIA_UPSTREAM_URL?.trim();
  const publicOrigin = env.SITECORE_MEDIA_PUBLIC_ORIGIN?.trim();

  const mediaTenant = tenant ? parsePath('SITECORE_EDGE_MEDIA_TENANT', tenant, false) : undefined;
  const mediaPathPrefix = prefix
    ? parsePath('SITECORE_EDGE_MEDIA_PATH_PREFIX', prefix, true)
    : DEFAULT_EDGE_MEDIA_PATH_PREFIX;

  let upstreamBase = `https://${DEFAULT_EDGE_HOSTNAME}/${mediaTenant}/${mediaPathPrefix}`;
  if (upstream) {
    const upstreamUrl = parseHttpUrl('SITECORE_EDGE_MEDIA_UPSTREAM_URL', upstream);
    upstreamBase = `${upstreamUrl.origin}${upstreamUrl.pathname}`.replace(/\/+$/, '');
  }

  return {
    customEdgeUrl: parseCustomEdgeUrl(env.SITECORE_EXPERIENCE_EDGE_HOSTNAME),
    mediaTenant,
    mediaPathPrefix,
    publicOrigin: publicOrigin
      ? parseHttpUrl('SITECORE_MEDIA_PUBLIC_ORIGIN', publicOrigin).origin
      : undefined,
    upstreamBase,
  };
};

/**
 * Original rewrite: swaps the default Edge host for the custom host and maps
 * `/<tenant>/media/...` to `/v1/media/edge/images/...`. Applied to every Edge URL
 * that is not converted to an XP-style media URL.
 */
const rewriteEdgeUrls = (
  value: string,
  customEdgeUrl: URL | undefined,
  mediaPathPrefix: string
): string =>
  value.replace(/https?:\/\/[^"'<> \t\r\n]+/gi, (urlValue) => {
    let url: URL;
    try {
      url = new URL(urlValue);
    } catch {
      return urlValue;
    }

    const isDefaultEdgeHost = url.hostname.toLowerCase() === DEFAULT_EDGE_HOSTNAME;
    const isCustomEdgeHost =
      customEdgeUrl && url.hostname.toLowerCase() === customEdgeUrl.hostname.toLowerCase();

    if (!isDefaultEdgeHost && !isCustomEdgeHost) return urlValue;
    if (isGuidOnlyMediaPath(url.pathname, mediaPathPrefix)) return urlValue;

    let changed = false;
    if (isDefaultEdgeHost && customEdgeUrl) {
      url.protocol = customEdgeUrl.protocol;
      url.host = customEdgeUrl.host;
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
 * Creates the `rewriteMediaUrls` transformer. It is called for every string in Sitecore
 * responses (including Rich Text HTML), so it bails out early when no Edge host is present.
 *
 * When `customEdgeUrl` and `mediaTenant` are configured, upstream Edge media URLs
 * (`http(s)://<edge or custom host>/[<tenant>/]<prefix>/<media library path>?<query>`)
 * become `<custom origin>/-/media/<media library path>?<query>`. Path and query are kept as-is.
 */
export const createMediaUrlRewriter = (config: MediaUrlRewriteConfig) => {
  const { customEdgeUrl, mediaTenant, mediaPathPrefix, publicOrigin } = config;

  const hostPattern = [DEFAULT_EDGE_HOSTNAME, customEdgeUrl?.hostname]
    .filter((host): host is string => !!host)
    .map((host) => escapeRegExp(host))
    .join('|');
  const hostProbe = new RegExp(hostPattern, 'i');

  const xpMediaPattern =
    publicOrigin && mediaTenant
      ? new RegExp(
          `https?://(?:${hostPattern})(?::\\d+)?/(?:${escapeRegExp(mediaTenant)}/)?` +
            `${escapeRegExp(mediaPathPrefix)}/(?=[^\\s"'<>?#/])`,
          'gi'
        )
      : undefined;
  const xpMediaBase = `${publicOrigin ?? ''}${XP_MEDIA_PATH_PREFIX}/`;

  return (value: string): string => {
    if (!hostProbe.test(value)) return value;

    let result = value;
    if (xpMediaPattern) {
      xpMediaPattern.lastIndex = 0;
      result = result.replace(xpMediaPattern, (matchedPrefix, offset, source) => {
        const mediaItemPath = source
          .slice(offset + matchedPrefix.length)
          .split(/[/?#\s"'<>]/, 1)[0];
        return GUID_MEDIA_ITEM.test(mediaItemPath) ? matchedPrefix : xpMediaBase;
      });
    }
    return rewriteEdgeUrls(result, customEdgeUrl, mediaPathPrefix);
  };
};

/**
 * `next.config` rewrites for XP-style and Content SDK `NextImage` media paths.
 * Both paths proxy to the upstream Edge media URL; query strings are forwarded.
 */
export const getMediaProxyRewrites = (config: MediaUrlRewriteConfig): MediaProxyRewrite[] => {
  if (!config.mediaTenant) return [];
  const destination = `${config.upstreamBase}/:path+`;

  return [XP_MEDIA_PATH_PREFIX, SDK_JSS_MEDIA_PATH_PREFIX].map((source) => ({
    source: `${source}/:path+`,
    destination,
    locale: false,
  }));
};
