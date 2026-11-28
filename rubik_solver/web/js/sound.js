/**
 * Lightweight Web Audio synthesizer for tactile Rubik's Cube feedback.
 * Zero external audio assets; lazily unlocks AudioContext on first interaction.
 */

const SOUND_KEY = "rubik_solver_sound";

export class SoundEffects {
  constructor() {
    this.ctx = null;
    this.enabled = this._loadPref();
  }

  _loadPref() {
    try {
      const saved = localStorage.getItem(SOUND_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    try {
      localStorage.setItem(SOUND_KEY, this.enabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  _ensureContext() {
    if (!this.enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Short mechanical plastic click when a cube layer turns.
   */
  playTurn(isDouble = false) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const triggerClick = (offsetSec, pitchScale) => {
      const t = now + offsetSec;
      // Filtered noise burst for plastic snap
      const dur = 0.032;
      const sampleCount = Math.floor(ctx.sampleRate * dur);
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.28));
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1450 * pitchScale, t);
      filter.Q.setValueAtTime(1.8, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(t);
      noise.stop(t + dur);

      // Subtle low body thud
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(210 * pitchScale, t);
      osc.frequency.exponentialRampToValueAtTime(85, t + 0.03);

      const oscGain = ctx.createGain();
      oscGain.gain.setValueAtTime(0.09, t);
      oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.032);

      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.035);
    };

    triggerClick(0, 1.0);
    if (isDouble) {
      triggerClick(0.055, 1.08);
    }
  }

  /**
   * Subtle beep for WCA inspection warnings (8s / 12s).
   */
  playTick(urgent = false) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(urgent ? 880 : 660, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /**
   * Ascending harmonic chime when the cube is solved.
   */
  playSolved() {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }
}
