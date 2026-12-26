/**
 * Game — top-level orchestrator.
 *
 * Owns the scene, all subsystems, the fixed-ish update loop and the mission
 * state machine (spec §45 / §45 architecture list / §36 mission).
 */
import * as THREE from 'three';
import { GAME, QUALITY, WEAPONS, PLAYER, ENEMY, WORLD } from './core/Config.js';
import { clamp, lerp, damp, $ } from './core/Utils.js';
import { Input } from './core/Input.js';
import { Debug } from './core/Debug.js';
import { RendererSystem, createCamera } from './render/Renderer.js';
import { createEnvironment } from './render/Environment.js';
import { Lighting } from './render/Lighting.js';
import { PostFX } from './render/PostFX.js';
import { batchStatic, trimShadowCasters } from './render/StaticBatcher.js';
import { Station } from './world/Station.js';
import { Train, PHASES } from './world/Train.js';
import { Sakura } from './world/Sakura.js';
import { Player } from './player/Player.js';
import { Weapon } from './player/Weapon.js';
import { Combat } from './player/Combat.js';
import { CameraRig } from './fx/CameraRig.js';
import { ParticleManager } from './fx/ParticleManager.js';
import { EnemyManager } from './ai/EnemyManager.js';
import { AudioManager } from './audio/AudioManager.js';
import { HUD } from './ui/HUD.js';
import { Screens } from './ui/Screens.js';
import { i18n, t } from './ui/i18n.js';

const MODE = {
  LOADING: 'LOADING',
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  RESULT: 'RESULT',
};

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _muzzle = new THREE.Vector3();

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = MODE.LOADING;
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.missionTime = 0;
    this.timeScale = 1;
    this._raf = 0;
    this._playerRecentlyFired = 0;

    this.qualityName = GAME.defaultQuality;
    this.quality = QUALITY[this.qualityName];
  }

  /* ================================================================== */
  /*  Boot                                                              */
  /* ================================================================== */

  async boot() {
    /* ---------------- renderer + camera ---------------- */
    this.rendererSys = new RendererSystem(this.canvas, this.qualityName);
    this.renderer = this.rendererSys.renderer;
    if (!this.rendererSys.isWebGL2) {
      console.warn('[Game] WebGL2 unavailable — falling back to WebGL1 path.');
    }

    this.scene = new THREE.Scene();
    this.camera = createCamera(window.innerWidth / window.innerHeight);

    /* ---------------- UI ---------------- */
    this.hud = new HUD();
    this.audio = new AudioManager();
    this.screens = new Screens({
      onStart: () => this.startMission(),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onQualityChange: (q) => this.setQuality(q),
      audio: this.audio,
    });
    this.debug = new Debug();
    this.debug.setQuality(this.qualityName);

    this.screens.showLoading();
    this.screens.setProgress(0.02, 'Station');

    /* ---------------- staged async build ---------------- */
    // Each stage yields to the browser so the progress bar actually paints.
    const stages = [
      ['Environment', () => this._stageEnvironment()],
      ['Lighting', () => this._stageLighting()],
      ['Station', () => this._stageStation()],
      ['Train', () => this._stageTrain()],
      ['Weapons', () => this._stageWeapons()],
      ['Particles', () => this._stageParticles()],
      ['Enemies', () => this._stageEnemies()],
      ['Audio', () => this._stageAudio()],
      ['Finalize', () => this._stageFinalize()],
    ];

    for (let i = 0; i < stages.length; i++) {
      const [name, fn] = stages[i];
      this.screens.setProgress(0.05 + (i / stages.length) * 0.93, name);
      await frame();
      await fn();
    }

    this.mode = MODE.MENU;
    // Give the menu its reveal animation before anyone can click through it.
    // Screens.showReady() owns the 420 ms delay; hideStart() cancels it if the
    // player gets in first.
    this.screens.showReady();
    this._loop();
  }

  /* ---------------- stages ---------------- */

  _stageEnvironment() {
    // HDR: use a real file if one exists, otherwise the procedural night city.
    this.envTexture = createEnvironment(this.renderer, this.scene, {
      realHDR: this.realHDR || null,
      intensity: this.quality.envIntensity,
    });
  }

  _stageLighting() {
    this.lighting = new Lighting(this.scene, this.quality);
  }

  _stageStation() {
    this.station = new Station(this.scene, this.quality, this.lighting);
    this.sakura = new Sakura(this.scene, this.quality, this.lighting, this.station.colliders);
    this.colliders = this.station.colliders;
  }

  _stageTrain() {
    this.train = new Train(this.scene, this.quality, this.lighting, this.colliders, this.station.props);
    this.train.onEvent = (phase, prev) => this._onTrainPhase(phase, prev);
    this._trainTimer = WORLD.trainCycle.firstAt;
  }

  _stageWeapons() {
    this.rig = new CameraRig(this.camera);
    this.player = new Player(this.scene, this.camera, this.colliders);
    this.player.platform = this.station.platform;

    this.particles = new ParticleManager(this.scene, this.camera, this.quality);

    this.weapon = new Weapon(this.camera, {
      particles: this.particles,
      rig: this.rig,
      audio: null,          // wired in _stageAudio
      gltf: this.gltf || null,
    });
    this._wireWeaponCallbacks();

    this.scene.add(this.camera);
  }

  _stageParticles() {
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, this.quality);
    this.resize();
  }

  _stageEnemies() {
    this.combat = new Combat(this.scene, this.camera, {
      world: this.station,
      enemies: null,
      particles: this.particles,
      rig: this.rig,
      postfx: this.postfx,
      audio: null,
      decals: this.particles.decals,
    });

    this.enemies = new EnemyManager(this.scene, {
      combat: this.combat,
      audio: null,
      particles: this.particles,
      player: this.player,
      rig: this.rig,
      postfx: this.postfx,
    });
    this.combat.enemies = this.enemies;
    this.enemies.hasLineOfSightFn = (from, to) => this.combat.hasLineOfSight(from, to);
    this._wireEnemyCallbacks();

    // Register the world geometry as bullet blockers.
    // Enemies are excluded automatically: they resolve through spherical hit
    // zones inside Combat._castRay, not through the mesh set.
    this.combat.registerBlockers(this.scene);

    // Player feedback wiring.
    this.player.onFootstep = (foot, sprint, crouch) => {
      this.audio?.playFootstep(foot, sprint, crouch, this._surfaceUnderfoot());
      if (sprint) this.particles.footDust(this.player.eyePosition.clone().setY(this.player.position.y + 0.05), 0.6);
    };
    this.player.onLand = (impact) => {
      this.audio?.playLand(impact);
      this.rig.addLandingDip(impact * 0.09);
      this.rig.addShake(impact * 0.12);
      this.particles.footDust(
        this.player.position.clone().setY(this.player.position.y + 0.04), impact * 1.6);
    };
    this.player.onDamage = (amount, fromPos) => {
      this.audio?.playPlayerHurt();
      this.hud.damageFlash(clamp(amount / 26, 0.25, 1));
      this.postfx?.flashDamage(clamp(amount / 30, 0.2, 0.9));
      this.rig.addShake(clamp(amount / 40, 0.08, 0.4));
    };
    this.player.onDeath = () => this.endMission(false);
  }

  _stageAudio() {
    this.weapon.deps.audio = this.audio;
    this.combat.audio = this.audio;
    this.enemies.deps.audio = this.audio;

    this.input = new Input(this.canvas);
    this.input.onLockChange = (locked) => {
      if (!locked && this.mode === MODE.PLAYING) this.pauseGame();
    };

    // Warm the audio graph on the first user gesture (autoplay policy).
    const kick = () => this.audio.init().then(() => this.audio.resume());
    window.addEventListener('pointerdown', kick, { once: true });
    window.addEventListener('keydown', kick, { once: true });
  }

  _stageFinalize() {
    // Collapse the static prop soup into merged meshes. ~1,000 small props
    // were each costing a draw call; after merging this is a few dozen.
    // Runs after every builder has registered its colliders, so collision is
    // unaffected — batching is purely a rendering concern.
    this.batchStats = {
      props: batchStatic(this.station.props.group),
      station: batchStatic(this.station.group),
    };
    // Small props contribute nothing readable to a 2048² shadow map but cost a
    // full draw in the shadow pass, which was as large as the colour pass.
    this.shadowTrimmed = trimShadowCasters(this.station.props.group, { minRadius: 0.55 });

    console.info(
      `[Game] batched props ${this.batchStats.props.before}→${this.batchStats.props.after}` +
      ` (${this.batchStats.props.merged} merges), station ${this.batchStats.station.before}→${this.batchStats.station.after}` +
      `, ${this.shadowTrimmed} small props dropped from the shadow pass`
    );

    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === MODE.PLAYING) this.pauseGame();
    });
    this.canvas.addEventListener('click', () => {
      if (this.mode === MODE.MENU) this.startMission();
      else if (this.mode === MODE.PLAYING && !this.input.locked) this.input.requestLock();
    });
  }

  /* ================================================================== */
  /*  Callback wiring                                                   */
  /* ================================================================== */

  _wireWeaponCallbacks() {
    this.weapon.onAmmoChange = (mag, reserve) => {
      this.hud.update(0, this._hudState());
    };
    this.weapon.onReloadStart = (def) => {
      this.hud.showToast(t('toast.reloding', { name: t(`weapon.${def.id}.jp`) }), 1200);
    };
    this.weapon.onDryFire = () => this.audio?.playDryFire();
    this.weapon.onSwitch = (next, prev) => {
      this.screens.toast(
        t('toast.switch', {
          from: t(`weapon.${prev.id}.jp`),
          to: t(`weapon.${next.id}.jp`),
        }),
        900
      );
    };
  }

  _wireEnemyCallbacks() {
    this.enemies.onKill = (enemy) => {
      this.hud.addKillFeed(enemy.type);
      this.audio?.playKillConfirm();
    };
    this.enemies.onWaveStart = (i, wave) => {
      this.hud.bannerHtml(
        `${t('hud.waveOf', { n: i + 1, t: ENEMY.totalWaves })}`,
        t('mission.waveIncoming', { n: wave.count })
      );
      this.audio?.playUI('confirm');
      // A train always shows up around the second wave for pacing.
      if (i === 1) this.train.trigger();
    };
    this.enemies.onWaveClear = (i) => {
      const next = ENEMY.waves[i + 1];
      if (next) {
        this.hud.bannerHtml(
          t('mission.waveClear'),
          t('mission.nextIncoming', { next: `${t('hud.wave')} ${i + 2}` })
        );
      }
    };
    this.enemies.onAllClear = () => this.endMission(true);
  }

  _onTrainPhase(phase) {
    const z = new THREE.Vector3(0, 2.2, WORLD.track.z + this.train.z);
    switch (phase) {
      case PHASES.APPROACH:
        this.audio?.playTrainHorn(z);
        this.hud.showToast(t('toast.train') + '  ·  電車がまいります', 2600);
        break;
      case PHASES.STOPPED:
        this.audio?.playDoorChime(z);
        this.audio?.announce(
          '次の電車がまいります。危険ですので、黄色い線の内側までお下がりください。',
          'The next train is arriving. Please stand behind the yellow line for your safety.',
          this.hud.subtitle
        );
        break;
      case PHASES.CLOSING:
        this.audio?.playDoorChime(z);
        this.hud.hideSubtitle();
        break;
      case PHASES.GONE:
        this.hud.hideSubtitle();
        break;
    }
  }

  /* ================================================================== */
  /*  Mission control                                                   */
  /* ================================================================== */

  startMission() {
    this.audio.init().then(() => this.audio.resume());

    this.mode = MODE.PLAYING;
    this.screens.hideStart();
    this.screens.hideResult();
    this.screens.showPause(false);
    this.hud.show(true);
    this.hud.reset();

    this.missionTime = 0;
    this.player.reset();
    this.rig.reset();
    this.weapon.reset();
    this.combat.reset();
    this.enemies.start();
    this.particles.clearDecals();

    this.hud.bannerHtml(t('mission.01'), t('mission.secure'));
    this.input.requestLock();
  }

  pauseGame() {
    if (this.mode !== MODE.PLAYING) return;
    this.mode = MODE.PAUSED;
    this.screens.showPause(true);
    this.input.releaseLock();
    this.audio.cancelSpeech();
  }

  resume() {
    if (this.mode !== MODE.PAUSED) return;
    this.mode = MODE.PLAYING;
    this.screens.showPause(false);
    this.audio.resume();
    this.input.requestLock();
  }

  endMission(win) {
    if (this.mode === MODE.RESULT) return;
    this.mode = MODE.RESULT;
    this.hud.show(false);
    this.input.releaseLock();
    this.audio.cancelSpeech();
    this.audio.setMuted?.(false);

    setTimeout(() => {
      this.screens.showResult({
        win,
        kills: this.enemies.totalKills,
        accuracy: this.combat.accuracy,
        headshots: this.combat.headshots,
        time: formatTime(this.missionTime),
      });
    }, win ? 1100 : 800);
  }

  restart() {
    this.screens.hideResult();
    this.startMission();
  }

  setQuality(name) {
    if (!QUALITY[name]) return;
    this.qualityName = name;
    this.quality = QUALITY[name];

    this.rendererSys.applyQuality(name);
    this.lighting.setQuality(this.quality);
    this.station.setQuality(this.quality);
    this.sakura.setQuality(this.quality);
    this.particles.setQuality(this.quality);
    this.postfx.setQuality(this.quality);
    this.debug.setQuality(name);
    this.rendererSys.autoQuality = GAME.autoQuality && name === this.qualityName;

    this.scene.environmentIntensity = this.quality.envIntensity;
    this.screens.toast(t('toast.quality', { q: name }), 1600);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.postfx?.setSize(w, h);

    // Point-sprite shaders derive pixel size from the projection, so they need
    // the drawing-buffer height to stay resolution independent.
    const bufferH = this.renderer.domElement.height;
    this.sakura?.setViewportHeight(bufferH);
    this.particles?.setViewportHeight(bufferH);
  }

  /* ================================================================== */
  /*  Frame loop                                                        */
  /* ================================================================== */

  _loop() {
    this._raf = requestAnimationFrame(() => this._loop());
    // Clamp the frame delta so a hitch can't tunnel the player through a wall.
    // 0.1s is the ceiling: below ~10 fps the game slows down slightly rather
    // than skipping, which is the right trade for a shooter.
    const rawDt = Math.min(0.1, this.clock.getDelta());
    this.elapsed += rawDt;

    // Time dilation for kill-shots.
    this.timeScale = this.rig ? this.rig.timeScale : 1;
    const dt = rawDt * this.timeScale;

    this.debug.update(rawDt, this.renderer);

    if (this.mode === MODE.PLAYING) {
      this.missionTime += rawDt;
      this._guarded(() => this._updatePlaying(rawDt, dt), 'updatePlaying');
    } else if (this.mode === MODE.MENU) {
      this._guarded(() => this._updateMenu(rawDt), 'updateMenu');
    } else if (this.mode === MODE.RESULT) {
      this._guarded(() => this._updateWorldOnly(rawDt), 'updateWorldOnly');
    }

    // Render — never skipped, even if an update threw.
    this.lighting.update(rawDt, this.camera);
    if (this.rig) this.rig.update(rawDt, this._rigState(dt));
    this._render();

    this.input?.endFrame();
  }

  /**
   * Run one update slice without letting a single exception kill the frame
   * loop. The first few failures are reported in full; after that we keep the
   * count going so a persistent fault stays visible without spamming.
   */
  _guarded(fn, label) {
    try {
      fn();
      this._errCount = 0;
    } catch (err) {
      this._errCount = (this._errCount || 0) + 1;
      if (this._errCount <= 5) {
        console.error(`[Game] ${label} threw (occurrence ${this._errCount}):`, err);
      } else if (this._errCount === 6) {
        console.error(`[Game] ${label} still failing — suppressing further stack traces.`);
      }
    }
  }

  _render() {
    this.renderer.info.reset();
    if (this.postfx && this.postfx.enabled) this.postfx.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /* --------------------------- update --------------------------- */

  _updatePlaying(rawDt, dt) {
    const input = this.input;
    const player = this.player;

    /* ---- global keys ---- */
    if (input.wasPressed('Escape')) { this.pauseGame(); return; }
    if (input.wasPressed('KeyF')) this.debug.toggle();
    if (input.wasPressed('KeyM')) {
      const m = this.audio.toggleMute();
      this.hud.showToast(t(m ? 'toast.audioOff' : 'toast.audioOn'), 1100);
    }
    if (input.wasPressed('KeyL')) {
      const next = i18n.lang === 'zh' ? 'en' : 'zh';
      if (this.screens.setLanguage(next)) {
        this.hud.showToast(i18n.lang === 'zh' ? '语言：简体中文' : 'Language: English', 1200);
      }
    }
    if (input.wasPressed('Digit1')) this.weapon.switchTo(0);
    if (input.wasPressed('Digit2')) this.weapon.switchTo(1);
    if (input.wasPressed('Digit3')) this.weapon.switchTo(2);
    if (input.wasPressed('KeyR')) this.weapon.startReload();

    /* ---- player ---- */
    player.update(dt, input, {
      allowInput: input.locked,
      sprintHeld: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
      adsHeld: input.mouse.right,
    });

    const moveSpeed = Math.hypot(player.velocity.x, player.velocity.z);

    /* ---- weapon ---- */
    const adsHeld = input.mouse.right && !player.sprinting;
    if (input.wasPressed('KeyR') && !this.weapon.st.reloading) this.weapon.startReload();

    const fired = this.weapon.tryFire(this.elapsed, {
      trigger: input.mouse.left,
      ads: player.ads,
      moving: clamp(moveSpeed / PLAYER.sprintSpeed, 0, 1),
      grounded: player.grounded,
    });

    if (fired) {
      this._playerRecentlyFired = 1.2;
      const def = this.weapon.def;
      this.weapon.getWorldMuzzle(_muzzle);
      const res = this.combat.fire(_muzzle, def);

      if (res.anyHit) {
        this.hud.hitMarker(res.anyKill);
      }
      if (res.anyKill) {
        this.hud.killMarker();
        this.rig.addShake(0.42);
        this.rig.triggerSlowmo();
        this.postfx.flashKill();
        this.postfx.setSlowmo(true);
        setTimeout(() => this.postfx.setSlowmo(false), 140);
      }
    }

    this.weapon.update(dt, {
      adsHeld, moveSpeed, maxSpeed: PLAYER.sprintSpeed,
      grounded: player.grounded, firing: fired, sprinting: player.sprinting,
    });

    /* ---- recoil recovery ---- */
    if (!input.mouse.left) {
      this.rig.applyRecovery(this.weapon.def.recoil.recovery, dt);
    }

    /* ---- enemies ---- */
    this.enemies.update(dt, {
      playerPos: player.position,
      playerYaw: player.yaw,
      playerSprinting: player.sprinting,
      playerCrouched: player.crouching,
      playerRecentlyFired: this._playerRecentlyFired > 0,
    });
    this._playerRecentlyFired = Math.max(0, this._playerRecentlyFired - rawDt);

    /* ---- train ---- */
    this._updateTrain(dt);

    /* ---- camera rig ---- */
    this.rig.update(rawDt, this._rigState(dt));

    /* ---- world ---- */
    this.station.update(dt);
    this.sakura.update(dt);
    this.lighting.followShadow(player.position);

    // Key the combat fill light onto the hostile nearest the player so
    // figures in unlit corners stay acquirable.
    const focus = this.enemies.nearest(player.position);
    if (focus) {
      const zone = focus.hitZones.find((z) => z.name === 'torso');
      this.lighting.setFocusTarget(zone ? zone.center : focus.position);
    } else {
      this.lighting.setFocusTarget(null);
    }

    const groundY = this.player.platform &&
      player.position.z > this.player.platform.z0 ? this.player.platform.y : 0;
    this.particles.update(dt, groundY);

    /* ---- audio listener ---- */
    this.camera.getWorldDirection(_fwd);
    _up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.audio.setListener(this.camera.position, _fwd, _up);

    /* ---- post fx ---- */
    this.postfx.update(rawDt, { hp: player.hp, maxHp: PLAYER.maxHp, timeScale: this.timeScale });

    /* ---- hud ---- */
    this.hud.update(rawDt, this._hudState());
    this.debug.setEnemies(this.enemies.aliveCount);
  }

  _updateTrain(dt) {
    this.train.update(dt, this.station);
    this._trainTimer -= dt;

    // Feed the moving train into the collision set so it blocks the player.
    if (this.train.group.visible) {
      const boxes = this.train.getCollisionBoxes(_trainBoxes);
      for (const b of boxes) {
        if (!this._trainCollider) {
          this._trainCollider = { min: b.min, max: b.max, surface: b.surface, train: true };
          this.colliders.push(this._trainCollider);
        } else {
          this._trainCollider.min.copy(b.min);
          this._trainCollider.max.copy(b.max);
        }
      }
    } else if (this._trainCollider) {
      this._trainCollider.disabled = true;
    }

    this.audio?.updateTrain(this.train.proximity, this.train.speed, this.train.phase);
  }

  _updateMenu(rawDt) {
    // Slow orbit of the concourse behind the menu. No player exists yet, so
    // this camera is driven directly.
    const t = this.elapsed * 0.055;
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(Math.sin(t) * 15, 3.4 + Math.sin(t * 0.7) * 0.7, Math.cos(t) * 15 - 4);
    this.camera.lookAt(0, 2.4, 14);

    this.station.update(rawDt);
    this.sakura.update(rawDt);
    this.particles.update(rawDt, 0);
    this.postfx.update(rawDt, { hp: 100, maxHp: 100, timeScale: 1 });

    // Idle the weapon so the menu shot shows the viewmodel.
    this.weapon.update(rawDt, { adsHeld: false, moveSpeed: 0, maxSpeed: 7, grounded: true });

    // Train passes through during the menu.
    this._trainTimer -= rawDt;
    if (this._trainTimer <= 0 && this.train.phase === PHASES.GONE) {
      this.train.trigger();
      this._trainTimer = 999;
    }
    this.train.update(rawDt, this.station);
    this.audio?.updateTrain(0, 0, 'IDLE');
  }

  _updateWorldOnly(rawDt) {
    // Keep the world alive behind the result screen, but freeze the fight.
    this.station.update(rawDt);
    this.sakura.update(rawDt);
    if (this.rig) this.rig.update(rawDt, this._rigState(1));
    this.particles.update(rawDt, 0);
    this.postfx.update(rawDt, { hp: this.player.hp, maxHp: PLAYER.maxHp, timeScale: 1 });
    this.enemies.update(rawDt, {
      playerPos: this.player.position,
      playerSprinting: false,
      playerCrouched: false,
      playerRecentlyFired: false,
    });
    this.audio?.updateTrain(this.train.proximity, this.train.speed, this.train.phase);
  }

  /* --------------------------- helpers --------------------------- */

  _rigState(dt) {
    const p = this.player;
    return {
      // CameraRig layers its offsets on top of these; it must never own them.
      basePos: p.eyePosition,
      yaw: p.yaw,
      pitch: p.pitch,
      speed: Math.hypot(p.velocity.x, p.velocity.z),
      maxSpeed: PLAYER.sprintSpeed,
      grounded: p.grounded,
      sprinting: p.sprinting,
      crouching: p.crouching,
      ads: p.ads,
      lookDelta: p._lastLook || { dx: 0, dy: 0 },
      timeScale: this.timeScale,
    };
  }

  _hudState() {
    const st = this.weapon.st;
    const def = this.weapon.def;
    const spread =
      0.2 +
      clamp(Math.hypot(this.player.velocity.x, this.player.velocity.z) / PLAYER.sprintSpeed, 0, 1) * 1.6 +
      (this.player.grounded ? 0 : 1.4) +
      (1 - this.player.ads) * 0.6;

    const wave = ENEMY.waves[this.enemies.waveIndex];
    const totalInWave = wave ? wave.count : 1;
    const remaining = this.enemies.remainingInWave;

    return {
      hp: this.player.hp,
      maxHp: PLAYER.maxHp,
      mag: st.mag,
      reserve: st.reserve,
      weaponSlot: this.weapon.current,
      weaponStates: this.weapon.state,
      reloadProgress: st.reloading ? st.reloadT / st.reloadDuration : null,
      targets: this.enemies.aliveCount + this.enemies.spawnQueue.length,
      waveIndex: Math.max(0, this.enemies.waveIndex),
      waveTotal: ENEMY.totalWaves,
      waveProgress: wave ? 1 - clamp(remaining / totalInWave, 0, 1) : 0,
      spread,
    };
  }

  _surfaceUnderfoot() {
    const p = this.player.platform;
    if (p && this.player.position.z > p.z0 && this.player.position.z < p.z1) return 'concrete';
    if (this.player.position.z > WORLD.hall.d / 2 - 1) return 'metal';
    return 'concrete';
  }
}

const _trainBoxes = [];

/** Yield to the browser so the loading bar can paint between build stages. */
function frame() {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export { MODE };
