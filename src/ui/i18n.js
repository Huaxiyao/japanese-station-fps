/**
 * i18n — UI language layer.
 *
 * Scope note: this covers the game's own interface (menus, HUD, mission
 * text, weapon names, toasts). In-world signage — departure boards,
 * platform numbers, shop fascias, the station name plate — is deliberately
 * NOT translated. That Japanese is scene dressing, and translating it would
 * destroy the thing the game is about.
 *
 * Default: 简体中文 (zh-CN). English is available as a secondary option and
 * the choice is remembered in localStorage.
 */

export const LANGS = {
  zh: { code: 'zh', label: '简体中文', htmlLang: 'zh-CN' },
  en: { code: 'en', label: 'English',  htmlLang: 'en' },
};

const STORAGE_KEY = 'jps.language';

/* ------------------------------------------------------------------ */
/*  Dictionary                                                         */
/* ------------------------------------------------------------------ */

const STRINGS = {
  zh: {
    /* ---- loading ---- */
    'load.title.jp': '日本駅',
    'load.title.en': 'JAPANESE STATION',
    'load.title.sub': '战术射击',
    'load.status': '正在加载车站…',
    'load.ready': '准备就绪',
    'load.item.station': '车站',
    'load.item.train': '电车',
    'load.item.weapons': '武器',
    'load.item.enemies': '敌人',
    'load.item.textures': '贴图',
    'load.item.hdr': '环境光',
    'load.item.audio': '音效',

    /* ---- start screen ---- */
    'start.operation': '行动代号',
    'start.title.jp': '日本駅',
    'start.title.en': 'JAPANESE STATION',
    'start.subtitle': '战术射击 // 夜间行动',
    'start.mission': '任务 01',
    'start.missionName': '控制车站',
    'start.missionDesc': '消灭所有敌对目标。共三波。',
    'start.quality': '画面质量',
    'start.controls': '操作说明',
    'start.hint': '全程序化生成 · 无需任何外部素材',
    'start.clickJp': '点击开始',
    'start.clickEn': 'CLICK TO START',
    'start.lang': '语言',

    /* ---- controls ---- */
    'ctl.move': '移动',
    'ctl.sprint': '奔跑',
    'ctl.jump': '跳跃',
    'ctl.crouch': '蹲下',
    'ctl.fire': '射击',
    'ctl.reload': '换弹',
    'ctl.weapon': '切换武器',
    'ctl.unlock': '解锁鼠标',
    'ctl.debug': '性能信息',
    'ctl.mute': '静音',

    /* ---- HUD ---- */
    'hud.wave': '波次',
    'hud.targets': '剩余目标',
    'hud.hp': '生命',
    'hud.waveOf': '第 {n} / {t} 波',
    'hud.reloading': '换弹中',
    'hud.killTag': '已消灭',
    'hud.killHostile': '敌兵',
    'hud.killElite': '精英',
    'hud.killFeed': '已消灭 · {what}',
    'hud.eliminated': '已消灭',
    'hud.audioOn': '音效已开启',
    'hud.audioOff': '音效已静音',

    /* ---- mission banners ---- */
    'mission.01': '任务 01',
    'mission.secure': '控制车站',
    'mission.waveIncoming': '敌对目标接近 ×{n}',
    'mission.waveClear': '本波肃清',
    'mission.nextIncoming': '{next} 即将到来',

    /* ---- result ---- */
    'result.win': '任务完成',
    'result.winTitle': '车站已控制',
    'result.winJp': '站 危 险 排 除',
    'result.lose': '任务失败',
    'result.loseTitle': '操作员阵亡',
    'result.loseJp': '作 战 未 完',
    'result.kills': '击杀',
    'result.accuracy': '命中率',
    'result.headshots': '爆头',
    'result.time': '用时',
    'result.restart': '重新开始',
    'pause.title': '已暂停',
    'pause.resume': '继续',
    'pause.hint': '点击任意处继续',

    /* ---- runtime notices ---- */
    'toast.train': '列车进站 · 電車がまいります',
    'toast.audioOn': '音效已开启',
    'toast.audioOff': '音效已静音',
    'toast.quality': '画面质量：{q}',
    'toast.assets': '素材：{a}',
    'toast.switch': '{from}  →  {to}',
    'toast.reloding': '{name} 换弹中',

    /* ---- weapons ---- */
    'weapon.rifle.name': 'AR-4 卡宾',
    'weapon.rifle.jp': '全自动小口径',
    'weapon.pistol.name': 'P-9 手枪',
    'weapon.pistol.jp': '半自动手枪',
    'weapon.shotgun.name': 'SG-12 破门者',
    'weapon.shotgun.jp': '霰弹枪',

    /* ---- enemies ---- */
    'enemy.grunt': '敌兵',
    'enemy.elite': '精英',

    /* ---- train announcements ---- */
    'train.jp1': '次の電車がまいります。',
    'train.jp2': '危険ですので、黄色い線の内側までお下がりください。',
    'train.en1': 'The next train is arriving.',
    'train.en2': 'Please stand behind the yellow line for your safety.',

    /* ---- errors ---- */
    'error.webgl2': '此浏览器不支持 WebGL 2',
    'error.webgl2.hint': '请使用最新版 Chrome / Edge / Firefox，并开启硬件加速。',
    'error.boot': '启动失败',
  },

  en: {
    'load.title.jp': '日本駅',
    'load.title.en': 'JAPANESE STATION',
    'load.title.sub': 'TACTICAL FPS',
    'load.status': 'LOADING STATION...',
    'load.ready': 'READY',
    'load.item.station': 'Station',
    'load.item.train': 'Train',
    'load.item.weapons': 'Weapons',
    'load.item.enemies': 'Enemies',
    'load.item.textures': 'Textures',
    'load.item.hdr': 'HDR',
    'load.item.audio': 'Audio',

    'start.operation': 'OPERATION',
    'start.title.jp': '日本駅',
    'start.title.en': 'JAPANESE STATION',
    'start.subtitle': 'TACTICAL FPS  //  NIGHT OPERATION',
    'start.mission': 'MISSION 01',
    'start.missionName': 'SECURE THE STATION',
    'start.missionDesc': 'Eliminate all hostile targets. Three waves.',
    'start.quality': 'GRAPHICS QUALITY',
    'start.controls': 'CONTROLS',
    'start.hint': 'Procedural build — no external assets required.',
    'start.clickJp': 'クリックして開始',
    'start.clickEn': 'CLICK TO START',
    'start.lang': 'LANGUAGE',

    'ctl.move': 'MOVE',
    'ctl.sprint': 'SPRINT',
    'ctl.jump': 'JUMP',
    'ctl.crouch': 'CROUCH',
    'ctl.fire': 'FIRE',
    'ctl.reload': 'RELOAD',
    'ctl.weapon': 'WEAPON',
    'ctl.unlock': 'UNLOCK',
    'ctl.debug': 'DEBUG INFO',
    'ctl.mute': 'MUTE',

    'hud.wave': 'WAVE',
    'hud.targets': 'TARGETS',
    'hud.hp': 'HP',
    'hud.waveOf': 'WAVE {n} / {t}',
    'hud.reloading': 'RELOAD',
    'hud.killTag': 'ELIMINATED',
    'hud.killHostile': 'HOSTILE',
    'hud.killElite': 'ELITE',
    'hud.killFeed': 'ELIMINATED · {what}',
    'hud.eliminated': 'ELIMINATED',
    'hud.audioOn': 'AUDIO ON',
    'hud.audioOff': 'AUDIO MUTED',

    'mission.01': 'MISSION 01',
    'mission.secure': 'SECURE THE STATION',
    'mission.waveIncoming': 'HOSTILES INBOUND  ×{n}',
    'mission.waveClear': 'WAVE CLEAR',
    'mission.nextIncoming': '{next}  INCOMING',

    'result.win': 'MISSION COMPLETE',
    'result.winTitle': 'STATION SECURED',
    'result.winJp': '駅 危 険 排 除',
    'result.lose': 'MISSION FAILED',
    'result.loseTitle': 'OPERATOR DOWN',
    'result.loseJp': '作 戦 不 完',
    'result.kills': 'KILLS',
    'result.accuracy': 'ACCURACY',
    'result.headshots': 'HEADSHOTS',
    'result.time': 'TIME',
    'result.restart': 'RESTART MISSION',
    'pause.title': 'PAUSED',
    'pause.resume': 'RESUME',
    'pause.hint': 'Click anywhere to resume',

    'toast.train': 'INBOUND TRAIN',
    'toast.audioOn': 'AUDIO ON',
    'toast.audioOff': 'AUDIO MUTED',
    'toast.quality': 'GRAPHICS QUALITY: {q}',
    'toast.assets': 'Assets: {a}',
    'toast.switch': '{from}  →  {to}',
    'toast.reloding': '{name}  RELOADING',

    'weapon.rifle.name': 'AR-4 CARBINE',
    'weapon.rifle.jp': 'FULL-AUTO CARBINE',
    'weapon.pistol.name': 'P-9 SIDEARM',
    'weapon.pistol.jp': 'SEMI-AUTO PISTOL',
    'weapon.shotgun.name': 'SG-12 BREACHER',
    'weapon.shotgun.jp': 'SHOTGUN',

    'enemy.grunt': 'HOSTILE',
    'enemy.elite': 'ELITE',

    'train.jp1': '次の電車がまいります。',
    'train.jp2': '危険ですので、黄色い線の内側までお下がりください。',
    'train.en1': 'The next train is arriving.',
    'train.en2': 'Please stand behind the yellow line for your safety.',

    'error.webgl2': 'WebGL 2 is not available',
    'error.webgl2.hint': 'Use the latest Chrome / Edge / Firefox with hardware acceleration enabled.',
    'error.boot': 'Failed to start',
  },
};

/* ------------------------------------------------------------------ */
/*  API                                                                */
/* ------------------------------------------------------------------ */

class I18n {
  constructor() {
    this.lang = 'zh';
    this.listeners = new Set();
    this._restore();
  }

  _restore() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && STRINGS[saved]) { this.lang = saved; this._syncHtmlLang(); return; }
    } catch (_) { /* private mode / disabled storage */ }
    // Fall back to the browser preference, then to the default.
    const nav = (navigator.language || '').toLowerCase();
    this.lang = nav.startsWith('zh') ? 'zh' : 'en';
    this._syncHtmlLang();
  }

  _syncHtmlLang() {
    const l = LANGS[this.lang];
    if (l) document.documentElement.lang = l.htmlLang;
  }

  get langs() { return LANGS; }

  /** Translate `key`, substituting {placeholders} from `vars`. */
  t(key, vars) {
    const dict = STRINGS[this.lang] || STRINGS.zh;
    let s = dict[key];
    if (s === undefined) s = STRINGS.zh[key];
    if (s === undefined) return key;
    if (vars) {
      for (const k of Object.keys(vars)) {
        s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), vars[k]);
      }
    }
    return s;
  }

  setLang(code) {
    if (!STRINGS[code] || code === this.lang) return false;
    this.lang = code;
    try { localStorage.setItem(STORAGE_KEY, code); } catch (_) {}
    document.documentElement.lang = LANGS[code].htmlLang;
    this.apply();
    for (const fn of this.listeners) fn(code);
    return true;
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /**
   * Replace the text of every [data-i18n] element in `root`.
   * Elements that also carry data-i18n-attr (e.g. placeholder, title)
   * get those attributes translated too.
   */
  apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const s = this.t(el.dataset.i18n, el.dataset.i18nVars ? parseVars(el.dataset.i18nVars) : null);
      if (el.dataset.i18nHtml) el.innerHTML = s;
      else el.textContent = s;
    });
    root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
      // format: "attr:key,attr:key"
      el.dataset.i18nAttr.split(',').forEach((pair) => {
        const [attr, key] = pair.split(':');
        if (attr && key) el.setAttribute(attr, this.t(key.trim()));
      });
    });
  }
}

function parseVars(json) {
  try { return JSON.parse(json); } catch (_) { return null; }
}

export const i18n = new I18n();
export const t = (k, v) => i18n.t(k, v);
