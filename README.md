# Photon to Pixel · 光子到像素

一部关于数字相机的九章交互科普图鉴。从光子进入镜片开始，沿途拆解对焦、曝光、传感器、RAW 处理、计算摄影和编码，直到屏幕发出的光重新抵达人眼。

正文以无需公式的直觉解释起步，可展开的 `<Deep>` 深入层收录数学推导、工程取舍和文献出处。全站有 **30 台交互实验台、7 座 Anatomy 2.5D 等轴测剖面图、86 条一手文献索引**，提供光学暗室（Dark）与暖纸（Light）双主题，以及完整的中英静态镜像。

## 九章目录

中文从 `/` 进入，英文从 `/en/` 进入。下表为中文路由，英文对应路由加 `/en` 前缀。文献索引位于 `/references/` 与 `/en/references/`。

| 章 | 路由 | 实验台与剖面亮点 |
| --- | --- | --- |
| 01 光与人眼视觉 | `/ch01-light-vision/` | 黑体光谱、视锥响应与同色异谱 |
| 02 复合镜头与像差 | `/ch02-lens-optics/` | 小孔到透镜的光学导轨剖面、Double-Gauss 光线追迹、Seidel 像差、薄膜镀膜、艾里斑与 MTF |
| 03 光圈、对焦与防抖 | `/ch03-aperture-af-is/` | 虹膜光圈、双像素相位对焦、五轴机身防抖三座剖面，联动散景、对焦与抖动模拟 |
| 04 测光、曝光与快门 | `/ch04-exposure-shutter/` | 中灰测光与画幅等效、焦平面双帘幕剖面、卷帘与全局快门对比 |
| 05 CMOS 传感器 | `/ch05-cmos-sensor/` | 背照式 CMOS 像素堆栈剖面与相关双采样、双转换增益与光子传递曲线 |
| 06 RAW 前端预处理 | `/ch06-raw-isp-frontend/` | 黑电平、坏点修正、镜头阴影补偿、绿通道不平衡校正与 Anscombe 方差稳定 |
| 07 色彩重建 | `/ch07-color-reconstruction/` | 白平衡与粉红高光、去马赛克对照、色彩校正矩阵与噪声、3D LUT 与八步 ISP |
| 08 计算摄影与 HDR | `/ch08-computational-hdr/` | HDR+ 多帧对齐与 Wiener 融合、降噪与锐化、Gamma 比特分配、色调映射 |
| 09 编码与显示 | `/ch09-codec-display/` | YCbCr 色度抽样、JPEG DCT 与量化、HDR Gain Map、LCD 与 OLED 子像素剖面 |

## 本地开发

使用 Node.js **26.4.0** 与 **npm 11.17.0** 复现仓库验证环境。在仓库根目录执行：

```sh
npm ci
npm run dev
```

打开开发服务器输出的地址。生成并预览生产站点：

```sh
npm run build
npm run preview --workspace @ptp/site
```

## 静态部署

- **根路径**（Cloudflare Pages、Vercel、Netlify 或静态 Nginx）。在仓库根目录运行 `npm run build`，将根目录生成的 `dist/` 发布到站点根路径。
- **GitHub Pages 项目子路径**。运行 `PTP_BASE=/photon-to-pixel/ npm run build`，发布同一个输出目录 `dist/`。项目名不同时，将 `PTP_BASE` 改为对应的挂载路径。

产物包含预渲染 HTML、样式、脚本和静态资源，可由静态文件服务器直接托管。

## 架构

| 路径 | 职责 |
| --- | --- |
| [`packages/lab-contract/`](packages/lab-contract/) | 实验台、渲染表面、GPU 调度和像素操作的 TypeScript 契约 |
| [`packages/physics/`](packages/physics/) | 独立于 DOM 的双精度物理与成像算法、参考拍摄参数、测试图与 Golden 用例 |
| [`packages/shader-kernels/`](packages/shader-kernels/) | 共享 GLSL ES 3.00 数学核、TypeScript 参考实现和 CPU/GPU 对拍夹具 |
| [`site/`](site/) | Astro 静态路由与双语 MDX、KaTeX 预渲染、原生 TypeScript 实验台运行时 |
| [`docs/research/`](docs/research/) | 一手文献调研、算法依据与 Golden 用例来源 |
| [`docs/specs/`](docs/specs/) | 技术规格、架构决策与验收标准 |

实现细节见 [技术架构方案](docs/specs/photon_to_pixel_arch.md)。

## 验证命令 · Validation

从仓库根目录运行。先构建站点，再检查产物预算。

| 命令 · Command | 中文 | English |
| --- | --- | --- |
| `npm run typecheck`、`npm run lint:arch` | 类型与架构约束 | Type and architecture checks |
| `npm run test:physics`、`npm run check:golden` | 物理测试与调研用例覆盖 | Physics tests and research fixture coverage |
| `npm run test:shaders`、`npm run test:integration` | 着色器对拍与集成测试 | Shader parity and integration tests |
| `npm run check:i18n`、`npm run check:cites` | 双语结构、引用与公式位置 | Bilingual structure, citations and formula placement |
| `npm run check:fonts`、`npm run figures:check` | 字体子集预算与剖面图审计 | Font subset budgets and figure audits |
| `npm run build`、`npm run check:budget` | 静态构建、产物预算与根路径及子路径链接 | Static build, asset budgets and root/subpath links |

## English overview

**Photon to Pixel** is a nine-chapter interactive atlas of digital imaging. It follows light through the lens, exposure and sensor, then follows the image through RAW processing, color reconstruction, computational photography and encoding until the display emits light back to the eye. Read the formula-free narrative first, then open the deeper sections for mathematics, engineering trade-offs and sources. The Chinese and English editions share 30 interactive labs, seven Anatomy isometric cutaways, a bibliography of 86 primary sources, and Dark and Light themes.

Use Node.js 26.4.0 and npm 11.17.0. Run `npm ci` to install, `npm run dev` to develop, and `npm run build` followed by `npm run preview --workspace @ptp/site` to preview the production build. Publish `dist/` to any static host. For a GitHub Pages project site, build with `PTP_BASE=/photon-to-pixel/ npm run build` before publishing the same output directory.
