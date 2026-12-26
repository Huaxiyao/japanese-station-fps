/**
 * Signage — canvas-rendered Japanese station signage.
 *
 * Every sign is a real CanvasTexture: departure boards, platform numbers,
 * ticket machine faces, shop signage, LED destination displays, notices.
 * Dynamic ones (LED boards) redraw on a timer for the animated departure info.
 */
import * as THREE from 'three';
import { el, makeRNG, clamp } from '../core/Utils.js';

const JP = "'Hiragino Kaku Gothic ProN','Yu Gothic','Meiryo','Noto Sans JP',sans-serif";
const MONO = "'SF Mono','Segoe UI Mono','Roboto Mono',Consolas,monospace";

const FONT_READY = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();

/* ------------------------------------------------------------------ */
/*  Low level                                                          */
/* ------------------------------------------------------------------ */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function finish(canvas, { srgb = true, repeat = null, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function emissiveMat(map, intensity = 1.1, base = 0x0a0a0a) {
  const m = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: intensity,
    color: base,
    roughness: 0.5,
    metalness: 0,
    toneMapped: true,
  });
  /*
   * `animated` opts the material out of StaticBatcher. Signs are visually
   * static, but each one carries its own CanvasTexture, and merging them by
   * material would collapse many signs onto whichever map happened to be
   * first in the bucket — showing the wrong station on the wrong board.
   */
  m.userData.animated = true;
  return m;
}

/* ------------------------------------------------------------------ */
/*  Static signage                                                     */
/* ------------------------------------------------------------------ */

/** Overhead gate sign: white background, black kanji + latin + arrow. */
export function gateSign(textJp, textEn, arrow = '↑', w = 1024, h = 256) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(0, 0, w, h);

  // Subtle brushed texture.
  ctx.globalAlpha = 0.035;
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = i % 2 ? '#000' : '#fff';
    ctx.fillRect(Math.random() * w, Math.random() * h, Math.random() * 40, 1);
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#12161c';
  ctx.font = `700 92px ${JP}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(textJp, 46, h * 0.4);

  ctx.font = `600 40px ${MONO}`;
  ctx.fillStyle = '#3b424b';
  ctx.fillText(textEn.toUpperCase(), 48, h * 0.78);

  if (arrow) {
    ctx.font = `700 128px ${JP}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#12161c';
    ctx.fillText(arrow, w - 56, h * 0.52);
  }

  ctx.strokeStyle = '#c8ccd2';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  return finish(c, { repeat: null });
}

/** Platform number disc — the blue/white JR-style roundel. */
export function platformSign(num, jp = 'のりば', w = 512, h = 512) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2, cy = h * 0.42, r = h * 0.33;

  ctx.fillStyle = '#1b4f9c';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.floor(h * 0.34)}px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), cx, cy + h * 0.015);

  ctx.fillStyle = '#1b4f9c';
  ctx.font = `700 ${Math.floor(h * 0.12)}px ${JP}`;
  ctx.fillText(jp, cx, h * 0.86);

  return finish(c);
}

/** Warning strip for the platform edge. */
export function safetyStripe(w = 512, h = 64) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f0c419';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1a1a1a';
  const sw = h * 0.9, gap = sw * 0.7;
  for (let x = -h; x < w + h; x += sw + gap) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + sw / 2, 0);
    ctx.lineTo(x + sw, 0);
    ctx.lineTo(x + sw / 2, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#f0c419';
  ctx.fillRect(0, h - 9, w, 9);
  ctx.fillRect(0, 0, w, 9);
  return finish(c, { repeat: [1, 1] });
}

/** Tactile paving dots for the platform edge. */
export function tactilePaving(w = 128, h = 128) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(0, 0, w, h);
  const step = w / 4;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const cx = x * step + step / 2, cy = y * step + step / 2;
      const g = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, step * 0.34);
      g.addColorStop(0, '#f2d675');
      g.addColorStop(1, '#8a6f14');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, step * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return finish(c, { repeat: [1, 1] });
}

/** Station name plate for the platform wall. */
export function stationPlate(nameJp, nameEn, code = 'JS-07', w = 1024, h = 200) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f6f7f4';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#1b4f9c';
  ctx.fillRect(0, 0, 14, h);

  ctx.fillStyle = '#14181e';
  ctx.font = `700 86px ${JP}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(nameJp, 46, h * 0.42);

  ctx.font = `600 38px ${MONO}`;
  ctx.fillStyle = '#59616b';
  ctx.fillText(nameEn.toUpperCase(), 48, h * 0.78);

  ctx.textAlign = 'right';
  ctx.font = `700 54px ${MONO}`;
  ctx.fillStyle = '#1b4f9c';
  ctx.fillText(code, w - 44, h * 0.5);

  ctx.strokeStyle = '#ccd0d6';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
  return finish(c);
}

/** Convenience store fascia — original brand, per spec §18. */
export function storeFascia(w = 1024, h = 256) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Warm gradient background.
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#ffcf5c');
  g.addColorStop(0.5, '#ffb42e');
  g.addColorStop(1, '#f59300');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Red band, bottom third.
  ctx.fillStyle = '#d92b1f';
  ctx.fillRect(0, h * 0.7, w, h * 0.3);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#1a1207';
  ctx.font = `700 84px ${JP}`;
  ctx.fillText('駅市場', 44, h * 0.36);

  ctx.fillStyle = '#fff4d8';
  ctx.font = `700 46px ${MONO}`;
  ctx.fillText('STATION MARKET', 48, h * 0.56);

  ctx.fillStyle = '#fff0f2';
  ctx.font = `600 34px ${MONO}`;
  ctx.fillText('24H  ·  ATM  ·  HOT FOOD', 48, h * 0.85);

  // Simple mark.
  ctx.fillStyle = '#d92b1f';
  ctx.beginPath();
  ctx.arc(w - 120, h * 0.45, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd76a';
  ctx.font = `700 76px ${JP}`;
  ctx.textAlign = 'center';
  ctx.fillText('市', w - 120, h * 0.47);

  return finish(c);
}

/** Ticket machine face: buttons, screen, coin slot. */
export function ticketMachineFace(w = 256, h = 512) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#dfe3e7';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#c4cad0';
  ctx.fillRect(0, 0, w, 22);

  // Screen.
  ctx.fillStyle = '#0a1420';
  ctx.fillRect(22, 40, w - 44, 132);
  ctx.fillStyle = '#5fd8ff';
  ctx.font = `700 26px ${JP}`;
  ctx.textAlign = 'left';
  ctx.fillText('きっぷ买入', 34, 76);
  ctx.font = `600 16px ${MONO}`;
  ctx.fillStyle = '#9fd8ee';
  ctx.fillText('TICKET', 34, 104);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = 'rgba(95,216,255,.22)';
    ctx.fillRect(34, 122 + i * 16, w - 90, 10);
  }

  // Button grid.
  const cols = 3, rows = 3;
  const bw = (w - 68) / cols, bh = 42;
  const palette = ['#e02b3a', '#2b7fe0', '#e0a52b', '#31a86a', '#8a5ad0', '#e06a2b', '#3ac0c8', '#d05ad0', '#5ad07a'];
  let ci = 0;
  for (let r = 0; r < rows; r++) {
    for (let cI = 0; cI < cols; cI++) {
      const x = 34 + cI * bw + 4, y = 200 + r * (bh + 10);
      ctx.fillStyle = palette[ci % palette.length];
      ctx.fillRect(x, y, bw - 8, bh);
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.fillRect(x, y, bw - 8, 8);
      ci++;
    }
  }

  // Coin / ticket slots.
  ctx.fillStyle = '#2a2f35';
  ctx.fillRect(34, 372, w - 68, 16);
  ctx.fillStyle = '#7d8792';
  ctx.fillRect(34, 400, w - 68, 6);
  ctx.fillRect(34, 416, w - 68, 6);

  ctx.fillStyle = '#8a9199';
  ctx.font = `600 14px ${JP}`;
  ctx.textAlign = 'center';
  ctx.fillText('つり銭', w / 2, 372 - 6);

  ctx.strokeStyle = '#aab2ba';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);

  return finish(c);
}

/** Turnstile / gate side panel. */
export function gatePanel(w = 256, h = 512) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#39404a');
  g.addColorStop(0.5, '#4a535e');
  g.addColorStop(1, '#2c323a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Reader pad.
  ctx.fillStyle = '#12161c';
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.24, w * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5fd8ff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.24, w * 0.17, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#cfe6f2';
  ctx.font = `600 26px ${JP}`;
  ctx.textAlign = 'center';
  ctx.fillText('きっぷ', w / 2, h * 0.56);
  ctx.font = `600 16px ${MONO}`;
  ctx.fillStyle = '#93a1ae';
  ctx.fillText('TICKET', w / 2, h * 0.62);

  // Green arrow.
  ctx.fillStyle = '#31d17a';
  ctx.beginPath();
  ctx.moveTo(w / 2, h * 0.72);
  ctx.lineTo(w / 2 + 26, h * 0.79);
  ctx.lineTo(w / 2 + 10, h * 0.79);
  ctx.lineTo(w / 2 + 10, h * 0.86);
  ctx.lineTo(w / 2 - 10, h * 0.86);
  ctx.lineTo(w / 2 - 10, h * 0.79);
  ctx.lineTo(w / 2 - 26, h * 0.79);
  ctx.closePath();
  ctx.fill();

  return finish(c);
}

/** Billboard / advertisement poster. */
export function billboard(seed = 1, w = 512, h = 512) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = makeRNG(seed * 7919);

  const palettes = [
    ['#12203a', '#3d6fd0', '#ff5f7e'],
    ['#2a1030', '#a03ec4', '#ffd166'],
    ['#0d2a26', '#1f9c8a', '#f2f5f4'],
    ['#301410', '#e0562b', '#ffe9c9'],
    ['#101a2e', '#5fd8ff', '#ff2b3a'],
  ];
  const p = palettes[Math.floor(rng() * palettes.length)];

  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, p[0]);
  g.addColorStop(0.6, p[1]);
  g.addColorStop(1, p[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Graphic shapes.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.03 + rng() * 0.07})`;
    ctx.beginPath();
    ctx.arc(rng() * w, rng() * h, 40 + rng() * 150, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  const words = [
    ['新感覚', 'A NEW FEELING'],
    ['夜景に', 'AFTER DARK'],
    [' Unions ', 'TOKYO LINE'],
    ['桜の季節', 'SAKURA SEASON'],
    ['新技术', 'NEXT GEN'],
    ['毎日が', 'EVERY DAY'],
  ];
  const word = words[Math.floor(rng() * words.length)];

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.3)';
  ctx.font = `700 74px ${JP}`;
  ctx.fillText(word[0], w / 2 + 3, h * 0.46 + 3);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(word[0], w / 2, h * 0.46);
  ctx.font = `600 26px ${MONO}`;
  ctx.fillStyle = 'rgba(255,255,255,.88)';
  ctx.fillText(word[1], w / 2, h * 0.56);

  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.font = `600 18px ${MONO}`;
  ctx.fillText('0 3 1 0', w / 2, h * 0.14);

  ctx.strokeStyle = 'rgba(255,255,255,.25)';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  return finish(c);
}

/** Small notice board with a printed timetable. */
export function noticeBoard(w = 512, h = 384) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f0eee8';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#1b4f9c';
  ctx.fillRect(0, 0, w, 44);
  ctx.fillStyle = '#fff';
  ctx.font = `700 26px ${JP}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('おしらせ', 14, 23);

  ctx.fillStyle = '#2a2f35';
  ctx.font = `600 13px ${MONO}`;
  const rows = [
    ['05:12', '各駅停車 快速', '3番線'],
    ['05:24', '各駅停車', '1番線'],
    ['05:31', '急行 空港行', '2番線'],
    ['05:40', '各駅停車', '3番線'],
    ['05:47', '普通', '1番線'],
    ['05:55', '急行 中央行', '2番線'],
    ['06:02', '各駅停車', '3番線'],
    ['06:10', '快速', '1番線'],
  ];
  rows.forEach((r, i) => {
    const y = 62 + i * 30;
    ctx.fillStyle = i % 2 ? '#f7f6f2' : '#e9e7e0';
    ctx.fillRect(8, y - 13, w - 16, 27);
    ctx.fillStyle = '#1b4f9c';
    ctx.fillText(r[0], 20, y);
    ctx.fillStyle = '#2a2f35';
    ctx.fillText(r[1], 92, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6a7178';
    ctx.fillText(r[2], w - 18, y);
    ctx.textAlign = 'left';
  });

  ctx.strokeStyle = '#a8a49a';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
  return finish(c);
}

/* ------------------------------------------------------------------ */
/*  Animated LED boards                                                */
/* ------------------------------------------------------------------ */

const DEPARTURES = [
  { time: '23:14', dest: '普通　各駅停車', destEn: 'LOCAL', platform: '1', note: '定刻' },
  { time: '23:21', dest: '急行　空港', destEn: 'RAPID AIRPORT', platform: '2', note: '2両編成' },
  { time: '23:28', dest: '快速　中央', destEn: 'RAPID CENTRAL', platform: '3', note: '定刻' },
  { time: '23:36', dest: '普通　各駅停車', destEn: 'LOCAL', platform: '1', note: '遅延' },
  { time: '23:44', dest: '特急　inox', destEn: 'LIMITED INOX', platform: '2', note: '指定席' },
];

/**
 * Animated departure board. Redraws on a timer so the text crawls
 * and the minute counter ticks — this is the main source of "living" motion
 * on the concourse walls.
 */
export class LEDBoard {
  constructor({ width = 1024, height = 384, rows = 5, mode = 'departure' } = {}) {
    this.canvas = makeCanvas(width, height);
    this.ctx = this.canvas.getContext('2d');
    this.width = width; this.height = height; this.rows = rows;
    this.mode = mode;
    this.texture = finish(this.canvas);
    this.material = emissiveMat(this.texture, 1.5, 0x050505);
    this.t = 0;
    this.rowOffset = 0;
    this.blink = 0;
    this.trainCode = 5731;
    this.destJp = '京成空港';
    this._dirty = true;
    this.fpsInterval = 1 / 6;
  }

  setTrainInfo(destJp, trainCode) {
    this.destJp = destJp;
    this.trainCode = trainCode;
    this._dirty = true;
  }

  update(dt) {
    this.t += dt;
    this.blink += dt;
    this.rowOffset += dt * 0.32;
    if (this.rowOffset >= 1) this.rowOffset -= 1;

    // Redraw ~6 times/sec; text is only legible at that rate anyway.
    if (Math.floor(this.t / this.fpsInterval) !== Math.floor((this.t - dt) / this.fpsInterval)) {
      this.draw();
      this.texture.needsUpdate = true;
    }
  }

  draw() {
    const { ctx, width: w, height: h } = this;

    ctx.fillStyle = '#05070a';
    ctx.fillRect(0, 0, w, h);

    if (this.mode === 'destination') {
      this.drawDestination();
    } else {
      this.drawDepartures();
    }

    // LED pixel grid overlay.
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    for (let x = 0; x < w; x += 3) ctx.fillRect(x, 0, 1, h);
  }

  drawDepartures() {
    const { ctx, width: w, height: h } = this;
    const headH = 52;
    const rowH = (h - headH) / this.rows;

    ctx.fillStyle = '#0a1018';
    ctx.fillRect(0, 0, w, headH);
    ctx.fillStyle = '#2b3a4a';
    ctx.fillRect(0, headH - 2, w, 2);

    ctx.fillStyle = '#ffb43a';
    ctx.font = `700 28px ${JP}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('発車時刻', 18, headH / 2);
    ctx.font = `600 20px ${MONO}`;
    ctx.fillStyle = '#8fb8d8';
    ctx.fillText('DEPARTURES', 150, headH / 2 + 1);

    ctx.textAlign = 'right';
    const now = new Date();
    const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    ctx.fillStyle = '#7ef0b0';
    ctx.font = `700 30px ${MONO}`;
    ctx.fillText(clock, w - 18, headH / 2);

    const off = Math.floor(this.rowOffset * this.rows);
    for (let i = 0; i < this.rows; i++) {
      const d = DEPARTURES[(i + off) % DEPARTURES.length];
      const y = headH + i * rowH + rowH / 2;

      if (i % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.022)';
        ctx.fillRect(0, headH + i * rowH, w, rowH);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#e8edf2';
      ctx.font = `700 30px ${MONO}`;
      ctx.fillText(d.time, 18, y);

      ctx.fillStyle = '#e8edf2';
      ctx.font = `600 26px ${JP}`;
      ctx.fillText(d.dest, 130, y - 2);
      ctx.font = `500 16px ${MONO}`;
      ctx.fillStyle = '#7d9bb5';
      ctx.fillText(d.destEn, 132, y + 20);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffb43a';
      ctx.font = `700 32px ${MONO}`;
      ctx.fillText(d.platform, w - 118, y);

      ctx.textAlign = 'right';
      const late = d.note === '遅延';
      ctx.fillStyle = late ? '#ff5f6d' : '#5fd8ff';
      ctx.font = `600 20px ${JP}`;
      ctx.fillText(d.note, w - 18, y);
    }
  }

  drawDestination() {
    const { ctx, width: w, height: h } = this;
    ctx.fillStyle = '#05070a';
    ctx.fillRect(0, 0, w, h);

    const amber = (this.blink % 1.2) < 0.85;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = amber ? '#ffb43a' : '#5a3f18';
    ctx.font = `700 96px ${MONO}`;
    ctx.fillText(String(this.trainCode), 26, h * 0.42);

    ctx.fillStyle = '#7ef0b0';
    ctx.font = `700 58px ${JP}`;
    ctx.fillText(this.destJp, 26, h * 0.76);

    ctx.textAlign = 'right';
    ctx.fillStyle = amber ? '#ff5f6d' : '#5a2028';
    ctx.font = `700 54px ${MONO}`;
    ctx.fillText('各駅停車', w - 26, h * 0.42);

    ctx.fillStyle = '#5fd8ff';
    ctx.font = `600 40px ${MONO}`;
    ctx.fillText('LOCAL', w - 26, h * 0.76);
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  Convenience-store shelf labels (emissive, warm)                   */
/* ------------------------------------------------------------------ */

export function shelfLabel(textJp, seed = 0, w = 128, h = 32) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = makeRNG(seed * 131 + 7);
  const hue = 8 + Math.floor(rng() * 40);

  ctx.fillStyle = `hsl(${hue},72%,${58 + Math.floor(rng() * 12)}%)`;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,.3)';
  ctx.fillRect(0, 0, w, 4);

  ctx.fillStyle = 'rgba(0,0,0,.55)';
  ctx.font = `700 17px ${JP}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(textJp, w / 2, h / 2 + 1);

  return finish(c);
}

export { emissiveMat, makeCanvas, finish, JP, MONO };
