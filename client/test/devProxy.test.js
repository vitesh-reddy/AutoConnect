import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from 'vite';

test('the dev proxy ends a job stream when the server dies, so the page can start reconnecting', async (t) => {
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('event: log\ndata: {}\n\n');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => upstream.close());

  process.env.API_PROXY_TARGET = `http://127.0.0.1:${upstream.address().port}`;
  const { default: config } = await import('../vite.config.js');
  const vite = await createServer({
    ...config,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { ...config.server, port: 0, hmr: false, watch: null },
  });
  t.after(() => vite.close());
  await vite.listen();

  const ended = await new Promise((resolve, reject) => {
    const { port } = vite.httpServer.address();
    const req = http.get(`http://127.0.0.1:${port}/api/automation/stream/job-1`, (res) => {
      const timer = setTimeout(() => {
        req.destroy();
        resolve(false);
      }, 1500);
      res.on('error', () => {});
      res.on('close', () => {
        clearTimeout(timer);
        resolve(true);
      });
      res.once('data', () => upstream.closeAllConnections());
    });
    req.on('error', reject);
  });

  assert.equal(ended, true, 'the browser side of the stream stayed open');
});
