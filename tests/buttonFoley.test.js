'use strict';

/**
 * OM-84 Studio — Suite de pruebas del Foley Mecánico de Botones (T13.2)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/buttonFoley.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FOLEY_PATH = path.join(ROOT, 'js', 'audio', 'buttonFoley.js');
const DATA_PATH = path.join(ROOT, 'assets', 'sfx', 'foleyData.js');

const ButtonFoley = require(FOLEY_PATH);
const FoleyData = require(DATA_PATH);

let checks = 0;
const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

function createMockContext(options) {
  options = options || {};
  let decodeCount = 0;
  const ctx = {
    destination: { name: 'destination' },
    _sources: [],
    _gains: [],
    _decoded: [],
    _decodeCalls: 0,
  };

  ctx.createGain = function () {
    const node = {
      gain: { value: 1 },
      connections: [],
      disconnected: false,
      connect(dest) { this.connections.push(dest); },
      disconnect() { this.disconnected = true; },
    };
    ctx._gains.push(node);
    return node;
  };

  ctx.createBufferSource = function () {
    const src = {
      buffer: null,
      playbackRate: { value: 1 },
      onended: null,
      started: false,
      stopped: false,
      disconnected: false,
      connections: [],
      connect(dest) { this.connections.push(dest); },
      disconnect() { this.disconnected = true; },
      start(when) {
        this.started = true;
        this.startWhen = when;
      },
      stop(when) {
        this.stopped = true;
        this.stopWhen = when;
        if (typeof this.onended === 'function') this.onended();
      },
    };
    ctx._sources.push(src);
    return src;
  };

  if (options.noDecode !== true) {
    ctx.decodeAudioData = function (arrayBuffer, success, error) {
      ctx._decodeCalls++;
      if (options.failDecode) return Promise.reject(new Error('decode failed'));
      const buffer = { id: ++decodeCount, byteLength: arrayBuffer.byteLength };
      ctx._decoded.push(buffer);
      if (options.callbackStyle) {
        if (typeof success === 'function') success(buffer);
        return undefined;
      }
      return Promise.resolve(buffer);
    };
  }

  return ctx;
}

async function withGlobal(name, value, fn) {
  const had = Object.prototype.hasOwnProperty.call(global, name);
  const previous = global[name];
  global[name] = value;
  try {
    return await fn();
  } finally {
    if (had) global[name] = previous;
    else delete global[name];
  }
}

test('foleyData embebe los 11 WAV reales en base64 válidos', () => {
  assert.strictEqual(FoleyData.FORMAT, 'om84-foley-wav-base64-v1');
  const names = Object.keys(FoleyData.FILES);
  assert.strictEqual(names.length, 11);
  assert.strictEqual(names.filter((n) => n.startsWith('chord-down-')).length, 3);
  assert.strictEqual(names.filter((n) => n.startsWith('chord-up-')).length, 3);
  assert.strictEqual(names.filter((n) => n.startsWith('switch-click-')).length, 3);
  assert.strictEqual(names.filter((n) => n.startsWith('power-clunk-')).length, 2);
  for (const name of names) {
    const bytes = Buffer.from(FoleyData.FILES[name], 'base64');
    assert.ok(bytes.length > 44, 'WAV con cabecera y audio: ' + name);
    assert.strictEqual(bytes.toString('ascii', 0, 4), 'RIFF', 'RIFF en ' + name);
    assert.strictEqual(bytes.toString('ascii', 8, 12), 'WAVE', 'WAVE en ' + name);
    const disk = fs.readFileSync(path.join(ROOT, 'assets', 'sfx', name));
    assert.ok(bytes.equals(disk), 'base64 idéntico al archivo en disco: ' + name);
  }
  assert.deepStrictEqual(Array.from(ButtonFoley.FOLEY_KINDS.power), ['power-clunk-1.wav', 'power-clunk-2.wav']);
});

test('UMD expone window.OmniButtonFoley en navegador simulado', () => {
  const source = fs.readFileSync(FOLEY_PATH, 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'buttonFoley.js' });
  assert.strictEqual(typeof sandbox.window.OmniButtonFoley, 'function');
  const foley = new sandbox.window.OmniButtonFoley(null);
  assert.strictEqual(foley.play('chordDown'), false);
  assert.strictEqual(sandbox.window.OmniButtonFoley.DEFAULT_GAINS.chordDown, 0.24);
  assert.strictEqual(sandbox.window.OmniButtonFoley.DEFAULT_GAINS.chordUp, 0.14);
  assert.strictEqual(sandbox.window.OmniButtonFoley.DEFAULT_GAINS.switch, 0.28);
  assert.strictEqual(sandbox.window.OmniButtonFoley.DEFAULT_GAINS.power, 0.34);
});

test('constructor seguro con AudioContext nulo o mock sin decodeAudioData', async () => {
  const noCtx = new ButtonFoley(null);
  assert.strictEqual(noCtx.isEnabled(), true);
  assert.strictEqual(noCtx.play('chordDown'), false);
  assert.deepStrictEqual(await noCtx.preload(), { loaded: 0, total: 11 });
  assert.strictEqual(noCtx.setVolume(0.5), 0.5);
  noCtx.destroy();

  const ctx = createMockContext({ noDecode: true });
  const foley = new ButtonFoley(ctx);
  assert.ok(foley.outputGain, 'bus creado aunque no haya decodeAudioData');
  const result = await foley.preload();
  assert.deepStrictEqual(result, { loaded: 0, total: 11 });
  assert.strictEqual(foley.play('chordDown'), false);
  assert.strictEqual(foley.play('kindDesconocido'), false);
  assert.strictEqual(ctx._sources.length, 0);
  foley.destroy();
});

test('preload en http(s) carga los 11 WAV desde assets/sfx/ y decodifica', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(32) };
  };
  await withGlobal('location', undefined, async () => {
    await withGlobal('fetch', fakeFetch, async () => {
      const ctx = createMockContext();
      const foley = new ButtonFoley(ctx);
      const result = await foley.preload();
      assert.deepStrictEqual(result, { loaded: 11, total: 11 });
      assert.strictEqual(calls.length, 11);
      assert.strictEqual(ctx._decodeCalls, 11);
      const urls = calls.map((c) => c.url).sort();
      assert.strictEqual(urls[0], 'assets/sfx/chord-down-1.wav');
      assert.ok(urls.includes('assets/sfx/power-clunk-2.wav'));
      for (const call of calls) {
        assert.ok(call.url.startsWith('assets/sfx/'), 'ruta de red: ' + call.url);
        assert.deepStrictEqual(call.init, { cache: 'no-store' });
      }
      // Bus directo a destination y fuera de FX/WAV.
      assert.strictEqual(foley.outputGain.connections.length, 1);
      assert.strictEqual(foley.outputGain.connections[0], ctx.destination);
      foley.destroy();
    });
  });
});

test('preload en file:// usa base64 embebido sin llamar a fetch', async () => {
  let fetchCalled = 0;
  const fakeFetch = () => {
    fetchCalled++;
    throw new Error('fetch no debe llamarse en file://');
  };
  await withGlobal('location', { protocol: 'file:' }, async () => {
    await withGlobal('fetch', fakeFetch, async () => {
      const ctx = createMockContext();
      const foley = new ButtonFoley(ctx);
      const result = await foley.preload();
      assert.deepStrictEqual(result, { loaded: 11, total: 11 });
      assert.strictEqual(fetchCalled, 0);
      assert.strictEqual(ctx._decodeCalls, 11);
      const sizes = ctx._decoded.map((b) => b.byteLength);
      assert.ok(sizes.includes(7964), 'tamaño real de chord-down-1.wav decodificado');
      foley.destroy();
    });
  });
});

test('preload cae a base64 si fetch falla o devuelve error HTTP', async () => {
  await withGlobal('location', undefined, async () => {
    await withGlobal('fetch', async () => { throw new Error('offline'); }, async () => {
      const ctx = createMockContext();
      const foley = new ButtonFoley(ctx);
      assert.deepStrictEqual(await foley.preload(), { loaded: 11, total: 11 });
      foley.destroy();
    });
    await withGlobal('fetch', async () => ({ ok: false, status: 404 }), async () => {
      const ctx = createMockContext();
      const foley = new ButtonFoley(ctx);
      assert.deepStrictEqual(await foley.preload(), { loaded: 11, total: 11 });
      foley.destroy();
    });
  });
});

test('preload soporta decodeAudioData con callback síncrono', async () => {
  await withGlobal('location', { protocol: 'file:' }, async () => {
    const ctx = createMockContext({ callbackStyle: true });
    const foley = new ButtonFoley(ctx);
    assert.deepStrictEqual(await foley.preload(), { loaded: 11, total: 11 });
    assert.strictEqual(foley.play('power'), true);
    foley.destroy();
  });
});

test('setEnabled(false) silencia y reactivar vuelve a reproducir', async () => {
  await withGlobal('location', { protocol: 'file:' }, async () => {
    const ctx = createMockContext();
    const foley = new ButtonFoley(ctx);
    await foley.preload();
    assert.strictEqual(foley.isEnabled(), true);
    assert.strictEqual(foley.setEnabled(false), false);
    assert.strictEqual(foley.isEnabled(), false);
    assert.strictEqual(foley.play('chordDown'), false);
    assert.strictEqual(foley.play('switch'), false);
    assert.strictEqual(ctx._sources.length, 0);
    assert.strictEqual(foley.setEnabled(true), true);
    assert.strictEqual(foley.play('chordDown'), true);
    assert.strictEqual(ctx._sources.length, 1);
    foley.destroy();
  });
});

test('round-robin recorre las variaciones sin repetir índice consecutivo', async () => {
  await withGlobal('location', { protocol: 'file:' }, async () => {
    const ctx = createMockContext();
    const foley = new ButtonFoley(ctx);
    await foley.preload();

    // chordDown: 3 variaciones en ciclo 0,1,2,0,1,2
    for (let i = 0; i < 6; i++) assert.strictEqual(foley.play('chordDown'), true);
    const downBuffers = ctx._sources.map((s) => s.buffer);
    assert.strictEqual(new Set(downBuffers).size, 3);
    for (let i = 1; i < downBuffers.length; i++) {
      assert.notStrictEqual(downBuffers[i], downBuffers[i - 1], 'sin repetir inmediatamente en ' + i);
    }
    assert.strictEqual(foley.getLastPlayed().fileName, 'chord-down-3.wav');

    // power: 2 variaciones alternas
    ctx._sources.length = 0;
    for (let i = 0; i < 4; i++) assert.strictEqual(foley.play('power'), true);
    const powerBuffers = ctx._sources.map((s) => s.buffer);
    assert.strictEqual(new Set(powerBuffers).size, 2);
    assert.notStrictEqual(powerBuffers[0], powerBuffers[1]);
    assert.strictEqual(powerBuffers[0], powerBuffers[2]);
    assert.strictEqual(powerBuffers[1], powerBuffers[3]);

    // chordUp y switch usan sus propios 3 buffers
    ctx._sources.length = 0;
    for (let i = 0; i < 3; i++) assert.strictEqual(foley.play('chordUp'), true);
    for (let i = 0; i < 3; i++) assert.strictEqual(foley.play('switch'), true);
    const upBuffers = ctx._sources.slice(0, 3).map((s) => s.buffer);
    const switchBuffers = ctx._sources.slice(3).map((s) => s.buffer);
    assert.strictEqual(new Set(upBuffers).size, 3);
    assert.strictEqual(new Set(switchBuffers).size, 3);
    for (const src of ctx._sources) {
      assert.strictEqual(src.started, true);
      assert.strictEqual(src.startWhen, 0);
    }
    foley.destroy();
  });
});

test('micro-pitch ±2.5%, ganancia ±6% y niveles calibrados por tipo', async () => {
  await withGlobal('location', { protocol: 'file:' }, async () => {
    // RNG centrado => sin desviación.
    const ctxMid = createMockContext();
    const mid = new ButtonFoley(ctxMid, { random: () => 0.5 });
    await mid.preload();
    const expected = { chordDown: 0.24, chordUp: 0.14, switch: 0.28, power: 0.34 };
    for (const kind of Object.keys(expected)) {
      assert.strictEqual(mid.play(kind), true);
      const src = ctxMid._sources[ctxMid._sources.length - 1];
      const playbackGain = ctxMid._gains[ctxMid._gains.length - 1];
      assert.strictEqual(src.playbackRate.value, 1);
      assert.ok(Math.abs(playbackGain.gain.value - expected[kind]) < 1e-9, 'nivel ' + kind);
      assert.strictEqual(src.connections[0], playbackGain);
      assert.strictEqual(playbackGain.connections[0], mid.outputGain);
    }
    mid.destroy();

    // Extremos: RNG 0 => rate 0.975, ganancia *0.94; RNG 1 => rate 1.025, ganancia *1.06.
    for (const [rng, rate, gainFactor] of [[0, 0.975, 0.94], [1, 1.025, 1.06]]) {
      const ctx = createMockContext();
      const foley = new ButtonFoley(ctx, { random: () => rng });
      await foley.preload();
      assert.strictEqual(foley.play('switch'), true);
      const src = ctx._sources[0];
      const playbackGain = ctx._gains[ctx._gains.length - 1];
      assert.ok(Math.abs(src.playbackRate.value - rate) < 1e-9);
      assert.ok(Math.abs(playbackGain.gain.value - 0.28 * gainFactor) < 1e-9);
      foley.destroy();
    }
  });
});

test('onended limpia nodos y destroy detiene voces activas y desconecta el bus', async () => {
  await withGlobal('location', { protocol: 'file:' }, async () => {
    const ctx = createMockContext();
    const foley = new ButtonFoley(ctx);
    await foley.preload();

    assert.strictEqual(foley.play('chordDown'), true);
    const first = ctx._sources[0];
    const firstGain = ctx._gains[ctx._gains.length - 1];
    assert.strictEqual(first.disconnected, false);
    first.onended();
    assert.strictEqual(first.disconnected, true);
    assert.strictEqual(firstGain.disconnected, true);

    assert.strictEqual(foley.play('switch'), true);
    const active = ctx._sources[1];
    const bus = foley.outputGain;
    foley.destroy();
    assert.strictEqual(active.stopped, true);
    assert.strictEqual(active.disconnected, true);
    assert.strictEqual(bus.disconnected, true);
    assert.strictEqual(foley.outputGain, null);
    assert.strictEqual(foley.play('switch'), false);
    assert.deepStrictEqual(await foley.preload(), { loaded: 0, total: 0 });
    foley.destroy(); // idempotente
  });
});

test('setVolume hace clamping 0..1 y actualiza el bus', () => {
  const ctx = createMockContext();
  const foley = new ButtonFoley(ctx, { volume: 0.5 });
  assert.strictEqual(foley.outputGain.gain.value, 0.5);
  assert.strictEqual(foley.setVolume(2), 1);
  assert.strictEqual(foley.outputGain.gain.value, 1);
  assert.strictEqual(foley.setVolume(-3), 0);
  assert.strictEqual(foley.outputGain.gain.value, 0);
  assert.strictEqual(foley.setVolume(0.3), 0.3);
  assert.strictEqual(foley.outputGain.gain.value, 0.3);
  assert.strictEqual(foley.setVolume(NaN), 0.3);
  assert.strictEqual(foley.setVolume('0.9'), 0.3);
  foley.destroy();
});

(async () => {
  for (const t of tests) {
    await t.fn();
    checks++;
    console.log('[OK] ' + t.name);
  }
  console.log('\n[PASS] buttonFoley.test.js — ' + checks + ' grupos de pruebas OK');
})().catch((err) => {
  console.error('[FAIL] buttonFoley.test.js');
  console.error(err);
  process.exit(1);
});
