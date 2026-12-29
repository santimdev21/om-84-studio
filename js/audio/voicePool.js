/*!
 * OM-84 Studio — VoicePool (T2.2)
 *
 * Gestor de polifonía agnóstico de Web Audio (probable directamente en Node).
 * Mantiene las voces activas ordenadas por creación y roba suavemente la más
 * antigua cuando se alcanza el límite seguro para CPUs de 4 hilos.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniVoicePool = VoicePool (con constantes estáticas)
 *   - Node.js:   module.exports = VoicePool (con constantes estáticas)
 *
 * También acepta `{ VoicePool, MAX_HARP_VOICES, STEAL_FADE_SEC, EXP_RAMP_FLOOR, createVoicePool, OmniVoicePool }`
 * vía propiedades estáticas del mismo constructor.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniVoicePool = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // INVARIANT: tope protector de polifonía para CPUs de 4 hilos.
  var MAX_HARP_VOICES = 18;
  // Fade-out anti-clic al robar la voz más antigua (15 ms).
  var STEAL_FADE_SEC = 0.015;
  // INVARIANT: nunca pasar 0 ni negativos a exponentialRampToValueAtTime.
  var EXP_RAMP_FLOOR = 0.0001;
  // Fade por defecto para muteAll (pad de Mute / panicAllNotesOff).
  var MUTE_FADE_SEC = 0.03;

  function invokeFade(voice, fadeSec) {
    if (!voice) return;
    try {
      if (typeof voice.steal === 'function') {
        voice.steal(fadeSec);
      } else if (typeof voice.stop === 'function') {
        voice.stop(fadeSec);
      }
    } catch (err) {
      // Un nodo ya detenido o liberado no debe romper la gestión del pool.
    }
  }

  /**
   * @param {number} [maxVoices=MAX_HARP_VOICES] Límite de voces simultáneas (entero >= 1).
   */
  function VoicePool(maxVoices) {
    if (!(this instanceof VoicePool)) return new VoicePool(maxVoices);

    var limit = maxVoices === undefined || maxVoices === null ? MAX_HARP_VOICES : maxVoices;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
      throw new RangeError('VoicePool: maxVoices debe ser un entero >= 1');
    }

    this.maxVoices = limit;
    this.voices = [];
  }

  /**
   * Registra una voz `{ id, midi, createdAt, steal(fadeSec) | stop(fadeSec) }`.
   * Si el pool está lleno, roba la voz más antigua con STEAL_FADE_SEC antes de añadir la nueva.
   */
  VoicePool.prototype.register = function (voiceObj) {
    if (!voiceObj || typeof voiceObj !== 'object') {
      throw new TypeError('VoicePool: la voz debe ser un objeto');
    }
    if (voiceObj.id === undefined || voiceObj.id === null) {
      throw new TypeError('VoicePool: la voz debe tener id');
    }

    // Evitar ids duplicados: retirar la entrada previa (sin detenerla si ya terminó).
    for (var existing = this.voices.length - 1; existing >= 0; existing--) {
      if (this.voices[existing].id === voiceObj.id) {
        this.voices.splice(existing, 1);
      }
    }

    if (typeof voiceObj.createdAt !== 'number' || !Number.isFinite(voiceObj.createdAt)) {
      voiceObj.createdAt = Date.now();
    }

    while (this.voices.length >= this.maxVoices) {
      var oldest = this.voices.shift();
      invokeFade(oldest, STEAL_FADE_SEC);
    }

    // Mantener la lista ordenada ascendentemente por createdAt (estable ante empates).
    var insertAt = this.voices.length;
    for (var i = 0; i < this.voices.length; i++) {
      if (voiceObj.createdAt < this.voices[i].createdAt) {
        insertAt = i;
        break;
      }
    }
    this.voices.splice(insertAt, 0, voiceObj);
    return voiceObj;
  };

  /**
   * Retira una voz cuando termina naturalmente (sin invocar callbacks).
   * @returns {boolean} true si existía una voz con ese id.
   */
  VoicePool.prototype.release = function (id) {
    for (var i = 0; i < this.voices.length; i++) {
      if (this.voices[i].id === id) {
        this.voices.splice(i, 1);
        return true;
      }
    }
    return false;
  };

  /**
   * Silencia suavemente todas las voces activas y limpia el pool.
   * @param {number} [fadeSec=0.03]
   * @returns {number} cantidad de voces silenciadas.
   */
  VoicePool.prototype.muteAll = function (fadeSec) {
    var fade = typeof fadeSec === 'number' && Number.isFinite(fadeSec) && fadeSec > 0
      ? fadeSec
      : MUTE_FADE_SEC;
    var muted = this.voices.slice();
    this.voices.length = 0;

    for (var i = 0; i < muted.length; i++) {
      invokeFade(muted[i], fade);
    }
    return muted.length;
  };

  VoicePool.prototype.getActiveCount = function () {
    return this.voices.length;
  };

  // Alias explícitos del contrato de aceptación (add/remove/activeCount).
  VoicePool.prototype.add = VoicePool.prototype.register;
  VoicePool.prototype.remove = VoicePool.prototype.release;
  VoicePool.prototype.activeCount = VoicePool.prototype.getActiveCount;

  VoicePool.MAX_HARP_VOICES = MAX_HARP_VOICES;
  VoicePool.STEAL_FADE_SEC = STEAL_FADE_SEC;
  VoicePool.EXP_RAMP_FLOOR = EXP_RAMP_FLOOR;
  VoicePool.MUTE_FADE_SEC = MUTE_FADE_SEC;
  VoicePool.VoicePool = VoicePool;
  VoicePool.OmniVoicePool = VoicePool;
  VoicePool.createVoicePool = function (maxVoices) {
    return new VoicePool(maxVoices);
  };

  return VoicePool;
});
