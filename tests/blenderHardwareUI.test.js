/*
 * Tests unitarios de la UI 3D Blender (T14.6):
 *   - Contrato UMD de assets/ui/om84Layout.js (4K 3840x2112, 108 sprites, 8 filmstrips, 36 teclas, 12 botones, 6 perillas, 2 LEDs, 12 zonas)
 *   - Instanciación de BlenderHardwareUI con DOM mock ligero y ParameterStore real
 *   - Cálculo de computeSpriteCss y formatKnobValue
 *   - Cambio de acabado ivory <-> grey y colorway blue-red <-> red-blue (_BR_ / _RB_)
 *   - Modo dual chordMemoryMode (off/on) y Shift+clic en BTN_MEM_DEL
 *   - Banco dual rhythmBank + callback onRhythmButtonPress
 *   - Limpieza en destroy()
 *   - Guardia estática VST3-Ready (cero AudioContext / createOscillator / createGain en js/ui/blenderHardwareUI.js)
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const LAYOUT = require(path.join(ROOT_DIR, 'assets', 'ui', 'om84Layout.js'));
const { ParameterStore, PARAM_SCHEMA } = require(path.join(ROOT_DIR, 'js', 'state', 'parameterStore.js'));
const BlenderHardwareUI = require(path.join(ROOT_DIR, 'js', 'ui', 'blenderHardwareUI.js'));

function createClassList(onChange) {
  const set = new Set();
  const notify = () => { if (onChange) onChange(Array.from(set).join(' ')); };
  return {
    add(...names) { names.forEach((n) => { if (n) set.add(n); }); notify(); },
    remove(...names) { names.forEach((n) => set.delete(n)); notify(); },
    contains(name) { return set.has(name); },
    _syncFromString(str) {
      set.clear();
      String(str || '').split(/\s+/).forEach((n) => { if (n) set.add(n); });
    },
    toggle(name, force) {
      let res;
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); res = false; }
        else { set.add(name); res = true; }
      } else {
        if (force) set.add(name);
        else set.delete(name);
        res = !!force;
      }
      notify();
      return res;
    },
  };
}

function createMockElement(tagName) {
  const listeners = new Map();
  const attrs = new Map();
  let _className = '';
  const classList = createClassList((s) => { _className = s; });
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    get className() { return _className; },
    set className(val) {
      _className = String(val || '');
      classList._syncFromString(_className);
    },
    textContent: '',
    src: '',
    type: '',
    hidden: false,
    style: {
      setProperty(k, v) { this[k] = v; },
      removeProperty(k) { delete this[k]; },
    },
    children: [],
    parentNode: null,
    classList,
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      const arr = listeners.get(type);
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    dispatchEvent(event) {
      const ev = Object.assign({
        type: event.type,
        button: 0,
        shiftKey: false,
        pointerId: 1,
        clientY: 0,
        deltaY: 0,
        detail: 1,
        preventDefault() {},
        stopPropagation() {},
      }, event);
      const arr = (listeners.get(ev.type) || []).slice();
      for (const fn of arr) fn.call(el, ev);
      return true;
    },
    getBoundingClientRect() {
      return { top: 0, left: 0, width: 100, height: 240, bottom: 240, right: 100 };
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {},
    _listenerCount() {
      let count = 0;
      for (const arr of listeners.values()) count += arr.length;
      return count;
    },
    querySelector(selector) {
      if (typeof selector === 'string' && selector.startsWith('#')) {
        const targetId = selector.slice(1);
        const found = el.querySelectorAll((node) => node.getAttribute('id') === targetId);
        return found[0] || null;
      }
      return null;
    },
    querySelectorAll(predicate) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (predicate(child)) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function createHarness(callbackOverrides) {
  const stage = createMockElement('section');
  stage.setAttribute('id', 'om84-stage-3d');
  const viewport = createMockElement('div');
  viewport.setAttribute('id', 'om84-hw-viewport');
  const baseImg = createMockElement('img');
  baseImg.setAttribute('id', 'om84-hw-base');
  const controls = createMockElement('div');
  controls.setAttribute('id', 'om84-hw-controls');
  const tooltip = createMockElement('div');
  tooltip.setAttribute('id', 'om84-hw-tooltip');
  tooltip.hidden = true;
  viewport.appendChild(baseImg);
  viewport.appendChild(controls);
  viewport.appendChild(tooltip);
  stage.appendChild(viewport);

  const prevDoc = global.document;
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    getElementById: (id) => (id === 'om84-stage-3d' ? stage : stage.querySelector('#' + id)),
  };
  global.document = mockDoc;

  const store = new ParameterStore();
  const events = [];
  const callbacks = Object.assign({
    onChordPress(root, quality, meta) { events.push({ type: 'chordPress', root, quality, meta }); },
    onChordRelease(root, meta) { events.push({ type: 'chordRelease', root, meta }); },
    onStrumBand(bandIndex, meta) { events.push({ type: 'strumBand', bandIndex, meta }); },
    onMuteHarp() { events.push({ type: 'muteHarp' }); },
    onButtonInteract(kind) { events.push({ type: 'buttonInteract', kind }); },
    onRhythmButtonPress(slotIdx) { events.push({ type: 'rhythmButtonPress', slotIdx }); },
    onChordMemoryHardwareAction(name, meta) { events.push({ type: 'cmAction', name, meta }); },
  }, callbackOverrides || {});

  const ui = new BlenderHardwareUI({
    stage,
    layout: LAYOUT,
    store,
    callbacks,
  });

  const cleanup = () => {
    ui.destroy();
    if (prevDoc === undefined) delete global.document;
    else global.document = prevDoc;
  };

  return { ui, store, controls, baseImg, tooltip, events, cleanup };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('  PASS:', name);
}

console.log('Running blenderHardwareUI tests...');

test('layout UMD exposes expected 4K geometry, 108 sprites, and 8 knob filmstrips', () => {
  assert.strictEqual(LAYOUT.renderWidth, 3840);
  assert.strictEqual(LAYOUT.renderHeight, 2112);
  assert.strictEqual(LAYOUT.chordButtons.length, 36);
  assert.strictEqual(LAYOUT.leftButtons.length, 12);
  assert.strictEqual(LAYOUT.knobs.length, 6);
  assert.strictEqual(LAYOUT.leds.length, 2);
  assert.strictEqual(LAYOUT.strumplate.zones.length, 12);
  assert.strictEqual(Object.keys(LAYOUT.spriteRects).length, 108);
  assert.ok(LAYOUT.spriteRects.LED_POWER_ON && LAYOUT.spriteRects.LED_MEMORY_ON);
  assert.ok(LAYOUT.assets.ivory && LAYOUT.assets.grey && LAYOUT.assets.deskWalnut);
  assert.ok(LAYOUT.assets.ivory.knobs && LAYOUT.assets.grey.knobs);
  assert.strictEqual(Object.keys(LAYOUT.knobFilmstrips).length, 8);
  assert.ok(Object.values(LAYOUT.knobFilmstrips).every((m) => m.frames === 25 && m.frameW > 0 && m.frameH > 0));
  assert.ok(LAYOUT.leds.every((l) => l.onBox && l.onBox.w > 0 && l.onBox.h > 0));
  assert.strictEqual(Object.keys(PARAM_SCHEMA).length, 44);
  assert.ok(LAYOUT.chordButtons.every((b) => b.capBox && b.capBox.w > 0));
  assert.ok(LAYOUT.leftButtons.every((b) => b.capBox && b.capBox.w > 0));
  assert.ok(LAYOUT.strumplate.zones.every((z) => Array.isArray(z.quad) && z.quad.length === 4));
});

test('computeSpriteCss and formatKnobValue compute exact values', () => {
  const css = BlenderHardwareUI.computeSpriteCss({ x: 100, y: 50, w: 200, h: 100 }, 1000, 500);
  assert.strictEqual(css.backgroundSize, '500.0000% 500.0000%');
  assert.strictEqual(css.backgroundPosition, '12.5000% 12.5000%');

  const full = BlenderHardwareUI.computeSpriteCss({ x: 0, y: 0, w: 100, h: 100 }, 100, 100);
  assert.strictEqual(full.backgroundPosition, '0% 0%');

  assert.strictEqual(BlenderHardwareUI.formatKnobValue('tempo', 120.4), '120 BPM');
  assert.strictEqual(BlenderHardwareUI.formatKnobValue('masterVolume', 0.75), '75%');
  assert.strictEqual(BlenderHardwareUI.formatKnobValue('voiceBlend', 0), 'V1 100% / V2 0%');
  assert.strictEqual(BlenderHardwareUI.formatKnobValue('voiceBlend', 0.3), 'V1 70% / V2 30%');
  assert.strictEqual(BlenderHardwareUI.formatKnobValue('harpSustain', 1.25), '1.25 s');
});

test('mounts exact control counts (36 chords, 12 left, 6 knobs / 8 sliders, 2 LEDs, 12 strum + mute)', () => {
  const h = createHarness();
  try {
    const chords = h.controls.querySelectorAll((el) => el.className.includes('hw-chord-btn'));
    const lefts = h.controls.querySelectorAll((el) => el.className.includes('hw-left-btn'));
    const knobs = h.controls.querySelectorAll((el) => el.className.includes('hw-knob ') || el.className === 'hw-knob');
    const sliders = h.controls.querySelectorAll((el) => el.getAttribute('role') === 'slider');
    const leds = h.controls.querySelectorAll((el) => el.className.includes('hw-led'));
    const zones = h.controls.querySelectorAll((el) => el.className.includes('hw-strum-zone'));
    const mutes = h.controls.querySelectorAll((el) => el.className.includes('hw-mute-pad'));

    assert.strictEqual(chords.length, 36);
    assert.strictEqual(lefts.length, 12);
    assert.strictEqual(knobs.length, 6);
    assert.strictEqual(sliders.length, 8);
    assert.strictEqual(leds.length, 2);
    assert.strictEqual(zones.length, 12);
    assert.strictEqual(mutes.length, 1);
  } finally {
    h.cleanup();
  }
});

test('theme switching ivory <-> grey swaps base image and spritesheet', () => {
  const h = createHarness();
  try {
    assert.ok(h.baseImg.src.includes('om84-ivory-base.webp'));
    const powerBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_POWER')[0];
    // En reposo (UP blue-red), los botones usan la placa base continua sin parche rectangular
    assert.strictEqual(powerBtn.getAttribute('data-sprite'), 'BTN_POWER_UP');
    assert.strictEqual(powerBtn.style.backgroundImage, '');

    // Al pulsar POWER (DOWN), se aplica el sprite difuminado del acabado activo
    h.store.set('power', true);
    assert.strictEqual(powerBtn.getAttribute('data-sprite'), 'BTN_POWER_DOWN');
    assert.ok(String(powerBtn.style.backgroundImage).includes('om84-ivory-sprites.webp'));

    h.store.set('theme', 'grey');
    assert.ok(h.baseImg.src.includes('om84-grey-base.webp'));
    assert.ok(String(powerBtn.style.backgroundImage).includes('om84-grey-sprites.webp'));

    h.store.set('theme', 'ivory');
    assert.ok(h.baseImg.src.includes('om84-ivory-base.webp'));
    assert.ok(String(powerBtn.style.backgroundImage).includes('om84-ivory-sprites.webp'));
  } finally {
    h.cleanup();
  }
});

test('buttonColorway switching blue-red <-> red-blue updates _BR_ / _RB_ sprites', () => {
  const h = createHarness();
  try {
    const bankBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_RHYTHM_BANK')[0];
    const rbRect = LAYOUT.spriteRects.BTN_RHYTHM_BANK_RB_UP;
    const rbCss = BlenderHardwareUI.computeSpriteCss(rbRect, LAYOUT.assets.ivory.sheetWidth, LAYOUT.assets.ivory.sheetHeight);

    assert.strictEqual(bankBtn.getAttribute('data-sprite'), 'BTN_RHYTHM_BANK_BR_UP');
    assert.strictEqual(bankBtn.style.backgroundImage, '');
    h.store.set('buttonColorway', 'red-blue');
    assert.strictEqual(bankBtn.getAttribute('data-sprite'), 'BTN_RHYTHM_BANK_RB_UP');
    assert.strictEqual(bankBtn.style.backgroundPosition, rbCss.backgroundPosition);
    h.store.set('buttonColorway', 'blue-red');
    assert.strictEqual(bankBtn.getAttribute('data-sprite'), 'BTN_RHYTHM_BANK_BR_UP');
    assert.strictEqual(bankBtn.style.backgroundImage, '');
  } finally {
    h.cleanup();
  }
});

test('chordMemoryMode switches aria-labels and Shift+click on BTN_MEM_DEL triggers action', () => {
  const h = createHarness();
  try {
    const recBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_MEM_REC')[0];
    const delBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_MEM_DEL')[0];

    // default chordMemoryMode === false -> off mode
    assert.ok(recBtn.getAttribute('aria-label').toLowerCase().includes('play'));
    h.store.set('chordMemoryMode', true);
    assert.ok(recBtn.getAttribute('aria-label').toLowerCase().includes('record'));

    delBtn.dispatchEvent({ type: 'click', shiftKey: true });
    const action = h.events.find((e) => e.type === 'cmAction' && e.name === 'del');
    assert.ok(action);
    assert.strictEqual(action.meta.shiftKey, true);
  } finally {
    h.cleanup();
  }
});

test('rhythmBank toggle and dual rhythm button fire onRhythmButtonPress', () => {
  const h = createHarness();
  try {
    const bankBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_RHYTHM_BANK')[0];
    const r1 = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_RHYTHM_01')[0];

    assert.strictEqual(h.store.get('rhythmBank'), false);
    bankBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(h.store.get('rhythmBank'), true);

    r1.dispatchEvent({ type: 'click' });
    const press = h.events.find((e) => e.type === 'rhythmButtonPress');
    assert.ok(press);
    assert.strictEqual(press.slotIdx, 0);
  } finally {
    h.cleanup();
  }
});

test('destroy() removes listeners and prevents further store/callback reactions', () => {
  const h = createHarness();
  const bankBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_RHYTHM_BANK')[0];
  assert.ok(bankBtn._listenerCount() > 0);
  h.cleanup();
  assert.strictEqual(bankBtn._listenerCount(), 0);
  h.events.length = 0;
  bankBtn.dispatchEvent({ type: 'click' });
  assert.strictEqual(h.events.length, 0);
});

test('VST3-Ready static guard: zero Web Audio API calls in js/ui/blenderHardwareUI.js', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'js', 'ui', 'blenderHardwareUI.js'), 'utf8');
  assert.strictEqual(/\bAudioContext\b/.test(src), false);
  assert.strictEqual(/\bcreateOscillator\b/.test(src), false);
  assert.strictEqual(/\bcreateGain\b/.test(src), false);
  assert.strictEqual(/\bcreateBiquadFilter\b/.test(src), false);
  assert.strictEqual(/\bcreateWaveShaper\b/.test(src), false);
});

test('Fase 15: knobs rotate via --knob-deg on ring (not needle transform) and LED_MEMORY requires power', () => {
  const h = createHarness();
  try {
    const sliders = h.controls.querySelectorAll((el) => el.getAttribute('role') === 'slider');
    const masterSlider = sliders.find((el) => el.getAttribute('data-hw-param') === 'masterVolume');
    assert.ok(masterSlider, 'masterVolume slider must exist');
    const needle = masterSlider.children[0];
    assert.ok(masterSlider.style['--knob-deg'], '--knob-deg must be set on .hw-knob-ring');
    assert.strictEqual(needle.style.transform, undefined, 'needle must NOT receive direct rotate()');

    // LED_MEMORY must stay OFF while power === false even if chordMemoryMode === true
    const memLed = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'LED_MEMORY')[0];
    h.store.set('power', false);
    h.store.set('chordMemoryMode', true);
    assert.strictEqual(memLed.classList.contains('is-on'), false, 'LED_MEMORY must stay off when power is off');

    h.store.set('power', true);
    assert.strictEqual(memLed.classList.contains('is-on'), true, 'LED_MEMORY must light up when power and memory are on');

    // QWERTY hints get .is-visible when showQwerty === true
    const hints = h.controls.querySelectorAll((el) => el.className.includes('hw-qwerty-hint'));
    assert.ok(hints.length >= 36);
    assert.strictEqual(hints[0].classList.contains('is-visible'), true);
    h.store.set('showQwerty', false);
    assert.strictEqual(hints[0].classList.contains('is-visible'), false);

    // En KEYBOARD (playMode='solo') con melodicMatrixRole='chords', los 36 botones siguen siendo acordes
    // y no muestran hints QWERTY de acorde para no chocar con el piano inferior.
    h.store.set('showQwerty', true);
    h.store.set('playMode', 'solo');
    h.store.set('melodicMatrixRole', 'chords');
    assert.strictEqual(hints[0].classList.contains('is-visible'), false);
    h.store.set('melodicMatrixRole', 'notes');
    assert.strictEqual(hints[0].classList.contains('is-visible'), true);
    h.store.set('playMode', 'chords');
    h.store.set('melodicMatrixRole', 'chords');

    // Perillas exportan círculos 3D exactos y pointerdown NO llama el.focus() (sin aro amarillo)
    const singleKnob = LAYOUT.knobs.find((k) => k.kind === 'single');
    const dualKnob = LAYOUT.knobs.find((k) => k.kind === 'dual');
    assert.ok(singleKnob && singleKnob.topCircle && singleKnob.topCircle.rx > 0);
    assert.ok(dualKnob && dualKnob.outerCircle && dualKnob.innerCircle);
    assert.ok(LAYOUT.leds.every((l) => l.domeCircle && l.domeCircle.rx > 0));
    let focusCalled = false;
    masterSlider.focus = () => { focusCalled = true; };
    masterSlider.dispatchEvent({ type: 'pointerdown', clientY: 100 });
    assert.strictEqual(focusCalled, false, 'pointerdown on knob must NOT trigger yellow focus ring');
    masterSlider.dispatchEvent({ type: 'pointerup', clientY: 100 });
  } finally {
    h.cleanup();
  }
});

test('Fase 16 Etapa B: real Cycles knob filmstrips & LED_ON sprites respond to params and theme', () => {
  const h = createHarness();
  try {
    const fsEls = h.controls.querySelectorAll((el) => el.className.includes('hw-knob-filmstrip'));
    assert.strictEqual(fsEls.length, 8, 'must mount 8 Cycles knob filmstrips');

    const sliders = h.controls.querySelectorAll((el) => el.getAttribute('role') === 'slider');
    const masterSlider = sliders.find((el) => el.getAttribute('data-hw-param') === 'masterVolume');
    assert.ok(masterSlider.classList.contains('has-filmstrip'), 'slider must activate has-filmstrip class');

    const masterHost = masterSlider.parentNode.parentNode;
    const masterFs = masterHost.querySelectorAll((el) => el.className.includes('hw-knob-filmstrip'))[0];
    assert.ok(String(masterFs.style.backgroundImage).includes('om84-ivory-knobs.webp'));

    h.store.set('masterVolume', 0);
    const posMin = masterFs.style.backgroundPosition;
    h.store.set('masterVolume', 1);
    const posMax = masterFs.style.backgroundPosition;
    assert.notStrictEqual(posMin, posMax, 'filmstrip frame backgroundPosition must change with param value');

    h.store.set('theme', 'grey');
    assert.ok(String(masterFs.style.backgroundImage).includes('om84-grey-knobs.webp'));

    const leds = h.controls.querySelectorAll((el) => el.className.includes('hw-led'));
    assert.ok(leds.every((l) => l.classList.contains('is-sprite')), 'both LEDs must use real Cycles sprites');
    const powerLed = leds.find((l) => l.getAttribute('data-hw-name') === 'LED_POWER');
    assert.ok(String(powerLed.style.backgroundImage).includes('om84-grey-sprites.webp'));
    assert.strictEqual(powerLed.getAttribute('data-sprite'), 'LED_POWER_ON');
  } finally {
    h.cleanup();
  }
});

test('T17.12: BTN_MEM_DEL resetea _delLongFired en pointerleave/cancel y bloquea contextmenu', () => {
  const h = createHarness();
  try {
    h.store.set('power', true);
    h.store.set('chordMemoryMode', true);
    const delBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_MEM_DEL')[0];
    const recBtn = h.controls.querySelectorAll((el) => el.getAttribute('data-hw-name') === 'BTN_MEM_REC')[0];

    h.ui._delLongFired = true;
    delBtn.dispatchEvent({ type: 'pointerleave' });
    assert.strictEqual(h.ui._delLongFired, false, 'pointerleave resetea _delLongFired');
    h.ui._delLongFired = true;
    delBtn.dispatchEvent({ type: 'pointercancel' });
    assert.strictEqual(h.ui._delLongFired, false, 'pointercancel resetea _delLongFired');

    let prevented = false;
    delBtn.dispatchEvent({ type: 'contextmenu', preventDefault() { prevented = true; } });
    assert.strictEqual(prevented, true, 'contextmenu bloqueado en BTN_MEM_DEL');
    let recPrevented = false;
    recBtn.dispatchEvent({ type: 'contextmenu', preventDefault() { recPrevented = true; } });
    assert.strictEqual(recPrevented, false, 'otros botones no bloquean contextmenu');

    const before = h.events.filter((e) => e.type === 'cmAction' && e.name === 'del').length;
    h.ui._delLongFired = true;
    delBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(h.events.filter((e) => e.type === 'cmAction' && e.name === 'del').length, before,
      'el clic tras pulsación larga se consume una vez');
    assert.strictEqual(h.ui._delLongFired, false);
    delBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(h.events.filter((e) => e.type === 'cmAction' && e.name === 'del').length, before + 1,
      'el siguiente clic vuelve a borrar');
  } finally {
    h.cleanup();
  }
});

test('T17.12: zonas SonicStrings no lineales, clipPath por quad y hover propagado', () => {
  const h = createHarness();
  try {
    const zones = h.controls.querySelectorAll((el) => el.className.includes('hw-strum-zone'));
    const strip = h.controls.querySelectorAll((el) => el.className.includes('hw-strum-strip'))[0];
    const mute = h.controls.querySelectorAll((el) => el.className.includes('hw-mute-pad'))[0];
    assert.ok(strip && strip.style.clipPath && strip.style.clipPath.startsWith('polygon('),
      'strip recibe clipPath desde stripQuad');
    assert.ok(mute && mute.style.clipPath && mute.style.clipPath.startsWith('polygon('),
      'mute recibe clipPath desde muteQuad');
    assert.ok(zones.every((z) => typeof z.style.clipPath === 'string' && z.style.clipPath.startsWith('polygon(')));

    // _bandIndexFromY usa las cajas reales (alturas decrecientes), no división uniforme.
    const viewportRect = h.controls.parentNode.getBoundingClientRect();
    assert.strictEqual(viewportRect.height, 240);
    for (const z of LAYOUT.strumplate.zones) {
      const yPct = z.box.y + z.box.h / 2;
      const clientY = (yPct / 100) * viewportRect.height;
      assert.strictEqual(h.ui._bandIndexFromY(clientY), z.index, 'centro de zona ' + z.index);
    }
    // Zona 0 (abajo) con la fórmula uniforme antigua habría caído en la banda 5.
    const zone0 = LAYOUT.strumplate.zones.find((z) => z.index === 0);
    const yZone0 = ((zone0.box.y + zone0.box.h / 2) / 100) * viewportRect.height;
    assert.strictEqual(h.ui._bandIndexFromY(yZone0), 0, 'zona 0 no usa división uniforme');

    // Hover en SonicStrings: el strip propaga .is-hovered a la zona bajo el puntero.
    const yZone3 = ((LAYOUT.strumplate.zones.find((z) => z.index === 3).box.y + 1.2) / 100) * viewportRect.height;
    strip.dispatchEvent({ type: 'pointerenter', clientY: yZone3, pointerId: 9 });
    assert.strictEqual(strip.classList.contains('is-hovered'), true);
    assert.strictEqual(zones.find((z) => z.getAttribute('data-band-index') === '3').classList.contains('is-hovered'), true);
    assert.strictEqual(zones.find((z) => z.getAttribute('data-band-index') === '2').classList.contains('is-hovered'), false);

    const yZone7 = ((LAYOUT.strumplate.zones.find((z) => z.index === 7).box.y + 1.0) / 100) * viewportRect.height;
    strip.dispatchEvent({ type: 'pointermove', clientY: yZone7, pointerId: 9 });
    assert.strictEqual(zones.find((z) => z.getAttribute('data-band-index') === '7').classList.contains('is-hovered'), true);
    assert.strictEqual(zones.find((z) => z.getAttribute('data-band-index') === '3').classList.contains('is-hovered'), false);

    strip.dispatchEvent({ type: 'pointerleave' });
    assert.strictEqual(strip.classList.contains('is-hovered'), false);
    assert.ok(zones.every((z) => !z.classList.contains('is-hovered')));
  } finally {
    h.cleanup();
  }
});

test('T17.12: destroy() limpia strumPointers, controlsRoot, tooltip, knobs y un solo _muteTimer', () => {
  const h = createHarness();
  try {
    const tip = h.tooltip;
    const plane = h.controls.querySelectorAll((el) => el.className.includes('hw-knob-plane'))[0];
    assert.ok(plane && plane.style['--knob-top-offset-y'] !== undefined);

    h.ui.pressMute();
    const firstTimer = h.ui._muteTimer;
    assert.ok(firstTimer, 'pressMute agenda _muteTimer');
    h.ui.pressMute();
    assert.notStrictEqual(h.ui._muteTimer, firstTimer, 'un solo _muteTimer: el previo se cancela');
    const secondTimer = h.ui._muteTimer;

    h.ui.destroy();
    assert.strictEqual(h.ui._strumPointers, null, '_strumPointers limpiado');
    assert.strictEqual(h.ui._muteTimer, null, '_muteTimer cancelado en destroy');
    assert.strictEqual(h.ui._tooltipEl, null, '_tooltipEl liberado');
    assert.strictEqual(tip.hidden, true);
    assert.strictEqual(tip.textContent, '');
    assert.strictEqual(h.controls.children.length, 0, '_controlsRoot vaciado');
    assert.strictEqual(plane.style['--knob-top-offset-y'], undefined, '--knob-top-offset-y limpiado');
    assert.strictEqual(h.ui._knobCapEls.length, 0);
    assert.strictEqual(h.ui._knobPlanes.length, 0);
    assert.ok(secondTimer !== null);
  } finally {
    h.cleanup();
  }
});

console.log(`ALL ${passed} blenderHardwareUI tests passed!`);
