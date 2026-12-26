/**
 * AssetManager
 *
 * Design contract (see spec §4 / §51):
 *   1. Every external resource is OPTIONAL.
 *   2. We probe the URL with a HEAD request first, so a missing file never
 *      produces console 404 noise and never stalls the boot.
 *   3. If a real asset exists it is used verbatim; otherwise the caller gets
 *      `null` and is expected to use its procedural fallback.
 *
 * The procedural build ships with zero files in ./assets/, so every probe
 * resolves to "missing" and the game runs entirely on generated geometry,
 * generated PBR textures and synthesised audio.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { ASSETS, ASSET_PATH } from './Config.js';

export class AssetManager {
  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.textureLoader = new THREE.TextureLoader();
    this.hdrLoader = new RGBELoader();

    this.cache = new Map();       // url -> promise | value
    this.probeCache = new Map();  // url -> boolean (HEAD probe result)
    this.audioCache = new Map();

    this.stats = { gltf: 0, hdr: 0, tex: 0, audio: 0, missing: 0, failed: 0 };

    // Loading-screen task bookkeeping.
    this.tasks = [];
    this.doneCount = 0;
    this.totalCount = 0;
    this.onProgress = null;
    this.label = 'Assets';
  }

  /* ------------------------- progress ------------------------- */

  /** Register named asset groups so the loading screen can show what is loading. */
  defineTasks(names) {
    this.tasks = names.map((n) => ({ name: n, done: false }));
    this.totalCount = this.tasks.length;
    this.doneCount = 0;
  }

  markTask(name) {
    const t = this.tasks.find((x) => x.name === name);
    if (t && !t.done) {
      t.done = true;
      this.doneCount++;
      this._report();
    }
  }

  get progress() {
    return this.totalCount ? this.doneCount / this.totalCount : 1;
  }

  _report() {
    if (this.onProgress) {
      this.onProgress({
        progress: this.progress,
        current: this.tasks.find((t) => !t.done)?.name || '',
        done: this.doneCount,
        total: this.totalCount,
        stats: this.stats,
      });
    }
  }

  /* ------------------------- probing ------------------------- */

  /**
   * HEAD-probe a URL. Cached. Never throws.
   * Falls back to a tiny ranged GET when HEAD is blocked (some static servers
   * refuse HEAD), and to `false` when the request cannot be made at all
   * (file:// origin), which is exactly the "use fallback" branch.
   */
  async exists(url) {
    if (!url) return false;
    if (this.probeCache.has(url)) return this.probeCache.get(url);

    let ok = false;
    try {
      let res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (res.status === 405 || res.status === 501) {
        res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
      }
      ok = res.ok;
      // Drain so the connection can be reused.
      if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
    } catch (_) {
      ok = false;
    }

    this.probeCache.set(url, ok);
    if (!ok) this.stats.missing++;
    return ok;
  }

  /* ------------------------- GLTF ------------------------- */

  async loadGLTF(url) {
    if (this.cache.has(url)) return this.cache.get(url);

    const p = (async () => {
      try {
        const gltf = await this.gltfLoader.loadAsync(url);
        this.stats.gltf++;
        return gltf;
      } catch (err) {
        this.stats.failed++;
        console.info(`[AssetManager] GLB unavailable (${url}) → procedural fallback`);
        return null;
      }
    })();

    this.cache.set(url, p);
    return p;
  }

  /** Convenience: returns the scene or null. */
  async loadGLTFScene(url) {
    if (!(await this.exists(url))) return null;
    const gltf = await this.loadGLTF(url);
    return gltf ? gltf.scene : null;
  }

  /* ------------------------- HDR ------------------------- */

  async loadHDR(url) {
    if (this.cache.has(url)) return this.cache.get(url);

    const p = (async () => {
      try {
        const tex = await this.hdrLoader.loadAsync(url);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        this.stats.hdr++;
        return tex;
      } catch (err) {
        this.stats.failed++;
        console.info(`[AssetManager] HDR unavailable (${url}) → procedural night environment`);
        return null;
      }
    })();

    this.cache.set(url, p);
    return p;
  }

  /* ------------------------- textures ------------------------- */

  async loadTexture(url, { srgb = false, repeat = null } = {}) {
    const key = url + (srgb ? '|s' : '|l') + (repeat ? '|' + repeat.join('x') : '');
    if (this.cache.has(key)) return this.cache.get(key);

    const p = (async () => {
      try {
        const tex = await this.textureLoader.loadAsync(url);
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        if (repeat) {
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(repeat[0], repeat[1]);
        }
        tex.needsUpdate = true;
        this.stats.tex++;
        return tex;
      } catch (_) {
        this.stats.failed++;
        return null;
      }
    })();

    this.cache.set(key, p);
    return p;
  }

  /* ------------------------- audio ------------------------- */

  /**
   * Optional file-backed sound. Returns an HTMLAudioElement or null.
   * The synthesised Web Audio path in AudioManager does not depend on this.
   */
  async loadAudio(url) {
    if (this.audioCache.has(url)) return this.audioCache.get(url);
    if (!(await this.exists(url))) return null;

    return new Promise((resolve) => {
      try {
        const a = new Audio(url);
        a.preload = 'auto';
        a.addEventListener('canplaythrough', () => { this.stats.audio++; resolve(a); }, { once: true });
        a.addEventListener('error', () => resolve(null), { once: true });
        setTimeout(() => resolve(null), 4000);
      } catch (_) {
        resolve(null);
      }
    });
  }

  /* ------------------------- boot sequence ------------------------- */

  /**
   * Load every optional asset referenced by ASSETS.
   *
   * Strategy:
   *   1. If ./assets/manifest.json exists, trust it and only touch the files
   *      it lists. A missing file simply is not in the manifest, so a fully
   *      procedural build performs ZERO network requests and logs zero 404s.
   *   2. If the manifest is missing or unparseable, fall back to HEAD-probing
   *      every configured URL (correct, but noisier).
   *
   * Resolved values are cached; failures resolve to null and never reject.
   */
  async preloadOptional() {
    const loaded = { gltf: {}, hdr: null, source: 'probe' };

    const manifest = await this._loadManifest();
    if (manifest) loaded.source = 'manifest';

    const glbKeys = ['station', 'platform', 'train', 'rifle', 'pistol', 'shotgun', 'enemy', 'sakura', 'props'];

    // Decide the candidate set up front, so we never probe a known-absent file.
    const candidates = manifest
      ? glbKeys.filter((k) => manifest.models.includes(k))
      : glbKeys;
    const wantHdr = manifest ? manifest.hdr.length > 0 : true;

    await Promise.all(
      candidates.map(async (k) => {
        const url = ASSETS[k];
        if (!url) return;
        const scene = await this.loadGLTFScene(url);
        if (scene) loaded.gltf[k] = scene;
      })
    );

    if (wantHdr && ASSETS.hdr && (await this.exists(ASSETS.hdr))) {
      loaded.hdr = await this.loadHDR(ASSETS.hdr);
    }

    this.resolved = loaded;
    return loaded;
  }

  /** @returns {Promise<{models:string[], hdr:string[]}|null>} */
  async _loadManifest() {
    if (this._manifestPromise === undefined) {
      this._manifestPromise = (async () => {
        const url = ASSET_PATH + 'manifest.json';
        try {
          const res = await fetch(url, { cache: 'no-store' });
          if (!res.ok) {
            console.info(`[AssetManager] No manifest at ${url} (HTTP ${res.status}) → probing URLs instead.`);
            return null;
          }
          const json = await res.json();
          const models = Array.isArray(json.models) ? json.models.filter((x) => typeof x === 'string') : [];
          const hdr = Array.isArray(json.hdr) ? json.hdr.filter((x) => typeof x === 'string') : [];
          console.info(`[AssetManager] Manifest: ${models.length} model(s), ${hdr.length} hdr.`);
          return { models, hdr };
        } catch (err) {
          console.info(`[AssetManager] Manifest unreadable (${err && err.message}) → probing URLs instead.`);
          return null;
        }
      })();
    }
    return this._manifestPromise;
  }
}
