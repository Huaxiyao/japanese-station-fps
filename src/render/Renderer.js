/**
 * Renderer — WebGL2 renderer setup, quality tiers, colour management.
 */
import * as THREE from 'three';
import { QUALITY } from '../core/Config.js';
import { setAnisotropy } from '../world/ProceduralTextures.js';

export class RendererSystem {
  constructor(canvas, qualityName = 'HIGH') {
    this.canvas = canvas;
    this.qualityName = qualityName;
    this.quality = QUALITY[qualityName] || QUALITY.HIGH;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,          // handled by the composer / MSAA render target
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // The scene is a night interior lit mostly by practicals; a small lift on
    // top of ACES keeps midtones readable without washing out the highlights
    // that Bloom is built around.
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.info.autoReset = false;

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.applyQuality(qualityName);

    this.isWebGL2 = this.renderer.capabilities.isWebGL2;

    // Adaptive quality state.
    this._fpsAcc = 0;
    this._frames = 0;
    this.autoQuality = true;
  }

  applyQuality(name) {
    const q = QUALITY[name] || QUALITY.HIGH;
    this.qualityName = q.name;
    this.quality = q;

    this.renderer.shadowMap.enabled = q.shadows;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatioCap);
    this.renderer.setPixelRatio(pr);
    setAnisotropy(Math.min(q.anisotropy, this.maxAniso));

    if (this.onQualityChange) this.onQualityChange(q);
  }

  setSize(w, h) {
    this.renderer.setSize(w, h, false);
  }

  /** Rolling FPS sample used by the auto-quality governor. */
  sampleFps(dt) {
    this._frames++;
    this._fpsAcc += dt;
    if (this._fpsAcc >= 1.5) {
      const fps = this._frames / this._fpsAcc;
      this._frames = 0;
      this._fpsAcc = 0;
      if (this.autoQuality) this._considerDowngrade(fps);
      return fps;
    }
    return null;
  }

  _considerDowngrade(fps) {
    const order = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'];
    const i = order.indexOf(this.qualityName);
    if (fps < 34 && i > 0) {
      this.applyQuality(order[i - 1]);
      this.onAutoDowngrade?.(order[i - 1]);
    }
  }

  render() {
    this.renderer.info.reset();
    this.renderer.render(this._scene, this._camera);
  }
}

/**
 * Build a camera configured for a first-person shooter.
 */
export function createCamera(aspect) {
  const cam = new THREE.PerspectiveCamera(76, aspect, 0.06, 620);
  cam.rotation.order = 'YXZ';
  cam.position.set(0, 1.68, 0);
  // The weapon viewmodel lives in camera space and must never be clipped.
  cam.near = 0.06;
  cam.far = 620;
  return cam;
}
