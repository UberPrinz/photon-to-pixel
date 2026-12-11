# AGENTS.md — Photon to Pixel · 光子到像素 仓库开发铁律

> 本文件面向所有冷启动进入本仓库的 **`Codex`** 与 **`agy`** Worker。编码、测试或提交前必须通读并严格遵守；详细架构与里程碑见 [docs/specs/photon_to_pixel_arch.md](docs/specs/photon_to_pixel_arch.md) 与 [docs/plans/photon_to_pixel_arch.md](docs/plans/photon_to_pixel_arch.md)，一手科学依据见 `docs/research/01..04.md`。

---

## 1. 仓库结构与双 Agent 所有权

本仓库为 **npm workspaces** monorepo，严禁跨权私改对端核心模块：

| 路径 / 包名 | 所有权 | 核心职责 |
|---|---|---|
| `packages/lab-contract/` (`@ptp/lab-contract`) | 双方共审（M0 冻结） | 跨模块与跨 Agent 唯一 TypeScript 契约源（`LabManifest`, `RenderSurface`, `GpuHub`, `PixelOp`, `ThemeBlock` 等） |
| `packages/physics/` (`@ptp/physics`) | **`Codex` 专属** | IEEE-754 `Float64` 双精度纯物理/算法内核、`REFERENCE_SHOT`、程序化测试图、`px-ops` 与 `golden/ch01..09.yaml` |
| `packages/shader-kernels/` (`@ptp/shader-kernels`) | **`Codex` 专属** | GLSL ES 3.00 共享数学函数（`ptp_*`）及其 TS 对拍实现与夹具 |
| `site/` | **`agy` 专属** | Astro 7.5 静态 9 章多页站点、原生 TS 运行时、30 台实验台视图、7 座 Anatomy 图解、双语 MDX 正文与 70+ 文献页 |
| `vendor/anatomy-kit/` | **`agy` 维护** | 从 Anatomy 套件（MIT）固定版本拷贝入仓，确保 CI 完全自包含，禁止运行时/CI 依赖仓库外部技能目录 |
| `scripts/` & `tests/` | 按职责协作 | 构建门禁、子集化、Anatomy 审计、E2E 与性能压测脚本 |

---

## 2. 工具链与 `npm workspaces` 铁律（P0 实测锁定）

1. **包管理器统一使用 `npm`（npm workspaces）**：本机环境为 `Node v26.4.0` / `npm 11.17.0`，**仅使用 `npm` 与 `package-lock.json`，严禁引入第三方包管理器命令或非 npm 锁文件**。
2. **强制锁定 `typescript@~6.0.3`**：**严禁升级至 TypeScript 7.x**（与 `@astrojs/check@0.9.12` 存在 `ERESOLVE` peer 依赖冲突）。
3. **Astro 7.5 零警告 KaTeX 预渲染配置**：Astro 7.5 默认 Markdown 处理器为 Sätteri，**必须**显式安装 `@astrojs/markdown-remark@^7.4.0` 并在 `site/astro.config.mjs` 中采用 `unified()` 写法（客户端 0 B KaTeX JS）：
   ```js
   import { defineConfig } from 'astro/config';
   import mdx from '@astrojs/mdx';
   import { unified } from '@astrojs/markdown-remark';
   import remarkMath from 'remark-math';
   import rehypeKatex from 'rehype-katex';

   export default defineConfig({
     output: 'static',
     trailingSlash: 'always',
     build: { format: 'directory' },
     integrations: [mdx()],
     markdown: {
       processor: unified({
         remarkPlugins: [remarkMath],
         rehypePlugins: [[rehypeKatex, { output: 'htmlAndMathml' }]],
       }),
     },
     vite: { worker: { format: 'es' } },
   });
   ```
4. **核心锁定版本**：`astro@^7.5.0`、`@astrojs/mdx@^8.2.0`、`@astrojs/markdown-remark@^7.4.0`、`@astrojs/check@^0.9.12`、`typescript@~6.0.3`、`remark-math@^6.0.0`、`rehype-katex@^7.0.1`、`katex@^0.19.1`、`vitest@^5.1.2`、`playwright@^1.66.0`、`subset-font@^2.10.0`、`lighthouse@^13.8.0`。
5. **标准根目录命令（禁止擅自改名）**：

| 命令 | 用途 |
|---|---|
| `npm run dev` | 启动 Astro 本地开发服 |
| `npm run build` | 生成字体子集、检查图解并构建纯静态 `dist/` |
| `npm run typecheck` | 全仓 `tsc --noEmit` + `astro check`（0 errors / 0 warnings） |
| `npm run lint:arch` | 架构守卫：`packages/physics` 零 DOM 隔离、零 `__stub__`、零硬编码色值 |
| `npm run test:physics` | 运行 `@ptp/physics` 全部 Golden 与单元测试（Vitest） |
| `npm run check:golden` | 校验 `docs/research/01..04.md` 全部 Golden ID 覆盖率 100% |
| `npm run test:shaders` | 运行 `@ptp/shader-kernels` GPU-CPU 对拍与 `GpuHub` 状态隔离测试 |
| `npm run test:integration` | 运行 L1 集成测试（`tokens-contrast`、`lab-manifest`、`lab-store`、`reference-shot`） |
| `npm run check:i18n` | 校验双语词典、MDX 骨架同构与零混译 |
| `npm run check:cites` | 校验 `<Cite>` 完整、文献 ≥ 40（目标 70+）及 `<Formula>` 仅位于 `<Deep>` 内 |
| `npm run check:fonts` | 校验按章标题思源宋体 woff2 子集 ≤ 120 KB/页 |
| `npm run check:budget` | 运行 `size-limit` + `verify-dist.mjs`（纯静态、`PTP_BASE`、分包体积红线） |
| `npm run figures:check` | 校验全部 7 座 Anatomy 图解 `audit passed`、零件数与零硬编码色 |
| `npm run figures:lines` | 校验全部 7 座 Anatomy 图解 Dark/Light 双主题全姿态 `line ends: 0` |
| `npm run posters:capture` | 生成 22 台 WebGL 实验台双主题 AVIF 降级静态图 |
| `npm run test:e2e` | 运行 Playwright L2 功能、无障碍与降级测试 |
| `npm run test:screens` | `[重测·收尾]` 22 页 1440/390 × Dark/Light × zh/en 1×/4× 截屏审校 |
| `npm run bench:perf` | `[重测·收尾]` 纯无头 Metal Chrome 30 台 10 s FPS、DRS 与 22 页首屏可交互 + Lighthouse 13 |

---

## 3. `packages/physics` 与 `packages/shader-kernels` 铁律（`Codex`）

1. **零 DOM 铁律**：`packages/physics/**` 严禁导入或引用 `window`、`document`、`HTMLElement`、`Canvas`、`WebGL`、React 或任何 `site/` 模块，必须纯 Node 与纯浏览器 Worker 均可直接运行。
2. **双精度与单位规范**：标量一律 IEEE-754 `Float64`；导出函数与参数键显式带单位后缀（`_mm`, `_um`, `_nm`, `_deg`, `_s`…）；光学追迹统一右手坐标系（光轴 $+z$ 从左向右，物方 $z<0$，像方 $z>0$）。严禁在物理核中硬编码自然语言句子。
3. **100% Golden 覆盖**：`docs/research/01..04.md` 中每一个 Golden Test Case ID 都必须完整转录进 `packages/physics/golden/ch01..09.yaml` 并 100% 通过。
4. **GLSL 与 CPU 严格对拍**：所有片元数学核沉淀至 `packages/shader-kernels`（`ptp_*`），并配套 TS 参考实现与 `shader-parity` 夹具（8-bit `|Δ| <= 1/255`，float 相对误差 `<= 1e-3`）。`site/` 视觉着色器必须调用 `ptp_*`，严禁自行拷贝或魔改公式。
5. **无 `__stub__` 残留**：过渡期临时桩必须以 `__stub__` 命名，合入前全部替换为真实内核（`lint:arch` 强制拦截）。

---

## 4. WebGL2、Worker 与重型实验台铁律（P1 + P3 实测锁定）

1. **呈现通道锁定**：`GpuHub` 默认使用 **策略 B（`shared-2d`：单页 1 个隐藏 WebGL2 `<canvas>` + `gl.scissor` + 目标 2D 画布 `clearRect` + `ctx2d.drawImage`）**；**策略 C（`dedicated-gl`，LRU 上限 3）** 保留为同一 `RenderSurface` 接口后的自动回退。**禁止恢复策略 A（`OffscreenCanvas + bitmaprenderer`）为默认**。
2. **严禁使用 Anatomy 原生 `kit/gl.mjs` 的 `glLayer`**（它会为每层创建独立 WebGL1 上下文）：必须通过 `site/src/runtime/iso-gl-layer.ts` 复用 `GpuHub`，仅引用 `GLSL_ISO` 字符串与 `glCamera()` 纯函数。
3. **资源与帧率治理**：
   - GPU 记账预算：`full` **192 MB** / `lite` **96 MB**；同帧最多呈现 **3 台画布**；Evicted 释放后记账必须归零（否则报 `ERROR: GPU_LEAK`）。
   - DRS 范围 `[0.5, 1.0]`，指针松手 **200 ms** 后补渲 1 帧满分辨率。
   - 重型卷积（Airy PSF / Seidel PSF）必须查预计算纹理/LUT，严禁在 64-tap 片元循环内每 tap 现场求超越函数。
   - 离屏 1 帧内停渲染；巡游动画默认播放 **2 轮**后自动静止，任何输入立即打断；无输入且非巡游时 rAF 必须完全停止（静止 0 帧）。
4. **Worker 铁律（禁止 `SharedArrayBuffer`）**：GitHub Pages 不支持 COOP/COEP，**严禁使用 `SharedArrayBuffer`**；Worker 池上限 `min(2, hardwareConcurrency - 1)`（至少 1），使用 Transferable `ArrayBuffer` 乒乓 + 同一 `(labId, op)` 最多 1 在途 + 1 待发（覆盖旧待发）。
5. **最重实验台锁定规格**：
   - **`L7.4`（`ch7.lut-isp-pipeline`）**：`1024×768` `RGBA16F` 8-Pass GPU 管线（无浮点缓冲退 `RGBA8`）+ DRS `[0.5, 1.0]`。
   - **`L8.1`（`ch8.hdrplus-merge`）**：**亮度 Y 通道 16×16 2D FFT（`full`: `256×192 → 512×384`，`lite`: `192×144 → 384×288`，`N=8`）+ 色度轻融合**，拖动 Wiener `c`/`σ` 参数时**必须复用缓存的 2D FFT 频谱**；若启用 3-ch 全 RGB，移动 `lite` 档同样锁 `192×144 → 384×288`。

---

## 5. Anatomy 集成、双主题纸面墨色与字体/双语铁律（G2 + P4 锁定）

1. **7 座 Anatomy 图解清单与硬门禁**：
   - M2（4 座）：`fig21-bench`（Figure ≥40）、`fig31-iris`（Hero ≥80）、`fig32-pdaf`（Hero ≥80）、`fig33-ibis`（Hero ≥80）
   - M3（2 座）：`fig42-shutter`（Hero ≥80）、`fig51-cmos`（Hero ≥80）
   - M4（1 座）：`fig94-subpixel`（Figure ≥40）
   - 全部 7 座必须通过 `npm run figures:check`（`audit passed`、零硬编码色值）与 `npm run figures:lines`（Dark/Light 双主题全姿态 `line ends: 0`）。**严禁启用 Anatomy beta 3D 转台模式（`kit/turn.mjs`）**。
2. **WCAG AA 强制覆写**：`site/src/styles/tokens.css` 为唯一设计令牌源，必须覆写 Anatomy 原生低对比色（尤其 `--anatomy-muted` 须从 3.64/3.24:1 提升至 ≥ 4.5:1），卡片角注字号 ≥ `12 px`；`lo`/`faint` 仅作纯装饰并加 `aria-hidden="true"`。全站正文 ≥ 4.5:1，控件/刻度/焦点环 ≥ 3:1。
3. **默认主题与 Light 纸面物理着色**：
   - 首访无 `localStorage['ptp:theme']` 时**默认 Optical Darkroom（`dark`）**，由 `<head>` 内联同步脚本（< 600 B）零 FOUC 恢复。
   - Light 主题所有 WebGL 片元着色器必须经 `site/src/gl/ink.glsl` 的 `ptp_present()` / `inkFor()` 输出：**严禁在 Light 模式使用 `mix-blend-mode: screen`，严禁做 `1.0 - rgb` 简单反色，严禁空域白光晕**。A 类暗盒仪器窗保留 `--surface-cavity` 物理暗腔，B 类叠纸光场按纸面应呈色反解单调预乘墨水。
4. **字体策略（方案 1 · P4 锁定）**：正文用系统无衬线栈（0 B 下载），标题/副标题用思源宋体（Noto Serif SC）按章构建期 `subset-font` 自动子集化 woff2（**单页硬上限 ≤ 120 KB**）+ `@font-face` 度量覆盖 + `<link rel="preload">`，CLS ≤ 0.02。**严禁对中文正文做 Webfont 子集化**。
5. **中英双语与减动效**：
   - 默认中文 `/ch0X-.../`，英文镜像 `/en/ch0X-.../`，切换经 `sessionStorage['ptp:labstate:v1']` 交接实验台参数；`en.ts` 必须 `satisfies Record<keyof typeof zh, string>`；双语 MDX 骨架严格一致，零混译，390/1440 px 零 `[data-fit]` 溢出；`<Formula>` 只能放在 `<Deep>` 内。
   - `prefers-reduced-motion: reduce` 遵守 WCAG 2.3.3：停自动播放与巡游、缓动直达目标，**保留手动拖动控件逐帧更新**。

---

## 6. 浏览器测试铁律（严禁弹出前台 Chrome！）

1. **自动化性能与 GPU 测试**：一律使用 **纯无头 Metal Chrome**（绝不使用 `headless: false` 弹出可见 Google Chrome 窗口抢占桌面）：
   ```ts
   chromium.launch({
     channel: 'chrome',
     headless: true,
     args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
   });
   ```
   每次性能采集前**必须强断言** `WEBGL_debug_renderer_info` 渲染器包含 `Apple`/`Metal` 且**不包含 `SwiftShader`**。
2. **首屏可交互（`PERF-03`）采集规范**：必须执行 **1 次预热（丢弃）+ 5 次冷缓存取 P50**（`10 Mbps / 40 ms RTT / 1× CPU`），并异步执行 Lighthouse 13（禁止在同进程托管静态 HTTP 服务时同步 `execFileSync('lighthouse')` 阻塞事件循环）。
3. **可见浏览器人工/视觉审校**：凡需打开可见浏览器做交互排查、4× 视觉复核或页面观察，**一律使用 `ego-browser`（ego lite，`~/.local/bin/ego-browser`）**，严禁拉起前台 Google Chrome。

---

## 7. 里程碑提交与审查纪律

- 精确暂存变更文件（禁止 `git add -A` 带入 `.figures-preview/` 或临时文件），遵循 Conventional Commits（如 `feat(physics): ...`, `feat(ch02): ...`, `docs(arch): ...`）。
- **中间里程碑（M0–M4）** 只跑 L0 静态检查 + 本里程碑定向快测，通过并提交 commit 即交付汇报；**严禁在中间里程碑插入代码审查或提前跑全量 `[重测·收尾]` 压测**。
- **M5 统一收尾**：集中跑 1 次全量 L0–L3（含 `test:screens` 与 `bench:perf`），再交由**独立只读 `Codex`** 完成累计 diff R1/R2 审查，收敛后汇总 MR 就绪并移交主人 G3 真机验收。
