(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BadmintonShuttleAI = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TN_W = 512;
  const TN_H = 288;
  const TN_BATCH = 8;
  const LOCAL_FP16_URL = '/models/tracknet3_fp16.onnx';
  const DEFAULT_FP16_URL =
    'https://huggingface.co/jinergenkai/badminton-analysis-web/resolve/main/tracknet3_fp16.onnx';
  const LOCAL_MODEL_URL = '/models/tracknet3_fp32.onnx';
  const DEFAULT_MODEL_URL =
    'https://huggingface.co/jinergenkai/badminton-analysis-web/resolve/main/tracknet3_fp32.onnx';

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof document === 'undefined') return reject(new Error('No DOM'));
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Không tải được ${src}`));
      document.head.appendChild(s);
    });
  }

  /**
   * Converts an ImageData (w x h RGBA) into planar NCHW Float32Array (3 * h * w) normalized [0..1].
   */
  function imageDataToPlanarRgb(imageData) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;
    const planeSize = w * h;
    const out = new Float32Array(3 * planeSize);
    for (let i = 0, p = 0; i < planeSize; i++, p += 4) {
      out[i] = data[p] / 255;
      out[planeSize + i] = data[p + 1] / 255;
      out[2 * planeSize + i] = data[p + 2] / 255;
    }
    return out;
  }

  /**
   * Builds TrackNetV3 input tensor of shape (1, 32, H, W):
   * channels 0..2 = background RGB, 3..26 = 8 consecutive frames RGB, 27..31 = zero padding.
   */
  function buildTrackNetInputTensor(bgPlanar, framesPlanar, w = TN_W, h = TN_H) {
    const planeSize = w * h;
    const total = 32 * planeSize;
    const tensor = new Float32Array(total);
    if (bgPlanar) {
      tensor.set(bgPlanar, 0);
    }
    for (let k = 0; k < TN_BATCH; k++) {
      if (framesPlanar[k]) {
        tensor.set(framesPlanar[k], (3 + k * 3) * planeSize);
      }
    }
    // Channels 27..31 remain 0.0
    return tensor;
  }

  /**
   * Decodes TrackNetV3 output (1, 8, H, W) into shuttlecock coordinates [{ x, y, conf } | null].
   */
  function decodeTrackNetHeatmaps(outputData, numFrames = TN_BATCH, w = TN_W, h = TN_H, threshold = 0.35) {
    const planeSize = w * h;
    const results = [];

    for (let k = 0; k < numFrames; k++) {
      const offset = k * planeSize;
      let maxVal = -Infinity;
      let maxIdx = 0;

      for (let i = 0; i < planeSize; i++) {
        const v = outputData[offset + i];
        if (v > maxVal) {
          maxVal = v;
          maxIdx = i;
        }
      }

      if (maxVal < threshold) {
        results.push(null);
        continue;
      }

      const py = (maxIdx / w) | 0;
      const px = maxIdx % w;

      // Sub-pixel centroid refinement in 5x5 window around peak
      let sumX = 0, sumY = 0, sumW = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = px + dx;
          if (xx < 0 || xx >= w) continue;
          const val = Math.max(0, outputData[offset + yy * w + xx]);
          sumX += xx * val;
          sumY += yy * val;
          sumW += val;
        }
      }

      results.push({
        x: sumW > 0 ? sumX / sumW : px,
        y: sumW > 0 ? sumY / sumW : py,
        conf: maxVal
      });
    }

    return results;
  }

  // Lightweight IndexedDB cache for ONNX model buffer
  function openModelDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      const req = indexedDB.open('badminton-ai-cache', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('models');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getCachedModel(key) {
    try {
      const db = await openModelDb();
      return await new Promise((resolve) => {
        const tx = db.transaction('models', 'readonly');
        const req = tx.objectStore('models').get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function setCachedModel(key, buffer) {
    try {
      const db = await openModelDb();
      await new Promise((resolve) => {
        const tx = db.transaction('models', 'readwrite');
        tx.objectStore('models').put(buffer, key);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch {
      // Ignore cache error
    }
  }

  class TrackNetShuttleAI {
    constructor() {
      this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'unavailable'
      this.session = null;
      this.inputName = null;
      this.outputName = null;
      this.busy = false;
      this.enabled = true;

      this.frameQueue = []; // [{ planarRgb, timestampMs }]
      this.bgPlanar = null;

      if (typeof document !== 'undefined') {
        this._canvas = document.createElement('canvas');
        this._canvas.width = TN_W;
        this._canvas.height = TN_H;
        this._ctx = this._canvas.getContext('2d', { willReadFrequently: true });
      }
    }

    async _ensureOrt() {
      await loadScript('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js');
      if (!window.ort) throw new Error('onnxruntime-web unavailable');
      window.ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
    }

    async isModelCached() {
      const urls = [LOCAL_FP16_URL, DEFAULT_FP16_URL, LOCAL_MODEL_URL, DEFAULT_MODEL_URL];
      for (const u of urls) {
        if (await getCachedModel(u)) return true;
      }
      return false;
    }

    async _createOrtSession(modelBuffer) {
      const providers = navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'];
      try {
        return await window.ort.InferenceSession.create(modelBuffer, {
          executionProviders: providers
        });
      } catch {
        return await window.ort.InferenceSession.create(modelBuffer, {
          executionProviders: ['wasm']
        });
      }
    }

    async init(onStatusChange, customUrlOrBuffer = null) {
      if (this.status === 'loading') return false;
      if (this.status === 'ready' && !customUrlOrBuffer) return true;

      this.status = 'loading';
      if (onStatusChange) onStatusChange('loading', 'Đang tải AI TrackNetV3 (FP16)...');

      try {
        await this._ensureOrt();

        if (customUrlOrBuffer instanceof ArrayBuffer || customUrlOrBuffer instanceof Uint8Array) {
          this.modelSource = 'file';
          this.session = await this._createOrtSession(customUrlOrBuffer);
        } else {
          const explicitUrl = typeof customUrlOrBuffer === 'string' ? customUrlOrBuffer : null;
          const candidates = explicitUrl
            ? [explicitUrl]
            : [LOCAL_FP16_URL, LOCAL_MODEL_URL, DEFAULT_FP16_URL, DEFAULT_MODEL_URL];

          let loadedSession = null;
          for (const url of candidates) {
            let modelBuffer = await getCachedModel(url);
            if (modelBuffer) {
              this.modelSource = url.includes('fp16') ? 'cache-fp16' : 'cache';
            } else {
              try {
                const resp = await fetch(url);
                if (!resp.ok) continue;
                const ct = (resp.headers.get('content-type') || '').toLowerCase();
                if (ct.includes('text/html')) continue;
                const buf = await resp.arrayBuffer();
                if (buf && buf.byteLength > 100000) {
                  modelBuffer = buf;
                  const isLocal = url === LOCAL_FP16_URL || url === LOCAL_MODEL_URL;
                  this.modelSource = isLocal
                    ? (url.includes('fp16') ? 'local-fp16' : 'local')
                    : (url.includes('fp16') ? 'network-fp16' : 'network');
                  await setCachedModel(url, modelBuffer);
                }
              } catch {
                // Try next source
              }
            }
            if (!modelBuffer) continue;
            try {
              loadedSession = await this._createOrtSession(modelBuffer);
              break;
            } catch {
              // If FP16 session fails in this runtime, try next candidate (e.g. FP32)
              loadedSession = null;
            }
          }
          if (!loadedSession) throw new Error('TrackNet model unavailable');
          this.session = loadedSession;
        }

        this.inputName = this.session.inputNames[0];
        this.outputName = this.session.outputNames[0];
        this.status = 'ready';
        if (onStatusChange) onStatusChange('ready', '🤖 TrackNetV3 AI sẵn sàng');
        return true;
      } catch {
        this.status = 'unavailable';
        if (onStatusChange) onStatusChange('unavailable', 'CV Kalman + Vệt Smash (Offline)');
        return false;
      }
    }

    async loadLocalFile(file, onStatusChange) {
      if (!file) return false;
      const buf = await file.arrayBuffer();
      return this.init(onStatusChange, buf);
    }

    reset() {
      this.frameQueue = [];
      this.bgPlanar = null;
      this._lastPushMs = 0;
      this._cooldownUntilMs = 0;
    }

    /**
     * Pushes a video/canvas frame. Once 8 frames are queued, runs TrackNetV3 asynchronously
     * and invokes onDetections([{ xNorm, yNorm, timestampMs, conf }]).
     */
    pushFrame(sourceEl, timestampMs, onDetections) {
      if (!this.enabled || this.status !== 'ready' || !this.session || !this._ctx || this.busy) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now < (this._cooldownUntilMs || 0)) return;
      if (now - (this._lastPushMs || 0) < 42) return;
      this._lastPushMs = now;

      this._ctx.drawImage(sourceEl, 0, 0, TN_W, TN_H);
      const img = this._ctx.getImageData(0, 0, TN_W, TN_H);
      const planar = imageDataToPlanarRgb(img);

      if (!this.bgPlanar) {
        this.bgPlanar = new Float32Array(planar);
      } else {
        for (let i = 0; i < this.bgPlanar.length; i++) {
          this.bgPlanar[i] += 0.04 * (planar[i] - this.bgPlanar[i]);
        }
      }

      this.frameQueue.push({ planar, timestampMs });
      if (this.frameQueue.length < TN_BATCH) return;

      const batch = this.frameQueue.splice(0, TN_BATCH);
      this._runBatch(batch, onDetections);
    }

    async _runBatch(batch, onDetections) {
      this.busy = true;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const inputArr = buildTrackNetInputTensor(
          this.bgPlanar,
          batch.map((b) => b.planar),
          TN_W,
          TN_H
        );
        const tensor = new window.ort.Tensor('float32', inputArr, [1, 32, TN_H, TN_W]);
        const outputs = await this.session.run({ [this.inputName]: tensor });
        const outTensor = outputs[this.outputName];
        const decoded = decodeTrackNetHeatmaps(outTensor.data, TN_BATCH, TN_W, TN_H, 0.35);

        const mapped = [];
        for (let i = 0; i < TN_BATCH; i++) {
          const det = decoded[i];
          if (!det) continue;
          mapped.push({
            xNorm: det.x / TN_W,
            yNorm: det.y / TN_H,
            conf: det.conf,
            timestampMs: batch[i].timestampMs
          });
        }
        if (mapped.length > 0 && onDetections) {
          onDetections(mapped);
        }
      } catch {
        // Ignore transient inference failure
      } finally {
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        if (elapsed > 140) {
          // Adaptive cooldown whenever ONNX batch exceeds frame budget so video & recording never stutter
          this._cooldownUntilMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + Math.min(2500, elapsed * 1.8);
        }
        this.busy = false;
      }
    }
  }

  return {
    TN_W,
    TN_H,
    TN_BATCH,
    LOCAL_MODEL_URL,
    DEFAULT_MODEL_URL,
    imageDataToPlanarRgb,
    buildTrackNetInputTensor,
    decodeTrackNetHeatmaps,
    TrackNetShuttleAI
  };
});
