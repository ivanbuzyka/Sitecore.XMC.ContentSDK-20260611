import { createServer } from 'node:http';
import handler from '../api/index.ts';

const port = Number(process.env.PORT || '3100');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

const server = createServer(async (incoming, outgoing) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of incoming) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > 1024 * 1024) {
        outgoing.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        outgoing.end(JSON.stringify({ error: 'Request body too large' }));
        return;
      }
      chunks.push(bytes);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
    }
    const controller = new AbortController();
    outgoing.on('close', () => {
      if (!outgoing.writableEnded) controller.abort();
    });
    const method = incoming.method || 'GET';
    const request = new Request(new URL(incoming.url || '/', `http://localhost:${port}`), {
      method, headers, signal: controller.signal,
      body: ['GET', 'HEAD'].includes(method) ? undefined : Buffer.concat(chunks),
    });
    const response = await handler.fetch(request);
    const body = Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(body);
  } catch {
    console.error('[edge-test-proxy] local HTTP adapter failed');
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'Content-Type': 'application/json' });
    outgoing.end(JSON.stringify({ error: 'Local HTTP adapter failed' }));
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Edge test proxy listening on http://localhost:${port}`));
