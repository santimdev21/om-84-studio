#!/usr/bin/env node
'use strict';

/**
 * OM-84 Studio — Servidor local sin dependencias (T1.1 / T17.2)
 *
 * Uso: node scripts/serve.js
 * Variable opcional: PORT (por defecto 8084)
 *
 * Servidor estático con módulos nativos de Node.js (`http`, `fs`, `path`).
 * Necesario para AudioWorklet, fetch() de JSON y Web MIDI (contexto seguro).
 *
 * Exporta `resolveSafePath`, `createServer` y `MIME_TYPES` cuando se importa
 * como módulo; la ejecución directa sigue arrancando el servidor en `PORT`.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST = '127.0.0.1';

// INVARIANT: raíz del proyecto = carpeta padre de scripts/ (no cambiar la profundidad del archivo).
const ROOT = path.resolve(__dirname, '..');
const REAL_ROOT = (() => {
  try {
    return fs.realpathSync(ROOT);
  } catch (err) {
    return ROOT;
  }
})();

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
});

const PUBLIC_PREFIXES = ['/css/', '/js/', '/assets/'];
const NOSNIFF_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
});

function isPublicPathname(pathname) {
  if (pathname === '/' || pathname === '/index.html') return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Resuelve una URL de petición a una ruta segura dentro de ROOT.
 * Devuelve null si detecta path traversal, segmentos ocultos, URL malformada
 * o una ruta fuera de la lista blanca pública (`/`, `/index.html`, `/css/`, `/js/`, `/assets/`).
 */
function resolveSafePath(rawUrl) {
  let pathname;
  try {
    const parsed = new URL(rawUrl, `http://${HOST}`);
    pathname = decodeURIComponent(parsed.pathname);
  } catch (err) {
    return null;
  }

  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const segments = pathname.split('/');
  if (segments.includes('..')) return null;
  if (segments.some((segment) => segment.startsWith('.'))) return null;
  if (!isPublicPathname(pathname)) return null;

  const relativePath = pathname.replace(/^\/+/, '');
  const target = path.resolve(ROOT, relativePath === '' ? 'index.html' : relativePath);

  // INVARIANT: bloqueo estricto de path traversal; el destino debe quedar dentro de ROOT.
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;

  return target;
}

function isInsideRealRoot(realTarget) {
  const rel = path.relative(REAL_ROOT, realTarget);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function sendError(res, statusCode, message, method) {
  const body = `${statusCode} ${message}\n`;
  res.writeHead(statusCode, Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  }, NOSNIFF_HEADERS));
  res.end(method === 'HEAD' ? undefined : body);
}

function streamFile(filePath, stats, res, method) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, Object.assign({
    'Content-Type': contentType,
    'Content-Length': stats.size,
    'Cache-Control': 'no-store',
  }, NOSNIFF_HEADERS));

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  res.on('close', () => {
    stream.destroy();
  });
  stream.on('error', () => {
    res.destroy();
  });
  stream.pipe(res);
}

function sendFsError(res, err, method) {
  if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
    sendError(res, 404, 'Not Found', method);
  } else {
    sendError(res, 500, 'Internal Server Error', method);
  }
}

function handleStatic(target, res, method) {
  // INVARIANT: `fs.realpath` + validación contra REAL_ROOT bloquea symlink traversal.
  fs.realpath(target, (realErr, realTarget) => {
    if (realErr) {
      sendFsError(res, realErr, method);
      return;
    }
    if (!isInsideRealRoot(realTarget)) {
      sendError(res, 403, 'Forbidden', method);
      return;
    }

    fs.stat(realTarget, (err, stats) => {
      if (err) {
        sendFsError(res, err, method);
        return;
      }

      if (stats.isDirectory()) {
        handleStatic(path.join(realTarget, 'index.html'), res, method);
        return;
      }

      if (!stats.isFile()) {
        sendError(res, 404, 'Not Found', method);
        return;
      }

      streamFile(realTarget, stats, res, method);
    });
  });
}

function createServer() {
  return http.createServer((req, res) => {
    const method = req.method || 'GET';

    if (method !== 'GET' && method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendError(res, 405, 'Method Not Allowed', method);
      return;
    }

    const target = resolveSafePath(req.url || '/');
    if (!target) {
      sendError(res, 403, 'Forbidden', method);
      return;
    }

    handleStatic(target, res, method);
  });
}

function startServer() {
  const parsedPort = Number.parseInt(process.env.PORT, 10);
  const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 8084;

  const server = createServer();

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Puerto ${PORT} en uso. Prueba con: PORT=${PORT + 1} node scripts/serve.js`);
    } else {
      console.error('Error del servidor:', err && err.message ? err.message : err);
    }
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log(`OM-84 Studio listo en http://localhost:${PORT}`);
  });

  return server;
}

module.exports = {
  resolveSafePath,
  createServer,
  MIME_TYPES,
};

if (require.main === module) {
  startServer();
}
