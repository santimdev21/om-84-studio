'use strict';

/**
 * OM-84 Studio — Tests unitarios del teclado melódico desplegable (Fase 16).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { ParameterStore } = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
const MelodicKeyboardUI = require(path.join(ROOT, 'js', 'ui', 'melodicKeyboardUI.js'));

function createClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach((n) => set.add(n)); },
    remove(...names) { names.forEach((n) => set.delete(n)); },
    contains(n) { return set.has(n); },
    toggle(n, f) {
      const next = f === undefined ? !set.has(n) : !!f;
      if (next) set.add(n); else set.delete(n);
      return next;
    },
  };
}

function createEl(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    type: '',
    style: {},
    children: [],
    parentNode: null,
    classList: createClassList(),
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    removeChild(c) { const i = el.children.indexOf(c); if (i !== -1) el.children.splice(i, 1); return c; },
    get firstChild() { return el.children[0] || null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    removeEventListener(t, fn) {
      const a = listeners.get(t);
      if (!a) return;
      const i = a.indexOf(fn);
      if (i !== -1) a.splice(i, 1);
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    _dispatch(type, ev) {
      const event = Object.assign({
        type,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      }, ev || {});
      const fns = (listeners.get(type) || []).slice();
      for (const fn of fns) fn.call(el, event);
      return event;
    },
    _listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    _all() {
      const out = [];
      const walk = (n) => { for (const c of n.children) { out.push(c); walk(c); } };
      walk(el);
      return out;
    },
  };
  return el;
}

const prevDoc = global.document;
global.document = { createElement: createEl, getElementById: () => null };

try {
  const dock = createEl('section');
  const container = createEl('div');
  const titleEl = createEl('span');
  const subEl = createEl('span');
  const store = new ParameterStore();
  const noteOns = [];
  const noteOffs = [];
  const callbacks = {
    onSoloNoteOn(midi, velocity, meta) { noteOns.push({ midi, velocity, meta }); },
    onSoloNoteOff(midi, meta) { noteOffs.push({ midi, meta }); },
  };

  const mk = new MelodicKeyboardUI({ dock, container, titleEl, subEl, store, callbacks });

  // Oculto en CHORDS, visible en KEYBOARD ('solo') y HARP ('harp_env')
  assert.strictEqual(dock.hidden, true);
  const keys = container._all().filter((e) => e.className.includes('mk-key'));
  assert.strictEqual(keys.length, 29);

  store.set('playMode', 'solo');
  assert.strictEqual(dock.hidden, false);
  assert.ok(titleEl.textContent.includes('KEYBOARD'));
  assert.ok(subEl.textContent.includes('MONO'));

  // Desplazamiento de octava mueve MIDI en vivo
  const cKey = keys[0];
  assert.strictEqual(cKey.getAttribute('data-midi'), '48');
  store.set('octaveShift', 1);
  assert.strictEqual(cKey.getAttribute('data-midi'), '60');

  // Espejo de notas activas
  mk.setActiveNote(60);
  assert.strictEqual(cKey.classList.contains('is-active'), true);
  mk.clearActiveNote(60);
  assert.strictEqual(cKey.classList.contains('is-active'), false);

  // T17.12: ratón/táctil dispara notas y el espejo visual (HUD) en el piano
  store.set('playMode', 'solo');
  store.set('octaveShift', 0);
  noteOns.length = 0;
  noteOffs.length = 0;
  const pointerMidi = cKey.__mkMidi;
  container._dispatch('pointerdown', { pointerId: 7, target: cKey, clientX: 0, clientY: 0 });
  assert.strictEqual(noteOns.length, 1);
  assert.strictEqual(noteOns[0].midi, pointerMidi);
  assert.strictEqual(noteOns[0].meta.source, 'piano');
  assert.strictEqual(cKey.classList.contains('is-active'), true);
  assert.strictEqual(cKey.getAttribute('aria-pressed'), 'true');
  container._dispatch('pointerup', { pointerId: 7, target: cKey });
  assert.strictEqual(noteOffs.length, 1);
  assert.strictEqual(noteOffs[0].midi, pointerMidi);
  assert.strictEqual(cKey.classList.contains('is-active'), false);
  assert.strictEqual(cKey.getAttribute('aria-pressed'), 'false');

  // T17.12: accesibilidad Enter/Space con keydown/keyup (sin repeat)
  noteOns.length = 0;
  noteOffs.length = 0;
  const enterEv = keys[0]._dispatch('keydown', { key: 'Enter' });
  assert.strictEqual(enterEv.defaultPrevented, true);
  assert.strictEqual(noteOns.length, 1);
  assert.strictEqual(noteOns[0].midi, keys[0].__mkMidi);
  assert.strictEqual(keys[0].classList.contains('is-active'), true);
  keys[0]._dispatch('keydown', { key: 'Enter', repeat: true });
  assert.strictEqual(noteOns.length, 1, 'keydown repeat no duplica la nota');
  keys[0]._dispatch('keyup', { key: 'Enter' });
  assert.strictEqual(noteOffs.length, 1);
  assert.strictEqual(keys[0].classList.contains('is-active'), false);

  const spaceEv = keys[1]._dispatch('keydown', { key: ' ' });
  assert.strictEqual(spaceEv.defaultPrevented, true);
  assert.strictEqual(noteOns.length, 2);
  keys[1]._dispatch('keyup', { key: ' ' });
  assert.strictEqual(noteOffs.length, 2);
  assert.strictEqual(keys[1].classList.contains('is-active'), false);

  // HARP muestra el dock también
  store.set('playMode', 'harp_env');
  assert.strictEqual(dock.hidden, false);
  assert.ok(titleEl.textContent.includes('HARP'));

  assert.ok(container.children.length > 0);
  mk.destroy();
  assert.strictEqual(container.children.length, 0, 'destroy() limpia this.container');
  assert.strictEqual(keys[0]._listenerCount('keydown'), 0, 'destroy() quita listeners de teclado');
  const onsBeforeDestroyedKey = noteOns.length;
  keys[0]._dispatch('keydown', { key: 'Enter' });
  assert.strictEqual(noteOns.length, onsBeforeDestroyedKey, 'destroy() bloquea nuevas pulsaciones');

  // Guardia estática VST3-Ready (cero Web Audio)
  const src = fs.readFileSync(path.join(ROOT, 'js', 'ui', 'melodicKeyboardUI.js'), 'utf8');
  assert.strictEqual(/\bAudioContext\b/.test(src), false);
  assert.strictEqual(/\bcreateOscillator\b/.test(src), false);
  assert.strictEqual(/\bcreateGain\b/.test(src), false);

  console.log('[PASS] melodicKeyboardUI.test.js — 5 grupos OK');
} finally {
  if (prevDoc === undefined) delete global.document;
  else global.document = prevDoc;
}
