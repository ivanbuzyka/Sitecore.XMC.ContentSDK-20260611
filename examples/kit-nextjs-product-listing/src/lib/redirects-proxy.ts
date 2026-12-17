import { RedirectsProxy } from '@sitecore-content-sdk/nextjs/proxy';
import type {
  createGraphQLClientFactory,
  GraphQLRequestClientFactory,
} from '@sitecore-content-sdk/nextjs/client';

const REDIRECT_LOOKUP_TIMEOUT_MS = 500;

const fetchRedirects: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('Redirect lookup exceeded 500ms', 'TimeoutError')),
    REDIRECT_LOOKUP_TIMEOUT_MS
  );
  const signals = [controller.signal];
  if (input instanceof Request) signals.push(input.signal);
  if (init?.signal) signals.push(init.signal);

  try {
    const response = await fetch(input, { ...init, signal: AbortSignal.any(signals) });
    // Include body consumption in the deadline, not just receipt of response headers.
    const body = await response.arrayBuffer();
    return new Response([204, 205, 304].includes(response.status) ? null : body, response);
  } finally {
    clearTimeout(timer);
  }
};

export class TimeoutRedirectsProxy extends RedirectsProxy {
  protected getClientFactory(
    options: Parameters<typeof createGraphQLClientFactory>[0]
  ): GraphQLRequestClientFactory {
    const factory = super.getClientFactory(options);
    return (config) =>
      factory({
        ...config,
        fetch: fetchRedirects,
        // Optional request-time redirects must not accumulate retry delays.
        retryStrategy: { shouldRetry: () => false, getDelay: () => 0 },
      });
  }
}
