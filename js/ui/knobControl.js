/*!
 * OM-84 Studio — Perillas Vectoriales SVG Interactivas (T5.3)
 *
 * Inicializa automáticamente todos los elementos `.omni-knob[data-param]`
 * generando un SVG nítido con:
 *   - arco de fondo y arco LED progresivo (-135° .. +135°),
 *   - sombra base fija (la luz nunca gira con la perilla),
 *   - capuchón cilíndrico rotatorio con línea indicadora.
 *
 * Interacción:
 *   - Arrastre vertical con PointerEvent + setPointerCapture.
 *   - Ajuste fino manteniendo Shift.
 *   - Rueda del mouse.
 *   - Doble clic para volver al valor por defecto (`store.reset(paramId)`).
 *   - Teclado (flechas, PageUp/PageDown, Home/End) para accesibilidad.
 *
 * VST3-Ready: esta capa UI lee/escribe EXCLUSIVAMENTE a través de
 * `ParameterStore` (nunca manipula Web Audio ni nodos de audio).
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniKnobControl = KnobControl (con .initAll, .refresh, ...)
 *   - Node.js:   module.exports = KnobControl
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniKnobControl = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  // Geometría del SVG (viewBox 120 x 120).
  var CENTER = 60;
  var ARC_RADIUS = 47;
  var ARC_MIN_DEG = -135;
  var ARC_MAX_DEG = 135;
  var ARC_SPAN_DEG = ARC_MAX_DEG - ARC_MIN_DEG; // 270°
  var SKIRT_RADIUS = 36;
  var CAP_RADIUS = 28;

  // Sensibilidad de interacción.
  var DRAG_RANGE_PX = 180;
  var FINE_FACTOR = 0.2;
  var WHEEL_RATIO = 0.02;

  var instanceSeq = 0;
  var instances = [];
  var elementRegistry = typeof WeakMap === 'function' ? new WeakMap() : null;
  var autoInitScheduled = false;

  // === Utilidades numéricas / SVG =============================================

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function polarToCartesian(cx, cy, radius, angleDeg) {
    var rad = (angleDeg * Math.PI) / 180;
    return {
      x: cx + radius * Math.sin(rad),
      y: cy - radius * Math.cos(rad),
    };
  }

  function describeArc(cx, cy, radius, startDeg, endDeg) {
    var start = polarToCartesian(cx, cy, radius, startDeg);
    var end = polarToCartesian(cx, cy, radius, endDeg);
    var largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return 'M ' + start.x.toFixed(3) + ' ' + start.y.toFixed(3) +
      ' A ' + radius + ' ' + radius + ' 0 ' + largeArc + ' 1 ' +
      end.x.toFixed(3) + ' ' + end.y.toFixed(3);
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return el;
  }

  function addGradientStop(gradient, offset, className) {
    var stop = svgEl('stop', { offset: offset, 'class': className });
    gradient.appendChild(stop);
    return stop;
  }

  function makeSafeId(value) {
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '-');
  }

  // === Resolución de store y formato ==========================================

  function isStoreLike(candidate) {
    return !!candidate &&
      typeof candidate.get === 'function' &&
      typeof candidate.set === 'function' &&
      typeof candidate.subscribe === 'function';
  }

  function resolveStore(store) {
    if (isStoreLike(store)) return store;
    if (typeof window !== 'undefined') {
      // VST3-BRIDGE: el host JUCE 8 puede inyectar un store compatible antes de initAll.
      if (isStoreLike(window.__omniStore)) return window.__omniStore;
      if (window.OmniState && typeof window.OmniState.createParameterStore === 'function') {
        var created = window.OmniState.createParameterStore();
        window.__omniStore = created;
        return created;
      }
    }
    return null;
  }

  function resolveSchema(store, paramId) {
    var schemaMap = null;
    if (store && store.PARAM_SCHEMA) schemaMap = store.PARAM_SCHEMA;
    if (!schemaMap && store && store.constructor && store.constructor.PARAM_SCHEMA) {
      schemaMap = store.constructor.PARAM_SCHEMA;
    }
    if (!schemaMap && typeof globalThis !== 'undefined' && globalThis.OmniState &&
        globalThis.OmniState.PARAM_SCHEMA) {
      schemaMap = globalThis.OmniState.PARAM_SCHEMA;
    }
    if (!schemaMap && typeof window !== 'undefined' && window.OmniState &&
        window.OmniState.PARAM_SCHEMA) {
      schemaMap = window.OmniState.PARAM_SCHEMA;
    }
    if (!schemaMap && typeof require === 'function') {
      try {
        var stateModule = require('../state/parameterStore.js');
        if (stateModule && stateModule.PARAM_SCHEMA) schemaMap = stateModule.PARAM_SCHEMA;
      } catch (err) {
        schemaMap = null;
      }
    }
    return schemaMap ? schemaMap[paramId] : null;
  }

  function inferFormat(paramId) {
    if (paramId === 'tempo') return 'bpm';
    if (paramId === 'harpSustain' || paramId === 'delayTime') return 'seconds';
    if (paramId === 'voiceBlend') return 'voice';
    return 'percent';
  }

  function formatValue(paramId, value, format) {
    var fmt = format || inferFormat(paramId);
    if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
    if (fmt === 'bpm') return Math.round(value) + ' BPM';
    if (fmt === 'seconds') {
      var rounded = Math.round(value * 100) / 100;
      var text = rounded.toFixed(2);
      if (text.slice(-1) === '0') text = text.slice(0, -1);
      return text + ' s';
    }
    if (fmt === 'voice') {
      var v2 = Math.round(value * 100);
      var v1 = 100 - v2;
      return 'V1 ' + v1 + '%';
    }
    if (fmt === 'raw') {
      return String(value);
    }
    return Math.round(value * 100) + '%';
  }

  function buildTooltipText(element, paramId, value, format) {
    var label = element.getAttribute('data-label') ||
      element.getAttribute('aria-label') ||
      paramId;
    var fmt = format || inferFormat(paramId);
    var shortText = formatValue(paramId, value, fmt);
    if (fmt === 'voice') {
      var v2 = Math.round(value * 100);
      var v1 = 100 - v2;
      return label + ': V1 ' + v1 + '% / V2 ' + v2 + '%';
    }
    return label + ': ' + shortText;
  }

  // === KnobControl ============================================================

  /**
   * @param {HTMLElement} element Elemento `.omni-knob[data-param]`.
   * @param {Object|ParameterStore} [options] Opciones ({ store, format, root }) o store directo.
   */
  function KnobControl(element, options) {
    if (!(this instanceof KnobControl)) return new KnobControl(element, options);

    var opts = options || {};
    if (isStoreLike(opts)) opts = { store: opts };

    if (!element || typeof element.getAttribute !== 'function') {
      throw new TypeError('OmniKnobControl: se requiere un elemento DOM');
    }

    var paramId = element.getAttribute('data-param');
    if (!paramId) {
      throw new Error('OmniKnobControl: el elemento no tiene atributo data-param');
    }

    var store = resolveStore(opts.store);
    if (!store) {
      throw new Error('OmniKnobControl: ParameterStore no disponible');
    }

    var schema = resolveSchema(store, paramId);
    if (!schema || schema.type !== 'number') {
      throw new Error('OmniKnobControl: parámetro numérico desconocido "' + paramId + '"');
    }

    this.element = element;
    this.paramId = paramId;
    this.schema = schema;
    this.store = store;
    this.format = opts.format || element.getAttribute('data-format') || inferFormat(paramId);
    this.min = typeof schema.min === 'number' ? schema.min : 0;
    this.max = typeof schema.max === 'number' ? schema.max : 1;
    this.range = this.max - this.min;
    this.uid = ++instanceSeq;

    this._dragging = false;
    this._pointerId = null;
    this._startY = 0;
    this._startValue = 0;
    this._unsubscribe = null;

    this._buildSvg();
    this._bindEvents();
    this._setStore(store);
    instances.push(this);
  }

  KnobControl.prototype._buildSvg = function () {
    var el = this.element;
    var safeParam = makeSafeId(this.paramId);
    var uid = this.uid;
    this.skirtGradId = 'omni-skirt-' + safeParam + '-' + uid;
    this.capGradId = 'omni-cap-' + safeParam + '-' + uid;

    var svg = svgEl('svg', {
      viewBox: '0 0 120 120',
      role: 'presentation',
      'aria-hidden': 'true',
      focusable: 'false',
    });

    // Gradientes con stops estilizados por CSS (cambian con el tema activo).
    var defs = svgEl('defs');

    var skirtGrad = svgEl('linearGradient', {
      id: this.skirtGradId,
      x1: '0%', y1: '0%', x2: '100%', y2: '100%',
    });
    addGradientStop(skirtGrad, '0%', 'knob-skirt-stop-hi');
    addGradientStop(skirtGrad, '50%', 'knob-skirt-stop-mid');
    addGradientStop(skirtGrad, '100%', 'knob-skirt-stop-lo');
    defs.appendChild(skirtGrad);

    var capGrad = svgEl('linearGradient', {
      id: this.capGradId,
      x1: '18%', y1: '0%', x2: '82%', y2: '100%',
    });
    addGradientStop(capGrad, '0%', 'knob-cap-stop-hi');
    addGradientStop(capGrad, '52%', 'knob-cap-stop-mid');
    addGradientStop(capGrad, '100%', 'knob-cap-stop-lo');
    defs.appendChild(capGrad);

    svg.appendChild(defs);

    // Sombra base FIJA (nunca rota con la perilla: luz cenital constante).
    var shadow = svgEl('ellipse', {
      'class': 'knob-shadow',
      cx: CENTER, cy: CENTER + 4, rx: SKIRT_RADIUS + 4, ry: SKIRT_RADIUS + 2,
    });
    svg.appendChild(shadow);

    // Arco de fondo (-135° a +135°).
    var arcPath = describeArc(CENTER, CENTER, ARC_RADIUS, ARC_MIN_DEG, ARC_MAX_DEG);
    var arcBg = svgEl('path', {
      'class': 'knob-arc-bg',
      d: arcPath,
      'stroke-linecap': 'round',
    });
    svg.appendChild(arcBg);

    // Arco LED progresivo: pathLength 270 hace que 1 unidad = 1 grado.
    var arcLed = svgEl('path', {
      'class': 'knob-arc-led',
      d: arcPath,
      pathLength: ARC_SPAN_DEG,
      'stroke-dasharray': '0 ' + ARC_SPAN_DEG,
      'stroke-linecap': 'round',
    });
    svg.appendChild(arcLed);
    this.arcLed = arcLed;

    // Base / faldón cilíndrico fijo.
    var skirt = svgEl('circle', {
      'class': 'knob-skirt knob-skirt-edge',
      cx: CENTER, cy: CENTER, r: SKIRT_RADIUS,
      fill: 'url(#' + this.skirtGradId + ')',
    });
    svg.appendChild(skirt);

    var skirtGroove = svgEl('circle', {
      cx: CENTER, cy: CENTER, r: SKIRT_RADIUS - 3.5,
      fill: 'none',
      stroke: 'rgba(0,0,0,0.18)',
      'stroke-width': '1',
    });
    svg.appendChild(skirtGroove);

    // Capuchón rotatorio con línea indicadora.
    var capGroup = svgEl('g', {
      'class': 'knob-cap-group',
      transform: 'rotate(' + ARC_MIN_DEG + ' ' + CENTER + ' ' + CENTER + ')',
    });
    var cap = svgEl('circle', {
      'class': 'knob-cap knob-cap-edge',
      cx: CENTER, cy: CENTER, r: CAP_RADIUS,
      fill: 'url(#' + this.capGradId + ')',
    });
    capGroup.appendChild(cap);

    var capRing = svgEl('circle', {
      cx: CENTER, cy: CENTER, r: CAP_RADIUS - 6,
      fill: 'none',
      stroke: 'rgba(255,255,255,0.16)',
      'stroke-width': '1.2',
    });
    capGroup.appendChild(capRing);

    var indicator = svgEl('line', {
      'class': 'knob-indicator',
      x1: CENTER, y1: CENTER - 6,
      x2: CENTER, y2: CENTER - 22,
    });
    capGroup.appendChild(indicator);

    svg.appendChild(capGroup);
    this.capGroup = capGroup;

    // Limpia cualquier contenido previo (re-render seguro).
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(svg);
    this.svg = svg;

    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    if (!el.hasAttribute('role')) el.setAttribute('role', 'slider');
    if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', this.paramId);
    el.setAttribute('aria-valuemin', String(this.min));
    el.setAttribute('aria-valuemax', String(this.max));
    el.classList.add('is-knob-ready');

    // Readout visible hermano (si existe).
    this.readoutEl = null;
    var parent = el.parentElement;
    if (parent && typeof parent.querySelector === 'function') {
      var readouts = parent.querySelectorAll('[data-knob-readout]');
      for (var i = 0; i < readouts.length; i++) {
        if (readouts[i].getAttribute('data-knob-readout') === this.paramId) {
          this.readoutEl = readouts[i];
          break;
        }
      }
    }
  };

  KnobControl.prototype._bindEvents = function () {
    var self = this;
    var el = this.element;

    this._onPointerDown = function (event) {
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      self._dragging = true;
      self._pointerId = event.pointerId;
      self._startY = event.clientY;
      self._startValue = self.store.get(self.paramId);
      if (typeof el.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try {
          el.setPointerCapture(event.pointerId);
        } catch (err) {
          // Captura no disponible (p. ej. DOM sintético): el arrastre sigue funcionando.
        }
      }
      el.classList.add('is-dragging');
      if (typeof el.focus === 'function') {
        try { el.focus({ preventScroll: true }); } catch (focusErr) { /* noop */ }
      }
    };

    this._onPointerMove = function (event) {
      if (!self._dragging) return;
      if (self._pointerId !== null && event.pointerId !== self._pointerId) return;
      event.preventDefault();
      var deltaPx = self._startY - event.clientY;
      var sensitivity = event.shiftKey ? FINE_FACTOR : 1;
      var next = self._startValue + (deltaPx / DRAG_RANGE_PX) * self.range * sensitivity;
      next = clamp(next, self.min, self.max);
      self.store.set(self.paramId, next);
    };

    this._onPointerEnd = function (event) {
      if (!self._dragging) return;
      if (self._pointerId !== null && event.pointerId !== self._pointerId) return;
      if (typeof el.releasePointerCapture === 'function' &&
          event.pointerId !== undefined &&
          (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(event.pointerId))) {
        try {
          el.releasePointerCapture(event.pointerId);
        } catch (err) {
          // Ignorar si el puntero ya no está capturado.
        }
      }
      self._dragging = false;
      self._pointerId = null;
      el.classList.remove('is-dragging');
    };

    this._onWheel = function (event) {
      event.preventDefault();
      var schema = self.schema;
      var baseStep = typeof schema.step === 'number' && schema.step > 0
        ? schema.step
        : self.range * WHEEL_RATIO;
      var direction = event.deltaY < 0 ? 1 : -1;
      var amount = baseStep * (event.shiftKey ? FINE_FACTOR : 1);
      var current = self.store.get(self.paramId);
      self.store.set(self.paramId, clamp(current + direction * amount, self.min, self.max));
    };

    this._onDoubleClick = function (event) {
      event.preventDefault();
      if (typeof self.store.reset === 'function') {
        self.store.reset(self.paramId);
      } else {
        self.store.set(self.paramId, self.schema.default);
      }
    };

    this._onKeyDown = function (event) {
      var key = event.key;
      if (!key) return;
      var schema = self.schema;
      var unit = typeof schema.step === 'number' && schema.step > 0
        ? schema.step
        : self.range * WHEEL_RATIO;
      if (event.shiftKey) unit *= FINE_FACTOR;
      var current = self.store.get(self.paramId);
      var handled = true;
      var next = current;

      if (key === 'ArrowUp' || key === 'ArrowRight') {
        next = current + unit;
      } else if (key === 'ArrowDown' || key === 'ArrowLeft') {
        next = current - unit;
      } else if (key === 'PageUp') {
        next = current + self.range * 0.1;
      } else if (key === 'PageDown') {
        next = current - self.range * 0.1;
      } else if (key === 'Home') {
        next = self.min;
      } else if (key === 'End') {
        next = self.max;
      } else {
        handled = false;
      }

      if (!handled) return;
      event.preventDefault();
      self.store.set(self.paramId, clamp(next, self.min, self.max));
    };

    this._onDragStart = function (event) { event.preventDefault(); };

    el.addEventListener('pointerdown', this._onPointerDown);
    el.addEventListener('pointermove', this._onPointerMove);
    el.addEventListener('pointerup', this._onPointerEnd);
    el.addEventListener('pointercancel', this._onPointerEnd);
    el.addEventListener('lostpointercapture', this._onPointerEnd);
    el.addEventListener('wheel', this._onWheel, { passive: false });
    el.addEventListener('dblclick', this._onDoubleClick);
    el.addEventListener('keydown', this._onKeyDown);
    // Evita selección de texto durante el arrastre táctil.
    el.addEventListener('dragstart', this._onDragStart);
  };

  KnobControl.prototype._setStore = function (store) {
    if (this._unsubscribe) {
      this._unsubscribe();
      this._unsubscribe = null;
    }
    this.store = store;
    var self = this;
    this._unsubscribe = store.subscribe(this.paramId, function (value) {
      self._updateUI(value);
    });
    this._updateUI(store.get(this.paramId));
  };

  KnobControl.prototype.setStore = function (store) {
    var next = resolveStore(store);
    if (!next || next === this.store) return;
    this._setStore(next);
  };

  KnobControl.prototype.refresh = function () {
    this._updateUI(this.store.get(this.paramId));
  };

  KnobControl.prototype._updateUI = function (value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    var clamped = clamp(value, this.min, this.max);
    var norm = this.range > 0 ? (clamped - this.min) / this.range : 0;
    norm = clamp(norm, 0, 1);
    var angle = ARC_MIN_DEG + norm * ARC_SPAN_DEG;

    if (this.capGroup) {
      this.capGroup.setAttribute(
        'transform',
        'rotate(' + angle.toFixed(2) + ' ' + CENTER + ' ' + CENTER + ')'
      );
    }

    if (this.arcLed) {
      var dash = (norm * ARC_SPAN_DEG).toFixed(2);
      this.arcLed.setAttribute('stroke-dasharray', dash + ' ' + ARC_SPAN_DEG);
      this.arcLed.style.opacity = norm <= 0.0001 ? '0' : '1';
    }

    var shortText = formatValue(this.paramId, clamped, this.format);
    var tooltip = buildTooltipText(this.element, this.paramId, clamped, this.format);

    this.element.setAttribute('aria-valuenow', String(clamped));
    this.element.setAttribute('aria-valuetext', shortText);
    this.element.title = tooltip;
    this.element.setAttribute('data-value', String(clamped));

    if (this.readoutEl) {
      this.readoutEl.textContent = shortText;
    }
    this.lastValue = clamped;
    this.lastText = shortText;
  };

  KnobControl.prototype.isDragging = function () {
    return this._dragging;
  };

  KnobControl.prototype.getValue = function () {
    return this.store.get(this.paramId);
  };

  KnobControl.prototype.destroy = function () {
    var el = this.element;
    if (this._unsubscribe) {
      this._unsubscribe();
      this._unsubscribe = null;
    }
    if (this._onPointerDown) el.removeEventListener('pointerdown', this._onPointerDown);
    if (this._onPointerMove) el.removeEventListener('pointermove', this._onPointerMove);
    if (this._onPointerEnd) {
      el.removeEventListener('pointerup', this._onPointerEnd);
      el.removeEventListener('pointercancel', this._onPointerEnd);
      el.removeEventListener('lostpointercapture', this._onPointerEnd);
    }
    if (this._onWheel) el.removeEventListener('wheel', this._onWheel);
    if (this._onDoubleClick) el.removeEventListener('dblclick', this._onDoubleClick);
    if (this._onKeyDown) el.removeEventListener('keydown', this._onKeyDown);
    if (this._onDragStart) el.removeEventListener('dragstart', this._onDragStart);
    el.classList.remove('is-dragging');
    el.classList.remove('is-knob-ready');
    while (el.firstChild) el.removeChild(el.firstChild);

    var index = instances.indexOf(this);
    if (index !== -1) instances.splice(index, 1);
    if (elementRegistry) elementRegistry.delete(el);
    else if (el.__omniKnob === this) delete el.__omniKnob;
  };

  // === Registro e inicialización automática ===================================

  function getInstance(element) {
    if (!element) return null;
    if (elementRegistry) return elementRegistry.get(element) || null;
    return element.__omniKnob || null;
  }

  function rememberInstance(element, instance) {
    if (elementRegistry) elementRegistry.set(element, instance);
    else element.__omniKnob = instance;
  }

  function findKnobElements(rootEl) {
    var scope = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];
    return Array.prototype.slice.call(scope.querySelectorAll('.omni-knob[data-param]'));
  }

  /**
   * Inicializa (o re-vincula al store indicado) todas las perillas `.omni-knob[data-param]`.
   * @param {ParameterStore} [store] Store a usar; si se omite se resuelve/crea el global.
   * @param {HTMLElement|Document} [rootEl] Ámbito de búsqueda (por defecto document).
   * @returns {KnobControl[]}
   */
  KnobControl.initAll = function (store, rootEl) {
    var resolved = resolveStore(store);
    if (!resolved) return [];
    var elements = findKnobElements(rootEl);
    var result = [];

    var explicitStore = isStoreLike(store);
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      var existing = getInstance(el);
      if (existing) {
        if (explicitStore && existing.store !== resolved) existing.setStore(resolved);
        else if (explicitStore) existing.refresh();
        result.push(existing);
        continue;
      }
      var schemaId = el.getAttribute('data-param');
      if (!schemaId) continue;
      try {
        var instance = new KnobControl(el, { store: resolved });
        rememberInstance(el, instance);
        result.push(instance);
      } catch (err) {
        // Parámetro no numérico o desconocido: se ignora sin romper el resto de perillas.
      }
    }
    return result;
  };

  KnobControl.getAll = function () {
    return instances.slice();
  };

  KnobControl.getInstance = getInstance;

  KnobControl.refresh = function (paramId) {
    var refreshed = [];
    for (var i = 0; i < instances.length; i++) {
      if (!paramId || instances[i].paramId === paramId) {
        instances[i].refresh();
        refreshed.push(instances[i]);
      }
    }
    return refreshed;
  };

  KnobControl.refreshAll = function () {
    return KnobControl.refresh(null);
  };

  KnobControl.resolveStore = resolveStore;
  KnobControl.formatValue = formatValue;
  KnobControl.KnobControl = KnobControl;
  KnobControl.ARC_MIN_DEG = ARC_MIN_DEG;
  KnobControl.ARC_MAX_DEG = ARC_MAX_DEG;
  KnobControl.ARC_SPAN_DEG = ARC_SPAN_DEG;
  KnobControl.DRAG_RANGE_PX = DRAG_RANGE_PX;
  KnobControl.FINE_FACTOR = FINE_FACTOR;

  // Auto-inicialización en navegador (defer: el DOM ya está parseado).
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    var autoInit = function () {
      // T17.11: con OmniApp/OmniUI en la página, ellos inicializan las perillas
      // (OmniUI llama initAll) para evitar una doble inicialización al arrancar.
      if (window.__omniApp || window.__omniUI || typeof window.OmniApp === 'function') return;
      if (autoInitScheduled) return;
      var elements = findKnobElements();
      var hasUninitialized = false;
      for (var i = 0; i < elements.length; i++) {
        if (!getInstance(elements[i])) {
          hasUninitialized = true;
          break;
        }
      }
      if (!hasUninitialized) return;
      autoInitScheduled = true;
      KnobControl.initAll(resolveStore(null));
    };

    if (document.readyState === 'loading' || document.readyState === 'interactive') {
      document.addEventListener('DOMContentLoaded', autoInit, { once: true });
    } else if (!window.__omniApp && !window.__omniUI && typeof window.OmniApp !== 'function') {
      autoInit();
    }
    KnobControl.autoInit = autoInit;
  }

  return KnobControl;
});
