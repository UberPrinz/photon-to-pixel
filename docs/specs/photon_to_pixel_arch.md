# Photon to Pixel · 光子到像素 — 正式技术架构方案

> **交付分级**：**L 级**（高复杂度全链路交互科普静态站点，覆盖双 Agent 并行研发、三引擎同源渲染与多轮出版级视觉精雕）  
> **文档状态**：**正式定版（Finalized / 可实施）** — G1 产品定位、G2 全部架构裁决与 M0 前置预研（P0–P4）均已通过实测并拍板锁定。  
> **比较基线**：仓库 `main@82eaaf9`（含 `README.md`、`.gitignore` 与 4 份一手调研档案 `docs/research/01..04.md`，无既有源码）；交付排期见 [docs/plans/photon_to_pixel_arch.md](../plans/photon_to_pixel_arch.md)。

一句话目标：构建一座纯静态、零后端、中英双语、光学暗室（Dark）/瑞士暖纸（Light）双主题的现代数字相机全链路交互科普出版站点，基于 **Astro 7.5 纯静态 9 章多页架构 + 原生 TypeScript 实验台运行时**，以单一双精度物理与 GLSL 数学内核同源驱动 9 大篇章、30 个三引擎实验台与 7 座 Anatomy 等轴测精密图解，实现零基础读者 10 秒直觉秒懂与一手文献级严谨性的统一。

---

## 1. 需求与验收

**目标**：完整呈现“光子离开光源 → 复合镜头光学 → 对焦与防抖 → 测光与快门 → CMOS 光电转换 → RAW ISP 前端 → 色彩重建 → 计算摄影 HDR 与色调映射 → 编码压缩与屏幕发光重归人眼”的 9 章物理闭环，交互质感与版面品质对标 Bartosz Ciechanowski / Apple / Linear。

**范围**：
- **纯静态 9 章多页出版站点**（中英镜像各 11 页：封面与总目录 `/`、9 章独立路由 `/ch01-light-vision/` … `/ch09-codec-display/`、参考文献页 `/references/` 及 `/404.html`），辅以跨文档 View Transitions、下一章预取及 `sessionStorage` 跨语种实验台参数无感交接。
- **双轨分层阅读与文献索引**：默认层零公式阻塞，10 秒直觉可读；可折叠“硬核层”承载构建期静态预渲染 KaTeX 公式（客户端 0 B KaTeX JS）、工程权衡与站末 ≥ 40 条（目标完整收录调研库 70+ 去重条目）一手权威文献及反向链接。
- **30 个三引擎同源实验台**（覆盖 4 份调研全部蓝图，含 21 台 WebGL2、7 座 Anatomy 等轴测剖面［5 Hero + 2 Figure］、8 台 Worker 像素计算），每台均配备 2–3 个一键复现经典现象预设与复位按钮。
- **双主题与双语**：首次访问默认 **Optical Darkroom（Dark 光学暗室）**，`<head>` 同步阻塞脚本零闪烁恢复；支持一键切换 **Swiss Warm Paper（Light 瑞士暖纸）**，Light 模式 WebGL 采用纸面物理墨色契约（禁 `screen`、禁简单反色）；中英双语（默认中文）100% 完整镜像切换。
- **可实施范围**：本方案覆盖 Ch.1–Ch.9 全量功能、物理与着色器内核、三引擎运行时、7 座 Anatomy 图解及 L0–L4 验收体系，全部模块均为已定稿可实施范围，无阻塞待定项。
- **交付计划**：见 [docs/plans/photon_to_pixel_arch.md](../plans/photon_to_pixel_arch.md)（M0–M5 分里程碑交付）。

**不做（明确排除）**：
- 不建设后端服务、用户账号、评论区、在线遥测、CMS、PWA 离线缓存或云端真实 RAW 文件上传解码。
- 不引入重型前端 UI 框架（React/Vue/Svelte 岛屿）或重型 3D 引擎（Three.js / Babylon.js）。
- 不启用 Anatomy beta 3D 转台模式（`kit/turn.mjs`，移动端实测 13–20 fps，与帧率目标冲突）。
- 不做商业器材评测库、商业 LUT 商店或中英文以外的语种；跳过 Figma 设计稿，改用代码原型 + 1×/4× 截图闭环审校。

### 1.1 用户视角 SMART 验收标准

| 需求与类型 | 条件与触发行为 | 用户视角可验证的通过标准（SMART） |
|---|---|---|
| **九章全链路无跳步闭环**（功能 · `REQ-01`） | 桌面（1440×900）与移动（390×844）从封面、侧栏目录或章末导航进入任意章节并按 Ch.1→Ch.9 顺序阅读 | 9 章按序闭合串联，所有上一章/下一章与目录锚点返回 HTTP 200 且一次点击直达目标小节；Ch.1 引入的参考拍摄参数（50 mm f/2 Double-Gauss、全画幅 4.3 µm、14-bit、ISO 100 等，单一事实源 `REFERENCE_SHOT`）在 Ch.9 回顾卡逐项回显一致，且读者修改光圈/快门/ISO/白平衡后在 Ch.9 同步回显 |
| **双轨分层阅读与权威文献索引**（功能 · `REQ-02`） | 冷打开任意章节；随后用鼠标或键盘展开“硬核层”并点击文献角标 | 默认首屏可见的 `.katex` 公式数为 `0`，每节直觉叙事 10 秒可读懂；点击或按 `Enter` 在 `< 100 ms` 内无布局抖动展开硬核层，呈现完整公式、工程权衡与角标；点击角标跳转 `/references/#ref-<id>` 并支持回链至引用章节；文献页收录 ≥ 40 条（目标 ≥ 70 条去重一手文献）；任何未解析引用或落于 `<Deep>` 外的 `<Formula>` 均阻塞构建 |
| **30 个三引擎同源物理实验台**（功能 · `REQ-03`） | 逐一加载全部 30 个实验台（超额满足 ≥ 24 台下限），拖动控件、点击预设与复位按钮 | 每个实验台控件变更后，图解/解剖几何、WebGL2/Canvas 画面与精密等宽读数均由 `@ptp/physics` 同一纯函数驱动，在下一帧同步更新且 DOM 读数字符串与 `format(derive(params))` 完全一致；SSR 默认读数与运行时首帧读数一致；每台提供 2–3 个一键预设与 1 个复位按钮，点击复位精确恢复默认参数与读数 |
| **暗室/暖纸双主题零闪烁切换与无障碍对比度**（功能＋无障碍 · `REQ-04`） | 首次访问（无 `localStorage`）、刷新页面及反复点击顶栏主题按钮 | 首访默认呈现 Optical Darkroom（Dark）；刷新与首屏绘制零白屏/反色闪烁（`<head>` 同步恢复 `ptp:theme`）；切换主题时页面与全部可见画布在同一帧换色（混合态 ≤ 1 帧 / 16.7 ms）；Light 模式 WebGL 遵循纸面物理墨色与暗腔承托契约（无反色脏灰、无空域白光晕）；全站正文与信息文字对比度 ≥ 4.5:1，控件/刻度/标注 ≥ 3:1（WCAG 2.2 AA） |
| **中英双语 100% 完整镜像切换**（功能 · `REQ-05`） | 默认访问中文页面，在任意章锚点与已调参实验台点击语言开关切换至英文及切回 | 跳转至镜像 URL（`/ch0X-.../#anchor` ↔ `/en/ch0X-.../#anchor`）并通过 `sessionStorage` 保留视口内实验台参数；UI 词典与 9 章正文 100% 对齐，零缺失 key、零未译残留（英文页零非术语 CJK，中文页零整句未译英文）；390 px 与 1440 px 下全部带 `data-fit` 的按钮、标签、读数框无截断溢出（`scrollWidth <= clientWidth + 1`） |
| **无 WebGL2、Context 丢失、减动效降级与键盘可达**（功能＋无障碍 · `REQ-06`） | 禁用 WebGL2、注入 `WEBGL_lose_context`、开启 `prefers-reduced-motion: reduce` 或仅用键盘操作 | 无 WebGL2 时全部 21 台 GL 实验台呈现对应主题的构建期高清 AVIF 静态图，控件与实时读数仍由 CPU 驱动工作，纯 SVG/C2D 实验台完全可交互；Context 丢失后 1 帧内切静态图，3 s 内恢复并还原画面，60 s 内丢失 ≥ 2 次则本会话稳定降级为 `static`；减动效遵循 WCAG 2.3.3，关闭自动播放与巡游动画、缓动直达目标，保留手动输入逐帧响应；全流程 `pageerror = 0`、`console.error = 0`；全部控件 `Tab`/`Arrow`/`Enter`/`Space` 可达且焦点环对比度 ≥ 3:1 |
| **双精度物理核 Golden 单测与 GPU-CPU 一致性**（质量 · `REQ-07`） | 运行物理学单测套件、覆盖率门禁与着色器对拍测试 | 4 份调研文档（`docs/research/01..04.md`）中的全部 Golden Test Cases（ID 覆盖率 100%）在 IEEE-754 `Float64` 下 100% 通过（按各用例 `tol_rel`/`tol_abs` 或默认 `1e-6`、8-bit 精确匹配）；`@ptp/shader-kernels` 每个 `ptp_*` GLSL 函数均配对拍夹具，8-bit 显示误差 `|Δ| ≤ 1/255`，float 中间量相对误差 ≤ `1e-3` |
| **交互帧率、资源治理与离屏/静止零空转**（性能 · `PERF-01`） | ① 桌面 1440×900 连续拖动每台实验台主控件 10 s；② 移动仿真 390×844（DPR 3 + CDP 4× CPU 节流）同操作 10 s；③ 超载压测与滚离/静止观测 | 纯无头 Metal Chrome（断言非 `SwiftShader`）下：桌面帧间隔 P95 ≤ 18 ms（≥ 55 fps），移动 4× 仿真 P95 ≤ 33.3 ms（≥ 30 fps）；每页活跃 WebGL2 上下文默认恒为 `1`（回退策略 ≤ 3），同帧最多呈现 `3` 画布，GPU 记账上限 `full 192 MB / lite 96 MB` 超限时按 LRU 静默淘汰离屏台并核对归零；超载时 DRS 在 `[0.5, 1.0]` 动态降分辨率保帧率并在松手 200 ms 后补全满分辨率；离屏 1 帧内停帧，无交互且巡游结束后（巡游默认播 2 轮自动停止）静止 3 s 内渲染帧数为 `0` |
| **7 座 Anatomy 几何零穿模与多端视觉零错位**（质量 · `PERF-02`） | 运行 7 座 Anatomy 构建审计、双主题全姿态线端检查及 1440/390 双主题双语 1×/4× 截图 | 全部 7 座图解（5 Hero ≥ 80 零件，2 Figure ≥ 40 零件）`--audit` 输出 `audit passed`（穿模/松端/折叠/深度序错误 = 0）；`lines.mjs` 在 Dark/Light 双主题及全部静止/预设姿态输出 `line ends: 0`；全站 22 页无横向滚动条（`scrollWidth <= innerWidth`）、文字包围盒零重叠、`console.error = 0`、`pageerror = 0` |
| **纯静态轻量化首屏与字体子集化门禁**（性能 · `PERF-03`） | 构建 `dist/` 并在桌面冷缓存（10 Mbps / 40 ms RTT / 1× CPU）下加载全部 22 页 | `dist/` 零服务端入口，支持根路径与子路径（`PTP_BASE=/photon-to-pixel/`）直接部署 GitHub Pages / Cloudflare Pages；外壳 JS gzip ≤ 45 KB、单章首屏前 JS ≤ 60 KB、单台实验台 chunk ≤ 80 KB、首屏总 JS ≤ 250 KB（设计目标 ≤ 150 KB）；视口外实验台不在首屏请求；单页标题思源宋体 woff2 子集 ≤ 120 KB，折叠态 KaTeX 数学字体首屏下载 = 0 B；首屏可交互（1 次预热丢弃 + 5 次冷缓存取 P50）≤ 1.5 s，CLS ≤ 0.02，Lighthouse 13 TBT ≤ 150 ms |

### 1.2 已锁定测量口径

| 指标 | 已定版自动化测量口径 |
|---|---|
| **首屏可交互（替代已废弃 TTI）** | 1 次预热导航丢弃 + 5 次冷缓存（`Network.setCacheDisabled: true`，CDP 桌面 `10 Mbps / 40 ms RTT / 1× CPU`）取 **P50**；单次取值 = 同时满足三条件的最早时刻：① LCP 已发生；② 外壳打出 `performance.mark('ptp:interactive')`（目录/主题/语言/首屏控件事件就绪）；③ 此后 `1,000 ms` 内无 `> 50 ms` 长任务。并附 Lighthouse 13 桌面 `TBT ≤ 150 ms` 辅门禁 |
| **首屏 JS 与字体字节数** | Playwright 记录 `ptp:interactive` 前完成的 `script`（gzip `encodedBodySize` ≤ 250 KB，目标 ≤ 150 KB）与 `font`（单页 ≤ 120 KB，折叠态 KaTeX 字体 = 0 B）响应总和 |
| **交互帧间隔与 GPU 真实性** | 统一在**纯无头 Metal Chrome**（`headless: true`, `channel: 'chrome'`, `--headless=new --use-gl=angle --use-angle=metal --ignore-gpu-blocklist`）执行；测前强断言 `WEBGL_debug_renderer_info` 渲染器含 `Apple`/`Metal` 且**不含 `SwiftShader`**；注入独立 rAF 采样器统计首个 `pointermove` 至第 10 s 帧间隔（弃首间隔）的 P50/P95/P99。**严禁**以 `headless: false` 弹出可见 Google Chrome 窗口抢占桌面；需可见浏览器人工/视觉检查时一律改用 **`ego-browser`**（`~/.local/bin/ego-browser`） |
| **移动性能门禁边界** | L3 自动化硬门禁为移动 4× CPU 节流仿真（`390×844`、DPR 3）；因 CDP CPU 节流不节流主机 GPU 与 Dedicated Worker（P3 实证），真实 iPhone/Android/Safari 流畅度归入 L4 补充验收，同时重型像素台（`L8.1`）已按 4× 真实算力折算锁定规格 |

---

## 2. 业界方案调研与选型依据

围绕 6 个关键架构决策开展业界调研与本地实测（工具链版本于 2026-12-11 经本机 `Node v26.4.0` / `npm 11.17.0` 实装验证）：

| 候选方案与复用方式 | 可复用能力、适配成本与适用边界 | 成熟度及关键假设证据 | 来源及版本 | 取舍依据 |
|---|---|---|---|---|
| **Astro 7.5（`output: 'static'`）+ MDX + 原生 TS 实验台运行时**（直接复用） | 构建期把 MDX 编译为纯静态 HTML + 构建期调用 `@ptp/physics` 写入 SSR 默认读数；控件为原生 `<input>`/`<button>`，运行时零 VDOM 直接写 DOM/Ref；原生静态多页路由 + 跨文档 View Transitions + 下一章 `<link rel="prefetch">` | **已有充分证据（P0 实测 PASS）**：`astro@7.5.0`、`@astrojs/mdx@8.2.0`、`@astrojs/markdown-remark@7.4.0` 静态构建 9 页仅 `290 ms`，首屏外部 JS 基线低至 ~0–45 KB gzip；须锁定 `typescript@~6.0.3` 避开 TS 7.x 与 `@astrojs/check@0.9.12` 冲突 | Astro 7.5.0、Vite 8.4.2、P0 实测报告（2026-12-11） | **采用（G2 拍板）**：单章 HTML 仅 15–25 KB gzip，彻底消除 15 万字长卷 DOM 累积与整页 React 水合基线（~90 KB gzip），换页自动回收页面内存，SEO 与锚点分享显著更优 |
| Vite + React 19 单页长卷 / Next.js / SvelteKit / Eleventy（备选对比） | React 19 便于状态管理与 Anatomy React 封装；单页长卷无换页中断 | 成熟，但 React 运行时基线挤占首屏预算，30 台实验台长卷驻留需额外实现章节虚拟卸载，且中英双语单页或原地切语会放大载荷 | React 19 / Next.js / SvelteKit 官方文档（2026-12） | **排除**：Astro 静态多页 + 原生 TS 控件在首屏体积、内存隔离与零 JS 可读性上压倒性胜出 |
| **KaTeX 构建期预渲染**（`@astrojs/markdown-remark@7.4.0` `unified()` + `remark-math` + `rehype-katex` `{ output: 'htmlAndMathml' }`）（适配复用） | 客户端 **0 B KaTeX JS**，仅加载 ~7.8 KB gzip CSS；折叠态 `<details>` 实测触发 **0 B** 数学字体下载；含 MathML 供读屏；各浏览器像素一致 | **已有充分证据（P0 + P4 实测 PASS）**：Astro 7.5 默认 Markdown 换为 Sätteri，显式采用 `unified()` 后 `astro check` 与 `astro build` 零错误零警告 | `katex@0.19.1`, `rehype-katex@7.0.1`, `remark-math@6.0.0`, P0 实测（2026-12-11） | **采用（G2 + P0 锁定）**：相比客户端 KaTeX/MathJax 省 ~280 KB JS，硬核层展开耗时 < 2 ms |
| **方案 1 字体策略：正文系统无衬线 + 标题思源宋体（Noto Serif SC）按章构建期自动子集化**（`subset-font@2.10.0` + `@font-face` 度量覆盖 + `preload`） | 正文零字体下载；每章仅提取标题/副标题实际用字生成独立 woff2（Ch.2 187 字仅 `85.9 KB`），硬门禁 ≤ 120 KB/页；度量覆盖实现 CLS `0.00000` | **已有充分证据（P4 实测 PASS）**：10 Mbps/40 ms RTT 首屏可交互 P50 = `220 ms`（距 1.5 s 红线 6.8× 余量），Lighthouse 13 = `100` / TBT `0 ms`；整章子集（891 字 `398.8 KB`）实测超标 | `subset-font@2.10.0`, Noto Serif CJK SC, P4 实测（2026-12-11） | **采用（G2 + P4 锁定）**：兼顾“精装出版”标题气质与极速首屏；全站系统字体留作一键零风险退路；严禁正文做中文 Webfont 子集化 |
| **策略 B（`shared-2d`）：单页共享隐藏 WebGL2 `<canvas>` + `gl.scissor` + `ctx2d.drawImage` 子矩形拷贝**（跨行业借鉴 + 必要轻量自研 `GpuHub`）；**策略 C（`dedicated-gl`，LRU ≤ 3）** 为同接口自动回退 | 每页恒定 `1` 个 WebGL2 Context，彻底免疫 8–16 上下文硬上限；自然嵌入 Anatomy `back SVG → <canvas> → front SVG` 三层夹心，无 fixed Canvas 滚动脱节；程序/光谱 LUT 全页共享 | **已有充分证据（P1 实测 PASS）**：Chrome 桌面/移动 4× P95 = `16.7 / 16.8 ms`，WebKit 桌面/多尺寸 P95 = `18.0 / 18.0 ms`，多尺寸切换开销 `0.0 ms`，Dark/Light 像素差 MAE = `0.0000 / 255`，Context 丢失恢复 `34.2 ms`（Chrome）/ `9 ms`（WebKit） | P1 实测报告（Chrome Metal M4 + Playwright WebKit 27.2，2026-12-11） | **采用策略 B 为默认、策略 C 为回退（G2 + P1 锁定）**：明确淘汰策略 A（`OffscreenCanvas + bitmaprenderer`），因其在异尺寸画布下每次 resize 重分配导致 Chrome `7.6 ms` 抖动、WebKit 多尺寸跌至 `25 ms` (40 fps) |
| **专用 Worker 池 + Transferable `ArrayBuffer` 乒乓 + 最新任务覆盖队列**（必要轻量自研 `pixel-client` / `pixel-worker`） | 零 `SharedArrayBuffer` 依赖（兼容 GitHub Pages 无 COOP/COEP 限制）；零复制转移缓冲所有权；主线程长任务恒为 `0` | **已有充分证据（P3 实测 PASS）**：L8.1 HDR+ 拖动期间帧间隔 P95 = `16.8 ms`、主线程 >50 ms 长任务 = `0` | MDN Transferable、P3 实测（2026-12-11） | **采用（G2 + P3 锁定）**：自研强类型 RPC 约 120 行，优于已停滞更新的 `comlink` |
| **Anatomy Kit 固定版本迁入 `vendor/anatomy-kit/` + Node 构建期生成 SVG + `IsoGlLayer` 适配器**（适配复用） | 直接复用 `iso-kit.mjs`/`lathe.mjs`/`tube.mjs`/`audit.mjs`/`lines.mjs`/`capture.mjs`/`drive.mjs`；同一份 SVG 靠 `--anatomy-*` CSS 变量适配双主题；禁用原生 `kit/gl.mjs` 的 `glLayer`（独立 WebGL1），仅复用 `GLSL_ISO` 与 `glCamera()` 接入 `GpuHub` | **已有充分证据（已核实源码与对比度）**：实测发现原生 `--anatomy-muted` 仅 `3.64:1`（Dark）/ `3.24:1`（Light），必须由站点 `tokens.css` 覆写达标 WCAG AA | `~/.agents/skills/anatomy/`（MIT），2026-12 源码与对比度实测 | **采用（G2 锁定）**：保证 CI 可复现与 7 座图解 100% `audit passed` + `line ends: 0` |
| **npm workspaces（锁定）** + Vitest 5.1 + Playwright 1.66 + axe-core + Lighthouse 13.8 + size-limit | 本机已实测 `Node v26.4.0` / `npm 11.17.0` 全链路零额外依赖；纯无头 Metal Chrome 测真 GPU 性能 | **已有充分证据（P0 + P2 实测 PASS）**：3 次独立 10 s rAF 测量 `CV = 0.00%` | P0/P2 实测（2026-12-11） | **采用（P0 锁定）**：本机零第三方包管理器依赖，全仓库统一 `npm` 避免工具链分裂 |

---

## 3. 前置预研实测与准出结论（P0–P4 全部 PASS）

全部 5 项 M0 前置技术预研已于 2026-12-11 在独立隔离工作区（`shenyue/spike-m0-p1-p4`）基于真实工具链与 Apple M4 Metal GPU / Playwright WebKit 27.2 实跑完成，**零估算、零阻塞残留**（详表见 `.dev-flow/spikes/p1_p4_report.md`）：

| 预研项 | 待验证假设 | 核心实测证据（2026-12-11） | 准出状态 | 对正式架构的锁定结论 |
|---|---|---|---|---|
| **P0 工具链版本锁** | Astro 7.5 + MDX + KaTeX + TS + Vitest + Playwright 无冲突构建 | 发现两项真实坑位：① `typescript@7.0.2` 与 `@astrojs/check@0.9.12` 发生 `ERESOLVE` 冲突；② Astro 7.5 默认切换 Sätteri 需显式引入 `@astrojs/markdown-remark@7.4.0`。锁定 `typescript@~6.0.3` + `unified()` 后 `astro check`/`astro build`/`vitest` 零报错零警告 | **已通过（PASS）** | 锁定 `astro@^7.5.0`、`@astrojs/mdx@^8.2.0`、`@astrojs/markdown-remark@^7.4.0`、`@astrojs/check@^0.9.12`、`typescript@~6.0.3`（禁 TS 7.x）、`katex@^0.19.1`、`vitest@^5.1.2`、`playwright@^1.66.0`、`subset-font@^2.10.0`、`lighthouse@^13.8.0`；包管理器统一 **npm workspaces** |
| **P1 共享 WebGL2 呈现通道** | 共享单上下文 + 夹层合成在 Chrome & WebKit 达到 55/30 fps、零像素偏色、零切尺寸卡顿 | 3 画布 × 64-tap Airy PSF 纹理卷积实测：**策略 B (`shared-2d`)** Chrome 桌面/移动 4× P95 = `16.7/16.8 ms`，WebKit 桌面/多尺寸 P95 = `18.0/18.0 ms`，呈现 P95 `0.2 ms`（Chrome）/ `0.0 ms`（WebKit），多尺寸切换 `0.0 ms`，Dark (`screen`) & Light (`inkFor` normal premul) 与直出策略 C 像素差 **MAE = `0.0000/255`**，Context 恢复 `34.2 ms`/`9 ms`；策略 A (`offscreen-bitmap`) 异尺寸切换 Chrome 抖动 `7.6 ms`、WebKit 跌至 `25 ms` (40 fps) | **已通过（PASS）**<br>（真机 Safari 归 L4 补测） | 默认锁定 **策略 B（`shared-2d`）**；同 `RenderSurface` 接口保留 **策略 C（`dedicated-gl`，LRU ≤ 3）** 作自动回退；淘汰策略 A；重型 PSF 卷积严禁每 tap 现场求超越函数，必须走预计算纹理/LUT |
| **P2 性能测量链路可信度** | 自动化性能采集命中真 GPU、低方差、不抢占桌面焦点 | 纯无头 Metal Chrome（`--headless=new --use-gl=angle --use-angle=metal --ignore-gpu-blocklist`）命中 `ANGLE Metal Renderer: Apple M4`（非 `SwiftShader`）；3 次独立 10 s rAF 空白页与 P1 页 P95 恒为 `16.7 ms`（**`CV = 0.00%`** ≤ 5%）；Lighthouse 13.8.0 实跑 TBT = `0 ms`；首跑存在冷启动抖动（`388 ms` vs `224/212 ms`） | **已通过（PASS）** | 自动化性能门禁统一走**纯无头 Metal Chrome**（零弹窗）；首屏可交互口径锁定“1 次预热丢弃 + 5 次冷缓存取 P50”+ Lighthouse 13 TBT ≤ 150 ms；可见视觉检查统一改用 **`ego-browser`** |
| **P3 重型实验台移动 4× 压测** | `L7.4` ISP 8-Pass 与 `L8.1` HDR+ Worker FFT 满足移动 30 fps 与 ≤ 400 ms 松手补全 | **`L7.4`** (`1024×768` RGBA16F 8-Pass)：桌面/移动 4× P95 = `16.8 / 16.7 ms`（PASS）；**`L8.1`**（Transferable 乒乓，零 SAB）：1-ch `256×192 → 512×384` (`N=8`) 预览 P95 `11.1 ms`、补全 `227.5 ms`（含 50% Hann 重叠 `306.2 ms`）、长任务 `0`（PASS）；3-ch 全 RGB `512×384` 补全 `480.3 ms` 超标，降档 `192×144 → 384×288` 降至 `257.4 ms`；另实证 CDP 4× 节流不作用于 Worker 与 GPU | **已通过（PASS）** | `L7.4` 锁 `1024×768` RGBA16F（无浮点缓冲退 `RGBA8`）+ DRS `[0.5, 1.0]`；`L8.1` 锁 **亮度 Y 通道 16×16 2D FFT + 色度轻融合 + 拖动 Wiener 参数时缓存 2D FFT 频谱**（`full` 档 `256×192 → 512×384`，`lite` 档 `192×144 → 384×288`，`N=8`；若开 3-ch RGB `lite` 档同锁 `192×144 → 384×288`） |
| **P4 中文字体子集化** | 标题思源宋体按章子集化不拖累首屏与 CLS | Ch.2 真实骨架页实测：**方案 1（标题 187 字子集）** = `85.9 KB`（≤ 120 KB），外部 JS `0 B`，HTML gzip `15.1 KB`，KaTeX 字体首屏 `0 B`，10 Mbps/40 ms RTT 首屏可交互 P50 = `220 ms`（≤ 1.5 s），CLS = `0.00000`（≤ 0.02），Lighthouse Performance = `100` / TBT = `0 ms`；对照整章子集（891 字）达 `398.8 KB` 超标 | **已通过（PASS）** | 锁定 **方案 1**：正文系统无衬线 + 标题思源宋体按章构建期 `subset-font` 自动子集化（CI 硬门禁 ≤ `120 KB`/页）+ `@font-face` 度量覆盖 + `preload` |

---

## 4. 目标架构与影响范围

### 4.1 系统分层与双 Agent 协作边界

系统划分为三个独立运行/构建边界：**构建期流水线**（Node 20.10+ / npm workspaces，产出纯静态 `dist/`）、**静态托管**（GitHub Pages / Cloudflare Pages，零后端）与**浏览器运行时**（每章独立多页主线程 + Dedicated Worker 线程池）。仓库所有权按双 Agent 清晰隔离：
- **`Codex` 专属所有权**：`packages/physics/`（纯双精度物理/算法内核 + Golden 测试）与 `packages/shader-kernels/`（GLSL ES 3.00 数学核 + GPU-CPU 对拍夹具）；
- **`agy` 专属所有权**：`site/`（Astro 页面/组件、双主题样式、双语 MDX 叙事、三引擎运行时、30 台实验台视图、7 座 Anatomy 图解）与 `vendor/anatomy-kit/`、`scripts/` 视觉/静态门禁；
- **双方共审锁定**：`packages/lab-contract/`（跨边界唯一 TypeScript 类型事实源，M0 冻结）。

> 箭头语义说明：实线箭头 `-->` 表示静态模块依赖、同步调用或直接数据读写；虚线箭头 `-.->` 表示构建产物产出、部署分发或浏览器按需异步加载/消息投递。分层仅用于归类职责，不强制逐层转发（例如实验台 `manifest.derive` 在构建期与运行时均直接调用 `@ptp/physics`）。

```mermaid
flowchart TB
    subgraph BUILD["构建期系统 · Node 20.10+ · npm workspaces"]
        direction TB
        subgraph B1["内容与单一事实源 · site/src/"]
            MDX["content/chapters/{zh,en}/ch01..09.mdx · 双语正文"]
            REFS["content/references.yaml · 70+ 一手文献"]
            GLOSS["content/glossary.yaml · 双语术语表"]
            I18N["i18n/{zh,en}.ts · 强类型 UI 词典"]
        end
        subgraph B2["物理与着色器内核 · packages/ · Codex"]
            PHYS["packages/physics · Float64 纯函数与参考参数 SSOT"]
            GOLD["packages/physics/golden/*.yaml · 全量 Golden 用例"]
            GLK["packages/shader-kernels · GLSL ES 3.00 数学库与对拍夹具"]
            CON["packages/lab-contract · 跨 Agent 共享契约 · 共审"]
        end
        subgraph B3["构建与自动化门禁 · scripts/"]
            ASTRO["astro build · unified() KaTeX 预渲染 + SSR 默认读数"]
            FONTS["scripts/build-fonts.mjs · 按章标题思源宋体子集 <=120KB"]
            FIGB["site/src/figures/*/build.mjs · 7 座 Anatomy + auditOrExit"]
            POST["scripts/capture-posters.mjs · 21 台双主题 AVIF 降级图"]
            CHK["scripts/check-*.mjs + verify-dist.mjs · i18n/文献/Golden/预算"]
        end
        VEND["vendor/anatomy-kit · 固定版本 MIT 套件"]
        DIST[("dist/ · 纯静态多页产物")]
    end

    HOST["静态托管 · GitHub Pages / Cloudflare Pages · 无后端"]

    subgraph BROWSER["浏览器运行时 · 每个章节页"]
        direction TB
        subgraph R1["呈现层 · 构建期预渲染 HTML"]
            PAGE["章节 HTML · 正文/折叠硬核层/原生控件/SSR 读数/内联 SVG/AVIF"]
            HEADJS["head 同步内联脚本 (600B 内) · 零 FOUC 主题恢复"]
        end
        subgraph R2["应用编排与治理层 · site/src/runtime/ · agy"]
            SHELL["shell.ts · 目录/主题/双语镜像跳转/参考参数/View Transitions"]
            LRT["lab-runtime.ts · 7态生命周期/错误边界/能力分级"]
            SCHED["scheduler.ts · 单一 rAF 循环 + DRS + 离屏零空转"]
            STORE["lab-store.ts · 参数校验/派生读数/预设与巡游"]
            LOGM["log.ts · 200条环形日志 + window.__ptp 钩子"]
        end
        subgraph R3["按需懒加载实验台 chunk · site/src/labs/{labId}/ · agy"]
            MAN["manifest.ts · 参数/读数/预设/derive"]
            VIEW["view.ts · 画面渲染与 DOM Ref 更新"]
        end
        subgraph R4["三引擎渲染层 · site/src/runtime/ & gl/ · agy"]
            GPU["gpu-hub.ts · 默认 shared-2d / 回退 dedicated-gl + LRU 记账"]
            ISO["iso-live.ts + iso-gl-layer.ts · Anatomy 动态部件与 GLSL_ISO"]
            C2D["canvas2d.ts · 高精光谱/MTF/PTC/直方图/1D剖面"]
            PXC["pixel-client.ts · Worker RPC + 最新任务覆盖队列"]
        end
        subgraph WK["Dedicated Worker 池 · min(2, cores-1)"]
            PXW["pixel-worker.ts · Transferable 乒乓 + FFT/HDR+/DCT/统计"]
        end
        LS[("localStorage · ptp:theme / ptp:chain:v1 / ptp:deep")]
        SS[("sessionStorage · ptp:labstate:v1 / ptp:caps:v1")]
    end

    MDX & REFS & GLOSS & I18N & CON --> ASTRO
    PHYS -->|"构建期 derive() 写入 SSR 默认读数"| ASTRO
    GOLD -->|"vitest 断言"| PHYS
    VEND --> FIGB
    FIGB -->|"内联 SVG 字符串"| ASTRO
    MDX --> FONTS
    FONTS -.->|"按章 woff2"| DIST
    ASTRO -.->|"HTML / CSS / JS chunks"| DIST
    POST -.->|"posters/<labId>-{dark,light}.avif"| DIST
    CHK -->|"校验产物与源码"| DIST
    DIST -.->|"静态部署"| HOST
    HOST -.->|"HTTP GET"| PAGE

    HEADJS -->|"只读 ptp:theme (默认 dark)"| LS
    PAGE --> SHELL
    SHELL -->|"IntersectionObserver 预加载"| LRT
    LRT -.->|"dynamic import()"| MAN
    LRT -->|"createLabStore"| STORE
    LRT -->|"mount(ctx)"| VIEW
    LRT -->|"register / requestFrame"| SCHED
    SCHED -->|"render(frame)"| VIEW
    VIEW -->|"store.set(patch)"| STORE
    STORE -->|"manifest.derive(params)"| MAN
    MAN -->|"纯函数求值"| PHYS
    VIEW -->|"acquireSurface / program / texture"| GPU
    GPU -->|"注入 ThemeBlock + ink.glsl + ptp_*"| GLK
    VIEW -->|"translateAlong 写属性"| ISO
    ISO -->|"IsoGlLayer"| GPU
    VIEW --> C2D
    VIEW -->|"submit(job)"| PXC
    PXC -.->|"postMessage + transfer ArrayBuffer"| PXW
    PXW -->|"调用图像纯函数"| PHYS
    LRT & GPU & PXC -->|"结构化事件"| LOGM
    SHELL -->|"读写偏好与参考参数"| LS
    LRT & SHELL -->|"能力缓存与跨语种交接"| SS
```

### 4.2 源码目录结构（npm workspaces 定版规划）

当前基线 `main@82eaaf9` 尚未包含源码，以下为定版仓库目录树与明确所有权：

```text
photon-to-pixel/
├── package.json                          # npm workspaces: ["packages/*", "site"]，统一脚本入口
├── tsconfig.base.json                    # 严格锁 typescript@~6.0.3（严禁 TS 7.x）
├── eslint.config.mjs                     # 架构守卫：packages/physics 禁 DOM/React/WebGL；禁 __stub__
├── AGENTS.md                             # 冷启动 Codex / agy 仓库开发铁律
├── vendor/
│   └── anatomy-kit/                      # 固定版本迁入 anatomy/{kit,scripts} + VERSION 记录
├── packages/
│   ├── lab-contract/                     # 【双方共审 · M0 冻结】@ptp/lab-contract 唯一类型事实源
│   │   └── src/index.ts
│   ├── physics/                          # 【Codex 专属】@ptp/physics，纯 TS Float64，零 DOM/WebGL
│   │   ├── src/
│   │   │   ├── chain/reference-shot.ts   # REFERENCE_SHOT 单一事实源
│   │   │   ├── data/                     # CODATA/CIE 1931/Stockman-Sharpe/SCHOTT/JPEG Annex K
│   │   │   ├── patterns/                 # 程序化测试图生成器 (Siemens Star, Bayer, Neon HDR, 4:2:0)
│   │   │   ├── optics/                   # Ch.1–Ch.2 (Planck, Fresnel, HVS, Double-Gauss, Seidel, Coating, Airy/MTF)
│   │   │   ├── camera/                   # Ch.3–Ch.5 (DoF, Iris, PDAF/CDAF, IBIS, Exposure, Shutter, CMOS, EMVA 1288)
│   │   │   ├── isp/                      # Ch.6–Ch.7 (BLC, DPC, Mesh LSC, GIC, GAT, AWB, Demosaic, CCM, 3D LUT, ISP 8-Step)
│   │   │   ├── display/                  # Ch.8–Ch.9 (HDR+ FFT/Wiener, Bilateral/USM, TMO/AgX/ACES, YCbCr, JPEG DCT, GainMap, Subpixel)
│   │   │   └── px-ops.ts                 # Worker 像素算子统一分发表与强类型参数定义
│   │   ├── golden/                       # ch01.yaml .. ch09.yaml（100% 覆盖 docs/research/01..04 全部 GTC）
│   │   └── test/golden.spec.ts           # Vitest 统一 Golden 测试引擎
│   └── shader-kernels/                   # 【Codex 专属】@ptp/shader-kernels，GLSL ES 3.00 数学库 + TS 对拍
│       ├── src/                          # optics/, camera/, isp/, display/ 对应 ptp_*.glsl + index.ts
│       └── test/parity-fixtures.ts       # 每个 ptp_* 函数的对拍测试夹具与扫描清单
├── site/                                 # 【agy 专属】Astro 7.5 静态站点与运行时
│   ├── astro.config.mjs                  # output:'static' + mdx() + unified(remarkMath, rehypeKatex)
│   ├── public/
│   │   ├── fonts/                        # 构建期脚本生成的按章 Noto Serif SC woff2 子集
│   │   └── posters/                      # 构建期生成的 21 台 GL 实验台 {dark,light}.avif 降级图
│   └── src/
│       ├── styles/                       # tokens.css（SSOT + WCAG AA 覆写 --anatomy-*）, darkroom.css, warmpaper.css, typography.css
│       ├── gl/                           # ink.glsl (ptp_present / inkFor), theme-ubo.glsl
│       ├── runtime/                      # shell.ts, lab-runtime.ts, scheduler.ts, lab-store.ts, gpu-hub.ts, iso-live.ts, iso-gl-layer.ts, canvas2d.ts, pixel-client.ts, pixel-worker.ts, log.ts
│       ├── figures/                      # 7 座 Anatomy 图解: fig21-bench, fig31-iris, fig32-pdaf, fig33-ibis, fig42-shutter, fig51-cmos, fig94-subpixel
│       ├── labs/                         # 30 个实验台目录 <labId>/{manifest.ts, view.ts, *.glsl}
│       ├── content/
│       │   ├── chapters/{zh,en}/         # ch01..ch09.mdx（双语骨架严格同构）
│       │   ├── references.yaml           # 70+ 去重一手权威文献单一事实源
│       │   └── glossary.yaml             # 合并调研 01–04 去重术语表
│       ├── i18n/                         # zh.ts（键源）+ en.ts（satisfies Dict<typeof zh>）
│       ├── components/                   # Lab.astro, Deep.astro, Formula.astro, Cite.astro, Term.astro, Val.astro, Figure.astro, TopBar.astro, TocNav.astro, ChapterNav.astro
│       └── pages/                        # index.astro, [chapter].astro, references.astro, en/..., 404.astro
├── scripts/                              # 构建、子集化、审计与门禁脚本
│   ├── build-fonts.mjs
│   ├── check-figures.mjs
│   ├── check-figures-lines.mjs
│   ├── capture-posters.mjs
│   ├── check-i18n.mjs
│   ├── check-cites.mjs
│   ├── check-golden-coverage.mjs
│   ├── check-no-stubs.mjs
│   └── verify-dist.mjs
└── tests/
    ├── integration/                      # L1: lab-manifest, tokens-contrast, reference-shot, lab-store, gpu-hub-isolation, shader-parity
    ├── e2e/                              # L2: toc, chapter-chain, chain-echo, dual-track, references, labs, presets, theme, a11y, locale, layout, fallback, reduced-motion, context-loss, keyboard, idle, bundle, screens
    └── perf/                             # L3 [重测·收尾]: fps.spec.ts, load.spec.ts（纯无头 Metal Chrome + Lighthouse 13）
```

### 4.3 路由拓扑、状态所有权与跨语种交接

**多页静态路由**（`trailingSlash: 'always'`，`build.format: 'directory'`，中英各 11 页 = 22 页 + `404.html`）：

| 中文路径（默认） | 英文镜像路径 | 内容范围 |
|---|---|---|
| `/` | `/en/` | 封面 Hero、9 章总目录、参考拍摄参数卡（`REFERENCE_SHOT`） |
| `/ch01-light-vision/` | `/en/ch01-light-vision/` | 第 1 章：光与人眼视觉（`L1.1`–`L1.2`） |
| `/ch02-lens-optics/` | `/en/ch02-lens-optics/` | 第 2 章：复合镜头光学与像差（`L2.1`–`L2.5`，含 `Fig 2.1`） |
| `/ch03-aperture-af-is/` | `/en/ch03-aperture-af-is/` | 第 3 章：光圈、自动对焦与五轴防抖（`L3.1`–`L3.3`，含 `Fig 3.1`–`3.3`） |
| `/ch04-exposure-shutter/` | `/en/ch04-exposure-shutter/` | 第 4 章：测光、曝光等效与快门物理（`L4.1`–`L4.3`，含 `Fig 4.2`） |
| `/ch05-cmos-sensor/` | `/en/ch05-cmos-sensor/` | 第 5 章：CMOS 像素堆栈与 EMVA 1288（`L5.1`–`L5.2`，含 `Fig 5.1`） |
| `/ch06-raw-isp-frontend/` | `/en/ch06-raw-isp-frontend/` | 第 6 章：RAW 域前端预处理（`L6.1`–`L6.3`） |
| `/ch07-color-reconstruction/` | `/en/ch07-color-reconstruction/` | 第 7 章：白平衡、去马赛克、CCM 与 3D LUT（`L7.1`–`L7.4`） |
| `/ch08-computational-hdr/` | `/en/ch08-computational-hdr/` | 第 8 章：计算摄影、HDR+、降噪锐化与色调映射（`L8.1`–`L8.4`） |
| `/ch09-codec-display/` | `/en/ch09-codec-display/` | 第 9 章：编码压缩、Gain Map 与屏幕发光闭环（`L9.1`–`L9.4`，含 `Fig 9.4`） |
| `/references/` | `/en/references/` | 全站 70+ 去重一手权威参考文献与章节回链索引 |

- **锚点稳定性**：所有锚点均语言无关，小节 `#s-2-3`、实验台 `#lab-ch2-raytrace-double-gauss`、硬核层 `#deep-2-3-snell`、可选预设深链 `#lab-ch2-raytrace-double-gauss?preset=cat-eye`。
- **流畅翻页增强**：启用跨文档 View Transitions（`@view-transition { navigation: auto; }`），每章注入下一章 `<link rel="prefetch">`，章末“下一章”承接卡维持叙事连贯。

**状态与存储所有权表**：

| 状态 | 所有者 | 持久化位置 | 约束与读写规则 |
|---|---|---|---|
| 主题偏好 | `shell.ts`（首帧由 `<head>` 内联脚本只读） | `localStorage['ptp:theme']` | `'dark' \| 'light'`；**首访无记录时默认 `'dark'`（Optical Darkroom）** |
| 全局硬核层默认开关 | `shell.ts` | `localStorage['ptp:deep']` | `'0' \| '1'`；默认 `'0'`（折叠，保证默认层零公式） |
| 跨章参考拍摄参数 | 默认值 SSOT：`packages/physics/src/chain/reference-shot.ts`；用户覆写：`shell.ts` | `localStorage['ptp:chain:v1']` | 仅允许覆写 `fNumber`、`shutter_s`、`iso`、`wbK` 四字段，越界丢弃并记 warn |
| 每台参数与派生读数 | `lab-store.ts`（每台独占实例） | 内存；语言切换时临时写入 `sessionStorage['ptp:labstate:v1']` | 唯一可写入口 `LabStore.set()`；交接读取后即刻删除，TTL 10 min |
| 能力分级探测结果 | `lab-runtime.ts` | `sessionStorage['ptp:caps:v1']` | 会话内仅探测一次 WebGL2，避免反复创建/销毁上下文 |
| GPU 资源与共享上下文 | `gpu-hub.ts`（每页单例） | 仅主线程内存 | 全部纹理/FBO/缓冲强制按 `labId` 记账，Evicted 时核对归零 |
| Worker 缓存源图与频谱 | `pixel-worker.ts` | 仅 Worker 内存 | 按 `assetKey` 缓存源图与 `L8.1` 2D FFT 频谱，实验台 `dispose` 时释放 |

### 4.4 30 个实验台与 7 座 Anatomy 图解 SSOT 清册

引擎缩写：`GL` = WebGL2（`GpuHub`）；`ISO` = Anatomy 等轴测 SVG；`C2D` = Canvas 2D / SVG 精密曲线；`PX` = Dedicated Worker 像素计算。

| 短码 | 规范 `LabId` | 章 | 实验台名称 | 引擎组合 | 计算放置与性能规格 | 配套物理模块 (`@ptp/physics`) | 对应 Anatomy 图解（目录 / 级别） |
|---|---|---|---|---|---|---|---|
| `L1.1` | `ch1.blackbody-spectrum` | 1 | 黑体熔炉与光谱乘积台 | `C2D` | 主线程 `derive`（Planck/CIE 380–780 nm / 1 nm） | `optics/blackbody`, `optics/fresnel` | — |
| `L1.2` | `ch1.cones-metamerism` | 1 | 视网膜三锥与同色异谱 | `GL + C2D` | 主线程 `derive`；GPU CIE 马蹄图 | `optics/hvsColorimetry` | — |
| `L2.1` | `ch2.pinhole-lens` | 2 | 小孔到透镜光学导轨台 | `ISO + C2D` | 主线程 `derive` | `optics/pinhole` | `fig21-bench`（`Fig 2.1` · Figure ≥40 零件） |
| `L2.2` | `ch2.raytrace-double-gauss` | 2 | 6 片 Double-Gauss 光线追迹 | `GL + C2D + PX` | 主线程追迹；密集点列图放 `PX` (`raytrace.spot`) | `optics/doubleGauss`, `optics/raytrace` | — |
| `L2.3` | `ch2.seidel-workshop` | 2 | Seidel 像差与非球面/APO 工坊 | `GL` | GPU 预计算 PSF 纹理卷积；主线程波前 RMS | `optics/seidel` | — |
| `L2.4` | `ch2.coating-ghost` | 2 | 薄膜干涉镀膜与鬼影实验室 | `C2D + GL` | 主线程 2×2 特征矩阵 × 301 波长 | `optics/thinFilm` | — |
| `L2.5` | `ch2.airy-mtf` | 2 | 艾里斑、衍射极限与 MTF | `GL + C2D` | 主线程 MTF；GPU LUT 采样 Airy PSF | `optics/diffractionMtf` | — |
| `L3.1` | `ch3.iris-bokeh` | 3 | 虹膜光圈、星芒与散景 | `ISO + GL + PX` | 光圈多边形 256² FFT 放 `PX` (`fft2d.magnitude`) | `camera/apertureDof` | `fig31-iris`（`Fig 3.1` · Hero ≥80 零件） |
| `L3.2` | `ch3.pdaf-cdaf` | 3 | Dual-Pixel PDAF vs CDAF | `ISO + GL + C2D` | 主线程；`IsoGlLayer` 双光锥夹层 | `camera/afPdafCdaf` | `fig32-pdaf`（`Fig 3.2` · Hero ≥80 零件） |
| `L3.3` | `ch3.ibis-stage` | 3 | 五轴 IBIS 磁浮与抖动模拟 | `ISO + GL` | 主线程；GPU 运动拖影 | `camera/ibisOis` | `fig33-ibis`（`Fig 3.3` · Hero ≥80 零件） |
| `L4.1` | `ch4.metering-equivalence` | 4 | 中灰测光与画幅等效天平 | `C2D` | 主线程 `derive` | `camera/exposureIso` | — |
| `L4.2` | `ch4.focal-plane-shutter` | 4 | 双帘幕狭缝、EFCS 与闪光同步 | `ISO + C2D` | 主线程；等轴测双帘幕与 24 mm 狭缝扫描图 | `camera/shutterKinematics` | `fig42-shutter`（`Fig 4.2` · Hero ≥80 零件） |
| `L4.3` | `ch4.rolling-global` | 4 | 卷帘果冻、频闪与全局快门 | `GL + C2D` | GPU 逐行时序光栅 + 读出波形图 | `camera/shutterKinematics` | — |
| `L5.1` | `ch5.pixel-stack-cds` | 5 | BSI CMOS 纵剖面与 4T-APS+CDS | `ISO + GL + C2D` | 主线程；`IsoGlLayer` 硅层穿透光夹层 + 势阱时序图 | `camera/cmosPixel` | `fig51-cmos`（`Fig 5.1` · Hero ≥80 零件） |
| `L5.2` | `ch5.dcg-ptc` | 5 | 双原生 ISO (DCG) 与 EMVA 1288 PTC | `GL + C2D` | 主线程曲线；GPU 哈希 RNG 噪点样张 | `camera/emva1288` | — |
| `L6.1` | `ch6.black-level` | 6 | 黑电平显微镜 | `C2D + PX` | `PX` (`blc.average`, `stats.histogram`) | `isp/blc` | — |
| `L6.2` | `ch6.raw-frontend` | 6 | DPC / Mesh LSC / GIC 体检室 | `GL + C2D + PX` | GPU 显示；四角 σ 统计放 `PX` (`stats.cornerSigma`) | `isp/dpc`, `isp/lsc`, `isp/gicAnscombe` | — |
| `L6.3` | `ch6.anscombe` | 6 | Anscombe 方差稳定器 (GAT) | `C2D` | 主线程 1D 方差曲线与灰阶噪点带 | `isp/gicAnscombe` | — |
| `L7.1` | `ch7.awb-magenta` | 7 | 白平衡陷阱与粉红高光解剖台 | `GL + C2D + PX` | GPU WB；Minkowski 统计放 `PX` (`stats.minkowski`) | `isp/awb` | — |
| `L7.2` | `ch7.demosaic-arena` | 7 | 去马赛克四档擂台与 2D 频谱 | `GL + C2D + PX` | GPU 4 算法实时分屏；2D FFT 频谱放 `PX` (`demosaic.fft`) | `isp/demosaic` | — |
| `L7.3` | `ch7.ccm-noise` | 7 | CCM 矩阵与噪声爆炸天平 | `GL + C2D` | 主线程 `Σm²` 与 CIE 三角；GPU CCM | `isp/colorMatrix` | — |
| `L7.4` | `ch7.lut-isp-pipeline` | 7 | 3D LUT 立方体与 8 步 ISP 总装台 | `GL + C2D` | **P3 锁定**：`1024×768` RGBA16F 8-Pass（33³ 四面体 LUT）+ DRS `[0.5, 1.0]`；探针像素走 CPU 真值 | `isp/lut3d`, `isp/ispPipeline` | — |
| `L8.1` | `ch8.hdrplus-merge` | 8 | HDR+ 多帧对齐与 Wiener 频域融合 | `C2D + PX` | **P3 锁定**：`PX` (`hdrplus.merge`) **Y 亮度通道 16×16 2D FFT + 色度轻融合 + 频谱缓存**（`full: 256×192→512×384`, `lite: 192×144→384×288`, `N=8`） | `display/hdrMerge` | — |
| `L8.2` | `ch8.bilateral-usm` | 8 | 高斯 vs 双边滤波 + USM 光晕 | `GL + C2D` | GPU 2D 滤波；主线程 1D 亮度剖面 | `display/denoiseSharpen` | — |
| `L8.3` | `ch8.gamma-bits` | 8 | 线性光 vs Gamma 比特分配与 18% 中灰 | `C2D` | 主线程 `derive` | `display/toneMapping` | — |
| `L8.4` | `ch8.tmo-arena` | 8 | Tone Mapping 竞技场 (ACES vs AgX) | `GL + C2D` | GPU HDR 霓虹场景；主线程 S 曲线 | `display/toneMapping` | — |
| `L9.1` | `ch9.ycbcr-subsampling` | 9 | YCbCr 分离与 4:2:0 红蓝文字破绽 | `GL + C2D` | GPU 采样 + 8× 放大镜 | `display/ycbcrSubsample` | — |
| `L9.2` | `ch9.dct-jpeg` | 9 | 8×8 DCT 64 基函数与 JPEG 量化 | `C2D + PX` | 单块主线程秒算；整图 256² 放 `PX` (`jpeg.image`) | `display/jpegDct` | — |
| `L9.3` | `ch9.gainmap-hdr` | 9 | UltraHDR Gain Map 自适应提亮 | `GL + C2D` | GPU ISO 21496-1 Gain Map 合成 + 探针 | `display/gainMap` | — |
| `L9.4` | `ch9.display-microscope` | 9 | LCD vs OLED 子像素与蓝噪抖动 | `GL + ISO` | GPU 40× 子像素光栅 + 蓝噪声 | `display/displaySubpixel` | `fig94-subpixel`（`Fig 9.4` · Figure ≥40 零件） |

> 汇总：共 **30 台实验台**（`GL` 21 台、`ISO` 7 座 Anatomy 图解［5 Hero + 2 Figure］、`PX` 8 台）。测试图像源默认 100% 由 `packages/physics/src/patterns/` 程序化生成（零外部大光栅图，任意放大无锯齿）；若确需实拍素材，限定 CC0、≤ 512×384、half-float 二进制并懒加载。

### 4.5 实验台生命周期、帧调度、GPU 治理与双主题物理渲染

**1. 7 态实验台生命周期（状态所有者：`site/src/runtime/lab-runtime.ts`）**：

```mermaid
stateDiagram-v2
    [*] --> Dormant: 构建期 HTML 外壳 + SSR 读数 + AVIF 降级图
    Dormant --> Loading: IntersectionObserver 距视口 <= 1 屏
    Loading --> Ready: 动态 import 与 view.mount() 成功
    Loading --> Fallback: CHUNK_LOAD 重试 1 次失败 或 NO_WEBGL2
    Ready --> Active: 与视口相交
    Active --> Suspended: 离开视口（1 帧内停渲染，保留 GPU 资源）
    Suspended --> Active: 重新与视口相交
    Suspended --> Evicted: 距视口 > 3 屏 或 GpuHub 预算超限 LRU 淘汰
    Evicted --> Loading: 再次接近视口按配方重建（LabStore 参数保留）
    Active --> Fallback: LAB_EXCEPTION / SHADER_COMPILE / CONTEXT_LOST
    Suspended --> Fallback: CONTEXT_LOST
    Fallback --> Loading: webglcontextrestored 且 60s 内丢失 < 2 次
    Fallback --> [*]: 页面卸载
```

**2. 单一 rAF 调度、DRS 与资源预算（已锁定值）**：
- **单一 rAF 循环（`scheduler.ts`）**：每页全局仅 1 个 `requestAnimationFrame`。仅当存在 `Active` 且 `needsFrame() === true` 的实验台时运行；无待渲染台或 `document.hidden === true` 时立即停止 rAF（**静止 0 帧**）。同一帧内按“正在交互 > 距视口中心最近”最多呈现 **3 个画布**，其余可见台降频轮转。
- **巡游动画收敛规则**：预设/引导巡游仅在 `Active`、非 `reducedMotion`、无用户输入时播放，默认播放 **2 轮后自动静止**，任何指针/键盘输入立即打断巡游，确保长期停留零空转。
- **动态分辨率（DRS）**：单画布渲染比例 `scale ∈ [0.5, 1.0]` × `min(devicePixelRatio, dprCap)`（`full` 档 `dprCap = 1.5`、`lite` 档 `dprCap = 1.25` 且起始 `scale = 0.75`）。连续 30 帧 P90 超过目标（`full` 16.7 ms / `lite` 33.3 ms）时 `scale *= 0.85`；连续 120 帧 P90 < 70% 目标时 `scale *= 1.1`（上限 1.0）；指针松手 `200 ms` 后补渲 1 帧满分辨率。
- **能力分级（启动探测一次，写入 `sessionStorage['ptp:caps:v1']`）**：
  - `full`：有 WebGL2、`hardwareConcurrency >= 4`、非 coarse 指针 → GPU 预算 **192 MB**、DPR ≤ 1.5、L8.1 `256×192 → 512×384`；
  - `lite`：有 WebGL2、coarse 指针或 `deviceMemory <= 4` → GPU 预算 **96 MB**、DPR ≤ 1.25、DRS 初始 0.75、L8.1 `192×144 → 384×288`；
  - `static`：无 WebGL2 或 60 s 内上下文丢失 ≥ 2 次 → 零上下文创建，GL 实验台展示双主题 AVIF 静态图，控件与读数照常工作。
- **GL 状态隔离与资源记账**：`GpuHub` 在每次 `surface.begin()` 时绑定该画布独立 VAO、重置默认 GL 状态并设置 `gl.viewport` / `gl.scissor`；`end()` 执行 `ctx2d.clearRect` + `ctx2d.drawImage(host, 0, H-h, w, h, 0, 0, w, h)`（策略 B）或空操作（策略 C）；实验台 `dispose()` 后若 `GpuHub` 记账未归零立即记 `ERROR: GPU_LEAK`。

**3. 双主题令牌、WCAG AA 覆写与 Light 纸面物理着色铁律**：
- **首帧零 FOUC**：`<head>` 首位放置 <600 B 同步阻塞脚本，读取 `localStorage['ptp:theme']`（无记录时默认 `'dark'`），在首帧绘制前写入 `<html data-theme>`。
- **唯一设计令牌源（`site/src/styles/tokens.css`）**：所有 `--anatomy-*` 变量均由站点令牌派生，**强制覆写** Anatomy 原生低对比色（如 `--anatomy-muted` 由 3.64/3.24:1 提升至 ≥ 4.5:1），卡片角注字号 ≥ `12 px`；`lo`/`faint` 仅限纯装饰细节且加 `aria-hidden="true"`。令牌分为 `text`（≥ 4.5:1）、`ui`（≥ 3:1）、`decor` 三类由 L0 单测全量校验：

| 语义令牌 | Optical Darkroom (`dark` · 默认) | Swiss Warm Paper (`light`) | 用途与对比度基线 |
|---|---|---|---|
| `--surface-0` | `#0d0f13` | `#f5f1e8` | 页面底色 |
| `--surface-1` (`--anatomy-paper`) | `#141820` | `#fcfaf4` | 实验台精密卡片底板 |
| `--surface-cavity` | `#0a0c10` | `#23262c` | A 类光学暗室仪器视窗物理暗腔（Light 下保持暗腔承托） |
| `--text-primary` | `#edf0f5` (15.7:1) | `#191816` (16.1:1) | 正文、标题与主读数 |
| `--text-secondary` (`--anatomy-muted`) | `#a4afc2` (≥ 7.0:1) | `#524d45` (≥ 7.2:1) | 角注、图例、副标题（覆写 Anatomy 原生低对比） |
| `--border-hairline` | `#2a3140` | `#cec5b5` | 精密标尺与卡片边线 |
| `--accent-optical` | `#f5a623` (9.2:1) | `#a85200` (5.5:1) | 主焦点光路、当前滑块、焦点环（≥ 3:1） |
| `--accent-signal` | `#38bdf8` (8.9:1) | `#0369a1` (5.7:1) | 辅助读数与冷色参考曲线 |

- **Light 主题 WebGL 纸面物理着色契约（`site/src/gl/ink.glsl`）**：
  - 严禁对任何 Light 主题画布启用 `mix-blend-mode: screen`，严禁做 `1.0 - rgb` 简单反色。
  - **A 类（光学暗盒仪器窗）**：如 `L2.2`、`L2.3`、`L2.5`、`L7.x`、`L8.4`、`L9.4`，由瑞士暖纸卡片包裹阳极氧化黑铝光学暗腔（`--surface-cavity`），视窗内部保持真实发光观测物理。
  - **B 类（叠纸/Anatomy 剖面光场）**：如 `L3.2` PDAF 双光锥、`L5.1` CMOS 硅层光穿透，统一调用 `vec4 ptp_present(vec3 radianceLinear, float alphaCoverage)`（内部调用 `inkFor()`）按纸面应呈色反解预乘墨水：饱和本体 + 浅色芯 + Alpha 下限，墨量随光强单调增长，严禁空域光晕，在 SVG 描边内沿 `-0.3 vb` 收口。主题通过 std140 UBO `ThemeBlock` 注入，切主题不重建上下文、不重编译着色器。

### 4.6 架构方案定版取舍汇总

| 取舍维度 | 备选方案（已排除） | 已定版采用方案（G2 + P0–P4 锁定） |
|---|---|---|
| **站点框架与阅读形态** | Vite + React 19 单页长卷（整页水合 ~90 KB 基线 + 15 万字 DOM 累积） | **Astro 7.5 纯静态 9 章多页 + 原生 TS 运行时 + View Transitions + 预取**（单章 HTML 15–25 KB，首屏 JS ≤ 60 KB，换页内存自然回收） |
| **WebGL2 多画布呈现** | ① 策略 A（`OffscreenCanvas + bitmaprenderer`，多尺寸切帧卡顿）；② 固定全屏 Canvas（破坏 Anatomy 三层夹心） | **默认策略 B（`shared-2d`：单隐藏 WebGL2 + `gl.scissor` + `ctx2d.drawImage`）+ 同接口回退策略 C（`dedicated-gl` LRU ≤ 3）**（P1 实测 Chrome/WebKit 全绿、MAE `0.0000`） |
| **重型像素计算放置** | 主线程同步降采样（制造 >50 ms 长任务）或 `SharedArrayBuffer`（GitHub Pages 不支持 COOP/COEP） | **逐像素算子放 GPU（`@ptp/shader-kernels`）+ FFT/多帧融合/统计放 Worker 池 + Transferable 乒乓 + 最新任务覆盖队列**（P3 实测主线程 0 长任务） |
| **中文字体策略** | 全章正文宋体子集（`398.8 KB` 严重超标） | **方案 1：正文系统无衬线 + 标题思源宋体按章 `subset-font` 自动子集化（≤ 120 KB/页，P4 实测 `85.9 KB` / CLS `0.00000`）** |

### 4.7 根因日志与可观测设计

纯静态站点无远端遥测。`site/src/runtime/log.ts` 维护 200 条内存环形缓冲，经 `window.__ptp.dump()` 导出，URL 附 `?debug=1` 时展示实时诊断浮层。**仅真实程序缺陷使用 `console.error`**，可预期降级记 `warn` 或仅写内存环，确保自动化断言 `console.error = 0` 具有真实约束力。全站零用户隐私采集。

| 关键触发节点（所属模块） | 必带定位上下文 | 级别与约束 |
|---|---|---|
| 实验台状态迁移（`lab-runtime.ts`） | `labId`, `from→to`, `reason`, `tier`, `ms` | `info`（进入 `fallback` 为 `warn`） |
| 能力与渲染器探测（`lab-runtime.ts`） | `webgl2`, `renderer`（UNMASKED 或 `masked`）, `tier`, `reducedMotion`, `dpr` | `info`（每会话 1 次） |
| 着色器编译/链接失败（`gpu-hub.ts`） | `labId`, `programKey`, `stage`, `infoLog` 前 500 字符, `renderer` | `error`（触发单台降级，不拖垮同页） |
| 上下文丢失与恢复（`gpu-hub.ts`） | `lostCount`, `sinceLastLostMs`, `bytesAccounted`, `labIds` | `warn`（60 s 内第 2 次记 `CONTEXT_LOST_REPEAT`） |
| GPU 资源未归零泄漏（`gpu-hub.ts`） | `labId`, `leakedBytes`, `leakedKeys` | `error`（`GPU_LEAK`，CI 必败） |
| Worker 任务超时或异常（`pixel-client.ts`） | `labId`, `op`, `jobId`, `seq`, `scale`, `ms`, `code`, `message`, `paramHash` | `TIMEOUT` 为 `warn`；`KERNEL_THROW`/`BAD_PARAMS` 为 `error` |
| DRS 分辨率调整（`scheduler.ts`） | `labId`, `p90Ms`, `oldScale→newScale` | `debug`（仅内存环与 `?debug=1`） |
| 参数被拒或钳位（`lab-store.ts`） | `labId`, `param`, `rawValue`, `appliedValue`, `reason` | `warn`（禁止逐帧刷屏） |
| 错误边界捕获异常 / 全局未捕获错误 | `labId`, `phase`, `stack` 前 1 KB, `paramsSnapshot` | `error`（任意一条即令测试失败） |

---

## 5. 交互过程

### 5.1 场景一：冷启动打开章节页并在滚动中懒激活实验台

触发条件：读者冷缓存访问 `/ch02-lens-optics/`，覆盖首帧零闪烁主题恢复、外壳可交互打标、滚动进入预加载窗口及无 WebGL2/加载失败分支。

```mermaid
sequenceDiagram
    actor U as 读者
    participant H as 浏览器 / head 内联脚本
    participant SH as 主线程 / shell.ts
    participant LR as 主线程 / lab-runtime.ts
    participant M as 懒加载 chunk / labs/{id}
    participant ST as 主线程 / lab-store.ts
    participant G as 主线程 / gpu-hub.ts
    participant SC as 主线程 / scheduler.ts

    U->>H: GET /ch02-lens-optics/
    H->>H: 读 localStorage['ptp:theme']（缺省默认 'dark'），首帧前写 html[data-theme]
    H-->>U: 渲染构建期 HTML（含 SSR 默认读数、原生控件、内联 Anatomy SVG、AVIF 降级图）
    H->>SH: 执行轻量化 shell.ts
    SH->>LR: initRuntime(caps 来自 sessionStorage['ptp:caps:v1'] 或首次探测)
    SH-->>H: performance.mark('ptp:interactive')
    Note over LR: IntersectionObserver(rootMargin: '100% 0px') 命中实验台
    LR->>M: dynamic import('labs/ch2.raytrace-double-gauss')
    alt chunk 加载成功
        M-->>LR: { manifest, createView }
        LR->>ST: createLabStore(manifest, 默认值或跨语种交接快照)
        LR->>G: acquireSurface({ labId, canvas, maxDpr, blend })
        alt WebGL2 可用（策略 B shared-2d 或策略 C）
            G-->>LR: RenderSurface
            LR->>M: view.mount(ctx)（5s 超时保护）
            M-->>LR: Ready
            LR->>SC: register(labId, view)
            Note over SC: 与视口相交进入 Active 并请求首帧
            SC->>M: render(frame)
        else 返回 null（tier === 'static'）
            LR->>LR: 状态切 Fallback(NO_WEBGL2)，保留双主题 AVIF 静态图，控件继续驱动读数
        end
    else 网络/导入失败
        LR->>LR: 2s 后自动重试 1 次
        LR->>LR: 仍失败则切 Fallback(CHUNK_LOAD)，记 warn，保留静态图与 SSR 读数
    end
```

### 5.2 场景二：连续拖动重型像素实验台控件（GPU 实时渲染 + Worker Transferable 乒乓）

触发条件：读者在 `ch7.demosaic-arena` 或 `ch8.hdrplus-merge` 连续拖动滑块，覆盖同步物理求值、GPU 显示、Worker 最新任务覆盖队列、过期结果丢弃与超时重建。

```mermaid
sequenceDiagram
    actor U as 读者
    participant V as 实验台 / view.ts
    participant ST as 主线程 / lab-store.ts
    participant MF as 实验台 / manifest.derive
    participant SC as 主线程 / scheduler.ts
    participant PC as 主线程 / pixel-client.ts
    participant W as Worker / pixel-worker.ts

    U->>V: pointermove / input 事件（param 变更）
    V->>ST: store.set(patch, 'input')
    ST->>ST: 按 ParamSpec 钳位、对齐步长并打断巡游
    ST->>MF: derive(params) [同步纯函数，P95 <= 1ms]
    MF-->>ST: readouts（Float64 真值）
    ST-->>V: subscribe 回调(params, readouts, changedKeys)
    V->>SC: requestFrame(labId)
    V->>PC: submit({ labId, op, seq: 17, scale: 'preview', params, outBuffers })
    alt 该 (labId, op) 已有任务在途
        PC->>PC: 用 seq 17 直接覆盖待发槽中的 seq 16（不排队）
    else Worker 空闲
        PC->>W: postMessage(job, [outBuffers]) [零复制转移]
    end
    SC->>V: render(frame) → GpuHub 渲染 GPU pass + 写读数 DOM
    W-->>PC: postMessage({ t: 'done', seq: 17, outputs, ms }, [outputBuffers])
    alt seq >= lastAppliedSeq
        PC-->>V: onResult(outputs)
        V->>SC: requestFrame(labId) 上传频谱/融合纹理并回收 buffer
    else 过期回包
        PC->>PC: 丢弃结果并回收 buffer 至池
    end
    U->>V: pointerup（松手后 150ms/200ms）
    V->>PC: submit({ seq: 18, scale: 'full' })（L8.1 复用已缓存 2D FFT 频谱）
    opt Worker 超过 2000ms 未回包
        PC->>W: terminate() 并重建 Worker（重传缓存 asset）
        PC-->>V: onError({ code: 'TIMEOUT' })
        Note over V: 保留上一帧画面与超时角标，连续 2 次超时该算子降级
    end
```

### 5.3 场景三：双主题同帧切换与跨语种镜像无感交接

触发条件：读者点击顶栏主题按钮或语言开关（`ZH` ↔ `EN`）。

```mermaid
sequenceDiagram
    actor U as 读者
    participant SH as 主线程 / shell.ts
    participant DOM as 浏览器 / DOM & CSS
    participant G as 主线程 / gpu-hub.ts
    participant SC as 主线程 / scheduler.ts
    participant SS as 浏览器 / sessionStorage

    alt 点击主题切换（Dark <-> Light）
        U->>SH: click 主题按钮
        SH->>SH: requestAnimationFrame 回调开始
        SH->>DOM: 设 data-theme-switching + 更新 html[data-theme]
        SH->>G: setTheme(ThemeBlock) [仅更新 std140 UBO，不重建上下文]
        SH->>DOM: 同步派发 window CustomEvent('ptp:themechange')
        SH->>SC: renderNow(所有 Active 实验台) [混合态 <= 1 帧]
        SH->>DOM: 下一帧移除 data-theme-switching
        SH->>SH: 写 localStorage['ptp:theme']（失败仅记 warn THEME_PERSIST_FAILED）
    else 点击语言切换（ZH <-> EN）
        U->>SH: click 语言按钮
        SH->>SH: 定位视口内最近锚点（如 #lab-ch3-iris-bokeh）
        SH->>SS: 写 sessionStorage['ptp:labstate:v1']（视口内及 Suspended 台参数快照 <= 32KB）
        SH->>DOM: location.assign(镜像 URL + 原锚点)
        Note over DOM,SS: 目标语言页加载后读取并立即删除 ptp:labstate:v1，校验通过后注入 LabStore
    end
```

### 5.4 场景四：GPU 上下文丢失恢复与减动效/无 WebGL2 启动

触发条件：驱动重置、系统休眠或测试触发 `WEBGL_lose_context`，以及系统开启 `prefers-reduced-motion: reduce`。

```mermaid
sequenceDiagram
    participant GL as 浏览器 / 共享 WebGL2 画布
    participant G as 主线程 / gpu-hub.ts
    participant LR as 主线程 / lab-runtime.ts
    participant V as 实验台 / view.ts
    participant SC as 主线程 / scheduler.ts

    GL->>G: webglcontextlost
    G->>G: event.preventDefault(); state='lost'; lostCount++
    G->>LR: onGpuLost(affectedLabIds)
    LR->>V: onGpuLost() → 1 帧内展示 AVIF 静态图，读数继续工作
    alt 3s 内收到 webglcontextrestored 且 60s 内丢失 < 2 次
        GL->>G: webglcontextrestored
        G->>G: 按 TextureDesc.recipe 与 program 缓存统一重建 GPU 资源
        G->>LR: onGpuRestored()
        LR->>V: await view.onGpuRestored()
        LR->>SC: 恢复 Active 并 requestFrame 重绘
    else 超时或 60s 内第 2 次丢失
        G->>G: state='failed'，记 warn CONTEXT_LOST_REPEAT
        LR->>LR: 本会话所有 GL 实验台保持 Fallback，写 sessionStorage['ptp:caps:v1'] tier='static'
    end
```

---

## 6. 跨 Agent 与跨模块交互协议（`@ptp/lab-contract`）

本系统无 HTTP 后端接口；所有跨模块、跨线程及跨 Agent（`Codex` ↔ `agy`）接口均以强类型 TypeScript 契约定义于 **`packages/lab-contract/src/index.ts`**（单一事实源，M0 冻结）。

### 6.0 公共基础类型与单位约定

| 类型 | 定义 | 约束 |
|---|---|---|
| `LabId` | `` `ch${1\|2\|3\|4\|5\|6\|7\|8\|9}.${string}` `` | kebab-case，与 §4.4 清册严格一一对应；DOM 锚点 = `lab-` + 将 `.` 换为 `-` |
| `I18nKey` | `keyof typeof zh`（源于 `site/src/i18n/zh.ts`） | `en.ts` 使用 `satisfies Record<I18nKey, string>`，编译期强校验 |
| `Unit` | `'nm'\|'um'\|'mm'\|'m'\|'deg'\|'K'\|'eV'\|'pct'\|'EV'\|'stops'\|'s'\|'ms'\|'e-'\|'DN'\|'dB'\|'lp/mm'\|'cd/m2'\|'lx'\|'x'\|'none'` | 与 `@ptp/physics` 函数后缀（`_mm`, `_um`, `_nm`…）严格一致 |
| `Tier` / `Theme` / `Locale` | `'full'\|'lite'\|'static'` / `'dark'\|'light'` / `'zh'\|'en'` | 默认 `theme='dark'`, `locale='zh'` |
| `LabState` | `'dormant'\|'loading'\|'ready'\|'active'\|'suspended'\|'evicted'\|'fallback'` | §4.5 状态机唯一枚举 |
| `FallbackReason` | `'NO_WEBGL2'\|'CHUNK_LOAD'\|'SHADER_COMPILE'\|'CONTEXT_LOST'\|'CONTEXT_LOST_REPEAT'\|'LAB_EXCEPTION'\|'WORKER_FAILED'` | 日志码与双语提示键 1:1 映射 |

- **物理坐标系与精度铁律**：光学追迹统一右手坐标系（光轴 $+z$ 从左向右，物方 $z<0$，像方 $z>0$，单位 `mm`，波长 `nm`）；Anatomy 世界单位 ≈ `1 px`，地平面 $(x, y)$、$z$ 向上。`@ptp/physics` 标量一律 IEEE-754 `Float64`，禁止返回写死自然语言句子，仅返回物理数值、枚举或告警码。

### 6.1 `LabManifest`（实验台声明 · `Codex` 核与 `agy` 视图衔接契约）

场景：构建期（SSR 写入默认读数与原生控件）与运行时（`LabStore` 同步派生读数）共用同一份 `manifest`。

| 字段 | 类型 | 必填 | 含义与约束 |
|---|---|---|---|
| `id` / `code` / `chapter` | `LabId` / `` `L${number}.${number}` `` / `1..9` | 是 | 必须与目录名及 §4.4 清册一致 |
| `titleKey` / `summaryKey` | `I18nKey` | 是 | 标题与无障碍摘要，中英均须存在 |
| `engines` | `readonly ('gl'\|'iso'\|'c2d'\|'px')[]` | 是 | 含 `'gl'` 时 `posters` 必填 |
| `params` | `{ [K in keyof P]: ParamSpec }` | 是 | 每台 ≤ 8 个参数；支持 `'number'`（`min/max/step/unit/scale/detents`）、`'enum'`（`options/optionKeys`）、`'bool'` |
| `readouts` | `readonly ReadoutSpec<R>[]` | 是 | ≥ 1 项；含 `id`, `labelKey`, `unit`, `format`, `kernel`（如 `'optics/diffractionMtf#airyRadius_um'`）与可选 `cites` |
| `presets` | `readonly PresetSpec<P>[]` | 是 | 2–3 项；每项含 `id`, `labelKey`, `values: Partial<P>`, `resetOthers?: boolean`（默认 `true`）, 可选 `tour`（最多 2 轮自动停止） |
| `derive` | `(params: Readonly<P>) => R` | 是 | **纯函数**，仅组合 `@ptp/physics` 导出；零 DOM/随机数/大数组分配；移动档 P95 ≤ 1 ms；非有限数值显示 `—` 并记 warn `READOUT_NONFINITE` |
| `posters` | `{ dark: string; light: string }` | 含 `gl` 必填 | 构建期检查文件存在于 `site/public/posters/` |
| `budget` | `{ gpuBytes: number; worker: boolean; previewScale?: number }` | 是 | `gpuBytes <= 64 << 20`；`previewScale ∈ (0, 1]` |

### 6.2 `LabContext`、`LabView` 与 `LabStore`

- **`LabContext<P, R>`**（`lab-runtime.ts` → `view.ts`）：`{ labId, root: HTMLElement, store: LabStore<P, R>, surface: RenderSurface | null, pixel: PixelClient | null, theme: Theme, locale: Locale, t: (k: I18nKey) => string, tier: Tier, reducedMotion: boolean, requestFrame: () => void, log: LogFn }`。
- **`LabView`**（`view.ts` → `lab-runtime.ts`，全部回调由错误边界包裹）：
  - `mount(ctx): void | Promise<void>`（5 s 超时保护，仅此处申请 GPU 资源）
  - `render(frame: { now: number; dt: number; scale: number }): void`（静止时由 `needsFrame() === false` 阻止调用）
  - `needsFrame(): boolean`
  - `onTheme(theme: Theme): void` / `setReducedMotion(on: boolean): void`
  - `onGpuLost(): void` / `onGpuRestored(): Promise<void>`
  - `suspend(): void` / `resume(): void` / `dispose(): void`（释放全部资源且记账归零）
- **`LabStore<P, R>`**：`get()`, `readouts()`, `set(patch, origin: 'input'|'preset'|'tour'|'restore'|'chain')`（越界钳位、错类型/未知键拒绝并记 warn，非 `'tour'` 输入立即终止巡游）、`applyPreset(id)`, `reset()`, `subscribe(fn)`, `snapshot()` / `restore(data)`。

### 6.3 `GpuHub` 与 `RenderSurface`（策略 B 默认 + 策略 C 同接口回退）

提供方：`site/src/runtime/gpu-hub.ts`（每页单例 `getGpuHub()`）；消费方：实验台 `view.ts` 与 `IsoGlLayer`。

| 方法 | 签名 | 行为与约束 |
|---|---|---|
| `acquireSurface` | `(o: { labId: LabId; canvas: HTMLCanvasElement; maxDpr?: number; blend: 'screen'\|'normal' }) => RenderSurface \| null` | 同 `labId` 幂等；`tier === 'static'` 或 `hub.state === 'failed'` 返回 `null` |
| `program` | `(key: string, src: { vs: string; fs: string; libs: readonly ('iso'\|'ink'\|ShaderKernelId)[]; defines?: Record<string, string\|number> }) => ProgramHandle` | 自动拼接 `#version 300 es`、`ThemeBlock` UBO 与指定函数库；编译失败抛 `GpuError{code:'SHADER_COMPILE'}` |
| `texture` / `framebuffer` | `(labId, desc) => Handle` | 强制按 `labId` 计入显存预算（`full 192 MB / lite 96 MB`）；超限先 LRU 淘汰 `Suspended` 台；`TextureDesc.recipe` 用于上下文恢复自动重建；无 `EXT_color_buffer_float` 时 `rgba16f` 自动降 `rgba8` 并记 warn |
| `release` | `(labId) => { bytesFreed: number; leaked: number }` | `leaked > 0` 记 `ERROR: GPU_LEAK` |
| `setTheme` | `(block: ThemeBlock) => void` | 更新 std140 UBO（`uTheme, uPaper, uInk, uAccent, uGlowFloor, uInkGain`），不重编译 |
| `stats` | `() => { strategy: 'shared-2d'\|'dedicated-gl'; state; contexts; surfaces; bytes; byLab; lostCount; renderer }` | 供 `__ptp.stats()` 与性能/隔离测试断言 |

- **`RenderSurface`**：`{ labId, readonly gl: WebGL2RenderingContext, readonly width, readonly height, scale, begin(): boolean, end(): void, resize(cssW, cssH): void }`。默认 **策略 B (`shared-2d`)** 下，`begin()` 设置主隐藏画布 `gl.scissor`/`gl.viewport` 与独立 VAO，`end()` 执行 `ctx2d.clearRect` + `ctx2d.drawImage(host, 0, H-h, w, h, 0, 0, w, h)`；回退 **策略 C (`dedicated-gl`, LRU ≤ 3)** 下，`gl` 为该画布独立上下文，`end()` 为空操作。上层实验台零感知。

### 6.4 Dedicated Worker 像素消息协议（`pixel-client.ts` ↔ `pixel-worker.ts`）

前提：**严禁使用 `SharedArrayBuffer`**；所有 `ArrayBuffer` 一律经 `postMessage(..., transferList)` 零复制转移。

- **支持算子枚举 `PixelOp`**（强类型参数定义于 `packages/physics/src/px-ops.ts`）：
  `'fft2d.magnitude' | 'demosaic.fft' | 'stats.histogram' | 'stats.minkowski' | 'stats.cornerSigma' | 'blc.average' | 'hdrplus.merge' | 'jpeg.image' | 'raytrace.spot'`
- **请求消息**：`{ t: 'job'|'asset'|'cancel'|'dispose', jobId?, labId?, op?, seq?, scale?: 'preview'|'full', params?, assetKey?, inputs?, outBuffers?, beforeSeq? }`。
- **响应消息**：
  - 成功：`{ t: 'done', jobId, labId, op, seq, ms, outputs: Array<{ key, buffer, w, h, format }>, scalars?: Record<string, number | number[]> }`；
  - 失败：`{ t: 'error', jobId, labId, op, seq, code: 'BAD_PARAMS'|'UNKNOWN_OP'|'KERNEL_THROW'|'OOM', message }`。
- **并发与容错规则**：同一 `(labId, op)` 最多 1 在途 + 1 待发（新请求覆盖待发）；迟到回包（`seq < lastAppliedSeq`）静默丢弃并回收缓冲；单任务超时 `2,000 ms` 触发 `worker.terminate()` 并重建（重传缓存 `asset`），同一操作连续 2 次超时/抛错切 `WORKER_FAILED` 降级；`L8.1` 的 `hdrplus.merge` 在 Worker 内按 `assetKey` 缓存 $N$ 帧 2D FFT 频谱，拖动 Wiener `c`/`σ` 时直接复算收缩权重与 IFFT。

### 6.5 MDX 受控组件、跨语种/参考参数存储、Golden Schema 与 Anatomy CLI

1. **MDX 受控组件**（`site/src/components/`）：
   - `<Lab id>`：构建期校验 `id` 存在于 manifest，输出卡片、原生控件、SSR 默认读数与双主题 `<picture>` AVIF 降级图；
   - `<Deep id title>`：原生 `<details>`，默认折叠；
   - `<Formula id>`：构建期强校验仅可嵌套于 `<Deep>` 内，保证默认层零公式；
   - `<Cite id>`：输出上标并链至 `/references/#ref-<id>`，未注册 ID 中断构建；
   - `<Term id>`：读取 `glossary.yaml` 渲染双语术语与 tooltip；
   - `<Val ref>`：读取 `REFERENCE_SHOT` 或 Golden 常量在构建期写入数值，避免正文数值漂移；
   - `<Figure name>`：内联 Anatomy 主题无关 SVG。
2. **跨语种参数交接（`sessionStorage['ptp:labstate:v1']`）**：`{ v: 1, ts: number, labs: Record<LabId, { params: Record<string, unknown> }> }`，限 ≤ 32 KB、TTL ≤ 10 min、一次性读取后立即删除、经 `LabStore.restore()` 逐项校验。
3. **参考拍摄参数（`localStorage['ptp:chain:v1']`）**：默认 SSOT 为 `packages/physics/src/chain/reference-shot.ts`（Double-Gauss 50 mm f/2、全画幅 36×24 mm、4.3 µm、14-bit、D65、ISO 100、1/125 s、sRGB）；用户覆写仅限 `{ fNumber, shutter_s, iso, wbK }`。
4. **Golden 用例 Schema（`packages/physics/golden/ch01..ch09.yaml`）**：每条含 `id`（保留 `docs/research/01..04.md` 原 ID）、`source`、`fn`（`模块#导出名`）、`inputs`（带单位后缀）、`expected`、`tol_rel` / `tol_abs`（未声明时 8-bit 精确相等，浮点默认 `1e-6`）。`npm run check:golden` 扫描调研文档确保 ID 覆盖率 100%。
5. **Anatomy 图解构建 CLI（`site/src/figures/<name>/build.mjs`）**：
   - CLI：`node site/src/figures/<name>/build.mjs [--audit] [--preview] [--light]`；
   - 程序化导出：`build(): Promise<{ svg, view: { w, h }, parts, liveRefs, glLayers }>`；
   - 硬门禁：`--audit` 末行必须为 `audit passed`（退出码 0）；Figure ≥ 40 零件、Hero ≥ 80 零件；SVG 零硬编码色值（仅允许 `var(--anatomy-*)`）；`lines.mjs` 在 Dark/Light 双主题与全部静止/预设姿态输出 `line ends: 0`。
6. **测试与调试钩子（`window.__ptp`）**：`{ ready: Promise<void>, stats(), errors(): LogEvent[], dump(): LogEvent[] }`。

---

## 7. 对外协议变更与跨 Agent 协作边界

比较基线：`main@82eaaf9`（纯调研文档仓库，此前不存在任何代码接口）。以下跨维护方（`Codex` ↔ `agy`）接口均为本次新增，合入后修改需同步更新消费方并通过 `npm run typecheck`：

| 接口边界 | 提供方 → 消费方 | 变更类型 | 契约引用与适配规则 |
|---|---|---|---|
| `@ptp/lab-contract` 公共类型 | M0 双方共审冻结 → 全仓 | 新增 | §6.0–6.4；任何字段调整须同步过全仓 `typecheck` |
| `@ptp/physics` 导出函数与 `REFERENCE_SHOT` | `Codex` → `site/src/labs/*/manifest.ts`, `pixel-worker.ts`, `<Val>` | 新增 | §6.1, §6.4, §6.5；带单位后缀、零 DOM、100% Golden 覆盖 |
| `@ptp/shader-kernels` `ptp_*` GLSL 库与对拍夹具 | `Codex` → `site/src/labs/*/*.glsl`, `gpu-hub.ts` | 新增 | §4.5, §6.3；`agy` 视觉着色器直接调用，不得私自重抄数学公式 |
| `site/src/figures/<name>/build.mjs` CLI | `agy` → `scripts/check-figures*.mjs` & Astro `<Figure>` | 新增 | §6.5；退出码与 `audit passed` / `line ends: 0` 硬门禁 |

- **集成守卫**：开发过渡期如需使用临时桩，必须命名为 `__stub__`，合并前 `scripts/check-no-stubs.mjs` 强制扫描 `site/`，检出即阻塞构建。

---

## 8. 验收矩阵

以下为项目计划验证矩阵（M0 前置预研 P0–P4 已实测通过，正赛业务验证将于 M0–M5 执行）。级别：`L0` 静态与单元 / `L1` 主机集成 / `L2` 浏览器仿真 E2E / `L3` 本机真 GPU 脚本驱动（纯无头 Metal Chrome）/ `L4` 真机人工体验验收。重型压测与全量回归加注 **`[重测·收尾]`**，统一在 M5 收尾阶段集中执行一次。

| 用户场景／验收项 | 级别 | 自动化入口（npm scripts） | 用户视角通过标准与证据 |
|---|---|---|---|
| **全部物理与算法内核双精度 Golden 单测及调研覆盖率 100%** | L0 | `npm run test:physics && npm run check:golden` | `docs/research/01..04.md` 全部 Golden 用例 ID 覆盖率 100%，Vitest 全部通过（误差 ≤ 用例容差或 `1e-6`，8-bit 精确一致）；留存 Vitest JSON 报告 |
| **物理核零 DOM 隔离、强类型与无 `__stub__` 架构守卫** | L0 | `npm run typecheck && npm run lint:arch` | `tsc --noEmit`（TS `6.0.3`）与 `astro check` 零报错零警告；`packages/physics` 零 DOM/React/WebGL 导入；`site/` 零 `__stub__`；留存退出码 0 日志 |
| **双语 UI 词典、MDX 骨架同构与零混译校验** | L0 | `npm run check:i18n` | `en.ts` 满足 `Dict<typeof zh>`；中英 9 章 MDX 标题/组件/`Cite` 骨架 100% 一致；英文页零非术语 CJK，中文页零整句未译英文；留存校验 JSON |
| **站末文献 ≥ 40 条（目标 70+）、引用完整与默认层零公式校验** | L0 | `npm run check:cites` | 全部 `<Cite>` 在 `references.yaml` 可解析，去重条目 ≥ 40（目标 ≥ 70）；全部 `<Formula>` 严格位于 `<Deep>` 内部；留存汇总日志 |
| **全部 7 座 Anatomy 图解几何审计（零穿模/深度序正确）** | L0 | `npm run figures:check` | 7 座图解（5 Hero ≥ 80 零件，2 Figure ≥ 40 零件）全部输出 `audit passed`，退出码 0，SVG 零硬编码色值；留存审计文本 |
| **纯静态 `dist/` 零后端、子路径兼容与体积/字体门禁** | L0 | `npm run build && npm run check:fonts && npm run check:budget` | 无 SSR 路由，内部链接 100% 有效，`PTP_BASE=/photon-to-pixel/` 正常；单页标题思源宋体 woff2 ≤ 120 KB；外壳 ≤ 45 KB、单章首屏前 ≤ 60 KB、单台 chunk ≤ 80 KB；留存体积报表 |
| **双主题设计令牌对比度（WCAG AA）与参考参数 SSOT 校验** | L1 | `npm run test:integration`（`tokens-contrast.spec.ts`, `reference-shot.spec.ts`, `lab-manifest.spec.ts`, `lab-store.spec.ts`） | Dark/Light 全部 `text` 类 ≥ 4.5:1、`ui` 类 ≥ 3:1；全部 30 台 manifest 预设在范围内、`derive` 对照 Golden 一致；非法 `ptp:chain:v1` 安全丢弃 |
| **GLSL 数学核与 CPU 双精度内核像素级一致性及 GL 状态隔离** | L1 | `npm run test:shaders`（`shader-parity.spec.ts`, `gpu-hub-isolation.spec.ts`） | 每个 `ptp_*` 函数夹具 8-bit `|Δ| <= 1/255`、float 相对误差 `<= 1e-3`；双画布交替渲染输出哈希与单画布一致，零状态污染；留存像素误差报告 |
| **九章闭环串联、目录锚点直达、双轨抽屉与文献回链** | L2 | `npm run test:e2e -- toc.spec.ts chapter-chain.spec.ts chain-echo.spec.ts dual-track.spec.ts references.spec.ts` | 22 页全部目录项与上一章/下一章闭合返回 200；Ch.1↔Ch.9 参考参数及用户修改回显一致；首屏可见 `.katex` = 0，展开后可见公式与文献回链 |
| **30 个实验台交互同源驱动、预设复现与精确复位** | L2 | `npm run test:e2e -- labs.spec.ts presets.spec.ts` | 全部 30 台进入 `Ready`；控件变化后读数 DOM 等于 `format(derive(p))` 且画布像素哈希变化；SSR 与运行时首帧读数一致；每台预设与复位精确还原 |
| **暗室默认首帧零闪烁、同帧换色、Light 墨量单调性与 axe WCAG AA** | L2 | `npm run test:e2e -- theme.spec.ts a11y.spec.ts` | 首访默认 Dark，预置 Light 首帧背景无 FOUC；切换主题页面与画布混合态 ≤ 1 帧；Light 叠纸着色器墨量单调；22 页 × 2 主题 axe `color-contrast` 违例 = 0 |
| **双语镜像切换参数无感保留与双端零截断零横滚** | L2 | `npm run test:e2e -- locale.spec.ts layout.spec.ts` | 语言切换跳转镜像 URL 与原锚点且保留视口内实验台参数；390 px 与 1440 px × 双语全部 `[data-fit]` 无溢出、整页无横向滚动 |
| **无 WebGL2、Context 丢失恢复、减动效（WCAG 2.3.3）与键盘可达** | L2 | `npm run test:e2e -- fallback.spec.ts context-loss.spec.ts reduced-motion.spec.ts keyboard.spec.ts idle.spec.ts` | 无 WebGL2 显示双主题 AVIF 且读数可用；Context 丢失 1 帧切图、3 s 恢复、60 s 第 2 次稳定降级；减动效零自动动画但手动输入逐帧响应；纯键盘可操作且焦点环 ≥ 3:1；离屏 1 帧停帧、静止 3 s 增量为 0、Evicted 记账归零；全流程 `console.error = 0`、`pageerror = 0` |
| **全部 7 座 Anatomy 图解双主题全姿态线端零悬空** | L2 | `npm run figures:lines` | 7 座图解在 Dark/Light 双主题、静止及全部预设姿态输出 `line ends: 0`；留存标注 PNG |
| **22 页双端双主题双语 1×/4× 全量视觉回归审校** | L2 `[重测·收尾]` | `npm run test:screens`（`screens.spec.ts`） | 1440×900 与 390×844 × Dark/Light × zh/en 1×/4× 截屏归档 `test-results/screens/`；无横向滚动、无文字框重叠、边缘保护带无渗色、`console.error = 0` |
| **30 台桌面/移动 4× 连续拖动 10 s 帧率、DRS 超载与 22 页冷启动首屏可交互** | L3 `[重测·收尾]` | `npm run bench:perf`（`tests/perf/fps.spec.ts`, `load.spec.ts`，纯无头 Metal Chrome + Lighthouse 13） | 断言非 `SwiftShader`；30 台桌面 P95 ≤ 18 ms、移动 4× P95 ≤ 33.3 ms；超载 (`?stress=4`) DRS 降采样至 ≤ 0.75 保帧率且松手 200 ms 补全；22 页首屏 JS ≤ 250 KB（目标 ≤ 150 KB）、视口外零预加载、1 预热 + 5 冷缓存首屏可交互 P50 ≤ 1.5 s、CLS ≤ 0.02、Lighthouse 13 TBT ≤ 150 ms；留存完整 JSON 报告 |

### 8.1 人工验收项（L4 · G3 主人真机与出版质感验收）

| 用户场景 | 无法脚本化原因 | 用户自然动作 | 预期体验与 agent 佐证依据 |
|---|---|---|---|
| **精装出版 × 精密仪器视觉质感与 Light 暖纸墨色观感** | 色彩情绪、排版韵律与阻尼手感属主观审美 | 在桌面与手机以 Dark / Light 双主题通读 Hero、Ch.2、Ch.5、Ch.8 并操作代表性实验台 | 暗室深邃不闷、暖纸温润无反色脏灰；agent 同步提供 L2 4× 截屏包与 Light 墨量单调曲线 |
| **零基础小白 10 秒直觉秒懂与一键预设“啊哈时刻”** | 认知理解门槛降低程度需人工感知 | 隐藏硬核层，体验各章代表性一键预设（同色异谱、9 片星芒、粉红高光、AgX vs ACES、4:2:0 红蓝字） | 无需看公式即可 10 秒看懂核心物理原理，展开硬核层可精确核对一手公式 |
| **英文译文地道度与术语一致性** | 语言自然度属主观判断 | 通读英文版 Ch.5 与 Ch.9 正文及交互控件 | 无机翻腔，专有名词与 `glossary.yaml` 一致 |
| **真实 iPhone / Android / macOS Safari 流畅度（补充验收）** | CDP 4× 节流不节流主机 GPU 与 Worker，需真机验证中端手机 GPU 与真 Safari `shared-2d` 表现 | 在真实 iPhone（iOS Safari）、中端 Android 与 macOS Safari 拖动 `L2.3`、`L7.4`、`L8.1` | 主观顺滑无卡顿、双主题合成无异常；agent 经 `?debug=1` 浮层读取真机 P95 帧间隔与策略状态佐证 |
