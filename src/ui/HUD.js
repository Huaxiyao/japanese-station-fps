/**
 * HUD — all DOM readouts driven from game state.
 */
import { $, el, clamp, formatTime } from '../core/Utils.js';
import { WEAPONS, PLAYER, ENEMY } from '../core/Config.js';
import { i18n, t } from './i18n.js';

export class HUD {
  constructor() {
    this.root = $('#hud');
    this.crosshair = $('#crosshair');
    this.hitmarker = $('#hitmarker');
    this.killmarker = $('#killmarker');
    this.banner = $('#missionBanner');
    this.killfeed = $('#killfeed');
    this.subtitle = $('#subtitle');

    this.waveNum = $('#waveNum');
    this.waveFill = $('#waveFill');
    this.targetsNum = $('#targetsNum');
    this.hpNum = $('#hpNum');
    this.hpFill = $('#hpFill');
    this.ammoMag = $('#ammoMag');
    this.ammoRes = $('#ammoRes');
    this.ammoBlock = $('.ammo');
    this.weaponName = $('#weaponName');
    this.wslots = Array.from(document.querySelectorAll('.wslot'));

    this.reloadRing = $('#reloadRing');
    this.reloadArc = $('#reloadArc');
    this.damageVig = $('#damageVig');
    this.lowHpVig = $('#lowHpVig');
    this.toast = $('#toast');

    this._hitTimer = 0;
    this._killTimer = 0;
    this._damageLevel = 0;
    this._toastTimer = 0;
    this._lastAmmo = -1;
    this._lastMag = -1;
    this._lastHp = -1;
    this._lastTargets = -1;
    this._lastWeaponName = null;
    this._lastState = null;

    // Static HUD labels and the weapon name are localized. `update()` is
    // normally driven by the game loop, but a language switch can happen
    // outside PLAYING, so force one refresh with the last known state.
    i18n.onChange(() => {
      i18n.apply();
      this._lastWeaponName = null;
      this.weaponName.textContent = '';
      if (this._lastState) this.update(0, this._lastState);
    });
  }

  show(on) { this.root.classList.toggle('on', on); }

  /* --------------------------- per-frame --------------------------- */

  update(dt, state) {
    this._lastState = state;
    const {
      hp, maxHp, mag, reserve, weaponSlot, reloadProgress,
      targets, waveIndex, waveTotal, waveProgress,
    } = state;

    /* --- crosshair spread --- */
    const spread = state.spread;
    this.crosshair.classList.toggle('spread', spread > 0.6);

    /* --- ammo --- */
    if (mag !== this._lastMag) {
      this.ammoMag.textContent = mag;
      this.ammoBlock.classList.toggle('low', mag <= Math.max(1, Math.floor(WEAPONS[weaponSlot].magSize * 0.25)));
      this._lastMag = mag;
    }
    if (reserve !== this._lastAmmo) {
      this.ammoRes.textContent = reserve;
      this._lastAmmo = reserve;
    }

    /* --- health --- */
    const hpPct = clamp(hp / maxHp, 0, 1);
    if (Math.abs(hp - this._lastHp) > 0.4) {
      this.hpNum.textContent = Math.ceil(hp);
      this.hpFill.style.width = (hpPct * 100) + '%';
      this.hpFill.classList.toggle('warn', hpPct < 0.5 && hpPct >= 0.25);
      this.hpFill.classList.toggle('crit', hpPct < 0.25);
      this.lowHpVig.classList.toggle('on', hpPct < 0.3);
      this._lastHp = hp;
    }

    /* --- weapon --- */
    const def = WEAPONS[weaponSlot];
    const wname = t(`weapon.${def.id}.name`);
    if (wname !== this._lastWeaponName) {
      this.weaponName.textContent = wname;
      this._lastWeaponName = wname;
    }
    this.wslots.forEach((s, i) => {
      s.classList.toggle('active', i === weaponSlot);
      const has = state.weaponStates[i];
      s.classList.toggle('empty', !has || has.mag <= 0);
    });

    /* --- reload ring --- */
    if (reloadProgress != null && reloadProgress > 0) {
      this.reloadRing.classList.add('on');
      const C = 276.5;
      this.reloadArc.style.strokeDashoffset = String(C * (1 - reloadProgress));
    } else {
      this.reloadRing.classList.remove('on');
    }

    /* --- targets / wave --- */
    if (targets !== this._lastTargets) {
      this.targetsNum.textContent = targets;
      this._lastTargets = targets;
    }
    if (waveIndex >= 0) {
      this.waveNum.textContent = String(waveIndex + 1);
      this.waveFill.style.width = (clamp(waveProgress, 0, 1) * 100) + '%';
    }

    /* --- damage vignette --- */
    if (this._damageLevel > 0) {
      this._damageLevel = Math.max(0, this._damageLevel - dt * 1.6);
      this.damageVig.style.opacity = String(this._damageLevel);
    }
  }

  /* --------------------------- events --------------------------- */

  hitMarker(isKill = false) {
    this.hitmarker.classList.remove('show', 'kill');
    // Force reflow so the animation restarts.
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('show');
    if (isKill) this.hitmarker.classList.add('kill');
  }

  killMarker() {
    this.killmarker.classList.remove('show');
    void this.killmarker.offsetWidth;
    this.killmarker.classList.add('show');
  }

  damageFlash(intensity = 1) {
    this._damageLevel = Math.min(1, this._damageLevel + intensity);
    this.damageVig.style.opacity = String(this._damageLevel);
  }

  bannerHtml(line1, line2) {
    this.banner.innerHTML = `<div class="mb-1">${line1}</div><div class="mb-2">${line2}</div>`;
    this.banner.classList.remove('show');
    void this.banner.offsetWidth;
    this.banner.classList.add('show');
  }

  addKillFeed(enemyType) {
    const what = t(enemyType === 'elite' ? 'enemy.elite' : 'enemy.grunt');
    const node = el('div', 'kf', this.killfeed);
    node.innerHTML = `<span class="kf-t">${t('hud.killTag')}</span> · ${what}`;
    setTimeout(() => node.remove(), 3500);
    // Keep the feed short.
    while (this.killfeed.children.length > 5) this.killfeed.firstChild.remove();
  }

  showToast(text, ms = 2200) {
    this.toast.textContent = text;
    this.toast.classList.add('on');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toast.classList.remove('on'), ms);
  }

  setSubtitle(jp, en) {
    this.subtitle.innerHTML = `<span class="sub-jp">${jp}</span><span>${en}</span>`;
    this.subtitle.classList.add('on');
  }

  hideSubtitle() { this.subtitle.classList.remove('on'); }

  reset() {
    this._lastHp = -1;
    this._lastMag = -1;
    this._lastAmmo = -1;
    this._lastTargets = -1;
    this._damageLevel = 0;
    this.damageVig.style.opacity = '0';
    this.lowHpVig.classList.remove('on');
    this.killfeed.innerHTML = '';
    this.hideSubtitle();
    this.reloadRing.classList.remove('on');
    this.killmarker.classList.remove('show');
    this.hitmarker.classList.remove('show');
  }
}
