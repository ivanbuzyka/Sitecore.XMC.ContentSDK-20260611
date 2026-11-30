import {
  createMediaUrlRewriter,
  getMediaProxyRewrites,
  getMediaUrlRewriteConfig,
} from '@/lib/media-url-rewrite';

const TENANT = 'acme-prod-1a2b';
const CUSTOM_HOST = 'media.example.com';
const APP_ORIGIN = 'https://www.example.org';
const QUERY = '?h=200&iar=0&w=300&ttc=63931657574&tt=BF4445C0&hash=E6E5CA4A';

const rewrite = createMediaUrlRewriter(
  getMediaUrlRewriteConfig({
    SITECORE_EXPERIENCE_EDGE_HOSTNAME: CUSTOM_HOST,
    SITECORE_EDGE_MEDIA_TENANT: TENANT,
    SITECORE_MEDIA_PUBLIC_ORIGIN: APP_ORIGIN,
  })
);

const legacyRewrite = createMediaUrlRewriter(
  getMediaUrlRewriteConfig({ SITECORE_EXPERIENCE_EDGE_HOSTNAME: CUSTOM_HOST })
);

describe('createMediaUrlRewriter', () => {
  it('rewrites an Image src with the tenant segment to an XP-style URL', () => {
    expect(
      rewrite(`https://edge.sitecorecloud.io/${TENANT}/media/Project/Site/folder/image.jpg${QUERY}`)
    ).toBe(`${APP_ORIGIN}/-/media/Project/Site/folder/image.jpg${QUERY}`);
  });

  it('rewrites path-based media URLs without the tenant segment, over http and with any host casing', () => {
    expect(rewrite('http://EDGE.SitecoreCloud.io/media/feature/sync/logo.webp?h=64&w=80')).toBe(
      `${APP_ORIGIN}/-/media/feature/sync/logo.webp?h=64&w=80`
    );
  });

  it('leaves GUID-based media URLs unchanged', () => {
    const url = `https://edge.sitecorecloud.io/${TENANT}/media/5977a6a5d5d445bdadd50e7e629162fd.webp${QUERY}`;
    expect(rewrite(url)).toBe(url);
  });

  it('rewrites every <img> in Rich Text HTML and keeps HTML-encoded query strings', () => {
    const html =
      `<p><img src="https://edge.sitecorecloud.io/${TENANT}/media/a.jpg?h=1&amp;w=2" alt="a"></p>` +
      `<img src='https://edge.sitecorecloud.io/${TENANT}/media/b/c.png'>` +
      `<a href="https://www.example.org/media/x.pdf">x</a>`;
    const expected =
      `<p><img src="${APP_ORIGIN}/-/media/a.jpg?h=1&amp;w=2" alt="a"></p>` +
      `<img src='${APP_ORIGIN}/-/media/b/c.png'>` +
      `<a href="https://www.example.org/media/x.pdf">x</a>`;

    expect(rewrite(html)).toBe(expected);
    expect(rewrite(html)).toBe(expected);
  });

  it('is idempotent', () => {
    const once = rewrite(`https://edge.sitecorecloud.io/${TENANT}/media/Project/image.jpg${QUERY}`);
    expect(rewrite(once)).toBe(once);
  });

  it('leaves non-media values unchanged', () => {
    const values = [
      'Woman with headphones',
      '475228443CB9422A9BDFCD8E31D43326',
      'https://xmc-tenant.sitecorecloud.io/-/media/feature/sync/logo.webp?h=64',
      'https://media.sitecorecloud.io/api/media/v2/delivery/c327e411/content/fdedc4cb?transform=true',
      'https://www.example.org/acme/media/image.jpg',
      `https://edge.sitecorecloud.io.example.org/${TENANT}/media/image.jpg`,
    ];
    values.forEach((value) => expect(rewrite(value)).toBe(value));
  });

  it('keeps the existing host rewrite for non-media and other-tenant Edge URLs', () => {
    expect(rewrite('https://edge.sitecorecloud.io/v1/content/api/graphql/v1')).toBe(
      `https://${CUSTOM_HOST}/v1/content/api/graphql/v1`
    );
    expect(rewrite('https://edge.sitecorecloud.io/other-tenant/media/a.jpg?h=1')).toBe(
      `https://${CUSTOM_HOST}/v1/media/edge/images/a.jpg?h=1`
    );
  });

  it('keeps legacy behavior when no public origin is configured', () => {
    const noOrigin = createMediaUrlRewriter(
      getMediaUrlRewriteConfig({
        SITECORE_EXPERIENCE_EDGE_HOSTNAME: CUSTOM_HOST,
        SITECORE_EDGE_MEDIA_TENANT: TENANT,
      })
    );
    expect(noOrigin(`https://edge.sitecorecloud.io/${TENANT}/media/a.jpg?h=1`)).toBe(
      `https://${CUSTOM_HOST}/v1/media/edge/images/a.jpg?h=1`
    );
  });

  it('keeps the existing behavior when no media tenant is configured', () => {
    expect(legacyRewrite(`https://edge.sitecorecloud.io/${TENANT}/media/a.jpg?h=1`)).toBe(
      `https://${CUSTOM_HOST}/v1/media/edge/images/a.jpg?h=1`
    );
  });
});

describe('getMediaProxyRewrites', () => {
  it('proxies XP and Content SDK NextImage media paths to Edge media URLs', () => {
    expect(
      getMediaProxyRewrites(getMediaUrlRewriteConfig({ SITECORE_EDGE_MEDIA_TENANT: TENANT }))
    ).toEqual([
      {
        source: '/-/media/:path+',
        destination: `https://edge.sitecorecloud.io/${TENANT}/media/:path+`,
        locale: false,
      },
      {
        source: '/-/jssmedia/:path+',
        destination: `https://edge.sitecorecloud.io/${TENANT}/media/:path+`,
        locale: false,
      },
    ]);
  });

  it('can target a custom upstream URL without the tenant', () => {
    const [rule] = getMediaProxyRewrites(
      getMediaUrlRewriteConfig({
        SITECORE_EDGE_MEDIA_TENANT: TENANT,
        SITECORE_EDGE_MEDIA_UPSTREAM_URL: `https://${CUSTOM_HOST}/v1/media/edge/images/`,
      })
    );
    expect(rule.destination).toBe(`https://${CUSTOM_HOST}/v1/media/edge/images/:path+`);
  });

  it('is disabled without a tenant and rejects unsafe values', () => {
    expect(getMediaProxyRewrites(getMediaUrlRewriteConfig({}))).toEqual([]);
    expect(() => getMediaUrlRewriteConfig({ SITECORE_EDGE_MEDIA_TENANT: '../other' })).toThrow();
    expect(() =>
      getMediaUrlRewriteConfig({
        SITECORE_EDGE_MEDIA_TENANT: TENANT,
        SITECORE_EDGE_MEDIA_UPSTREAM_URL: 'ftp://example.org',
      })
    ).toThrow();
  });
});
