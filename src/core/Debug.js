/**
 * Debug — FPS / draw call / triangle readout (spec §41).
 * Toggled with F.
 */
export class Debug {
  constructor() {
    this.el = document.getElementById('debug');
    this.fpsEl = document.getElementById('dFps');
    this.msEl = document.getElementById('dMs');
    this.callsEl = document.getElementById('dCalls');
    this.trisEl = document.getElementById('dTris');
    this.progEl = document.getElementById('dProg');
    this.texEl = document.getElementById('dTex');
    this.enemyEl = document.getElementById('dEnemies');
    this.qualityEl = document.getElementById('dQuality');

    this.visible = false;
    this.frames = 0;
    this.acc = 0;
    this.fps = 0;
    this.ms = 0;
    this._last = 0;
    this._refresh = 0;
  }

  toggle() {
    this.visible = !this.visible;
    this.el.classList.toggle('on', this.visible);
  }

  setQuality(name) { if (this.qualityEl) this.qualityEl.textContent = name; }
  setEnemies(n) { if (this.enemyEl) this.enemyEl.textContent = n; }

  /**
   * Measured from the wall clock, NOT from the game loop's clamped dt — a
   * clamped delta would over-report the frame rate on a slow machine.
   */
  update(_dt, renderer) {
    const now = performance.now();
    if (!this._last) this._last = now;
    const frameMs = now - this._last;
    this._last = now;

    this.frames++;
    this.acc += frameMs / 1000;

    if (this.acc >= 0.5) {
      this.fps = Math.round(this.frames / this.acc);
      this.ms = (this.acc / this.frames) * 1000;
      this.frames = 0;
      this.acc = 0;

      if (this.visible && renderer && renderer.info) {
        const info = renderer.info;
        this.fpsEl.textContent = this.fps;
        this.msEl.textContent = this.ms.toFixed(1) + ' ms';
        this.callsEl.textContent = info.render.calls;
        this.trisEl.textContent = info.render.triangles.toLocaleString();
        this.progEl.textContent = info.programs ? info.programs.length : 0;
        this.texEl.textContent = info.memory.textures;
      }
    }
  }
}
