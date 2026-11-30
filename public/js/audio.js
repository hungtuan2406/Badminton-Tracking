(function (root) {
  'use strict';

  class BadmintonAudio {
    constructor() {
      this.sfxEnabled = true;
      this.voiceEnabled = false;
      this.ctx = null;
    }

    _ensureCtx() {
      if (!this.ctx && typeof window !== 'undefined') {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _beep(freq, duration, type = 'sine', gainVal = 0.14, delay = 0) {
      if (!this.sfxEnabled) return;
      const ctx = this._ensureCtx();
      if (!ctx) return;

      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(gainVal, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    }

    playInCall() {
      this._beep(660, 0.12, 'triangle', 0.15, 0);
      this._beep(880, 0.18, 'triangle', 0.15, 0.11);
    }

    playOutCall() {
      this._beep(360, 0.15, 'sawtooth', 0.12, 0);
      this._beep(260, 0.24, 'sawtooth', 0.12, 0.14);
    }

    playSmash() {
      this._beep(180, 0.09, 'square', 0.16, 0);
      this._beep(920, 0.10, 'sine', 0.10, 0.04);
    }

    speak(text) {
      if (!this.voiceEnabled || typeof window === 'undefined' || !window.speechSynthesis) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'vi-VN';
        utter.rate = 1.1;
        window.speechSynthesis.speak(utter);
      } catch (_) {
        // Ignore speech synthesis errors on unsupported environments
      }
    }
  }

  root.BadmintonAudio = BadmintonAudio;
})(typeof self !== 'undefined' ? self : this);
