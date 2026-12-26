/**
 * Input — keyboard, mouse and pointer-lock handling.
 * Exposes edge-triggered flags (`pressed`) alongside level state (`down`).
 */
export class Input {
  constructor(domElement) {
    this.dom = domElement;
    this.down = new Set();
    this.pressed = new Set();
    this.released = new Set();

    this.mouse = { dx: 0, dy: 0, left: false, right: false, leftPressed: false, wheel: 0 };
    this.locked = false;
    this.sensitivity = 0.0022;
    this.invertY = false;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onLockChange = this._onLockChange.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', () => { this.locked = false; });

    // Chromium implements pointer lock with ClipCursor() on the render widget. A lock held
    // while the window is hidden leaves that OS-level fence behind: the entire desktop pointer
    // stays trapped in the widget rectangle until some other process clears it (this is what
    // trapped the mouse during the automated screenshot runs). So: never request a lock while
    // hidden or under automation, and always drop it when we lose focus or visibility.
    this._onBlur = this._onBlur.bind(this);
    this._onVisibilityChange = this._onVisibilityChange.bind(this);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this.noLock = (() => {
      try {
        if (navigator.webdriver) return true;                       // puppeteer / CDP automation
        return new URLSearchParams(location.search).has('nolock');  // manual override: ?nolock=1
      } catch (_) {
        return false;
      }
    })();
  }

  _onBlur() {
    this.down.clear();
    this.mouse.left = false;
    this.mouse.right = false;
    this.releaseLock();
  }

  _onVisibilityChange() {
    if (document.hidden) this.releaseLock();
  }

  _onKeyDown(e) {
    // Don't swallow devtools / reload shortcuts.
    if (e.code === 'F5' || e.code === 'F12' || (e.ctrlKey && e.code === 'KeyR')) return;
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash'].includes(e.code)) {
      e.preventDefault();
    }
    if (!this.down.has(e.code)) this.pressed.add(e.code);
    this.down.add(e.code);
  }

  _onKeyUp(e) {
    this.down.delete(e.code);
    this.released.add(e.code);
  }

  _onMouseMove(e) {
    if (!this.locked) return;
    this.mouse.dx += e.movementX || 0;
    this.mouse.dy += e.movementY || 0;
  }

  _onMouseDown(e) {
    if (e.button === 0) { if (!this.mouse.left) this.mouse.leftPressed = true; this.mouse.left = true; }
    if (e.button === 2) this.mouse.right = true;
  }

  _onMouseUp(e) {
    if (e.button === 0) this.mouse.left = false;
    if (e.button === 2) this.mouse.right = false;
  }

  _onWheel(e) {
    if (!this.locked) return;
    e.preventDefault();
    this.mouse.wheel += Math.sign(e.deltaY);
  }

  _onLockChange() {
    this.locked = document.pointerLockElement === this.dom;
    if (!this.locked) {
      this.down.clear();
      this.mouse.left = false;
      this.mouse.right = false;
    }
    if (this.onLockChange) this.onLockChange(this.locked);
  }

  requestLock() {
    if (this.locked || this.noLock || document.hidden) return;
    const p = this.dom.requestPointerLock?.({ unadjustedMovement: true });
    if (p && typeof p.catch === 'function') {
      p.catch(() => { try { this.dom.requestPointerLock(); } catch (_) {} });
    }
  }

  releaseLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  isDown(code) { return this.down.has(code); }
  wasPressed(code) { return this.pressed.has(code); }

  /** Read + clear accumulated mouse delta. */
  consumeLook() {
    const dx = this.mouse.dx * this.sensitivity;
    const dy = this.mouse.dy * this.sensitivity * (this.invertY ? -1 : 1);
    this.mouse.dx = 0; this.mouse.dy = 0;
    return { dx, dy };
  }

  /** Call once at the end of every frame. */
  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.wheel = 0;
    this.mouse.leftPressed = false;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
  }
}
