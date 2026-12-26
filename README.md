# JAPANESE STATION — TACTICAL FPS

<p align="center">
  <a href="https://huaxiyao.github.io/japanese-station-fps/">
    <img src="https://img.shields.io/badge/Play_Online-GitHub_Pages-2EA44F?logo=githubpages&logoColor=white" alt="Play Online" />
  </a>
  <img src="https://img.shields.io/badge/WebGL2-Three.js_r170-000000?logo=threedotjs&logoColor=white" alt="Three.js WebGL2" />
  <img src="https://img.shields.io/badge/External_Assets-Zero_(100%25_Procedural)-7F52FF" alt="100% Procedural" />
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-orange" alt="License: MIT" />
  </a>
</p>

> ▶️ **浏览器在线试玩（GitHub Pages）**：https://huaxiyao.github.io/japanese-station-fps/

<p align="center">
  <img src="./docs/screenshots/scene-platform.png" alt="Station Platform" width="48%" />
  <img src="./docs/screenshots/combat.png" alt="Combat" width="48%" />
</p>

一个可以直接在浏览器里跑的**第一人称射击游戏**：夜晚的日本现代铁路车站 —— 电影级光照、PBR 材质、程序化 HDR 环境、Bloom 后期、三把程序化建模武器、粒子特效、敌人 AI、动态电车进站事件、全套实时合成音频。

**零外部资源。** 所有几何体、纹理、HDR 环境贴图和音效都是运行时程序化生成的 —— 不用下载任何 `.glb` / `.hdr` / `.mp3`，不联网，不 404，不依赖 Node.js / Webpack / React。

---

## 运行

**双击文件夹里的 `StartGame.bat` 就行。** 整个项目自包含在这一���文件夹内，不需要装任何东西。

启动器会自动：找运行时（Node.js，没有就用 Python）→ 在 3000–3009 里挑一个空闲端口 → 起服务器 → **等服务器真的监听上了再打开浏览器**（不会出现 ERR_CONNECTION_REFUSED）。

游戏期间那个黑色窗口要留着，关掉它或按 `Ctrl+C` 就停服务。

### 手动

```bash
cd japanese-station-fps
node serve.js 3004 --open      # --open 会自动开浏览器
```

`--open` 可省略，端口参数可换，缺省 3003。没有 Node.js 时用 `python -m http.server 3004`。

浏览器需求：**WebGL 2**（Chrome/Edge 56+、Firefox 51+、Safari 15+），需开启硬件加速。首屏会花几秒生成程序化纹理和 HDR 环境，属正常。

---

## 文件夹结构

```
japanese-station-fps\        ← 整个游戏，双击 StartGame.bat 即可
├── StartGame.bat           一键启动器
├── serve.js                本地静态服务器
├── index.html              入口
├── README.md               本文件
├── favicon.svg
├── assets\                 可选外部素材目录（本版本为空）
│   └── manifest.json
├── vendor\                 本地化的 three.js r170
├── src\                    游戏代码（31 个 ESM 模块）
├── tools\                  开发期验证脚本（删掉不影响游戏）
└── docs\screenshots\       场景截图
```

---

## 操作

| 按键 | 功能 |
|---|---|
| `W` `A` `S` `D` | 移动 |
| `Shift` | 奔跑（消耗体力） |
| `Space` | 跳跃 |
| `Ctrl` / `C` | 蹲下 |
| 鼠标左键 / 右键 | 射击 / 瞄准 |
| `R` | 换弹 |
| `1` `2` `3` | 步枪 / 手枪 / 霰弹枪 |
| `F` | 性能面板（FPS / Draw Call / 三角面） |
| `M` | 静音 |
| `L` | 切换中 / 英 |
| `Esc` | 暂停 |

任务：清除 12 名敌兵，分 3 波。第 2 波开始时必定触发一次电车进站事件。

**敌人怎么出现** —— 每波在玩家**前方 11–24 米的弧形扇区**内随机生成，扇区中心对准你的朝向。
这样既不会贴脸刷，也不会刷到身后或视野外。参数在 `ENEMY.spawn`：

```js
spawn: {
  minRadius: 13, maxRadius: 24,   // 必须小于 hearingDistance(26)，否则敌人察觉不到你
  arc: Math.PI * 0.62,            // 约 ±56°，不能超出水平视野
  edgeBias: 0.3,
}
```

暗处敌人额外有一盏跟随最近目标的弱补光，保证 20 米内轮廓可辨。

---

## 语言

**默认简体中文。** 开始界面可切换 English，游戏中按 `L` 随时切换，选择记在 `localStorage`。

文案字典在 **`src/ui/i18n.js`**，两边各一份字符串表 + `{占位符}` 插值。改文案不用碰任何逻辑代码：

```js
zh: { 'ctl.fire': '射击', 'mission.waveIncoming': '敌对目标接近 ×{n}' }
```

HTML 里的静态文案挂 `data-i18n="key"`；JS 里用 `t('key', { n: 5 })`。

**场景里的日文不翻译** —— 发车牌、站台号、便利店招牌、站名牌、电车目的地屏、广播语音，这些是世界观的一部分。翻译掉就把这个游戏毁掉了。`i18n.js` 顶部有说明。

---

## 目录

```
index.html              入口：importmap + HUD + 各界面
serve.js                本地静态服务器（支持 node serve.js [port] --open）
StartGame.bat           一键启动器（双击即可）
favicon.svg
assets/manifest.json    可选资产清单（本版本为空 → 全程序化，零 404）
vendor/                 本地化的 three.js r170（无需联网）
src/
├── main.js             WebGL2 检查 → 可选资产 → 构建
├── Game.js             装配全部子系统 + 主循环 + 任务状态机
├── core/               Config（★ 全部可调参数）/ Utils / Input / AssetManager / Debug
├── render/             Renderer / Environment（程序化 HDR）/ Lighting / PostFX
├── world/              ProceduralTextures / Materials / Signage / Station /
│                       Props / ConvenienceStore / Train / Sakura / WeaponModels
├── player/             Player / Weapon / Combat
├── ai/                 Enemy / EnemyManager
├── fx/                 ParticleManager / CameraRig
├── audio/              AudioManager（Web Audio 实时合成）
└── ui/                 style.css / i18n（★ 界面文案）/ HUD / Screens
```

---

## 调参

全部集中在 **`src/core/Config.js`**，改完刷新即可。

**敌人数量 / 难度**
```js
waves: [
  { count: 4, elite: 0, delay: 0.0,  label: 'WAVE 1', jp: '第一波' },
  { count: 4, elite: 1, delay: 7.5,  label: 'WAVE 2', jp: '第二波' },
  { count: 4, elite: 2, delay: 7.5,  label: 'WAVE 3', jp: '第三波' },
],
types: { grunt: { hp: 100, damage, accuracy, ... }, elite: { ... } },
spawnPoints: [ /* 刷怪坐标 */ ],
```

**武器伤害 / 射速 / 后坐力 / 弹匣**
```js
magSize: 30, rpm: 680, damage: 26, headMult: 2.9, legMult: 0.72,
spread: 0.0032, reloadTime: 2.05,
recoil: { kick: 0.0175, pitch: 0.0125, recovery: 9.5, shake: 0.32 },
```

**玩家速度 / 体力 / 生命** — `PLAYER`

**画质档位** — 启动界面直接选 `LOW / MEDIUM / HIGH / ULTRA`，对应 `QUALITY`（阴影贴图尺寸、花瓣数、贴花上限、点光数量、像素比上限）。低于 34 FPS 自动降档（`GAME.autoQuality` 可关）。

**世界尺寸 / 电车 / 樱花区** — `WORLD`

---

## 换成真实资产

代码已完整支持，放进去就用，程序化 fallback 自动让位。

1. 丢文件进 `assets/models/`、`assets/hdr/`、`assets/textures/`、`assets/audio/`
2. 在 **`assets/manifest.json`** 登记，避免 404：
   ```json
   { "models": ["train", "rifle", "enemy"], "hdr": [] }
   ```
   支持的 key：`station` `platform` `train` `rifle` `pistol` `shotgun` `enemy` `sakura` `props`

删掉 manifest 也能跑（退回逐个 URL 探测），只是控制台会多几条 404。

- **枪械 GLB** — 自动缩放到 0.62 参考长度并对齐到握把原点、枪管指向 `-Z`（`WeaponModels.js` 的 `normalizeGLTFWeapon`）
- **敌人 GLB** — 建议带骨骼并含 `idle`/`walk`/`run`/`attack`/`hit`/`death` 动画
- **HDR** — 等距柱状投影；放进去自动替代程序化夜城环境并走 PMREM 预过滤
- **音频** — `assets/audio/*.wav` 存在时优先用文件，否则始终用 Web Audio 合成，两套并存

---

## 性能

目标桌面 Chrome/Edge 60 FPS。

**静态合批**（`src/render/StaticBatcher.js`）—— 场景里上千个小道具（售货机零件、长椅木条、灯带、扶手、闸机面板）原本每一个都是独立网格，也就是独立 draw call。启动时按「材质 + 贴图」分桶合并，Station 从 338 个网格降到 31 个。

> 贴图必须参与分桶 key：两张各有独立 CanvasTexture 的站牌如果只按材质分桶，会合到一起然后显示对方的文字。

**投影体裁剪** —— 合并后仍有 394 个投影体，而半径小于 0.55m 的小物件在 2048² 阴影图上几乎不可见，却各要一次完整 draw。小物件直接退出阴影 pass。

**武器视model** —— 146 个网格，而且挂在相机里 0.5m 处，投影会在世界地面留下一大块移动的阴影。直接关掉投影并退出视锥剔除。

**其他** —— `InstancedMesh` 用于枕木/货架商品/冰柜饮料/树冠/拾花池；粒子全部走 `THREE.Points` + 自定义 shader + 对象池（运行时零 Mesh 创建）；仅主光投影；点光按距离动态提升；HDR 只生成一次；电车不可见时整棵子树跳过渲染。

实测（HIGH 画质）：**draw call 1118 → 593**，网格 2270 → 1242，投影体 869 → 394。

按 `F` 看实时 Draw Call / 三角面 / 纹理数 / Shader 数。

---

## 排查

| 现象 | 原因 |
|---|---|
| 黑屏 + 提示 WebGL 2 不可用 | 浏览器未开硬件加速 |
| 控制台 404 | manifest 被删了会退回探测模式，属预期行为，不影响运行 |
| 没声音 | 需先有点击交互（浏览器自动播放策略）；`M` 切静音 |
| 帧率低 | 切 LOW/MEDIUM；确认硬件加速已开 |

---

## 许可

所有资产均为程序化生成或原创，未使用任何第三方品牌或素材。便利店「駅市場 / STATION MARKET」为虚构品牌。
