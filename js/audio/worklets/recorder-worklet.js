/*!
 * OM-84 Studio — Grabador PCM estéreo AudioWorklet (T4.4)
 *
 * Registra el procesador `om84-recorder`:
 *   - Actúa como tap transparente: copia la entrada a la salida (pass-through).
 *   - Cuando `recording === true`, copia los canales L/R en bloques Float32Array
 *     de CHUNK_FRAMES y los envía al hilo principal con `port.postMessage`
 *     ({ type: 'chunk', left, right, frames }).
 *   - Control por mensajes: { type: 'start' } / { recording: true } y
 *     { type: 'stop' } / { recording: false }. Al detener vacía el bloque parcial.
 *
 * INVARIANT: no usa imports ES6 (compatible con audioWorklet.addModule en localhost).
 * VST3-BRIDGE: en JUCE 8 la captura equivalente se realiza con AudioFormatWriter (WAV 16-bit).
 */
'use strict';

var CHUNK_FRAMES = 1024;

class Om84RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.takeId = null;
    this._bufL = null;
    this._bufR = null;
    this._fill = 0;

    var self = this;
    this.port.onmessage = function (event) {
      self._handleMessage(event && event.data);
    };

    this.port.postMessage({ type: 'ready' });
  }

  _handleMessage(data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.recording === 'boolean') {
      if (data.recording) this._begin(data.takeId);
      else this._finishForTake(data.takeId);
      return;
    }
    if (data.type === 'start') {
      this._begin(data.takeId);
    } else if (data.type === 'stop') {
      this._finishForTake(data.takeId);
    }
  }

  _finishForTake(takeId) {
    if (typeof takeId === 'number' && this.takeId !== null && takeId !== this.takeId) return;
    this._finish();
  }

  _begin(takeId) {
    this.recording = true;
    this.takeId = (typeof takeId === 'number' && Number.isFinite(takeId)) ? takeId : null;
    this._bufL = new Float32Array(CHUNK_FRAMES);
    this._bufR = new Float32Array(CHUNK_FRAMES);
    this._fill = 0;
    this.port.postMessage({ type: 'started', takeId: this.takeId });
  }

  _finish() {
    var takeId = this.takeId;
    if (this.recording && this._fill > 0) {
      this.port.postMessage({
        type: 'chunk',
        left: this._bufL.slice(0, this._fill),
        right: this._bufR.slice(0, this._fill),
        frames: this._fill,
        takeId: takeId,
      });
    }
    this.recording = false;
    this.takeId = null;
    this._bufL = null;
    this._bufR = null;
    this._fill = 0;
    this.port.postMessage({ type: 'stopped', takeId: takeId });
  }

  _postFullChunk() {
    var bufL = this._bufL;
    var bufR = this._bufR;
    this.port.postMessage({
      type: 'chunk',
      left: bufL,
      right: bufR,
      frames: CHUNK_FRAMES,
      takeId: this.takeId,
    }, [bufL.buffer, bufR.buffer]);
    this._bufL = new Float32Array(CHUNK_FRAMES);
    this._bufR = new Float32Array(CHUNK_FRAMES);
    this._fill = 0;
  }

  process(inputs, outputs) {
    var input = inputs && inputs[0];
    var output = outputs && outputs[0];
    var hasInput = Boolean(input && input.length > 0 && input[0]);

    // Pass-through transparente para mantener vivo el grafo de audio.
    if (output && output.length > 0) {
      var outFrames = output[0].length;
      for (var ch = 0; ch < output.length; ch++) {
        var outChannel = output[ch];
        var inChannel = hasInput ? input[Math.min(ch, input.length - 1)] : null;
        if (inChannel) {
          var copyFrames = Math.min(outFrames, inChannel.length);
          for (var i = 0; i < copyFrames; i++) outChannel[i] = inChannel[i];
          for (var j = copyFrames; j < outFrames; j++) outChannel[j] = 0;
        } else {
          outChannel.fill(0);
        }
      }
    }

    if (this.recording && hasInput) {
      var inL = input[0];
      var inR = input.length > 1 && input[1] ? input[1] : inL;
      var frames = inL.length;
      var offset = 0;
      while (offset < frames) {
        var space = CHUNK_FRAMES - this._fill;
        var take = Math.min(space, frames - offset);
        this._bufL.set(inL.subarray(offset, offset + take), this._fill);
        this._bufR.set(inR.subarray(offset, offset + take), this._fill);
        this._fill += take;
        offset += take;
        if (this._fill >= CHUNK_FRAMES) this._postFullChunk();
      }
    }

    return true;
  }
}

registerProcessor('om84-recorder', Om84RecorderProcessor);
