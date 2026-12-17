import { readSchedule } from './fault-schedule.ts';
import type { FaultSchedule } from './fault-schedule.ts';

export type ProxyConfig = {
  enabled: boolean;
  contextIds: string[];
  allowedOrigins: string[];
  schedule: FaultSchedule;
};

export function readConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
  };
  const contextIds = required('EDGE_TEST_PROXY_CONTEXT_IDS').split(',').map((id) => id.trim());
  if (contextIds.some((id) => !id)) {
    throw new Error('EDGE_TEST_PROXY_CONTEXT_IDS must contain non-empty context IDs');
  }
  const allowedOrigins = (env.EDGE_TEST_PROXY_ALLOWED_ORIGINS || '')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
    ) {
      throw new Error('EDGE_TEST_PROXY_ALLOWED_ORIGINS must contain exact HTTPS or localhost origins');
    }
  }
  return {
    enabled: env.EDGE_TEST_PROXY_ENABLED === 'true',
    contextIds,
    allowedOrigins,
    schedule: readSchedule(env),
  };
}
