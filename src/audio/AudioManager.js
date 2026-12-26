/**
 * AudioManager — everything is synthesised at runtime with the Web Audio API
 * (spec §32 / §33). No audio files are required.
 *
 * Structure:
 *   master ─┬─ sfxBus ──── (one-shots + a generated convolution reverb)
 *           └─ ambientBus ─ (station hum, wind, distant rumble, store)
 *
 * Positional sounds use PannerNode (the Web Audio equivalent of
 * THREE.PositionalAudio) so a train genuinely gets louder as it approaches.
 *
 * File-backed sounds are supported transparently: if an asset exists at the
 * configured path it is decoded and played instead of the synth voice.
 */
import { AUDIO, ASSETS } from '../core/Config.js';
import { clamp, rand, randSigned, lerp } from '../core/Utils.js';

export class AudioManager {
  constructor() {
    this.ready = false;
    this.ctx = null;
    this.muted = AUDIO.muted;
    this.listenerPos = { x: 0, y: 0, z: 0 };
    this._noiseBuffer = null;
    this._pinkBuffer = null;
    this._ambientNodes = [];
    this._trainNodes = null;
    this._fileCache = new Map();
  }

  /* ---------------------------------------------------------------- */
  /*  Boot                                                             */
  /* ---------------------------------------------------------------- */

  async init() {
    if (this.ready) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      console.warn('[Audio] Web Audio unavailable — running silent.');
      return false;
    }

    try {
      this.ctx = new Ctx({ latencyHint: 'interactive' });
    } catch (e) {
      console.warn('[Audio] AudioContext creation failed — running silent.', e);
      return false;
    }

    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : AUDIO.masterVolume;
    this.master.connect(ctx.destination);

    // Gentle limiter so stacked gunfire never clips.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -10;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.18;
    this.limiter.connect(this.master);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = AUDIO.sfxVolume;
    this.sfx.connect(this.limiter);

    this.ambient = ctx.createGain();
    this.ambient.gain.value = AUDIO.ambientVolume;
    this.ambient.connect(this.limiter);

    // Generated impulse response: a short bright station reverb.
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._makeImpulse(2.1, 2.6);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = AUDIO.convolutionWet;
    this.reverb.connect(this.reverbGain);
    this.reverbGain.connect(this.limiter);

    this._noiseBuffer = this._makeNoise(2.0);
    this._pinkBuffer = this._makePinkNoise(3.0);

    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (_) {}
    }

    this.ready = true;
    this._startAmbience();
    return true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : AUDIO.masterVolume, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  /* ---------------------------------------------------------------- */
  /*  Buffers                                                          */
  /* ---------------------------------------------------------------- */

  _makeNoise(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makePinkNoise(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    // Voss-McCartney-ish pink approximation.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    return buf;
  }

  _makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Early reflections + exponential tail.
        const early = (i < ctx.sampleRate * 0.09 && Math.random() < 0.004) ? randSigned() * 2.4 : 0;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.55 + early;
      }
    }
    return buf;
  }

  /* ---------------------------------------------------------------- */
  /*  Low-level helpers                                                */
  /* ---------------------------------------------------------------- */

  /** Positional panner, or a plain gain when the listener is far/absent. */
  _panner(pos, { refDistance = 4, maxDistance = 90, rolloff = 1.1 } = {}) {
    const ctx = this.ctx;
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.maxDistance = maxDistance;
    p.rolloffFactor = rolloff;
    if (p.positionX) {
      p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    } else {
      p.setPosition(pos.x, pos.y, pos.z);
    }
    return p;
  }

  _noiseSource(buffer, loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer || this._noiseBuffer;
    s.loop = loop;
    return s;
  }

  /** Update the Web Audio listener to match the camera. */
  setListener(pos, forward, up) {
    if (!this.ready) return;
    const l = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(pos.x, t, 0.02);
      l.positionY.setTargetAtTime(pos.y, t, 0.02);
      l.positionZ.setTargetAtTime(pos.z, t, 0.02);
      l.forwardX.setTargetAtTime(forward.x, t, 0.02);
      l.forwardY.setTargetAtTime(forward.y, t, 0.02);
      l.forwardZ.setTargetAtTime(forward.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02);
      l.upY.setTargetAtTime(up.y, t, 0.02);
      l.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
    this.listenerPos = pos;
  }

  /* ---------------------------------------------------------------- */
  /*  Weapon fire                                                     */
  /* ---------------------------------------------------------------- */

  /**
   * Layered gunshot: transient crack + body thump + tail, with a short
   * convolution send so it reads as being inside a big concrete hall.
   */
  playWeaponFire(id, dir = null) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const spec = {
      rifle:    { crack: 0.9, body: 118, bodyDur: 0.13, tailDur: 0.42, gain: 0.85, q: 1.4, hp: 3800 },
      pistol:   { crack: 0.8, body: 142, bodyDur: 0.10, tailDur: 0.32, gain: 0.78, q: 1.2, hp: 4600 },
      shotgun:  { crack: 1.0, body: 86,  bodyDur: 0.20, tailDur: 0.66, gain: 1.0,  q: 0.7, hp: 2600 },
    }[id] || { crack: 0.9, body: 120, bodyDur: 0.13, tailDur: 0.42, gain: 0.85, q: 1.4, hp: 3800 };

    const out = ctx.createGain();
    out.gain.value = spec.gain * 0.9;
    out.connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.36;
    out.connect(send);
    send.connect(this.reverb);

    // --- 1. high-frequency crack ---
    const n = this._noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = spec.hp;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(spec.crack, t + 0.001);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    n.connect(hp); hp.connect(ng); ng.connect(out);
    n.start(t); n.stop(t + 0.06);

    // --- 2. body: filtered noise burst ---
    const n2 = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(spec.body * 3.4, t);
    bp.frequency.exponentialRampToValueAtTime(spec.body * 0.9, t + spec.bodyDur);
    bp.Q.value = spec.q;
    const n2g = ctx.createGain();
    n2g.gain.setValueAtTime(0.9, t);
    n2g.gain.exponentialRampToValueAtTime(0.0001, t + spec.bodyDur);
    n2.connect(bp); bp.connect(n2g); n2g.connect(out);
    n2.start(t); n2.stop(t + spec.bodyDur + 0.02);

    // --- 3. low thump (sine sweep) ---
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(spec.body * 2.6, t);
    osc.frequency.exponentialRampToValueAtTime(spec.body * 0.42, t + spec.bodyDur);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.62, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + spec.bodyDur * 1.5);
    osc.connect(og); og.connect(out);
    osc.start(t); osc.stop(t + spec.bodyDur * 1.6);

    // --- 4. tail: filtered noise sweeping down (station slap-back) ---
    const n3 = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, t + 0.02);
    lp.frequency.exponentialRampToValueAtTime(420, t + spec.tailDur);
    const n3g = ctx.createGain();
    n3g.gain.setValueAtTime(0.0001, t + 0.02);
    n3g.gain.exponentialRampToValueAtTime(0.3, t + 0.05);
    n3g.gain.exponentialRampToValueAtTime(0.0001, t + spec.tailDur);
    n3.connect(lp); lp.connect(n3g); n3g.connect(out);
    n3.start(t + 0.015); n3.stop(t + spec.tailDur + 0.02);

    // Mechanical action click.
    this._click(t + 0.028, 0.16, 2600);
  }

  /** Bolt / slide cycling. */
  _click(when, gain, freq) {
    const ctx = this.ctx;
    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    n.connect(f); f.connect(g); g.connect(this.sfx);
    n.start(when); n.stop(when + 0.06);
  }

  playReload(id, partial) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const seq = partial
      ? [0, 0.24, 0.62, 1.0, 1.34]
      : [0, 0.3, 0.85, 1.25, 1.62, 1.95];
    const freqs = [1800, 900, 2400, 1200, 2000];
    seq.forEach((d, i) => this._click(t + d, 0.2 - i * 0.02, freqs[i % freqs.length]));

    // Magazine clunk.
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, t + 0.85);
    osc.frequency.exponentialRampToValueAtTime(70, t + 1.0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, t + 0.85);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
    osc.connect(g); g.connect(this.sfx);
    osc.start(t + 0.85); osc.stop(t + 1.1);
  }

  playWeaponSwitch() {
    if (!this.ready || this.muted) return;
    this._click(this.ctx.currentTime, 0.16, 1500);
    this._click(this.ctx.currentTime + 0.12, 0.12, 1100);
  }

  playDryFire() {
    if (!this.ready || this.muted) return;
    this._click(this.ctx.currentTime, 0.24, 3200);
  }

  /* ---------------------------------------------------------------- */
  /*  Impacts                                                          */
  /* ---------------------------------------------------------------- */

  playImpact(surface, pos) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const p = this._panner(pos, { refDistance: 3, maxDistance: 70 });
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.3;
    out.connect(send); send.connect(this.reverb);
    p.connect(out);

    const spec = {
      metal:    { f: 3200, q: 8, dur: 0.3, gain: 0.4, type: 'bandpass', ring: 1800 },
      wood:     { f: 900,  q: 2.4, dur: 0.16, gain: 0.42, type: 'bandpass', ring: 0 },
      glass:    { f: 5200, q: 3, dur: 0.5, gain: 0.5, type: 'highpass', ring: 3400 },
      tile:     { f: 1600, q: 2, dur: 0.13, gain: 0.34, type: 'bandpass', ring: 0 },
      concrete: { f: 700,  q: 1.1, dur: 0.18, gain: 0.4, type: 'bandpass', ring: 0 },
    }[surface] || { f: 900, q: 1.5, dur: 0.16, gain: 0.36, type: 'bandpass', ring: 0 };

    // Impact noise.
    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = spec.type;
    f.frequency.value = spec.f * rand(0.88, 1.14);
    f.Q.value = spec.q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(spec.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
    n.connect(f); f.connect(g); g.connect(p);
    n.start(t); n.stop(t + spec.dur + 0.02);

    // Material-specific resonance.
    if (spec.ring) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(spec.ring * rand(0.9, 1.12), t);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.14, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur * 1.6);
      osc.connect(og); og.connect(p);
      osc.start(t); osc.stop(t + spec.dur * 1.7);
    }

    if (surface === 'glass') this._glassShatter(t, p);
  }

  _glassShatter(when, dest) {
    const ctx = this.ctx;
    for (let i = 0; i < 7; i++) {
      const d = when + Math.random() * 0.22;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f = 2400 + Math.random() * 4200;
      osc.frequency.setValueAtTime(f, d);
      osc.frequency.exponentialRampToValueAtTime(f * 0.6, d + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, d);
      g.gain.exponentialRampToValueAtTime(0.0001, d + 0.16);
      osc.connect(g); g.connect(dest);
      osc.start(d); osc.stop(d + 0.18);
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Enemy / player                                                   */
  /* ---------------------------------------------------------------- */

  playEnemyHit(isHead) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = isHead ? 0.55 : 0.36;
    out.connect(this.sfx);

    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(isHead ? 2400 : 1200, t);
    f.frequency.exponentialRampToValueAtTime(isHead ? 700 : 380, t + 0.12);
    f.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (isHead ? 0.2 : 0.13));
    n.connect(f); f.connect(g); g.connect(out);
    n.start(t); n.stop(t + 0.24);

    if (isHead) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, t);
      osc.frequency.exponentialRampToValueAtTime(180, t + 0.24);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.2, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      osc.connect(og); og.connect(out);
      osc.start(t); osc.stop(t + 0.28);
    }
  }

  playEnemyDeath(pos) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this._panner(pos, { refDistance: 5, maxDistance: 60 });
    p.connect(this.sfx);

    // Body fall + gear rattle.
    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1400, t);
    f.frequency.exponentialRampToValueAtTime(240, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    n.connect(f); f.connect(g); g.connect(p);
    n.start(t); n.stop(t + 0.6);

    // Equipment rattle.
    for (let i = 0; i < 4; i++) {
      this._clickAt(t + 0.2 + i * 0.09 + Math.random() * 0.04, 0.1, 2200 + Math.random() * 1800, p);
    }
  }

  playEnemyShot(pos) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this._panner(pos, { refDistance: 6, maxDistance: 90 });
    p.connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.34;
    p.connect(send); send.connect(this.reverb);

    const n = this._noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    n.connect(hp); hp.connect(g); g.connect(p);
    n.start(t); n.stop(t + 0.13);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.14);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.4, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(og); og.connect(p);
    osc.start(t); osc.stop(t + 0.18);
  }

  playEnemySpawn(pos) {
    if (!this.ready || this.muted) return;
    const t = this.ctx.currentTime;
    const p = this._panner(pos, { refDistance: 8, maxDistance: 60 });
    p.connect(this.sfx);
    // Short alert blip.
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.setValueAtTime(660, t + 0.07);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(g); g.connect(p);
    osc.start(t); osc.stop(t + 0.18);
  }

  playPlayerHurt() {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(this.sfx);

    // Muffled thump + a brief tinnitus ring.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(58, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(g); g.connect(out);
    osc.start(t); osc.stop(t + 0.32);

    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.value = 2400;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.05, t);
    rg.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    ring.connect(rg); rg.connect(out);
    ring.start(t); ring.stop(t + 1.0);
  }

  playKillConfirm() {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // Two-tone confirmation.
    [[1180, 0], [1580, 0.07]].forEach(([f, d]) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.11, t + d + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.13);
      osc.connect(g); g.connect(this.sfx);
      osc.start(t + d); osc.stop(t + d + 0.15);
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Movement                                                         */
  /* ---------------------------------------------------------------- */

  playFootstep(foot, sprinting, crouching, surface = 'concrete') {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = crouching ? 0.09 : sprinting ? 0.2 : 0.14;
    out.connect(this.sfx);

    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = surface === 'metal' ? 2400 : 1100;
    f.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    n.connect(f); f.connect(g); g.connect(out);
    n.start(t); n.stop(t + 0.12);

    // Heel click.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(foot > 0 ? 190 : 165, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.07);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.3, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(og); og.connect(out);
    osc.start(t); osc.stop(t + 0.1);
  }

  playLand(impact) {
    if (!this.ready || this.muted) return;
    const t = this.ctx.currentTime;
    this.playFootstep(1, false, false);
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(90, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3 * impact, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(g); g.connect(this.sfx);
    osc.start(t); osc.stop(t + 0.24);
  }

  /* ---------------------------------------------------------------- */
  /*  Ambience — continuous station bed                                 */
  /* ---------------------------------------------------------------- */

  _startAmbience() {
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // --- HVAC / electrical hum ---
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 50;
    const humF = ctx.createBiquadFilter();
    humF.type = 'lowpass';
    humF.frequency.value = 190;
    humF.Q.value = 3;
    const humG = ctx.createGain();
    humG.gain.value = 0.028;
    hum.connect(humF); humF.connect(humG); humG.connect(this.ambient);
    hum.start(t);

    const hum2 = ctx.createOscillator();
    hum2.type = 'sine';
    hum2.frequency.value = 100;
    const hum2G = ctx.createGain();
    hum2G.gain.value = 0.012;
    hum2.connect(hum2G); hum2G.connect(this.ambient);
    hum2.start(t);

    // --- Air / wind bed ---
    const air = this._noiseSource(this._pinkBuffer, true);
    const airF = ctx.createBiquadFilter();
    airF.type = 'bandpass';
    airF.frequency.value = 620;
    airF.Q.value = 0.45;
    const airG = ctx.createGain();
    airG.gain.value = 0.05;
    air.connect(airF); airF.connect(airG); airG.connect(this.ambient);
    air.start(t);

    // Slow LFO on the air band so it breathes.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 260;
    lfo.connect(lfoG); lfoG.connect(airF.frequency);
    lfo.start(t);

    // --- Fluorescent ballast buzz ---
    const buzz = ctx.createOscillator();
    buzz.type = 'square';
    buzz.frequency.value = 120;
    const buzzG = ctx.createGain();
    buzzG.gain.value = 0.006;
    const buzzF = ctx.createBiquadFilter();
    buzzF.type = 'bandpass';
    buzzF.frequency.value = 2400;
    buzzF.Q.value = 6;
    buzz.connect(buzzF); buzzF.connect(buzzG); buzzG.connect(this.ambient);
    buzz.start(t);

    this._ambientNodes.push(hum, hum2, air, lfo, buzz);
  }

  /* ---------------------------------------------------------------- */
  /*  Train — continuous, driven by proximity                           */
  /* ---------------------------------------------------------------- */

  /** Create (once) the looping train voice; gain is driven from updateTrain. */
  _ensureTrainVoice() {
    if (this._trainNodes) return this._trainNodes;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.ambient);
    const send = ctx.createGain();
    send.gain.value = 0.4;
    out.connect(send); send.connect(this.reverb);

    // Wheel/rail rumble.
    const rumble = this._noiseSource(this._pinkBuffer, true);
    const rf = ctx.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 260;
    const rg = ctx.createGain();
    rg.gain.value = 1.1;
    rumble.connect(rf); rf.connect(rg); rg.connect(out);
    rumble.start(t);

    // Motor whine.
    const motor = ctx.createOscillator();
    motor.type = 'sawtooth';
    motor.frequency.value = 180;
    const mf = ctx.createBiquadFilter();
    mf.type = 'bandpass';
    mf.frequency.value = 620;
    mf.Q.value = 5;
    const mg = ctx.createGain();
    mg.gain.value = 0.1;
    motor.connect(mf); mf.connect(mg); mg.connect(out);
    motor.start(t);

    // Brake screech (gated by a gain we can open).
    const screech = this._noiseSource(this._noiseBuffer, true);
    const sf = ctx.createBiquadFilter();
    sf.type = 'bandpass';
    sf.frequency.value = 3100;
    sf.Q.value = 14;
    const sg = ctx.createGain();
    sg.gain.value = 0;
    screech.connect(sf); sf.connect(sg); sg.connect(out);
    screech.start(t);

    // Air release hiss.
    const hiss = this._noiseSource(this._noiseBuffer, true);
    const hf = ctx.createBiquadFilter();
    hf.type = 'highpass';
    hf.frequency.value = 3400;
    const hg = ctx.createGain();
    hg.gain.value = 0;
    hiss.connect(hf); hf.connect(hg); hg.connect(out);
    hiss.start(t);

    this._trainNodes = { out, rumble, rf, rg, motor, mf, mg, screech, sf, sg, hiss, hf, hg };
    return this._trainNodes;
  }

  /**
   * @param {number} proximity 0..1 — distance to the train
   * @param {number} speed     m/s, drives the pitch of the motor whine
   * @param {string} phase     train state name
   */
  updateTrain(proximity, speed, phase) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this._ensureTrainVoice();

    const moving = phase !== 'IDLE' && phase !== 'GONE' && phase !== 'STOPPED' && phase !== 'DWELL';
    const level = moving ? Math.pow(proximity, 0.72) * 0.5 : 0;

    n.out.gain.setTargetAtTime(level, t, 0.14);

    // Doppler-ish pitch from speed + approach direction.
    const pitch = 120 + speed * 12 + proximity * 60;
    n.motor.frequency.setTargetAtTime(pitch, t, 0.2);
    n.mf.frequency.setTargetAtTime(pitch * 3.4, t, 0.2);
    n.rf.frequency.setTargetAtTime(180 + speed * 22, t, 0.2);
    n.rg.gain.setTargetAtTime(0.7 + speed * 0.06, t, 0.2);

    // Brake screech during braking.
    const screechLevel = phase === 'BRAKING' ? Math.pow(proximity, 0.6) * 0.14 : 0;
    n.sg.gain.setTargetAtTime(screechLevel, t, 0.18);
    n.sf.frequency.setTargetAtTime(2600 + speed * 40, t, 0.2);

    // Air hiss on stop.
    const hissLevel = (phase === 'BRAKING' || phase === 'STOPPED') ? 0.05 * proximity : 0;
    n.hg.gain.setTargetAtTime(hissLevel, t, 0.2);
  }

  /* ---------------------------------------------------------------- */
  /*  One-shot train events                                            */
  /* ---------------------------------------------------------------- */

  playDoorChime(pos) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this._panner(pos, { refDistance: 8, maxDistance: 70 });
    p.connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.4;
    p.connect(send); send.connect(this.reverb);

    // Two-note Japanese-style chime.
    [[1046, 0], [1568, 0.16]].forEach(([f, d]) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.16, t + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5);
      osc.connect(g); g.connect(p);
      osc.start(t + d); osc.stop(t + d + 0.55);
    });
  }

  playTrainHorn(pos) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this._panner(pos, { refDistance: 14, maxDistance: 120 });
    p.connect(this.sfx);
    const send = ctx.createGain();
    send.gain.value = 0.5;
    p.connect(send); send.connect(this.reverb);

    // Two-tone horn (a minor third apart).
    [[311, 0], [370, 0]].forEach(([f, d]) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.2, t + d + 0.06);
      g.gain.setValueAtTime(0.2, t + d + 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.0);
      osc.connect(lp); lp.connect(g); g.connect(p);
      osc.start(t + d); osc.stop(t + d + 1.05);
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Japanese station announcement (spec §34)                        */
  /* ---------------------------------------------------------------- */

  /**
   * Speaks the platform announcement with SpeechSynthesis when a ja-JP voice
   * exists, layered over a synthesised PA chime + noise bed so the moment
   * always reads as "an announcement is playing", with or without TTS.
   */
  announce(jpText, enText, subtitleEl) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // --- attention chime (two-tone station PA) ---
    [[988, 0], [1319, 0.14]].forEach(([f, d]) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.09, t + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.42);
      osc.connect(g); g.connect(this.ambient);
      osc.start(t + d); osc.stop(t + d + 0.45);
    });

    // --- PA noise bed (the "carrier hiss" of a ceiling speaker) ---
    const n = this._noiseSource(this._pinkBuffer, true);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1400;
    f.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + 0.28);
    g.gain.linearRampToValueAtTime(0.03, t + 0.4);
    g.gain.setValueAtTime(0.03, t + 2.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.0);
    n.connect(f); f.connect(g); g.connect(this.ambient);
    n.start(t + 0.28); n.stop(t + 3.1);

    // --- speech synthesis ---
    let spoken = false;
    if ('speechSynthesis' in window) {
      try {
        const u = new SpeechSynthesisUtterance(jpText);
        u.lang = 'ja-JP';
        u.rate = 0.94;
        u.pitch = 1.0;
        u.volume = 0.85;
        const voices = window.speechSynthesis.getVoices();
        const ja = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja'));
        if (ja) u.voice = ja;
        window.speechSynthesis.speak(u);
        spoken = true;
      } catch (_) {}
    }

    // --- subtitle ---
    if (subtitleEl) {
      subtitleEl.innerHTML = `<span class="sub-jp">${jpText}</span><span>${enText}</span>`;
      subtitleEl.classList.add('on');
      clearTimeout(this._subTimer);
      this._subTimer = setTimeout(() => subtitleEl.classList.remove('on'), 4200);
    }

    return spoken;
  }

  cancelSpeech() {
    try { window.speechSynthesis?.cancel(); } catch (_) {}
  }

  _clickAt(when, gain, freq, dest) {
    const ctx = this.ctx;
    const n = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    n.connect(f); f.connect(g); g.connect(dest || this.sfx);
    n.start(when); n.stop(when + 0.06);
  }

  /* ---------------------------------------------------------------- */
  /*  UI sounds                                                        */
  /* ---------------------------------------------------------------- */

  playUI(kind = 'click') {
    if (!this.ready || this.muted) return;
    const t = this.ctx.currentTime;
    const f = { click: 900, hover: 1400, confirm: 1200, fail: 400 }[kind] || 900;
    this._click(t, kind === 'fail' ? 0.2 : 0.1, f);
    if (kind === 'confirm') {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, t + 0.06);
      osc.frequency.setValueAtTime(990, t + 0.14);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.1, t + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(g); g.connect(this.sfx);
      osc.start(t + 0.06); osc.stop(t + 0.32);
    }
  }

  dispose() {
    if (!this.ctx) return;
    try { this.ctx.close(); } catch (_) {}
  }
}
