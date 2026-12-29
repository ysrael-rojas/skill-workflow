import { readFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSidecarHandlers } from './server-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_STANDALONE_PORT = 4789;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const JS_CONTENT_TYPE = 'application/javascript; charset=utf-8';
const CSS_CONTENT_TYPE = 'text/css; charset=utf-8';
const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

// Served as one classic IIFE script on GET /app.js so Antigravity SafeContentFrame
// (blob:) works without relative ES module imports.
const CLIENT_BUNDLE_FILES = [
  'client/state.js',
  'client/api.js',
  'client/dom.js',
  'client/views/header.js',
  'client/views/graph.js',
  'client/views/guide.js',
  'client/views/log.js',
  'client/views/doctor.js',
  'client/views/wiki.js',
  'client/views/commands.js',
  'app.js'
];

function assembleClientBundle(baseDir) {
  const sections = CLIENT_BUNDLE_FILES.map((relPath) => {
    const source = readFileSync(join(baseDir, relPath), 'utf8');
    return `/* --- ${relPath} --- */\n${source}`;
  });
  return `(() => {\n'use strict';\nconst swf = { views: {} };\n\n${sections.join('\n\n')}\n})();\n`;
}

function parseArg(name) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
    if (argv[i] === name && argv[i + 1]) return argv[i + 1];
  }
  return undefined;
}

function createHttpError(status, message) {
  const err = new Error(message);
  err.httpStatus = status;
  return err;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let rejected = false;

    req.on('data', (chunk) => {
      if (rejected) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        rejected = true;
        reject(createHttpError(413, 'Payload excede el límite de 1 MB.'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (rejected) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(createHttpError(400, 'JSON inválido en el cuerpo de la petición.'));
      }
    });

    req.on('error', (err) => {
      if (rejected) return;
      rejected = true;
      reject(createHttpError(400, err?.message || 'Error al leer el cuerpo de la petición.'));
    });
  });
}

function startSdkServer({ sdk, core, baseDir }) {
  const { SidecarApp, Response } = sdk;
  const app = new SidecarApp();

  app.page('/', () => readFileSync(join(baseDir, 'index.html'), 'utf-8'));
  app.api('/styles.css', () => new Response(readFileSync(join(baseDir, 'styles.css'), 'utf-8'), { contentType: CSS_CONTENT_TYPE }), 'GET');
  app.api('/app.js', () => new Response(assembleClientBundle(baseDir), { contentType: JS_CONTENT_TYPE }), 'GET');

  for (const [key, handler] of Object.entries(core.routes)) {
    const [method, route] = key.split(' ');
    app.api(
      route,
      async (data) => {
        const result = await handler(data || {}, app.config || {});
        if (result.status !== 200) {
          return new Response(JSON.stringify(result.body), {
            status: result.status,
            contentType: JSON_CONTENT_TYPE
          });
        }
        return result.body;
      },
      method
    );
  }

  app.run();
}

function writeJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': JSON_CONTENT_TYPE });
  res.end(JSON.stringify(body));
}

function startStandaloneServer({ core, baseDir, port }) {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': HTML_CONTENT_TYPE });
      res.end(readFileSync(join(baseDir, 'index.html'), 'utf-8'));
      return;
    }

    if (method === 'GET' && pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': JS_CONTENT_TYPE });
      res.end('/* standalone preload stub */\n');
      return;
    }

    if (method === 'GET' && pathname === '/styles.css') {
      res.writeHead(200, { 'Content-Type': CSS_CONTENT_TYPE });
      res.end(readFileSync(join(baseDir, 'styles.css'), 'utf-8'));
      return;
    }

    if (method === 'GET' && pathname === '/app.js') {
      res.writeHead(200, { 'Content-Type': JS_CONTENT_TYPE });
      res.end(assembleClientBundle(baseDir));
      return;
    }

    const handler = core.routes[`${method} ${pathname}`];
    if (!handler) {
      writeJson(res, 404, { ok: false, error: `Ruta no encontrada: ${method} ${pathname}` });
      return;
    }

    try {
      const payload = method === 'GET'
        ? Object.fromEntries(reqUrl.searchParams.entries())
        : await readJsonBody(req);
      const result = await handler(payload, {});
      writeJson(res, result.status || 200, result.body);
    } catch (err) {
      const status = Number.isInteger(err?.httpStatus) ? err.httpStatus : 500;
      writeJson(res, status, { ok: false, error: err?.message || 'Error interno' });
    }
  });

  const targetPort = Number.isFinite(port) ? port : DEFAULT_STANDALONE_PORT;
  server.listen(targetPort, '127.0.0.1', () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : targetPort;
    process.stdout.write(`SWF_SIDECAR_URL=http://127.0.0.1:${actualPort}\n`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const core = await createSidecarHandlers({ homeOverride: parseArg('--home') });

let sdk = null;
try {
  sdk = await import('sidecar_sdk');
} catch (err) {
  if (err?.code !== 'ERR_MODULE_NOT_FOUND') {
    process.stderr.write(`[swf_panel] Error al cargar sidecar_sdk: ${err?.message || err}\n`);
  }
  sdk = null;
}

if (sdk && typeof sdk.SidecarApp === 'function') {
  startSdkServer({ sdk, core, baseDir: __dirname });
} else {
  const rawPort = parseArg('--port');
  const port = rawPort !== undefined ? Number.parseInt(rawPort, 10) : DEFAULT_STANDALONE_PORT;
  startStandaloneServer({ core, baseDir: __dirname, port });
}
