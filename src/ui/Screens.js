/**
 * Screens — loading / start / pause / result screen orchestration (spec §38, §47).
 */
import { $, $$ } from '../core/Utils.js';
import { GAME, QUALITY } from '../core/Config.js';
import { i18n, t } from './i18n.js';

const LOAD_ITEMS = [
  'load.item.station', 'load.item.train', 'load.item.weapons',
  'load.item.enemies', 'load.item.textures', 'load.item.hdr', 'load.item.audio',
];

export class Screens {
  constructor({ onStart, onResume, onRestart, onQualityChange, audio }) {
    this.loading = $('#loading');
    this.start = $('#start');
    this.pause = $('#pause');
    this.result = $('#result');
    this.toastEl = $('#toast');

    this.loadStatus = $('#loadStatus');
    this.loadBar = $('#loadBar');
    this.loadList = $('#loadList');

    this.onStart = onStart;
    this.onResume = onResume;
    this.onRestart = onRestart;
    this.onQualityChange = onQualityChange;
    this.audio = audio;

    this.quality = GAME.defaultQuality;
    this._toastTimer = 0;

    this._buildLoadList();
    this._wire();

    // Re-render static UI text, and keep it in sync if the language changes
    // mid-session from the pause menu.
    i18n.apply();
    i18n.onChange(() => {
      this._buildLoadList();
      i18n.apply();
      this._syncLangButtons();
    });
    this._syncLangButtons();
  }

  _buildLoadList() {
    this.loadList.innerHTML = '';
    this.loadItems = LOAD_ITEMS.map((key) => {
      const n = document.createElement('div');
      n.className = 'li';
      n.textContent = t(key);
      this.loadList.appendChild(n);
      return n;
    });
  }

  _syncLangButtons() {
    $$('#langGroup .q-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.lang === i18n.lang);
    });
  }

  _wire() {
    $('#startBtn').addEventListener('click', () => {
      this.audio?.playUI('confirm');
      this.onStart?.();
    });
    $('#resumeBtn').addEventListener('click', () => {
      this.audio?.playUI('click');
      this.onResume?.();
    });
    $('#restartBtn').addEventListener('click', () => {
      this.audio?.playUI('confirm');
      this.onRestart?.();
    });

    $$('#qualityGroup .q-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setQuality(btn.dataset.q);
        this.audio?.playUI('click');
        this.onQualityChange?.(btn.dataset.q);
      });
      btn.addEventListener('mouseenter', () => this.audio?.playUI('hover'));
    });

    $$('#langGroup .q-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (i18n.setLang(btn.dataset.lang)) this.audio?.playUI('click');
      });
      btn.addEventListener('mouseenter', () => this.audio?.playUI('hover'));
    });

    this.setQuality(this.quality);
  }

  setQuality(q) {
    this.quality = q;
    $$('#qualityGroup .q-btn').forEach((b) => b.classList.toggle('active', b.dataset.q === q));
  }

  /** Switch language at runtime (bound to a key by Game). */
  setLanguage(code) {
    return i18n.setLang(code);
  }

  /* --------------------------- loading --------------------------- */

  showLoading() {
    this.loading.classList.add('active');
    this.start.classList.remove('active');
    this.pause.classList.remove('active');
    this.result.classList.remove('active');
  }

  setProgress(p, current = '') {
    const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
    this.loadBar.style.width = pct + '%';
    this.loadStatus.textContent = current
      ? `${t('load.status')} ${t(current)} ${pct}%`
      : `${t('load.status')} ${pct}%`;

    // Light up list items in order.
    const n = Math.floor(p * this.loadItems.length);
    this.loadItems.forEach((li, i) => {
      li.classList.toggle('done', i < n);
      li.classList.toggle('active', i === n);
    });
  }

  showReady() {
    this.loadBar.style.width = '100%';
    this.loadStatus.textContent = t('load.ready');
    this.loadItems.forEach((li) => { li.classList.remove('active'); li.classList.add('done'); });

    clearTimeout(this._readyTimer);
    this._readyTimer = setTimeout(() => {
      this.loading.classList.remove('active');
      this.start.classList.add('active');
    }, 420);
  }

  /* --------------------------- start / pause / result --------------------------- */

  showStart() { this.start.classList.add('active'); this.loading.classList.remove('active'); }

  /**
   * Enter gameplay: cancel the pending menu reveal, drop the menu, and make
   * sure the loading overlay is gone too (its removal was scheduled by the
   * same timer we just cancelled).
   */
  hideStart() {
    clearTimeout(this._readyTimer);
    this.start.classList.remove('active');
    this.loading.classList.remove('active');
  }

  showPause(on) {
    this.pause.classList.toggle('active', on);
    if (on) {
      // The pause heading has no data-i18n key of its own because the button
      // below it already reads "continue" — keep them distinct.
      this.pause.querySelector('.pause-title').textContent =
        i18n.lang === 'zh' ? '已暂停' : 'PAUSED';
    }
  }

  showResult({ win, kills, accuracy, headshots, time }) {
    const tag = $('#resTag');
    const title = $('#resTitle');
    const jp = $('#resJp');

    tag.textContent = win ? t('result.win') : t('result.lose');
    tag.classList.toggle('fail', !win);
    title.textContent = win ? t('result.winTitle') : t('result.loseTitle');
    jp.textContent = win ? t('result.winJp') : t('result.loseJp');

    $('#stKills').textContent = kills;
    $('#stAcc').textContent = Math.round(accuracy * 100) + '%';
    $('#stHead').textContent = headshots;
    $('#stTime').textContent = time;

    this.result.classList.add('active');
  }

  hideResult() { this.result.classList.remove('active'); }

  toast(text, ms = 2400) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }
}
