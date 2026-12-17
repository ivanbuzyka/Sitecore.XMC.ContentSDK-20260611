import type { ProxyConfig } from '../src/config.ts';
import type { FaultMode } from '../src/fault-schedule.ts';

export const config: ProxyConfig = {
  enabled: true,
  contextIds: ['test-context'],
  allowedOrigins: ['https://head.example'],
  schedule: { mode: 'healthy', startsAt: null, endsAt: null, delayMs: 0 },
};
export const graphqlUrl = 'https://proxy.example/v1/content/api/graphql/v1';
export const layoutQuery = 'query ContentSdkLayoutQuery { layout { item { rendered } } }';

export function scheduledConfig(mode: FaultMode, delayMs = 0): ProxyConfig {
  return {
    ...config,
    schedule: { mode, startsAt: 1000, endsAt: 10000, delayMs },
  };
}

export function graphql(query = layoutQuery): Request {
  return new Request(graphqlUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sitecore-contextid': 'test-context' },
    body: JSON.stringify({ query }),
  });
}

export const noLog = () => {};
export const unexpectedFetch: typeof fetch = async () => {
  throw new Error('Unexpected upstream request');
};
