'use strict';

/**
 * Suite de pruebas de `scripts/serve.js` (T17.2)
 *
 * Levanta un servidor efímero en puerto 0 y verifica rutas públicas,
 * MIME, cabeceras de seguridad, métodos y bloqueo de rutas sensibles.
 */

const assert = require('assert');
const http = require('http');
const path = require('path');

const { createServer } = require(path.resolve(__dirname, '..', 'scripts', 'serve.js'));

function request(port, method, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  let passed = 0;

  try {
    // 1. GET / y /index.html
    for (const route of ['/', '/index.html']) {
      const res = await request(port, 'GET', route);
      assert.strictEqual(res.status, 200, `GET ${route} debe ser 200`);
      assert.ok(res.body.length > 0, `GET ${route} debe devolver cuerpo`);
      assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
      assert.ok(String(res.headers['content-type']).startsWith('text/html'));
      passed += 1;
    }

    // 2. Assets públicos con MIME exacto
    const webp = await request(port, 'GET', '/assets/ui/om84-ivory-base.webp');
    assert.strictEqual(webp.status, 200);
    assert.strictEqual(webp.headers['content-type'], 'image/webp');
    assert.strictEqual(webp.headers['x-content-type-options'], 'nosniff');
    passed += 1;

    const wav = await request(port, 'GET', '/assets/sfx/chord-down-1.wav');
    assert.strictEqual(wav.status, 200);
    assert.strictEqual(wav.headers['content-type'], 'audio/wav');
    assert.strictEqual(wav.headers['x-content-type-options'], 'nosniff');
    passed += 1;

    // 3. HEAD sin cuerpo
    const head = await request(port, 'HEAD', '/index.html');
    assert.strictEqual(head.status, 200);
    assert.strictEqual(head.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(head.body.length, 0);
    passed += 1;

    // 4. POST rechazado con 405 + Allow
    const post = await request(port, 'POST', '/index.html');
    assert.strictEqual(post.status, 405);
    assert.strictEqual(post.headers['allow'], 'GET, HEAD');
    assert.strictEqual(post.headers['x-content-type-options'], 'nosniff');
    passed += 1;

    // 5. Rutas prohibidas (traversal, ocultas y fuera de lista blanca) → 403
    const forbiddenRoutes = [
      '/../package.json',
      '/.gitignore',
      '/.opencode/agents/validator.md',
      '/scripts/serve.js',
      '/blender/om84_spec.py',
    ];
    for (const route of forbiddenRoutes) {
      const res = await request(port, 'GET', route);
      assert.strictEqual(res.status, 403, `GET ${route} debe ser 403`);
      assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
      passed += 1;
    }

    // 6. Ruta pública inexistente → 404
    const missing = await request(port, 'GET', '/assets/no-existe.js');
    assert.strictEqual(missing.status, 404);
    assert.strictEqual(missing.headers['x-content-type-options'], 'nosniff');
    passed += 1;

    console.log(`serve.test.js: ${passed}/${passed} grupos PASS`);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
