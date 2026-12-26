/**
 * CONFIG — central tuning table.
 * Everything a designer would want to touch lives here.
 */

export const ASSET_PATH = './assets/';

/**
 * Real GLB / HDR / audio URLs.
 * If a file exists here it is used; otherwise the procedural fallback kicks in.
 * Drop your own files into ./assets/ and they will be picked up automatically.
 */
export const ASSETS = {
  station:   ASSET_PATH + 'models/station.glb',
  platform:  ASSET_PATH + 'models/platform.glb',
  train:     ASSET_PATH + 'models/train.glb',
  rifle:     ASSET_PATH + 'models/rifle.glb',
  pistol:    ASSET_PATH + 'models/pistol.glb',
  shotgun:   ASSET_PATH + 'models/shotgun.glb',
  enemy:     ASSET_PATH + 'models/enemy.glb',
  sakura:    ASSET_PATH + 'models/sakura.glb',
  props:     ASSET_PATH + 'models/props.glb',
  hdr:       ASSET_PATH + 'hdr/station.hdr',

  tex: {
    marble:   ASSET_PATH + 'textures/marble/',
    metal:    ASSET_PATH + 'textures/metal/',
    tile:     ASSET_PATH + 'textures/floor/',
    concrete: ASSET_PATH + 'textures/concrete/',
    wood:     ASSET_PATH + 'textures/wood/',
    glass:    ASSET_PATH + 'textures/glass/',
  },

  audio: {
    rifle:      ASSET_PATH + 'audio/rifle.wav',
    pistol:     ASSET_PATH + 'audio/pistol.wav',
    shotgun:    ASSET_PATH + 'audio/shotgun.wav',
    reload:     ASSET_PATH + 'audio/reload.wav',
    impactMetal:ASSET_PATH + 'audio/impact_metal.wav',
    impactConc: ASSET_PATH + 'audio/impact_concrete.wav',
    impactWood: ASSET_PATH + 'audio/impact_wood.wav',
    impactGlass:ASSET_PATH + 'audio/impact_glass.wav',
    train:      ASSET_PATH + 'audio/train.wav',
    station:    ASSET_PATH + 'audio/station_ambience.wav',
  },
};

/* ------------------------------ QUALITY ------------------------------ */

export const QUALITY = {
  LOW: {
    name: 'LOW',
    shadowMap: 1024,
    shadows: false,
    bloom: false,
    hdr: false,
    anisotropy: 1,
    pixelRatioCap: 1.0,
    petals: 220,
    sakuraTrees: 2,
    particleBudget: 320,
    fogDensity: 0.030,
    envIntensity: 0.85,
    decals: 24,
    maxLights: 12,
    storeShelves: 8,
    crowd: 0,
  },
  MEDIUM: {
    name: 'MEDIUM',
    shadowMap: 1024,
    shadows: true,
    bloom: true,
    hdr: true,
    anisotropy: 4,
    pixelRatioCap: 1.25,
    petals: 600,
    sakuraTrees: 3,
    particleBudget: 800,
    fogDensity: 0.022,
    envIntensity: 1.0,
    decals: 48,
    maxLights: 18,
    storeShelves: 14,
    crowd: 3,
  },
  HIGH: {
    name: 'HIGH',
    shadowMap: 2048,
    shadows: true,
    bloom: true,
    hdr: true,
    anisotropy: 8,
    pixelRatioCap: 1.5,
    petals: 1100,
    sakuraTrees: 4,
    particleBudget: 1500,
    fogDensity: 0.018,
    envIntensity: 1.2,
    decals: 80,
    maxLights: 30,
    storeShelves: 20,
    crowd: 6,
  },
  ULTRA: {
    name: 'ULTRA',
    shadowMap: 4096,
    shadows: true,
    bloom: true,
    hdr: true,
    anisotropy: 16,
    pixelRatioCap: 2.0,
    petals: 1800,
    sakuraTrees: 4,
    particleBudget: 2400,
    fogDensity: 0.015,
    envIntensity: 1.35,
    decals: 120,
    maxLights: 30,
    storeShelves: 26,
    crowd: 9,
  },
};

/* ------------------------------ PLAYER ------------------------------ */

export const PLAYER = {
  eyeHeight: 1.68,
  crouchHeight: 1.02,
  radius: 0.42,
  walkSpeed: 4.2,
  sprintSpeed: 7.4,
  crouchSpeed: 2.1,
  adsSpeed: 2.6,
  jumpVelocity: 5.2,
  gravity: 20.0,
  accelGround: 62,
  accelAir: 12,
  frictionGround: 11,
  maxFall: -42,
  staminaMax: 100,
  staminaDrain: 22,
  staminaRegen: 15,
  staminaSprintFloor: 8,
  maxHp: 100,
  regenDelay: 6.0,
  regenRate: 6.0,
  interactRange: 2.4,
};

/* ------------------------------ WEAPONS ------------------------------ */

export const WEAPONS = {
  0: {
    id: 'rifle',
    slot: 0,
    name: 'AR-4 CARBINE',   // UI label: i18n key weapon.rifle.name
    nameJp: '全自动小口径',
    magSize: 30,
    reserveMax: 180,
    reserveStart: 120,
    rpm: 680,
    damage: 26,
    headMult: 2.9,
    legMult: 0.72,
    pellets: 1,
    spread: 0.0032,
    spreadMove: 0.0125,
    spreadJump: 0.032,
    recoil: { kick: 0.0175, pitch: 0.0125, yaw: 0.0042, recovery: 9.5, shake: 0.32 },
    reloadTime: 2.05,
    reloadEmptyTime: 2.55,
    auto: true,
    range: 140,
    muzzleScale: 1.0,
    viewPos:   { x: 0.285, y: -0.315, z: -0.95 },
    viewPosAds:{ x: 0.0,   y: -0.122, z: -0.60 },
    hipRot:   { x: 0.02, y: -0.06, z: 0.015 },
    adsRot:   { x: 0.0,  y: 0.0,   z: 0.0 },
    adsFov: 52,
    adsTime: 0.18,
    shellSize: 0.028,
    shellEject: [2.1, 1.5, 0.6],
    sound: 'rifle',
  },
  1: {
    id: 'pistol',
    slot: 1,
    name: 'P-9 SIDEARM',   // UI label: i18n key weapon.pistol.name
    nameJp: 'ハンドガン',
    magSize: 15,
    reserveMax: 90,
    reserveStart: 60,
    rpm: 380,
    damage: 34,
    headMult: 3.1,
    legMult: 0.7,
    pellets: 1,
    spread: 0.0021,
    spreadMove: 0.009,
    spreadJump: 0.026,
    recoil: { kick: 0.026, pitch: 0.019, yaw: 0.006, recovery: 12, shake: 0.28 },
    reloadTime: 1.55,
    reloadEmptyTime: 1.95,
    auto: false,
    range: 100,
    muzzleScale: 0.78,
    viewPos:   { x: 0.255, y: -0.295, z: -0.88 },
    viewPosAds:{ x: 0.0,  y: -0.098, z: -0.55 },
    hipRot:   { x: 0.03, y: -0.05, z: 0.02 },
    adsRot:   { x: 0.0,  y: 0.0,   z: 0.0 },
    adsFov: 58,
    adsTime: 0.14,
    shellSize: 0.024,
    shellEject: [1.8, 1.3, 0.5],
    sound: 'pistol',
  },
  2: {
    id: 'shotgun',
    slot: 2,
    name: 'SG-12 BREACHER', // UI label: i18n key weapon.shotgun.name
    nameJp: '散弾銃',
    magSize: 6,
    reserveMax: 36,
    reserveStart: 24,
    rpm: 78,
    damage: 15,       // per pellet
    headMult: 1.5,
    legMult: 0.85,
    pellets: 9,
    spread: 0.062,
    spreadMove: 0.078,
    spreadJump: 0.1,
    recoil: { kick: 0.072, pitch: 0.048, yaw: 0.011, recovery: 6.5, shake: 0.78 },
    reloadTime: 0.62,
    reloadEmptyTime: 3.4,
    auto: false,
    range: 42,
    muzzleScale: 1.5,
    viewPos:   { x: 0.27, y: -0.33, z: -0.92 },
    viewPosAds:{ x: 0.0,  y: -0.132, z: -0.58 },
    hipRot:   { x: 0.03, y: -0.055, z: 0.018 },
    adsRot:   { x: 0.0,  y: 0.0,   z: 0.0 },
    adsFov: 62,
    adsTime: 0.2,
    shellSize: 0.036,
    shellEject: [2.4, 1.7, 0.7],
    sound: 'shotgun',
  },
};

/* ------------------------------ ENEMIES ------------------------------ */

export const ENEMY = {
  types: {
    grunt: {
      hp: 100,
      speed: 2.5,
      chaseSpeed: 4.15,
      turnRate: 5.5,
      fov: 105,
      viewDistance: 42,
      hearingDistance: 26,
      attackRange: 26,
      attackDamage: 9,
      attackInterval: 1.15,
      accuracy: 0.62,
      burst: [3, 5],
      burstPause: [0.55, 1.15],
      color: 0x23272d,
      accent: 0xc2372f,
      scale: 1.0,
      score: 100,
    },
    elite: {
      hp: 190,
      speed: 2.9,
      chaseSpeed: 4.75,
      turnRate: 4.4,
      fov: 118,
      viewDistance: 52,
      hearingDistance: 34,
      attackRange: 32,
      attackDamage: 13,
      attackInterval: 0.95,
      accuracy: 0.76,
      burst: [4, 7],
      burstPause: [0.4, 0.85],
      color: 0x1a1d22,
      accent: 0xe0562b,
      scale: 1.11,
      score: 250,
    },
  },

  waves: [
    { count: 4, elite: 0, delay: 0.0,  label: 'WAVE 1', jp: '第一波' },
    { count: 4, elite: 1, delay: 7.5,  label: 'WAVE 2', jp: '第二波' },
    { count: 4, elite: 2, delay: 7.5,  label: 'WAVE 3', jp: '第三波' },
  ],

  totalWaves: 3,

  /**
   * Hostiles spawn RELATIVE to the player, on a ring, not at fixed hall points.
   *
   * The old fixed points sat up to 40 m away, beyond every enemy type's
   * hearingDistance (26-34 m). Enemies therefore spawned already out of earshot
   * and idled in patrol forever: the HUD showed four targets and the player
   * saw none. Spawning inside perception range means the fight actually starts.
   */
  spawn: {
    minRadius: 13,          // never right on top of the player
    maxRadius: 24,          // comfortably inside grunt hearingDistance
    minRadiusElite: 11,
    maxRadiusElite: 20,
    // Sweep centred on the look direction. A 76° vertical FOV is roughly 100°
    // horizontal on a 16:9 screen, so an arc much wider than this puts
    // hostiles outside the frame at spawn — the HUD shows targets the player
    // cannot see, which reads as "no enemies".
    arc: Math.PI * 0.62,
    edgeBias: 0.3,          // chance of spawning at the outer edge
  },
};

/* ------------------------------ WORLD ------------------------------ */

export const WORLD = {
  // Concourse (main hall)
  hall: { w: 44, d: 34, h: 9.5, z: 0 },
  // Platform area (+Z)
  platform: { z0: 17, z1: 31, x0: -46, x1: 46, y: 1.15 },
  track: { z: 34.5, gauge: 1.435 },
  tunnel: { z0: 78, z1: -84 },   // train spawn/despawn bounds
  trainCars: 3,
  carLength: 19.5,
  carWidth: 2.82,
  carHeight: 3.55,

  sakuraArea: { x0: -34, x1: -14, z0: 22, z1: 33 },

  trainCycle: { firstAt: 8.0, every: 46.0 },

  spawn: { x: 0, z: -9 },
};

/* ------------------------------ AUDIO ------------------------------ */

export const AUDIO = {
  masterVolume: 0.62,
  sfxVolume: 0.9,
  ambientVolume: 0.5,
  convolutionWet: 0.28,
  muted: false,
};

export const GAME = {
  title: 'JAPANESE STATION',
  subtitle: 'TACTICAL FPS',
  defaultQuality: 'HIGH',
  autoQuality: true,
  timeScaleKillshot: 0.12,
  timeScaleKillshotTime: 0.085,
};
