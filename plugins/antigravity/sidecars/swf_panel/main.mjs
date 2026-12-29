import { readFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSidecarHandlers } from './server-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8']
};

function parseArg(name) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
    if (argv[i] === name && argv[i + 1]) return argv[i + 1];
  }
  return undefined;
}

const core = await createSidecarHandlers({ homeOverride: parseArg('--home') });

let sdk = null;
try {
  sdk = await import('sidecar_sdk');
} catch {
  sdk = null;
}

if (sdk && typeof sdk.SidecarApp === 'function') {
  const { SidecarApp, Response } = sdk;
  const app = new SidecarApp();

  app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));

  for (const [route, [file, contentType]] of Object.entries(STATIC)) {
    app.api(route, () => new Response(readFileSync(join(__dirname, file), 'utf-8'), { contentType }), 'GET');
  }

  for (const [key, handler] of Object.entries(core.routes)) {
    const [method, route] = key.split(' ');
    app.api(
      route,
      async (data) => {
        const result = await handler(data || {}, app.config || {});
        if (result.status !== 200) {
          return new Response(JSON.stringify(result.body), {
            status: result.status,
            contentType: 'application/json; charset=utf-8'
          });
        }
        return result.body;
      },
      method
    );
  }

  app.run();
} else {
  // Modo standalone (desarrollo local y pruebas automatizadas sin sidecar_sdk)
  const rawPort = parseArg('--port');
  const port = rawPort !== undefined ? Number.parseInt(rawPort, 10) : 4789;

  const readJsonBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total <= 1024 * 1024) chunks.push(chunk);
      });
      req.on('end', () => {
        if (chunks.length === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          resolve({});
        }
      });
      req.on('error', () => resolve({}));
    });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readFileSync(join(__dirname, 'index.html'), 'utf-8'));
      return;
    }

    if (method === 'GET' && pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end('/* standalone preload stub */\n');
      return;
    }

    if (method === 'GET' && STATIC[pathname]) {
      const [file, type] = STATIC[pathname];
      res.writeHead(200, { 'Content-Type': type });
      res.end(readFileSync(join(__dirname, file), 'utf-8'));
      return;
    }

    const handler = core.routes[`${method} ${pathname}`];
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `Ruta no encontrada: ${method} ${pathname}` }));
      return;
    }

    try {
      const payload = method === 'GET'
        ? Object.fromEntries(reqUrl.searchParams.entries())
        : await readJsonBody(req);
      const result = await handler(payload, {});
      res.writeHead(result.status || 200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result.body));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Error interno' }));
    }
  });

  server.listen(Number.isFinite(port) ? port : 4789, '127.0.0.1', () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    process.stdout.write(`SWF_SIDECAR_URL=http://127.0.0.1:${actualPort}\n`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
