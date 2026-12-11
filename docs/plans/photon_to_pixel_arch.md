# Photon to Pixel · 光子到像素 — L 级分里程碑交付计划

- **方案与基线**：正式定版架构方案 [docs/specs/photon_to_pixel_arch.md](../specs/photon_to_pixel_arch.md)（交付分级：**L 级**）；代码基线 `main@82eaaf9`（仅含 4 份一手文献调研 `docs/research/01..04.md`，尚无应用源码）；M0 前置技术预研 P0–P4 已于 2026-12-11 在 `shenyue/spike-m0-p1-p4` 全部实测 **PASS**。
- **目标与现状**：将 4 份一手科研调研文档转化为纯静态、零后端、中英双语、Dark/Light 双主题的 9 章交互科普出版站点（30 个三引擎实验台 + 7 座 Anatomy 等轴测剖面 + 70+ 权威文献索引），并全面满足 `REQ-01`–`REQ-07` 与 `PERF-01`–`PERF-03`。当前已完成调研、架构定版与高风险假设验证，差距在于全栈工程脚手架、物理与 GLSL 数学核、30 台交互视觉与双语出版正文尚未编码落地。
- **环境与执行约束**：
  - 包管理器统一使用 **npm workspaces**（本机 `Node v26.4.0` / `npm 11.17.0`，仅用 `npm` 与 `package-lock.json`），锁定 `typescript@~6.0.3`（严禁 TS 7.x）与 Astro 7.5 `@astrojs/markdown-remark@7.4.0` + `unified()`。
  - 性能与 GPU 自动化测试统一采用**纯无头 Metal Chrome**（`--headless=new --use-gl=angle --use-angle=metal --ignore-gpu-blocklist`，断言非 `SwiftShader`），严禁弹出前台 Chrome 窗口；需可见浏览器检查一律走 **`ego-browser`**（`~/.local/bin/ego-browser`）。
  - 双 Agent 严格分工：**`Codex`** 负责 `packages/physics` 双精度内核、`packages/shader-kernels` GLSL 数学库与最终只读 R1/R2 独立审查；**`agy`** 负责 `site/` 视觉排版、三引擎运行时、30 台实验台视图、7 座 Anatomy 精密剖面、双语叙事与全站出版级抛光。
- **确认与授权**：G1 产品定位、G2 全部架构裁决与 P0–P4 预研准出已获主人拍板确认；文档定版后待进入 M0 实施授权。
- **MR 汇总边界**：全流程沿用同一交付功能分支（并行子任务 M1-A / M1-B 在各自独立隔离的 sub-worktree 完成后按依赖顺序合回主功能分支）。**中间里程碑（M0–M4）以 L0 静态检查 + 本阶段定向快测通过并提交 commit、记录证据即结束，严禁在中间里程碑插入代码审查或跑 `[重测·收尾]` 重型压测**；全部功能里程碑完成后在 **M5** 集中执行 1 次全量 L0–L3（含 `[重测·收尾]`）与唯一 1 次独立只读 `Codex` 累计 diff R1/R2 审查，最终汇总单一 MR 就绪并移交 **G3 主人真机与 L4 体验验收**。

---

## 1. MVP 建议

**推荐的首期发布闭环（完整九章光子闭环出版物）**：面向零基础摄影爱好者与进阶影像工程师，在桌面（1440×900）与移动（390×844）静态网页环境下，提供“从光源离开到屏幕发光重归人眼”的完整 9 章双语双主题交互读物，以单一物理内核同源驱动 30 个实验台与 7 座 Anatomy 精密剖面，验证“10 秒零公式直觉秒懂 + 一手文献级硬核严谨 + 出版级视觉质感”的核心产品价值。

为避免“一次性憋大招导致后期联调爆炸”，本计划在**首期交付目标为完整 9 章闭环**的前提下，采用 **“M0 底座与垂直切片先行 → M1 物理/GLSL 核并行双轨锁定真值 → M2–M4 按三章分批交付并逐批视觉精雕 → M5 全站抛光与收尾门禁”** 的渐进式多轮精雕策略：

| 范围 | 需求引用与能力 | 保留／推迟的理由 | 去向 |
|---|---|---|---|
| **首期完整包含** | `REQ-01`（9 章闭环与 Ch.1↔Ch.9 参数呼应）、`REQ-02`（双轨阅读、构建期 KaTeX、70+ 文献与回链）、`REQ-03`（30 台三引擎实验台与预设/复位）、`REQ-04`（Dark 默认零 FOUC + Light 纸面物理墨色 + WCAG AA）、`REQ-05`（中英镜像切换与参数交接）、`REQ-06`（无 WebGL2/Context 丢失/减动效/键盘降级）、`REQ-07`（100% Golden 单测与 GPU-CPU 对拍）、`PERF-01`–`PERF-03`（帧率/DRS/零空转、7 座 Anatomy 零穿模零断线、纯静态与首屏/字体门禁） | 缺任何一章都将打断“光子到像素”的物理闭环（尤其是 Ch.1 光源/人眼与 Ch.9 屏幕发光首尾呼应），缺双主题/双语或 Anatomy 剖面则无法达到对标 Ciechanowski / Apple / Linear 的差异化出版价值 | M0（技术基建）+ M1-A/M1-B（物理与 GLSL 核）+ M2–M4（Ch.1–Ch.9 全量功能）+ M5（全站抛光、收尾重测与独立审查） |
| **明确排除（不做）** | 后端服务/用户账号/评论、在线 RAW 上传、Anatomy 3D 转台 beta 模式（`turn.mjs`）、中英以外语种、Figma 独立设计稿、商业器材评测库 | 与零后端纯静态定位及 30/55 fps 性能红线冲突，去掉完全不影响核心科普与出版价值 | 永久排除（已在方案 §1 锁定） |

- **成功判据**：工程交付层面需在 M5 通过方案 §8 全部 L0–L3 自动化门禁与独立只读 `Codex` R1/R2 审查；产品价值层面需在 **G3（L4 人工验收）** 由主人于真实桌面与手机（含 iPhone Safari / Android）确认精装出版美感、小白 10 秒直觉秒懂、英文地道度与真机流畅度。
- **主要风险与前置验证状态**：原 5 项高风险假设（P0 工具链冲突、P1 共享 WebGL2 呈现通道、P2 真 GPU 测量链路、P3 `L7.4`/`L8.1` 移动压测、P4 标题思源宋体子集化）已全部实测 **PASS** 并锁定设计参数（见方案 §3）。剩余执行期主风险为 **5 座 Hero 级 Anatomy 精密剖面的建模精度与 4× 审校工时**，已通过拆分 M2（4 座）与 M3（2 座重磅 Hero）均衡消化。

---

## 2. 里程碑计划总览

首期完整交付由 **M0（技术前置基建）+ M1-A / M1-B（并行双轨物理与 GLSL 核）+ M2 / M3 / M4（三批次分章视觉交互与 Anatomy 精雕）+ M5（全站出版级抛光、`[重测·收尾]` 全量门禁与独立只读 Codex R1/R2 审查）** 组成；全部里程碑在工程上闭环后进入 **G3 主人真机验收**。

| 里程碑与归属 | 可验收结果与文件范围 | 需求／验收引用（见 spec §1 & §8） | 执行 Agent 路由 | 前置条件 | 阶段结束条件（定向快测 + Commit） |
|---|---|---|---|---|---|
| **M0 · 技术底座与垂直切片**<br>（前置基建 · 串行） | ① `npm workspaces` 工程（root `package.json`、`tsconfig.base.json`、`eslint.config.mjs`、`.gitignore` 补全）；<br>② 冻结 `packages/lab-contract`（`@ptp/lab-contract`），建立 `packages/physics` 与 `packages/shader-kernels` 空骨架及 Golden 运行器；<br>③ 迁入 `vendor/anatomy-kit/`（记 `VERSION`）；<br>④ 落地 `site/` Astro 7.5（`unified()` KaTeX 零警告）、`tokens.css`（Dark 默认 + WCAG AA 覆写 `--anatomy-*`）、`ink.glsl`、方案 1 字体子集化脚本 `scripts/build-fonts.mjs`、`GpuHub`（策略 B `shared-2d` + 策略 C 回退）/`LabRuntime`/`Scheduler`/`LabStore`/`PixelWorker` 与 `window.__ptp` 钩子；<br>⑤ 落地 L0/L1/L2 校验脚本骨架与 **Hero + 样板切片** 4× 视觉定调。 | 支撑全站共享依赖：`REQ-04` 零 FOUC 与令牌对比度、`REQ-06` 降级与上下文恢复基建、`PERF-01` 策略 B+DRS+零空转、`PERF-03` 字体与构建期 KaTeX | **`Codex`**：`packages/lab-contract`、`packages/physics` 骨架与 Golden runner、`packages/shader-kernels` 骨架；<br>**`agy`**：`vendor/anatomy-kit`、`site/` 外壳/样式/运行时、`scripts/` 与视觉标本页 | P0–P4 已 PASS；正式方案与 `AGENTS.md` 已落盘 | `npm run typecheck && npm run lint:arch && npm run test:integration && npm run check:fonts && npm run build` 全绿；`GpuHub` 隔离与上下文丢失单测通过；标本页经 `ego-browser` / 4× 截图定调通过；提交里程碑 commit 并记录证据（不做 review、不跑收尾压测） |
| **M1-A · Track 1+2 物理与 GLSL 数学核**<br>（并行轨 A · 独立 sub-worktree） | 交付 Ch.1–Ch.5 全部双精度物理内核与对应 GLSL 数学核：<br>① `packages/physics/src/chain/reference-shot.ts`、`src/data/`（CODATA/CIE/Stockman-Sharpe/SCHOTT）、`src/patterns/`（光学靶板程序化场景）；<br>② `packages/physics/src/optics/`（Planck/Fresnel/HVS/Pinhole/Double-Gauss 追迹/Seidel/ThinFilm/Airy-MTF）与 `src/camera/`（DoF/Iris/PDAF-CDAF/IBIS/Exposure/Shutter/BSI CMOS/EMVA 1288）；<br>③ `packages/physics/golden/ch01.yaml`–`ch05.yaml`；<br>④ `packages/shader-kernels/src/{optics,camera}/` + 对应对拍夹具。 | `REQ-07`（Ch.1–Ch.5 全部 Golden Test Cases 100% 覆盖与通过、GPU-CPU 像素对拍）；`REQ-01`（`REFERENCE_SHOT` SSOT） | **`Codex`**（专属独立 sub-worktree，零写入 `site/` 及 M1-B 路径） | M0 commit 已就绪（`@ptp/lab-contract` 已冻结） | `npm run typecheck && npm run lint:arch && npm run test:physics -- ch01 ch02 ch03 ch04 ch05 && npm run test:shaders -- optics camera` 全绿；提交独立 commit 后合回主功能分支 |
| **M1-B · Track 3+4 物理与 GLSL 数学核**<br>（并行轨 B · 独立 sub-worktree） | 交付 Ch.6–Ch.9 全部双精度物理内核与对应 GLSL 数学核：<br>① `packages/physics/src/isp/`（BLC/DPC/Mesh LSC/GIC/GAT/AWB/Malvar-Hamilton-Adams Demosaic/CCM/33³ 四面体 3D LUT/ISP 8-Step）；<br>② `packages/physics/src/display/`（HDR+ Y 通道 16×16 2D FFT Wiener + 频谱缓存、Bilateral/USM、AgX/ACES/Gamma TMO、YCbCr 4:2:0、JPEG 8×8 DCT Annex K、ISO 21496-1 Gain Map、Subpixel + 蓝噪声）与 `src/px-ops.ts`；<br>③ `packages/physics/golden/ch06.yaml`–`ch09.yaml`；<br>④ `packages/shader-kernels/src/{isp,display}/` + 对应对拍夹具。 | `REQ-07`（Ch.6–Ch.9 全部 Golden Test Cases 100% 覆盖与通过、GPU-CPU 像素对拍）；P3 锁定算法规格（`L7.4` 8-Pass、`L8.1` Y-FFT+频谱缓存） | **`Codex`**（专属独立 sub-worktree，与 M1-A 零文件写入重叠） | M0 commit 已就绪（`@ptp/lab-contract` 已冻结） | `npm run typecheck && npm run lint:arch && npm run test:physics -- ch06 ch07 ch08 ch09 && npm run test:shaders -- isp display` 全绿；与 M1-A 按序合回主功能分支后运行 `npm run test:physics && npm run check:golden && npm run test:shaders` 核验全量 100% 覆盖并提交 |
| **M2 · Ch.1–Ch.3 视觉交互与 4 座 Anatomy**<br>（内容与视觉批次 1） | 交付封面 `/` (`/en/`)、Ch.1–Ch.3 中英双语 MDX 正文与折叠硬核公式、10 台同源实验台（`L1.1`–`L3.3`）、**4 座 Anatomy 图解**（`fig21-bench` Figure、`fig31-iris` Hero、`fig32-pdaf` Hero 含 `IsoGlLayer`、`fig33-ibis` Hero）与对应双主题 AVIF 降级图。<br>文件范围：`site/src/content/chapters/{zh,en}/ch01..03.mdx`、`site/src/figures/{fig21-bench,fig31-iris,fig32-pdaf,fig33-ibis}/`、`site/src/labs/ch{1,2,3}.*/`、封面页与本批双语词典。 | `REQ-01`–`REQ-06`（封面与 Ch.1–Ch.3）；`PERF-02`（4 座 Anatomy `audit passed` + `line ends: 0`） | **`agy`** | M1-A + M1-B 合回完成（真实 `@ptp/physics` 与 `@ptp/shader-kernels` 可直接消费，零 `__stub__`） | `npm run typecheck && npm run check:i18n && npm run check:fonts && npm run figures:check && npm run figures:lines && npm run posters:capture && npm run build`；定向 E2E `npm run test:e2e -- --grep "ch01|ch02|ch03|cover"` 通过；4 座图解与本批页面 1×/4× 视觉审校无瑕后提交 commit |
| **M3 · Ch.4–Ch.6 视觉交互与 2 座重磅 Hero Anatomy**<br>（内容与视觉批次 2） | 交付 Ch.4–Ch.6 中英双语 MDX 正文与折叠硬核公式、8 台同源实验台（`L4.1`–`L6.3`）、**2 座重磅 Hero Anatomy**（`fig42-shutter` 焦平面双帘幕快门、`fig51-cmos` BSI CMOS 像素堆栈与 4T-APS+CDS 含 `IsoGlLayer` 穿透光）与双主题 AVIF 降级图。<br>文件范围：`site/src/content/chapters/{zh,en}/ch04..06.mdx`、`site/src/figures/{fig42-shutter,fig51-cmos}/`、`site/src/labs/ch{4,5,6}.*/` 与本批双语词典。 | `REQ-01`–`REQ-06`（Ch.4–Ch.6）；`PERF-02`（2 座 Hero Anatomy `audit passed` + `line ends: 0` + Light 叠纸墨量单调） | **`agy`** | M2 commit 已完成 | `npm run typecheck && npm run check:i18n && npm run check:fonts && npm run figures:check && npm run figures:lines && npm run posters:capture && npm run build`；定向 E2E `npm run test:e2e -- --grep "ch04|ch05|ch06"` 通过；2 座 Hero 图解 4× 局部接缝审校无瑕后提交 commit |
| **M4 · Ch.7–Ch.9 视觉交互、ISP 总装、光子闭环、Fig 9.4 与 70+ 文献页**<br>（内容与视觉批次 3） | 交付 Ch.7–Ch.9 中英双语 MDX 正文与折叠硬核公式、12 台同源实验台（`L7.1`–`L9.4`，含 P3 锁定的 `L7.4` 8-Pass ISP 总装台与 `L8.1` HDR+ Y-FFT 频域融合）、**`fig94-subpixel`**（`Fig 9.4` Figure 级 Anatomy）、Ch.1↔Ch.9 `REFERENCE_SHOT` 光子闭环回顾卡、完整 `references.yaml`（70+ 去重一手文献 + 章节回链）与 `glossary.yaml`。<br>文件范围：`site/src/content/chapters/{zh,en}/ch07..09.mdx`、`site/src/content/{references,glossary}.yaml`、`site/src/figures/fig94-subpixel/`、`site/src/labs/ch{7,8,9}.*/`、`/references/` 页。 | `REQ-01`（九章闭环 + 首尾呼应）、`REQ-02`（70+ 文献与回链）、`REQ-03`–`REQ-06`（全量 30 台闭环）、`PERF-02`（7/7 Anatomy 齐备） | **`agy`** | M3 commit 已完成 | `npm run typecheck && npm run lint:arch && npm run check:i18n && npm run check:cites && npm run check:fonts && npm run figures:check && npm run figures:lines && npm run posters:capture && npm run build`；定向 E2E `npm run test:e2e -- --grep "ch07|ch08|ch09|references|chain-echo"` 通过；提交 commit |
| **M5 · 全站出版级抛光、`[重测·收尾]` 全量门禁与独立只读 R1/R2 审查**<br>（统一收尾与 MR 就绪） | ① 全站排版韵律、跨章视觉一致性、中英文折行、零基础小白直觉文案润色与 Light 暖纸墨色微调；<br>② 集中执行 1 次全量 L0–L3 自动化验证（含全部 `[重测·收尾]` 项）；<br>③ 由**独立只读 `Codex`** 按 `code-review` 执行全仓累计 diff R1 审查 → 针对有效问题定向修复并复测 → R2 终审收敛；<br>④ 汇总整份交付 MR 就绪并移交 **G3 主人真机与 L4 体验验收**。 | 方案 §8 **全量验收矩阵**（L0 + L1 + L2 + L2 `[重测·收尾]` + L3 `[重测·收尾]`）与 §8.1 **L4（G3 真机交接）** | **`agy`**（抛光、全量门禁执行与审查修复）；<br>**独立只读 `Codex`**（累计 diff R1/R2 统一审查）；<br>**主人**（G3 真实设备与美学/直觉验收） | M4 commit 已完成（全部 9 章 30 台 7 图 70+ 文献功能齐备） | 1. 全量 L0–L2：`typecheck`、`lint:arch`、`test:physics`、`check:golden`、`test:shaders`、`test:integration`、`check:i18n`、`check:cites`、`check:fonts`、`figures:check`、`figures:lines`、`build`、`check:budget`、`test:e2e` 全部退出码 0；<br>2. `[重测·收尾]`：`npm run test:screens`（22 页 1×/4× 视觉归档）+ `npm run bench:perf`（纯无头 Metal Chrome 30 台桌面/移动 4× FPS + DRS 超载 + 22 页首屏可交互 P50 + Lighthouse 13 TBT）全部绿灯；<br>3. 独立只读 `Codex` R1/R2 审查无阻塞项；<br>4. 汇总 MR 就绪，提供 L4/G3 验收包（含 `dist/` 预览入口、`?debug=1` 真机指南与 4× 截图集） |

### 2.1 并行与串行依赖拓扑

```mermaid
flowchart LR
    P04["P0-P4 前置预研 (已 PASS)"] --> M0["M0: 底座、契约冻结与垂直切片 (Codex + agy)"]
    M0 --> M1A["M1-A: Ch.1-5 物理与 GLSL 核 (Codex · sub-worktree A)"]
    M0 --> M1B["M1-B: Ch.6-9 物理与 GLSL 核 (Codex · sub-worktree B)"]
    M1A --> MERGE1["按序合回主功能分支 · 全量 Golden 与 Shader Parity"]
    M1B --> MERGE1
    MERGE1 --> M2["M2: 封面 + Ch.1-3 + 4 座 Anatomy (agy)"]
    M2 --> M3["M3: Ch.4-6 + 2 座 Hero Anatomy (agy)"]
    M3 --> M4["M4: Ch.7-9 + ISP 总装 + Fig 9.4 + 70+ 文献 (agy)"]
    M4 --> M5["M5: 全站抛光 + 全量 L0-L3 收尾重测 + 独立只读 Codex R1/R2 审查"]
    M5 --> G3["G3: 主人真机与 L4 体验验收 (iPhone/Android/Safari + 美学/直觉)"]
```

---

## 3. 当前里程碑：M0（技术底座与垂直切片）

- **执行边界**：
  - **包含**：`npm workspaces` 根配置、`packages/lab-contract` 完整类型定义、`packages/physics` 与 `packages/shader-kernels` 空骨架及测试运行器、`vendor/anatomy-kit/` 迁入、`site/` Astro 7.5（`unified()` KaTeX）+ 双主题 Token（含 WCAG AA 覆写 `--anatomy-*`）+ `ink.glsl` + 方案 1 标题字体子集化脚本 + `GpuHub`（策略 B `shared-2d` + 策略 C `dedicated-gl` 回退）/`LabRuntime`/`Scheduler`/`LabStore`/`PixelWorker`/`log.ts` 全套运行时、L0/L1/L2 自动化门禁脚本骨架，以及 1 个可交互垂直切片标本页（验证排版、双主题零 FOUC、1 台最小 WebGL2 样本、1 台最小 Anatomy 样本）。
  - **不包含**：Ch.1–Ch.9 正式物理算法实现（归 M1-A/M1-B）、正式业务章节叙事与 30 台实验台业务逻辑（归 M2–M4）、全量 `[重测·收尾]` 压测与独立审查（归 M5）。
- **设计与验收就绪**：全部架构、契约与 P0–P4 预研均已定版通过，无设计缺口，具备立即启动条件。
- **最早联调点**：M0 末尾在本地静态构建产物中跑通“Astro SSR 读数 → `LabStore` → `GpuHub (shared-2d)` + `IsoGlLayer` → `window.__ptp.stats()` → `tokens-contrast` + `gpu-hub-isolation` 集成测试”，由 `agy` 牵头验证 `Codex` 产出的 `@ptp/lab-contract` 与空核包可无缝导入构建。

| 仓库／工作区 | 当前任务与责任 | 起始基线／目标分支 | 对端／环境依赖 |
|---|---|---|---|
| `photon-to-pixel` 主功能分支（如 `feat/photon-to-pixel`） | **步骤 1（`Codex`）**：搭建根 `package.json`（npm workspaces，锁 `typescript@~6.0.3`）、`tsconfig.base.json`、`packages/lab-contract/src/index.ts`、`packages/physics` 与 `packages/shader-kernels` 骨架及 `golden.spec.ts` / `check-golden-coverage.mjs`。<br>**步骤 2（`agy`）**：基于步骤 1 commit，迁入 `vendor/anatomy-kit/`，搭建 `site/` Astro 7.5（`@astrojs/markdown-remark@7.4.0` + `unified()`）、双主题 Token + WCAG AA 覆写、方案 1 字体脚本、`GpuHub`/`LabRuntime`/`Scheduler`/`PixelWorker` 与视觉标本切片，跑通 M0 全部定向快测。 | 基于 `main@82eaaf9` + 定版文档 commit；全程沿用同一功能分支，最终 M5 汇总 MR 合回 `main` | 本机 `Node v26.4.0` / `npm 11.17.0`；纯无头 Metal Chrome；`~/.agents/skills/anatomy/` 源套件；`ego-browser` 用于标本页视觉审校 |

---

## 4. 当前进展与问题

| 里程碑 | 当前状态与实际结果 | 证据／Commit 引用 | 下一动作与负责方 |
|---|---|---|---|
| **前置预研 P0–P4** | **已完成（全部 PASS）**：工具链版本锁、策略 B `shared-2d` 胜出、纯无头 Metal Chrome 0% CV 测量链、`L7.4`/`L8.1` 压测锁定、标题思源宋体 85.9 KB 子集化全部实测验证通过 | `.dev-flow/spikes/p1_p4_report.md`（分支 `shenyue/spike-m0-p1-p4`） | 结论已写入正式方案与 `AGENTS.md`，无需复跑 |
| **文档定版（Phase 1）** | **已完成**：正式方案 `docs/specs/photon_to_pixel_arch.md`、交付计划 `docs/plans/photon_to_pixel_arch.md` 与 `AGENTS.md` 定稿提交 | 本分支 `shenyue/docs-finalize` 最新 commit | 汇总交付计划并进入 M0 实施授权 |
| **M0** | **待启动** | — | 获授权后，先派 **`Codex`** 落地 M0 步骤 1（workspace + `@ptp/lab-contract` + 内核包骨架），紧接派 **`agy`** 完成 M0 步骤 2（Astro 7.5 运行时底座 + 视觉标本切片） |
| **M1-A / M1-B** | 未开始（阻塞于 M0 commit） | — | M0 通过定向快测后，双开隔离 sub-worktree 并行派发 **`Codex`** |
| **M2 / M3 / M4** | 未开始（阻塞于 M1 合回） | — | 按 M2 → M3 → M4 串行由 **`agy`** 推进并逐批完成 4× 视觉审校 |
| **M5 & G3** | 未开始（阻塞于 M4 commit） | — | M4 完成后由 **`agy`** 抛光并跑全量 L0–L3 `[重测·收尾]`，随后派**独立只读 `Codex`** 做 R1/R2 审查，收敛后移交主人 G3 真机验收 |
