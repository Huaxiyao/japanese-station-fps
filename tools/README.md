# 开发期验证脚本

这些脚本是**开发工具**，不是游戏运行的一部分。删掉整个 `tools/` 目录游戏照常运行。

游戏本体只需要：`index.html` + `serve.js` + `vendor/` + `src/` + `assets/manifest.json`。

> `puppeteer-core` 是唯一的 devDependency，装在 `node_modules/` 里，占体积较大。
> 只需要玩游戏的话可以直接删掉 `node_modules/` 和 `package.json`。

---

## 前置

```bash
npm i -D puppeteer-core   # 只需一次
node serve.js 3003        # 另开一个终端
```

脚本会驱动系统已安装的 Chrome（`C:\Program Files\Google\Chrome\Application\chrome.exe`），
默认参数。改机器的话直接编辑脚本顶部的 `CHROME` 常量。

---

## 脚本一览

| 脚本 | 作用 |
|---|---|
| `check-syntax.js` | 30 个 ESM 模块逐个语法校验（自动转 `.mjs` 临时副本，绕开 CJS 误报） |
| `check-mesh-calls.js` | 解析每个 `mesh(geometry, material, opts)` 调用的实参，捕捉「把尺寸当材质」这类运行时才会炸的错误 |
| `test-e2e.js` | **主验收**：29 项端到端检查，覆盖渲染、输入、战斗、敌人、火车、任务流程、画质切换、resize |
| `test-look.js` | 8 个固定机位截图 + 相机位姿日志 + 渲染统计（调画面时用这个，比 e2e 快） |
| `test-lighting.js` | 光照运行时诊断：激活了几盏灯、各自距离/强度、曝光、Bloom 参数 |
| `test-ablate.js` | 消融实验：base / noBloom / noShadow / hemiX3 / noDyn / envX3 六种条件对比截图，定位「哪里黑」 |
| `test-net.js` | 抓取所有非 2xx 请求与失败请求 |

截图输出在 `test-artifacts/`。

---

## 关键用法

### 改完画面先跑这个

```bash
node test-look.js http://localhost:3003/ v9
```

日志会打出每个机位的玩家坐标 —— **如果 y 在两次采样之间自己往下掉，说明着地判定漏了位置吸附**，
这是 Three.js FPS 最难查的一类 bug（不报错、`grounded` 还是 true、人却慢慢沉进地板）。

### 画面太暗 / 某个区域黑

```bash
node test-ablate.js
```

一次给出六张同机位对比图，直接看出是 Bloom、阴影、半球光、点光还是环境贴图的问题。
注意脚本会先把相机冻结（切 `PAUSED`）再截图，否则各模式之间玩家还在模拟，图不可比。

### 跑完整验收

```bash
node test-e2e.js
```

需要 5–10 分钟（无 GPU 时 Chrome 走 SwiftShader 软件渲染，只有 1–3 fps）。
所有时间相关的断言都等**游戏内时钟**而不是墙钟时间，否则测的是渲染器不是游戏。

---

## 已知的环境限制

- 无头 Chrome 拿不到 pointer lock，游戏会用 `input.locked` 门控输入。
  测试脚本用 `page.evaluate(() => { window.__game.input.locked = true })` 绕过。
- 无头下测 WebGL 画布亮度会得到全 0（没开 `preserveDrawingBuffer`）。
  亮度只能靠截图肉眼判断，别用 `drawImage` 采样。
