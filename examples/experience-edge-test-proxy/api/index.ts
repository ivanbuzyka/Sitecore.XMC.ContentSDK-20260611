import { readConfig } from '../src/config.ts';
import { createHandler } from '../src/proxy.ts';

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const config = readConfig();
      return await createHandler(config)(request);
    } catch {
      console.error('[edge-test-proxy] invalid or missing deployment configuration');
      return Response.json(
        { error: 'Test proxy configuration is invalid; check required environment variables' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  },
};
