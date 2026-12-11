# 03 · RAW 域前端预处理、色彩重建、去马赛克、CCM 与 3D LUT 权威文献调研报告

> **项目**：Photon to Pixel · 光子到像素（Ch.6–Ch.7 技术基石）  
> **受众**：
> 1. **ISP / 色彩内核研发（TypeScript / WebGPU / WASM 纯函数实现）**：完整提供经机器验算的物理模型、3×3 色彩矩阵、Malvar-He-Cutler 5×5 卷积核、Hamilton-Adams 方向插值、6 分支四面体 3D LUT 插值、边界处理规范与 Golden Test Cases。
> 2. **视觉 / 交互 / 科普文案研发**：提供面向普通读者的直觉类比、高频摄影/工程误区拆穿、7 个交互实验台（含实时 RAW→ISP 分步像素显微镜）规格蓝图与中英双语术语规范。
>
> **数值验算声明**：本文全部 3×3 色彩空间矩阵、Bradford 色适应矩阵、Malvar 5×5 去马赛克卷积核、McCamy 色温多项式与 Golden Test Cases 均通过双精度浮点脚本完成行和（Row Sum = 1）、白点映射（$M\cdot\mathbf{1}=W$）、正逆矩阵一致性（$M\cdot M^{-1}=I$，$<10^{-12}$）与常量色不变性校验。

---

## 目录

- [第六章：ISP 全局拓扑与 RAW 域前端预处理（ISP Front-End）](#第六章isp-全局拓扑与-raw-域前端预处理isp-front-end)
  - [6.1 现代硬件 ISP 流水线全景拓扑与线性 RAW 域铁律](#61-现代硬件-isp-流水线全景拓扑与线性-raw-域铁律)
  - [6.2 黑电平校正（Black Level Correction, BLC）](#62-黑电平校正black-level-correction-blc)
  - [6.3 坏点检测与修复（Defective Pixel Correction, DPC）](#63-坏点检测与修复defective-pixel-correction-dpc)
  - [6.4 镜头阴影校正（Lens Shading Correction, LSC）](#64-镜头阴影校正lens-shading-correction-lsc)
  - [6.5 绿通道不平衡校正（GIC）与 RAW 域保边降噪（VST/Anscombe）](#65-绿通道不平衡校正gic与-raw-域保边降噪vstanscombe)
- [第七章：色彩重建与风格化——AWB、去马赛克、CCM 与 3D LUT](#第七章色彩重建与风格化awb去马赛克ccm-与-3d-lut)
  - [7.1 自动白平衡（AWB）与高光粉红化解剖](#71-自动白平衡awb与高光粉红化解剖)
  - [7.2 去马赛克（Demosaicing）频域原理、四大算法与标准合成测试图](#72-去马赛克demosaicing频域原理四大算法与标准合成测试图)
  - [7.3 色彩校正矩阵（CCM）、Luther-Ives 条件与标准色彩空间矩阵](#73-色彩校正矩阵ccmluther-ives-条件与标准色彩空间矩阵)
  - [7.4 3D LUT 与胶片模拟：三线性 vs 四面体插值](#74-3d-lut-与胶片模拟三线性-vs-四面体插值)
- [第八章：Codex 工程落地——Golden Test Cases 与边界规范](#第八章codex-工程落地golden-test-cases-与边界规范)
- [第九章：交互实验台蓝图建议（Ch.6–Ch.7）](#第九章交互实验台蓝图建议ch6ch7)
- [第十章：中英双语核心术语规范对照表](#第十章中英双语核心术语规范对照表)
- [第十一章：一手参考文献与国际标准目录](#第十一章一手参考文献与国际标准目录)

---

## 第六章：ISP 全局拓扑与 RAW 域前端预处理（ISP Front-End）

### 6.1 现代硬件 ISP 流水线全景拓扑与线性 RAW 域铁律

#### 1. 权威拓扑：从光子计数矩阵到人眼可看照片
依据 Karaimer & Brown (ECCV 2016) 开源相机成像管线模型、Ramanath et al. (IEEE SPM 2005) 以及 Delbracio et al. (Annual Review of Vision Science 2021) 对现代手机与无反相机硬件 ISP（Image Signal Processor）的梳理，一条工业级单帧 ISP 的真实执行拓扑分为**三大域（Linear Bayer RAW 域 → Linear RGB 场景线性域 → Nonlinear Display / YCbCr 域）**：

```text
[1. 线性单通道马赛克域 · Linear Bayer RAW Domain]  (每像素仅 1 个通道，物理光子数线性成正比)
  Sensor RAW (10/12/14-bit Linear Bayer, e.g. RGGB)
    │
    ├─► BLC   (Black Level Correction · 黑电平扣除与归一化)
    ├─► LIN   (Linearization · 非线性压缩/双增益合并解线性化，如 12-bit 压缩曲线或 HDR 合成)
    ├─► DPC   (Defective Pixel Correction · 静态/动态坏点检测与同色邻域修复)
    ├─► LSC   (Lens Shading Correction · 亮度与色偏 2D 网格增益补偿)
    ├─► GIC   (Green Imbalance Correction · Gr/Gb 绿通道灵敏度均衡)
    ├─► RNR   (RAW Denoise · 基于泊松-高斯噪声模型与 VST 的马赛克域保边降噪)
    └─► AWB   (Auto White Balance · 线性 RAW 域三通道增益 gR, 1, gB 平衡光源色温)
          │
          ▼  ─────── 空间重建边界（每像素从 1 通道变为 3 通道） ───────
[2. 场景线性三通道域 · Scene-Linear RGB Domain]
  Demosaic    (去马赛克：Nearest / Bilinear / Malvar 5×5 / Hamilton-Adams / AHD)
    ├─► HLR   (Highlight Reconstruction · 饱和高光通道比率修复，消除粉红高光)
    ├─► CCM   (Color Correction Matrix · Camera RGB → CIE XYZ_D50 → Working Linear RGB)
    └─► 3D LUT / Look (非线性色彩风格化 / 胶片模拟 / 肤色保护 / 色域软压缩)
          │
          ▼  ─────── 非线性映射边界（动态范围压缩与感知编码） ───────
[3. 显示非线性与亮色分离域 · Display-Referred / YCbCr Domain]
  Tone Mapping (全局/局部色调映射，将高动态范围压入 [0, 1] 显示区间)
    ├─► OETF / Gamma (如 sRGB 分段伽马曲线、PQ / HLG)
    ├─► RGB → YCbCr (BT.709 / BT.601 亮色分离)
    ├─► YUV Denoise & Sharpen (色度强降噪 + 亮度保边锐化 USM/双边滤波)
    └─► Encode (JPEG / HEIF / AVIF / H.265 量化与熵编码)
```

> **现代手机计算摄影（Burst ISP）的演进注记**：Delbracio et al. (2021) 与 Hasinoff et al. (HDR+, SIGGRAPH Asia 2016) 指出，旗舰手机会在 **BLC/LIN 之后、Demosaic 之前**插入“多帧对齐融合（Burst Align & Merge）”——甚至直接利用亚像素抖动在 RAW 域完成多帧超分与去马赛克合并（Hand-held Multi-Frame Super-Resolution），其背后的数学铁律与单帧前端完全一致。

#### 2. 为什么大量校正必须在“未去马赛克的线性 RAW 域”完成？

这是理解 ISP 架构的**第一性原理**，由三条不可违背的数学性质决定：

1. **物理加法与乘法线性性（Linearity of Radiometry）**：
   CMOS 光电二极管输出的电子数 $N_e$ 与入射光子通量 $\Phi$ 在满阱容量内严格呈线性关系：$I_{\text{raw}}(x,y) = k \cdot \Phi(x,y) + BL + n$。黑电平是纯粹的**加法偏置**，镜头暗角与白平衡是纯粹的**乘法增益**。一旦经过 Gamma（$x^{1/2.2}$）或 S 型 Tone Curve，加法变为非线性扭曲 $(x + BL)^{1/2.2} \ne x^{1/2.2} + BL^{1/2.2}$，乘法白平衡也会破坏灰阶跟踪并扭曲高光色彩。
2. **噪声的空间独立同分布假设（Spatial Independence of Noise）**：
   在去马赛克之前，每个像素的读出噪声与散粒噪声在空间上**相互独立**（零空间相关性），且严格服从单像素**泊松-高斯分布** $\mathrm{Var}(I) = \alpha \mu + \sigma_{\text{read}}^2$。一旦经过 Demosaic，相邻像素被线性或非线性加权混合，原本独立的白噪声瞬间变成**空间相关且通道耦合的彩色斑块（Color Blotches）**——此时再做坏点检测、绿平衡或物理降噪，一颗单像素坏点已经扩散成一个 $3\times3$ 或 $5\times5$ 的“十字彩色星芒”，彻底无法干净剔除。
3. **跨通道串扰前阻断误差传播（Error Containment）**：
   AWB 若放在 Demosaic 之后，由于传感器绿通道灵敏度通常是红/蓝通道的 1.5–2.2 倍，未白平衡的 Bayer 网格中邻近 R 与 G 像素数值落差极大，会误导 Malvar / Hamilton-Adams 等**依赖跨通道色差恒定假设（$R-G \approx \text{const}$）**的去马赛克算法，导致严重的边缘拉链与伪色。因此工程 ISP 普遍在 Demosaic 之前施加白平衡（或在去马赛克内部先除以 WB 增益）。

> **小白直觉类比**：把 RAW 域预处理想象成**“做菜前的洗菜与挑虫”**——坏点是菜叶上的一粒沙子（DPC），黑电平是秤盘自重去皮（BLC），镜头阴影是锅底受热不均（LSC）。你必须在把菜切碎炒匀（Demosaic + Gamma 烹饪）之前去皮、挑沙、调火候；一旦混在一起打成糊，沙粒就碎成满碗牙碜，再也挑不出来了。

> **常见误区拆穿**：
> - ❌ *误区*：“RAW 文件就是相机直接保存的未压缩彩色照片，只是体积更大。”
> - ✅ *真相*：RAW 根本不是彩色图，它是一张**单通道灰度马赛克数值表**。你在电脑里看到的 RAW 缩略图，其实是相机内嵌的预览 JPEG，或者软件实时替你跑完了一整套简版 ISP 才渲染出来的。

---

### 6.2 黑电平校正（Black Level Correction, BLC）

#### 1. 为什么真实相机盖上镜头盖拍全黑，RAW 数值不是 0 而是 64 / 512 / 2048？

设想镜头完全遮光（入射光子数 $\Phi = 0$）。此时传感器仍存在两类零光信号：
- **暗电流（Dark Current）**：硅晶格热激发产生的漏电子，随曝光时间与芯片温度指数增长（温度每升约 6–8°C 翻倍）。
- **零均值高斯读出噪声（Read Noise）**：$\epsilon \sim \mathcal{N}(0, \sigma_{\text{read}}^2)$，来自源极跟随器、列放大器与 ADC 量化电路，其瞬时值**一半为正、一半为负**。

如果 ADC 的零光基准直接设为数字码值 `0`，则所有无符号整数输出都会把噪声的负半周截断（Clip to 0）：
$$Y = \max(0, \epsilon) \implies \mathbb{E}[Y] = \frac{\sigma_{\text{read}}}{\sqrt{2\pi}} \approx 0.3989\,\sigma_{\text{read}} > 0$$
这会造成两大灾难：
1. **暗部均值系统性上偏（Bias Shift）**：多帧堆栈降噪或空间平均无法把零光均值收敛回 0，暗部永远浮着一层灰雾。
2. **暗部色偏（Shadow Color Cast）**：由于白平衡给红/蓝通道乘以更大增益（如 $g_R \approx 2.0, g_B \approx 1.5$），被截断偏高的 R/B 暗噪声底会被不对称放大，使极暗影发紫或发洋红！

**工程解法**：CMOS 读出电路在 ADC 之前主动叠加一个**正向直流偏置（Pedestal / Bias Offset）**，把零光中位值抬升到足够容纳 $-5\sigma \sim -10\sigma$ 负噪声的安全平台：
- 10-bit 手机传感器常见：`64`（如早期 Pixel / 手机 RAW10）
- 12-bit 传感器常见：`256` 或 `512`（如部分 iPhone DNG 为 `528`）
- 14-bit 无反/单反传感器常见：`512`（Sony Alpha 系列典型值）、`2048`（Canon EOS R 系列高/中 ISO 典型值）、`1008` / `600`（Nikon 部分机型）

#### 2. 光学黑区（Optical Black, OB）硬件结构与精确扣除公式

现代 CMOS 传感器在有效成像区（Active Pixel Array）的四周边缘（常见顶部/左侧数十行/列）布置了一圈**物理覆盖不透光金属遮蔽层（Aluminum/Tungsten Light Shield）**的像素，称为**光学黑区（Optical Black, OB）**。它们与有效像素处于同一块硅片、经历相同的温度、曝光时间、模拟增益（ISO）与暗电流漂移，却永远接收不到外界光子。

ISP 每帧实时对 OB 区域按 Bayer 四个子通道分别统计均值（通常剔除 OB 区内的坏点后再求截尾均值），得到每通道实时黑电平 $(BL_R, BL_{Gr}, BL_{Gb}, BL_B)$：

$$I_{\text{norm}}(y, x) = \frac{I_{\text{raw}}(y, x) - BL_{c(y,x)}}{WL - BL_{c(y,x)}}$$

其中：
- $c(y,x) \in \{R, Gr, Gb, B\}$ 由像素坐标奇偶性及 CFA 排列（如 RGGB）唯一确定；
- $WL$ 为传感器有效白电平（White Level / Saturation Level，例如 14-bit 理论满码 $2^{14}-1 = 16383$，实际传感器满阱标定值可能略低，如 `15282` 或 `16383`，应读取 DNG `WhiteLevel` 标签）。

> **给 Codex 的关键实现铁律（负噪声保留原则）**：
> 在执行 BLC 后，**切忌立刻硬截断 `Math.max(0, v)`！** 应使用 `Float32Array` 保留微小负值（例如 `-0.00025`）继续送入后续的 DPC、LSC、GIC 和 RAW Denoise 模块，确保暗部零均值噪声统计无偏；仅在进入对数/幂次非线性算子（如 Gamma / Tone Mapping / 最终显示输出）前执行 `[0, 1]` 截断或平滑软截断。

---

### 6.3 坏点检测与修复（Defective Pixel Correction, DPC）

#### 1. 静态坏点表 vs 动态坏点检测

CMOS 传感器在制造与服役期间会出现三类像素缺陷：
- **死点（Dead Pixel）**：始终输出接近黑电平（光响应极低或短路）。
- **亮点 / 热像素（Hot Pixel）**：暗电流异常高（晶格缺陷导致载流子复合中心），在长曝光或高 ISO 下呈现刺眼孤立亮点。
- **粘滞像素（Stuck Pixel）**：读出电平卡死在某固定非零码值。

工业 ISP 采用**“静态 + 动态”双层防御**：
1. **静态坏点表（Static Defect Pixel Table, SDPT）**：工厂标定（暗场 + 亮场平场测试）写入相机 OTP/EEPROM，或用户触发“像素映射（Pixel Mapping）”更新，直接按坐标清单替换，零误判风险。
2. **动态坏点检测与修复（Dynamic DPC）**：应对芯片老化及高空宇宙射线撞击硅晶格产生的新增热像素（无须返厂）。

#### 2. 保护星点与 1px 细线的同色 Bayer 3×3 动态 DPC 算法

**核心难点**：在未去马赛克的 Bayer 阵列中，相邻像素颜色不同，**严禁拿相邻的 G 去判断 R 是否为坏点**（一块纯红布上的 R 像素远亮于周围 G 像素！）。必须在**步长为 2 的同色 $3\times 3$ 邻域**（覆盖物理 $5\times 5$ 区域内的 8 个同色邻居）中判断。

设当前像素值 $P_c = I(y, x)$，其 8 个同色邻居为：
$$\mathcal{N}_8 = \{P_0, P_1, P_2, P_3, P_4, P_5, P_6, P_7\}$$
按行主序对应偏移 $(-2,-2), (-2,0), (-2,+2), (0,-2), (0,+2), (+2,-2), (+2,0), (+2,+2)$。

**步骤 1：极值-余量联合判据（避免误杀细线与真实亮点）**
令 $P_{\max} = \max(\mathcal{N}_8)$，$P_{\min} = \min(\mathcal{N}_8)$，设定绝对阈值 $\tau_{\text{abs}}$（抵御暗部读出噪声，如归一化值 $0.03\sim 0.05$）与相对比例阈值 $\tau_{\text{rel}}$（抵御亮部泊松散粒噪声，如 $0.20\sim 0.30$）：
$$\text{isHot} \iff (P_c - P_{\max}) > \max(\tau_{\text{abs}},\; \tau_{\text{rel}} \cdot P_{\max})$$
$$\text{isDead} \iff (P_{\min} - P_c) > \max(\tau_{\text{abs}},\; \tau_{\text{rel}} \cdot P_{\min})$$

*为何能保护 1px 细线？* 若一条亮竖线穿过中心像素，其正上方 $P_1$ 与正下方 $P_6$ 同样很亮，故 $P_{\max}$ 接近 $P_c$，$P_c - P_{\max} \approx 0$，**不会被误杀**！  
*为何星空摄影仍需警惕？* 一颗亚像素锐利恒星若只落在一个光敏点上，就会满足 `isHot`；高端相机或天文模式因此需结合镜头的光学点扩散函数（PSF 宽度：真实恒星经衍射/像差通常同时照亮相邻不同色通道的 $2\times 2$ 区域，而热像素严格孤立于单像素）做**跨通道确认**，或允许关闭动态 DPC。

**步骤 2：方向梯度最小配对修复（优于简单中值滤波，完美保边）**
若判定为坏点，计算 4 个对称方向的梯度：
$$g_H = |P_3 - P_4|,\quad g_V = |P_1 - P_6|,\quad g_{D1} = |P_0 - P_7|,\quad g_{D2} = |P_2 - P_5|$$
选取梯度最小的那个方向的均值作为修复值（若最小梯度并列，回退至 8 邻中位数）：
$$\hat{P}_c = \frac{P_{a^*} + P_{b^*}}{2}, \quad (a^*, b^*) = \arg\min_{d \in \{H, V, D1, D2\}} g_d$$

---

### 6.4 镜头阴影校正（Lens Shading Correction, LSC）

#### 1. 亮度衰减（Luma Shading）与边缘色偏（Color Shading）的物理成因

镜头阴影并非单一的“四角变暗”，而是叠加了两种截然不同的光学与半导体物理效应：
1. **亮度阴影（Luma Shading / Vignetting）**：
   - **自然渐晕（Natural Illumination Falloff）**：遵循 $\cos^4\theta$ 定律（$\theta$ 为像面离轴视角），即使理想无遮挡薄透镜，边缘照度也会随 $\cos^4\theta$ 衰减。
   - **机械口径蚀（Mechanical Vignetting）**：大光圈下，离轴斜光线被前后镜筒框物理截断，使边缘通光截面积进一步缩小（形成著名的“柠檬状”焦外光斑与急剧暗角）。
2. **色彩阴影（Color Shading / Chromatic Vignetting）**：
   - 现代大广角/手机镜头边缘的主光线入射角（Chief Ray Angle, **CRA**）可达 $25^\circ\sim 38^\circ$。即使微透镜做了向心偏移（Microlens Shift），斜入射光穿过微米级厚度的滤色片（CFA）与像素深阱（DTI 沟槽）时，不同波长的折射率、穿透深度（红光在硅中穿透远深于蓝光）及相邻像素光学串扰各不相同。
   - 结果：R、G、B 三个通道的径向衰减曲线**完全不重合**，典型表现是画面中心偏绿、四角发紫红（Magenta Corners）或反之——尤其是在短法兰距微单转接老式旁轴广角镜头时极其明显（著名的“红移 / 紫边暗角”）。

#### 2. 工业主流方案：2D 网格增益表（Mesh Shading）与多色温插值

早期的径向多项式 $g(r) = 1 + k_1 r^2 + k_2 r^4 + k_3 r^6$ 无法建模因镜头光轴偏心（Decentering）、非圆对称遮光罩或微透镜阵列边缘效应导致的非对称色偏。现代手机 ISP（Qualcomm Spectra / Apple ISP / MediaTek）与 Adobe DNG 规范（`OpcodeList2` 中的 `GainMap` Opcode #9）全面采用 **2D 网格增益表（Mesh Shading）**：
- 典型网格尺寸：**$17 \times 13$**（16×12 个网格单元，覆盖 4:3 画面）或 $33 \times 25$，按 **4 个 Bayer 通道（$R, Gr, Gb, B$）**分别存储标定增益值 $G_c[j][i] \ge 1.0$（画面中心通常归一化为 $1.0$，四角可达 $1.8 \sim 3.5$）。
- **坐标映射与双线性插值（Bilinear Mesh Lookup）**：
  对于分辨率 $W \times H$ 图像中的像素 $(x, y)$，映射到 $M \times N$ 网格（如 $17 \times 13$）：
  $$u = \frac{x}{W - 1}(M - 1),\qquad v = \frac{y}{H - 1}(N - 1)$$
  $$i_0 = \min(\lfloor u \rfloor, M - 2),\quad j_0 = \min(\lfloor v \rfloor, N - 2),\quad f_x = u - i_0,\quad f_y = v - j_0$$
  $$G_c(y, x) = (1-f_x)(1-f_y)G_c[j_0][i_0] + f_x(1-f_y)G_c[j_0][i_0+1] + (1-f_x)f_y G_c[j_0+1][i_0] + f_x f_y G_c[j_0+1][i_0+1]$$
  $$I_{\text{LSC}}(y, x) = I_{\text{in}}(y, x) \cdot G_{c(y,x)}(y, x)$$
- **多色温 LSC 动态插值**：由于不同光源（2800K 钨丝灯 vs 4000K 荧光灯 vs 6500K 日光）的光谱能量分布不同，滤色片边缘串扰与红外截止镀膜（IRCF）角度频移导致的 Color Shading 形态随色温剧烈变化！因此相机出厂会在 3–5 种标准光源（A / TL84 / D50 / D65）下拍摄均匀积分球标定多套 17×13 网格，运行时根据 AWB 估测的色温 $T$ 在相邻两套 LSC 网格间按 $1/T$ 线性插值，再按光圈/对焦距离调制（可换镜头则由镜头 ROM 实时上报对应焦距与光圈的渐晕系数）。

#### 3. 工程代价：暗角拉亮与四角噪声爆炸

假设边缘某像素的真实信号与噪声为 $I + n$，噪声标准差为 $\sigma$。施加 LSC 增益 $G$（例如拉亮 2 档暗角，$G = 4.0$）后：
$$I_{\text{LSC}} = G \cdot (I + n) = G\cdot I + G\cdot n \implies \sigma_{\text{LSC}} = G \cdot \sigma,\quad \mathrm{Var}(I_{\text{LSC}}) = G^2 \sigma^2$$
- 信噪比（SNR）看似不变（信号与噪声同乘 $G$），但**绝对噪声标准差被放大 $G$ 倍**！原本在角落里低于人眼暗部察觉阈值的微弱读出噪声，在拉亮 1.5–2 EV 后立刻浮出水面，表现为满屏彩噪与横竖条纹（Banding）。
- **工程权衡**：在高 ISO 夜景模式下，现代 ISP 会主动**降低 LSC 补偿强度（Adaptive LSC Roll-off，例如只补偿 50%–70% 亮度暗角，但保持 100% Color Shading 色偏校正）**，宁可留一点温和自然的暗角，也不让画面四角炸满噪点。

---

### 6.5 绿通道不平衡校正（GIC）与 RAW 域保边降噪（VST/Anscombe）

#### 1. 为什么 $G_r$ 和 $G_b$ 会“不平等”？迷宫伪影（Maze Artifact）解剖

在 RGGB Bayer 阵列中，绿色像素占据 50%，但从微观物理环境看，存在两种**截然不同的绿色像素**：
- **$G_r$**：左右紧邻红滤色片像素（R），上下紧邻蓝滤色片像素（B）；
- **$G_b$**：左右紧邻蓝滤色片像素（B），上下紧邻红滤色片像素（R）。

虽然两者头顶覆盖着完全相同的绿滤色片，但实际输出常有 $1\% \sim 5\%$ 的系统性灵敏度偏差，源于三类微纳尺度不对称：
1. **像素电路读出布局不对称**：4T-CMOS 常采用 2×2 或 1×4 共享浮置扩散节点（FD）结构，$G_r$ 与 $G_b$ 共享的晶体管走线电容与微透镜中心偏移存在微小差异。
2. **光/电串扰不对称（Optical & Electrical Crosstalk）**：硅对红光吸收深度大（$\sim 2\sim 3\,\mu\text{m}$），斜入射或扩散电子更容易从邻近 R 像素串入邻近绿像素，且行/列方向的金属布线遮挡（Metal Grid）不完全对称。

**不校正的后果**：一块平坦的灰色墙面，在 RAW 域里变成了 $G_r$ 稍亮、$G_b$ 稍暗的**棋盘格纹**。当后续的方向自适应去马赛克算法（如 Hamilton-Adams / AHD）看到这幅图时，会误以为这里存在高频细纹理，强行沿水平或垂直方向做边缘拼接，最终在平坦区域生出密密麻麻的**“迷宫伪影（Maze / Crosshatch Artifact）”**！

**经典 GIC 校正公式（局部差异估计 + 平滑阈值保护真实高频纹理）**：
在以绿像素 $(y, x)$ 为中心的 $5\times 5$ 窗口内，分别计算中心同类型绿像素（与 $(y,x)$ 同属 $G_r$ 或 $G_b$）与 4 个对角异类型绿像素 $(y\pm 1, x\pm 1)$ 的局部差异：
$$\bar{G}_{\text{opp}}(y,x) = \frac{1}{4}\Big(I(y-1,x-1) + I(y-1,x+1) + I(y+1,x-1) + I(y+1,x+1)\Big)$$
$$\delta(y,x) = \bar{G}_{\text{opp}}(y,x) - I(y,x)$$
为避免把真实的 1px 棋盘纹理抹平，引入局部梯度门控权重 $w(y,x) = \exp\!\left(-\frac{|\delta(y,x)|^2}{2\tau_{\text{gic}}^2}\right)$（仅当 $|\delta|$ 小于不平衡容限 $\tau_{\text{gic}}$，典型为局部亮度的 $3\%\sim 6\%$ 时激活均衡）：
$$I_{\text{GIC}}(y,x) = I(y,x) + \frac{1}{2}\,w(y,x)\,\delta(y,x)$$
此外，若 $G_r/G_b$ 偏差主要源自镜头 CRA 引起的空间渐变，2D 网格 LSC 中独立的 $G_r$ 与 $G_b$ 增益表即可先行消除大部分全局不平衡，再由局部 GIC 兜底残余棋盘差。

#### 2. RAW 域保边降噪：泊松-高斯噪声与广义 Anscombe 方差稳定变换（GAT）

在 RAW 域做降噪面临一个经典难题：**噪声强度随亮度剧烈变化（异方差性，Heteroscedasticity）**。
依据 Foi et al. (IEEE TIP 2008) 的传感器噪声模型，归一化线性 RAW 观测值 $z$ 服从**泊松-高斯混合分布**：
$$z = \alpha \cdot \mathcal{P}\!\left(\frac{y}{\alpha}\right) + \mathcal{N}(0, \sigma^2) \implies \mathbb{E}[z] = y,\qquad \mathrm{Var}(z) = \alpha y + \sigma^2$$
其中 $\alpha > 0$ 为系统转换增益（与 ISO 成正比，决定光子散粒噪声斜率），$\sigma$ 为读出噪声标准差。

如果直接用固定阈值的双边滤波（Bilateral）、非局部均值（NLM）或小波阈值去噪：
- 阈值按暗部 $\sigma$ 设，则亮部散粒噪声 $\sqrt{\alpha y}$ 根本滤不干净；
- 阈值按亮部 $\sqrt{\alpha y}$ 设，则暗部细节全被糊成油画！

**数学神技：广义 Anscombe 变换（Generalized Anscombe Transform, GAT，Starck et al. 1998；无偏逆变换 Mäkitalo & Foi, IEEE TIP 2013）**：
构造非线性映射 $f_{\text{GAT}}(z)$：
$$t = f_{\text{GAT}}(z) = \begin{cases} \dfrac{2}{\alpha}\sqrt{\alpha z + \dfrac{3}{8}\alpha^2 + \sigma^2}, & \text{if } z > -\dfrac{3}{8}\alpha - \dfrac{\sigma^2}{\alpha} \\[8pt] 0, & \text{otherwise} \end{cases}$$
经此变换后，无论原始像素是极暗阴影（$y=0.01$）还是明亮高光（$y=0.80$），变换域 $t$ 的噪声方差奇迹般地被**稳定为常数 1**：
$$\mathrm{Var}\big(f_{\text{GAT}}(z)\big) \approx 1$$
此时只需对 4 个拆分开的 Bayer 同色子平面 $(R, G_r, G_b, B)$ 在 $t$ 域施加**统一固定方差 $\sigma_t = 1$** 的保边高斯降噪器（如双边滤波、NLM 或 BM3D），得到去噪结果 $\hat{t}$，最后执行逆变换还原回线性 RAW 域：
- **精确代数逆（高信噪比渐近近似）**：
  $$\hat{y}_{\text{alg}} = \frac{\alpha}{4}\hat{t}^2 - \frac{3}{8}\alpha - \frac{\sigma^2}{\alpha}$$
- **Mäkitalo & Foi (2013) 闭式无偏逆近似（修正低光 $t \to 0$ 时的 Jensen 不等式统计偏差）**：
  $$\hat{y}_{\text{unbiased}} = \alpha\left[\frac{1}{4}\hat{t}^2 + \frac{1}{4}\sqrt{\frac{3}{2}}\hat{t}^{-1} - \frac{11}{8}\hat{t}^{-2} + \frac{5}{8}\sqrt{\frac{3}{2}}\hat{t}^{-3} - \frac{1}{8}\right] - \frac{\sigma^2}{\alpha}$$
  （注：上式对标准化变量 $\tilde{t}$ 在低光子区 $\hat{t} \lesssim 2\sqrt{3/8}$ 需查 Mäkitalo-Foi 预计算无偏查找表以确保单调非负。）

---

## 第七章：色彩重建与风格化——AWB、去马赛克、CCM 与 3D LUT

### 7.1 自动白平衡（AWB）与高光粉红化解剖

#### 1. 色彩恒常性：大脑 vs 相机的本质鸿沟
一张白纸放在 2800K 的暖黄白炽灯下，物理反射到眼球和相机镜头里的光谱其实是强烈的**橙黄色光**；放在 7500K 阴天阴影下，反射的则是**冷蓝光**。
- **人脑**拥有经过数百万年演化的**色彩恒常性（Color Constancy）**与视锥细胞适应机制，结合场景语义先验（知道白纸是白的、人脸是什么肤色、天空在上方），自动在神经层面把光源色偏“抵消”掉。
- **相机传感器**只是老实巴交的光子计数器，面对未知的反射率 $R(\lambda)$ 与光源光谱 $E(\lambda)$ 的乘积 $I_c = \int E(\lambda) R(\lambda) S_c(\lambda)\,d\lambda$，从一帧图像同时反推 $E(\lambda)$ 和 $R(\lambda)$ 是一个**数学上欠定（Ill-posed）的逆问题**——必须引入关于“正常世界长什么样”的统计先验假设。

#### 2. 经典统计 AWB 统一框架（Minkowski $p$-范数）与翻车现场

Finlayson & Trezzi (2004, *Shades of Gray and Colour Constancy*) 指出，三大经典无监督白平衡算法本质上是同一条 **Minkowski $p$-范数**公式在不同 $p$ 值下的特例。对剔除极暗与饱和像素后的有效像素集合 $\Omega$（共 $N$ 个像素），通道 $c \in \{R, G, B\}$ 的估计光源响应 $e_c$ 为：

$$e_c(p) = \left( \frac{1}{N} \sum_{i \in \Omega} I_{c,i}^{\,p} \right)^{1/p}$$

| 算法名称 | Minkowski 参数 $p$ | 物理先验假设 | 经典翻车场景（Failure Mode） |
| :--- | :---: | :--- | :--- |
| **Gray World（灰世界）** (Buchsbaum 1980) | $p = 1$（算术均值） | 整个画面的平均反射率是中性灰 | **单一色大面积背景**：满屏蓝天、大片绿草地或红砖墙，会把绿草拉成灰褐色，人物肤色瞬间变紫红！ |
| **Shades of Gray（灰影法）** (Finlayson & Trezzi 2004) | $p \approx 6$（实证最优） | 折中考虑画面均值与高光极值，抑制单色背景主导 | 大面积高饱和单色发光体（如纯红霓虹灯牌）占主导时仍有偏移 |
| **White Patch / Max-RGB** (Land 1977 Retinex) | $p \to \infty$（最大值或 99% 分位） | 画面中最亮处必然是全波段反射的白点/镜面高光 | 画面没有真正白色物体（如纯木桌静物），或单个通道过曝削顶（Clipping）导致估计失准 |

**从光源估计 $(e_R, e_G, e_B)$ 到 RAW 白平衡增益 $(g_R, g_G, g_B)$**：
以绿色通道为基准（保持整体曝光锚定在最敏感的绿通道）：
$$g_R = \frac{e_G}{e_R},\qquad g_G = 1.0,\qquad g_B = \frac{e_G}{e_B}$$
$$\begin{bmatrix} R_{\text{wb}} \\ G_{\text{wb}} \\ B_{\text{wb}} \end{bmatrix} = \begin{bmatrix} g_R & 0 & 0 \\ 0 & 1 & 0 \\ 0 & 0 & g_B \end{bmatrix} \begin{bmatrix} R_{\text{raw}} \\ G_{\text{raw}} \\ B_{\text{raw}} \end{bmatrix}$$

#### 3. 色温估计（McCamy 公式）与黑体轨迹（Planckian Locus）约束

现代相机 AWB 绝不会盲目信任全局统计结果：如果一片大草坪算出的“光源”落在 CIE 色度图的纯绿区（远离任何真实物理光源），AWB 会立即拒绝！
工程上，AWB 会把画面划分为 $32\times 24$ 统计区块，只保留色度落在**普朗克黑体辐射轨迹（Planckian Locus）及其窄带荧光灯偏移带（$\Delta_{uv} \in [-0.02, +0.02]$）**内的“准白候选块”进行加权投票，把纯绿草地与纯蓝墙壁直接排除在光源估计之外。

将候选光源的 CIE 1931 色度坐标 $(x, y)$ 映射为**相关色温（Correlated Color Temperature, CCT，单位 K）**的经典显式多项式为 **McCamy (1992)** 公式（在 $2856\text{ K} \sim 6504\text{ K}$ 范围内误差 $< 2\text{ K}$）：
$$n = \frac{x - 0.3320}{y - 0.1858}$$
$$\text{CCT}(x, y) = -449\,n^3 + 3525\,n^2 - 6823.3\,n + 5520.33$$
*(经校验：D65 `(0.3127, 0.3290)` $\to 6505.08\text{ K}$；D50 `(0.34567, 0.35850)` $\to 5002.10\text{ K}$；StdA `(0.44757, 0.40745)` $\to 2857.29\text{ K}$。)*

#### 4. 硬核现象解剖：高光粉红化（Magenta Highlight Clipping）与高光恢复

> **常见误区拆穿**：
> - ❌ *误区*：“过曝的天空或灯泡变成诡异的粉红/洋红色，是因为镜头紫边（色散）或者传感器坏了。”
> - ✅ *真相*：这是**传感器绿通道先饱和 + 白平衡乘法放大红蓝通道**共同制造的纯粹数学悲剧！

**完整数值推演（一目了然）**：
典型 CMOS 在日光下对中性白光的原生响应比为 $R : G : B \approx 0.52 : 1.00 : 0.65$，因此日光白平衡增益必须把红蓝拉高：
$$g_R = \frac{1}{0.52} \approx 1.9231,\qquad g_G = 1.0000,\qquad g_B = \frac{1}{0.65} \approx 1.5385$$
现在拍摄一片高亮白色云朵，入射强度达到绿通道满阱容量的 **1.4 倍**。三个通道在硬件 ADC 处的真实记录值为：
$$R_{\text{raw}} = \min(1.0,\; 1.4 \times 0.52) = 0.7280 \quad (\text{未饱和！})$$
$$G_{\text{raw}} = \min(1.0,\; 1.4 \times 1.00) = \mathbf{1.0000} \quad (\mathbf{\text{提前削顶截断！丢失了 } 0.4})$$
$$B_{\text{raw}} = \min(1.0,\; 1.4 \times 0.65) = 0.9100 \quad (\text{未饱和！})$$
紧接着进入白平衡乘法：
$$R_{\text{wb}} = 0.7280 \times 1.9231 = 1.4000,\qquad G_{\text{wb}} = 1.0000 \times 1.0 = \mathbf{1.0000},\qquad B_{\text{wb}} = 0.9100 \times 1.5385 = 1.4000$$
如果用户拉低曝光（或 Tone Mapper 将最大值 $1.40$ 压回 $1.00$），这个原本纯白的像素就变成了：
$$(R, G, B) = (1.0000,\; \mathbf{0.7143},\; 1.0000) \longrightarrow \textbf{鲜艳的洋红 / 粉红色（Magenta）！}$$

**高光恢复（Highlight Reconstruction）核心工程思路**（参考 `dcraw -H`、RawTherapee 与 Darktable）：
1. **安全白点截断（Clip to White, `dcraw -H 0`）**：直接将所有通道截断在 $\min(g_R, g_G, g_B) \cdot 1.0 = 1.0$，保证绝不出现粉红，但会损失 $R, B$ 尚未饱和的那 $0.5\sim 1.0\text{ EV}$ 高光纹理层次。
2. **亮度保真消色（Blend / Desaturate, `dcraw -H 2`）**：检测到 $G_{\text{raw}} \ge \tau_{\text{clip}}$（如 $0.98$）而 $R/B$ 未饱和时，利用未饱和通道的高光梯度重建亮度细节，同时将色度（Chroma）平滑衰减归零至中性白。
3. **跨通道比率向内传播（Color Propagation / Inpainting, `dcraw -H 5+`）**：从饱和区边界未过曝的邻域估计局部物理色比 $(G/R, G/B)$，利用未饱和的 $R$ 或 $B$ 乘以色比反推被削顶的真实 $\hat{G} = \max(G_{\text{wb}},\, R_{\text{wb}} \cdot \text{ratio}_{G/R})$，既救回云朵层次，又保留日落晚霞的真实色彩。

---

### 7.2 去马赛克（Demosaicing）频域原理、四大算法与标准合成测试图

#### 1. 信息论与二维傅里叶频谱直觉（Alleysson, Süsstrunk & Hérault, IEEE TIP 2005）

一块 Bayer CFA（B. E. Bayer, US Patent 3,971,065, 1976）本质上是在用**单张二维灰度图空间复用编码三通道彩色信号**。Alleysson et al. (2005) 对 Bayer 采样信号 $I_{\text{CFA}}(y, x)$ 做精确的三角调制分解，揭示了惊人的频域结构：

$$I_{\text{CFA}}(y, x) = \underbrace{\frac{R + 2G + B}{4}}_{\text{基带亮度 } L \text{（位于 } (0,0) \text{）}} + \underbrace{\frac{-R + 2G - B}{4}\,(-1)^{x+y}}_{\text{色度 } C_1 \text{ 调制到四角 } (\pm\pi, \pm\pi)} + \underbrace{\frac{R - B}{4}\big((-1)^x + (-1)^y\big)}_{\text{色度 } C_2 \text{ 调制到边中点 } (\pm\pi,0),\,(0,\pm\pi)}$$
*(注：系数符号依 RGGB/BGGR 起始相位略有差异，频谱载波中心位置完全不变。)*

```text
           2D 傅里叶频谱平面 (ωx, ωy) ∈ [-π, π]²
     (-π, π)             (0, π)              (π, π)
       ┌───────────────────┬───────────────────┐
       │ [C1]              │ [C2]              │ [C1]
       │ (绿-品红载波)      │ (红-蓝水平/竖直载波)│
       │                   │                   │
(-π,0) ├ [C2] ─────────── [L] ──────────── [C2]┤ (π, 0)
       │               基带亮度 (0,0)           │
       │            (梅花采样带宽最大)           │
       │ [C1]              │ [C2]              │ [C1]
       └───────────────────┴───────────────────┘
     (-π,-π)             (0,-π)             (π,-π)
```

这张频谱图一次性解释了去马赛克的全部三大经典伪影：
1. **为什么绿通道占 50%？** 绿像素构成旋转 $45^\circ$ 的**梅花棋盘格采样（Quincunx Lattice）**，其基带与 $C_1$ 载波相距 $\sqrt{2}\pi$，在水平和垂直方向都能保留接近奈奎斯特极限的空间频率，完美契合人眼亮度感知主要由中波（绿）光主导的生理特性。
2. **伪色（False Color）与彩色摩尔纹（Color Moiré）**：当画面中出现极密的黑白条纹（如西装斜纹、百叶窗、西门子星中心），其**纯亮度高频能量 $L(\omega_x, \omega_y)$** 会越过基带边界，直接侵入 $(\pm\pi, 0)$ 与 $(0, \pm\pi)$ 的色度载波 $C_2$ 区域！去马赛克滤波器误把高频黑白亮度当成了红-蓝/绿-品红低频色度解调出来，黑白条纹上瞬间绽放出诡异的彩虹波纹！
3. **拉链效应（Zipper Effect）**：在一条锐利的垂直黑白边缘两侧，各向同性滤波器（如双线性插值）跨过边缘取左右平均，导致边缘线上相邻的“红行”与“蓝行”交替出现不同方向的色差错位，放大看像一条锯齿状的彩色拉链。

---

#### 2. 四种可直接落成 TypeScript 实时对比的精确去马赛克算法

以下全部约定标准 **RGGB** Bayer 排列（其他模式 BGGR/GRBG/GBRG 仅需对 `(r, c)` 加行/列偏移 `0` 或 `1` 即可零成本复用）：
- `r % 2 === 0 && c % 2 === 0` → **R**
- `r % 2 === 0 && c % 2 === 1` → **$G_r$**（位于 R 行、B 列：左右邻居是 R，上下邻居是 B）
- `r % 2 === 1 && c % 2 === 0` → **$G_b$**（位于 B 行、R 列：左右邻居是 B，上下邻居是 R）
- `r % 2 === 1 && c % 2 === 1` → **B**

**统一边界处理规则（所有算法适用）**：
采用**偶数步镜像反射边界（Reflect-101 / Whole-Sample Symmetric，但严格保持 Bayer 相位奇偶性！)**：
> ⚠️ **Codex 避坑铁律**：普通图像处理常用的 `clamp-to-edge`（复制边缘像素）或 `reflect`（复制索引 `-1 -> 0`）会**破坏 Bayer 奇偶相位**（把偶数列 R 复制到奇数列 G 的位置），导致图像四条边出现 2px 宽的刺眼彩虹绿/紫边！
> **正确边界索引函数（Parity-Preserving Mirror）**：
> ```ts
> function mirrorBayerIndex(i: number, len: number): number {
>   // 步长为 2 的同相位反射：-1 -> +1, -2 -> +2; len -> len-2, len+1 -> len-3
>   while (i < 0 || i >= len) {
>     if (i < 0) i = -i;
>     if (i >= len) i = 2 * len - 2 - i;
>   }
>   return i;
> }
> ```
> 验算：`i = -1 -> 1`（奇→奇，同色！），`i = -2 -> 2`（偶→偶，同色！）；若 `len = 8`（末索引 `7` 奇），`i = 8 -> 6`（偶→偶，同色！），`i = 9 -> 5`（奇→奇，同色！）。完美保持 Bayer 颜色相位！

---

##### 算法 1：最近邻插值（Nearest Neighbor）
以 $2\times 2$ 超像素块 `(r0 = r & ~1, c0 = c & ~1)` 为基准直接复制（或取距当前像素最近的同色像素）：
- $R(r,c) = I(r_0,\; c_0)$
- $G(r,c) = \begin{cases} I(r,c), & \text{if } (r,c) \text{ is } G_r \text{ or } G_b \\ I(r_0, c_0+1), & \text{otherwise (或 } \frac{1}{2}[I(r_0, c_0+1)+I(r_0+1, c_0)] \text{)} \end{cases}$
- $B(r,c) = I(r_0+1,\; c_0+1)$
- **视觉特征**：阶梯锯齿极其严重，分辨率感知砍半，适合作为“马赛克原始分辨率基线”。

---

##### 算法 2：3×3 双线性插值（Bilinear Interpolation）
对缺失通道直接取最近同色邻居的算术平均：
- **在 R 像素 $(r, c)$**：
  $$R = I(r,c),\quad G = \frac{1}{4}\big[I(r-1,c)+I(r+1,c)+I(r,c-1)+I(r,c+1)\big],\quad B = \frac{1}{4}\big[I(r-1,c-1)+I(r-1,c+1)+I(r+1,c-1)+I(r+1,c+1)\big]$$
- **在 $G_r$ 像素（R 行、B 列）**：
  $$R = \frac{1}{2}\big[I(r,c-1)+I(r,c+1)\big],\quad G = I(r,c),\quad B = \frac{1}{2}\big[I(r-1,c)+I(r+1,c)\big]$$
- **在 $G_b$ 像素（B 行、R 列）**：
  $$R = \frac{1}{2}\big[I(r-1,c)+I(r+1,c)\big],\quad G = I(r,c),\quad B = \frac{1}{2}\big[I(r,c-1)+I(r,c+1)\big]$$
- **在 B 像素 $(r, c)$**：与 R 像素对称（$R, B$ 互换）。
- **视觉特征**：画面整体发糊，任何锐利黑白边缘都爆发剧烈的**拉链效应与彩色镶边**。

---

##### 算法 3：Malvar-He-Cutler (ICASSP 2004) 5×5 高质量线性梯度校正插值

**核心洞见**：不同通道在高频边缘处具有极强的相关性（即色差 $G-R$、$G-B$ 局部平滑）。Malvar, He & Cutler (2004) 通过对 Kodak 标准数据集做 Wiener 最小均方误差估计并圆整为二进制有理数（$\alpha = \frac{1}{2},\; \beta = \frac{5}{8},\; \gamma = \frac{3}{4}$），在双线性插值的基础上叠加**当前已知通道的拉普拉斯高频梯度校正项**：
$$\hat{G}(i,j) = \hat{G}_{\text{bilinear}}(i,j) + \alpha\,\Delta_R(i,j)$$

以下给出全部 **4 种位置**的**完整精确 5×5 卷积核**（同时提供论文 Fig.2 经典的 `/8` 归一化形式，以及零浮点、可直接定点右移 `>> 4` 的等价纯整数 `/16` 形式）。**每一核都严格满足双不变性**：目标通道权重之和 $= 1$，校正通道权重之和 $= 0$，总和 $= 1$（保证纯色平坦块绝对零偏色）。

1. **核 1：在 R 或 B 位置插值 G（`G at R / G at B`，$\alpha = 1/2$）**
   - 论文规范 `/8` 形式（纯整数！）：
   $$K_{G@\text{RB}} = \frac{1}{8}\begin{bmatrix}
   0 & 0 & -1 & 0 & 0 \\
   0 & 0 & 2 & 0 & 0 \\
   -1 & 2 & \mathbf{4} & 2 & -1 \\
   0 & 0 & 2 & 0 & 0 \\
   0 & 0 & -1 & 0 & 0
   \end{bmatrix}$$
   - 通道权重校验：目标 $G$（4 个十字近邻）$= (2+2+2+2)/8 = 1$；校正 $R/B$（中心 + 4 个距 2 十字邻）$= (4 - 1 - 1 - 1 - 1)/8 = 0$。

2. **核 2：在 R 行、B 列的 $G_r$ 位置插值 R（等价于：在 B 行、R 列的 $G_b$ 位置插值 B，目标同色位于左右，即水平邻接，$\beta = 5/8$）**
   - 论文规范 `/8` 形式 vs 纯整数 `/16` 形式：
   $$K_{R@G_r} = K_{B@G_b} = \frac{1}{8}\begin{bmatrix}
   0 & 0 & 0.5 & 0 & 0 \\
   0 & -1 & 0 & -1 & 0 \\
   -1 & \mathbf{4} & 5 & \mathbf{4} & -1 \\
   0 & -1 & 0 & -1 & 0 \\
   0 & 0 & 0.5 & 0 & 0
   \end{bmatrix} = \frac{1}{16}\begin{bmatrix}
   0 & 0 & 1 & 0 & 0 \\
   0 & -2 & 0 & -2 & 0 \\
   -2 & \mathbf{8} & 10 & \mathbf{8} & -2 \\
   0 & -2 & 0 & -2 & 0 \\
   0 & 0 & 1 & 0 & 0
   \end{bmatrix}$$
   - 通道权重校验：目标 $R$（左右近邻 `(0,-1),(0,+1)`）$= (4+4)/8 = 1$；校正 $G$（中心 `5` + 4 对角 `-4` + 左右距 2 `-2` + 上下距 2 `+1`）$= (5 - 4 - 2 + 1)/8 = 0$。

3. **核 3：在 B 行、R 列的 $G_b$ 位置插值 R（等价于：在 R 行、B 列的 $G_r$ 位置插值 B，目标同色位于上下，即垂直邻接，核 2 的 $90^\circ$ 转置，$\beta = 5/8$）**
   - 论文规范 `/8` 形式 vs 纯整数 `/16` 形式：
   $$K_{R@G_b} = K_{B@G_r} = \frac{1}{8}\begin{bmatrix}
   0 & 0 & -1 & 0 & 0 \\
   0 & -1 & \mathbf{4} & -1 & 0 \\
   0.5 & 0 & 5 & 0 & 0.5 \\
   0 & -1 & \mathbf{4} & -1 & 0 \\
   0 & 0 & -1 & 0 & 0
   \end{bmatrix} = \frac{1}{16}\begin{bmatrix}
   0 & 0 & -2 & 0 & 0 \\
   0 & -2 & \mathbf{8} & -2 & 0 \\
   1 & 0 & 10 & 0 & 1 \\
   0 & -2 & \mathbf{8} & -2 & 0 \\
   0 & 0 & -2 & 0 & 0
   \end{bmatrix}$$
   - 通道权重校验：目标 $R$（上下近邻 `(-1,0),(+1,0)`）$= (4+4)/8 = 1$；校正 $G$ $= (5 - 4 - 2 + 1)/8 = 0$。

4. **核 4：在 B 位置插值 R（等价于：在 R 位置插值 B，目标同色位于 4 个对角，$\gamma = 3/4$）**
   - 论文规范 `/8` 形式 vs 纯整数 `/16` 形式：
   $$K_{R@B} = K_{B@R} = \frac{1}{8}\begin{bmatrix}
   0 & 0 & -1.5 & 0 & 0 \\
   0 & \mathbf{2} & 0 & \mathbf{2} & 0 \\
   -1.5 & 0 & 6 & 0 & -1.5 \\
   0 & \mathbf{2} & 0 & \mathbf{2} & 0 \\
   0 & 0 & -1.5 & 0 & 0
   \end{bmatrix} = \frac{1}{16}\begin{bmatrix}
   0 & 0 & -3 & 0 & 0 \\
   0 & \mathbf{4} & 0 & \mathbf{4} & 0 \\
   -3 & 0 & 12 & 0 & -3 \\
   0 & \mathbf{4} & 0 & \mathbf{4} & 0 \\
   0 & 0 & -3 & 0 & 0
   \end{bmatrix}$$
   - 通道权重校验：目标 $R$（4 个对角近邻）$= (2+2+2+2)/8 = 1$；校正 $B$（中心 `6` + 4 个距 2 十字邻 `-1.5×4`）$= (6 - 6)/8 = 0$。

> **性能点评**：Malvar-He-Cutler 是 MATLAB `demosaic()` 与无数实时 ISP 的默认算法——仅用固定 $5\times 5$ 线性卷积（在浏览器 JS/WebGPU 中可轻松跑满 60 FPS），PSNR 就比双线性暴涨 **+5.5 dB**，锐度大幅提升，但因为仍然是各向同性线性滤波，在高反差极锐边缘处仍有轻微过冲（Overshoot，需注意最终裁剪或保留线性范围）与残余拉链。

---

##### 算法 4：方向梯度自适应插值（Hamilton-Adams 1997 / AHD 核心思想）

要**彻底干掉**竖直/水平高反差边缘的拉链伪色，必须打破线性各向同性假设，引入**边缘方向判定（Edge-Directed Interpolation）**。这里给出经典的 **Hamilton-Adams (US Patent 5,629,734, 1997)** 两阶段完整可编码规范（这也是 Hirakawa & Parks AHD 2005 方向候选生成的核心引擎）：

**阶段 1：重建全图绿色通道 $G$（先保住占 50% 采样率的亮度脊梁）**
在每个非绿像素 $(r, c)$（即 R 或 B 位置），联合**一阶绿通道梯度**与**二阶当前通道拉普拉斯梯度**评估水平 vs 垂直边缘强度：
$$\Delta H = \big|I(r, c-1) - I(r, c+1)\big| + \big|2\,I(r,c) - I(r, c-2) - I(r, c+2)\big|$$
$$\Delta V = \big|I(r-1, c) - I(r+1, c)\big| + \big|2\,I(r,c) - I(r-2, c) - I(r+2, c)\big|$$

根据梯度较小方向（即**沿边缘平行方向，绝不跨越边缘！**）带二阶色差校正地插值 $G$：
$$\hat{G}(r,c) = \begin{cases}
\dfrac{I(r,c-1) + I(r,c+1)}{2} + \dfrac{2\,I(r,c) - I(r,c-2) - I(r,c+2)}{4}, & \text{if } \Delta H < \Delta V \text{（水平边缘）}\\[10pt]
\dfrac{I(r-1,c) + I(r+1,c)}{2} + \dfrac{2\,I(r,c) - I(r-2,c) - I(r+2,c)}{4}, & \text{if } \Delta V < \Delta H \text{（垂直边缘）}\\[10pt]
\dfrac{I(r-1,c)+I(r+1,c)+I(r,c-1)+I(r,c+1)}{4} + \dfrac{4\,I(r,c)-I(r-2,c)-I(r+2,c)-I(r,c-2)-I(r,c+2)}{8}, & \text{if } \Delta H = \Delta V
\end{cases}$$

**阶段 2：在色差域 $(R - G)$、$(B - G)$ 重建红蓝通道（消除色边）**
由于阶段 1 已得到全分辨率高质量 $\hat{G}$，此时在色差平面上插值 $R$ 和 $B$：
1. **在 $G_r$ 位置（左右有 R，上下有 B）**：
   $$\hat{R}(r,c) = \hat{G}(r,c) + \frac{\big(R(r,c-1) - \hat{G}(r,c-1)\big) + \big(R(r,c+1) - \hat{G}(r,c+1)\big)}{2}$$
   $$\hat{B}(r,c) = \hat{G}(r,c) + \frac{\big(B(r-1,c) - \hat{G}(r-1,c)\big) + \big(B(r+1,c) - \hat{G}(r+1,c)\big)}{2}$$
   （$G_b$ 位置对称，R 取上下、B 取左右。）
2. **在 B 位置插值 R（4 个对角有 R）**：比较两条对角线色差与绿梯度：
   $$\Delta_{D1} = \big|R(r-1,c-1)-R(r+1,c+1)\big| + \big|2\hat{G}(r,c)-\hat{G}(r-1,c-1)-\hat{G}(r+1,c+1)\big|$$
   $$\Delta_{D2} = \big|R(r-1,c+1)-R(r+1,c-1)\big| + \big|2\hat{G}(r,c)-\hat{G}(r-1,c+1)-\hat{G}(r+1,c-1)\big|$$
   取较小梯度对角线上的色差均值加上 $\hat{G}(r,c)$（若相等则取 4 对角色差均值加 $\hat{G}(r,c)$）；在 R 位置插值 B 完全对称。

> **AHD（Hirakawa & Parks, IEEE TIP 2005）进阶扩展说明**：Hamilton-Adams 逐像素独立做 $\Delta H$ vs $\Delta V$ 硬切换，在细密斜纹上偶尔会出现局部孤立方向跳变；AHD 的核心突破是先生成整张**纯水平插值图 $I_H$** 和**纯垂直插值图 $I_V$**，转到感知均匀的 **CIE Lab 空间**，在每个像素的局部邻域内统计“颜色与亮度均齐度（Homogeneity Metric）”，选出局部最连贯的一方，并在色差域做 1–2 次中值滤波压制孤立伪色点。浏览器实时版可提供 Hamilton-Adams 作为第 4 档（极速零拉链），并可选开启 3×3 色差中值后处理复现 AHD 的消伪色效果。

---

#### 3. 浏览器实时去马赛克实验室：三大程序化标准测试图

无需加载庞大的外部 RAW 文件，用纯数学公式在浏览器实时生成高分辨率（如 4× 超采样抗锯齿后再 Bayer 采样）的标准光学测试靶，视觉冲击力远超普通风景照：

1. **西门子星（Siemens Star，ISO 12233 标准分辨力与摩尔纹杀手）**：
   $$L(x, y) = 0.5 + 0.5 \cos\!\Big(N_{\text{spokes}} \cdot \mathrm{atan2}(y - y_c,\, x - x_c)\Big), \qquad N_{\text{spokes}} \in \{36, 72\}$$
   空间频率从外缘平滑递增至中心无穷大：肉眼可以清晰看到**外圈清晰黑白 → 接近奈奎斯特频率环带瞬间炸出绚丽彩虹摩尔纹 → 中心混叠反转**！切换 Nearest / Bilinear / Malvar / Hamilton-Adams 时，彩虹伪色环的半径与面积变化极其震撼。
2. **高反差微倾光栅与细格子（Slanted Edge / High-Contrast Chirp Grid）**：
   - 包含 $0^\circ$（垂直）、$90^\circ$（水平）、$45^\circ$ 对角以及 $5^\circ$ 微倾黑白阶跃边缘与线性扫频条纹（Zone Plate / Frequency Chirp），一秒暴露 Bilinear 的拉链效应并凸显 Hamilton-Adams 沿边缘插值的“零拉链”神效。
3. **程序化标准 24 色 Macbeth ColorChecker（McCamy et al. 1976；BabelColor / Pascale 2006 sRGB 8-bit 基准）**：
   用于检验 BLC / AWB / CCM / 3D LUT 全链路色彩还原与肉眼色偏（含肤色、天空、树叶、三原色与 6 级中性灰阶）：

| 行 | Patch 1 | Patch 2 | Patch 3 | Patch 4 | Patch 5 | Patch 6 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Row 1（自然）** | Dark Skin `(115,82,68)` | Light Skin `(194,150,130)` | Blue Sky `(98,122,157)` | Foliage `(87,108,67)` | Blue Flower `(133,128,177)` | Bluish Green `(103,189,170)` |
| **Row 2（杂色）** | Orange `(214,126,44)` | Purplish Blue `(80,91,166)` | Moderate Red `(193,90,99)` | Purple `(94,60,108)` | Yellow Green `(157,188,64)` | Orange Yellow `(224,163,46)` |
| **Row 3（原色）** | Blue `(56,61,150)` | Green `(70,148,73)` | Red `(175,54,60)` | Yellow `(231,199,31)` | Magenta `(187,86,149)` | Cyan `(8,133,161)` |
| **Row 4（灰阶）** | White `(243,243,242)` | Neutral 8 `(200,200,200)` | Neutral 6.5 `(160,160,160)` | Neutral 5 `(122,122,121)` | Neutral 3.5 `(85,85,85)` | Black `(52,52,52)` |

*(注：在合成物理 RAW 前，须先对上述 sRGB 数值执行 **sRGB 逆 EOTF 解码**还原到线性光空间，再乘以逆 CCM 与逆 WB 增益转换为模拟的“相机原生线性 RGB”，最后按 Bayer RGGB 抽取单通道并叠加噪声与黑电平！)*

---

### 7.3 色彩校正矩阵（CCM）、Luther-Ives 条件与标准色彩空间矩阵

#### 1. Luther-Ives 条件：为什么刚去马赛克的图总是发灰发绿？

1927 年 Robert Luther 与 1915 年 Herbert Ives 提出色彩测量的根本准则——**Luther-Ives 条件（亦称 Maxwell-Ives 准则）**：
一台相机能够对**任意光谱**实现无同色异谱误差（Zero Metamerism Error）的精准色彩还原，当且仅当其三通道综合光谱灵敏度函数 $S(\lambda) = [S_R(\lambda), S_G(\lambda), S_B(\lambda)]^T$ 是人眼 CIE 1931 配色函数 $\bar{\mathbf{c}}(\lambda) = [\bar{x}(\lambda), \bar{y}(\lambda), \bar{z}(\lambda)]^T$ 的**精确线性组合**：
$$\exists\, M \in \mathbb{R}^{3\times 3} \text{（满秩）},\quad \bar{\mathbf{c}}(\lambda) = M \cdot S(\lambda),\quad \forall \lambda \in [380, 780]\text{ nm}$$

**残酷的工程现实：没有任何一台消费级 CMOS 相机满足 Luther-Ives 条件！** 原因有二：
1. 人眼长波（L）与中波（M）视锥细胞光谱高度重叠（且 $\bar{x}(\lambda)$ 在短波 440 nm 处有第二个副峰），有机染料很难精确雕刻出完全匹配的透射曲线；
2. **量子效率（信噪比）与色彩分离的根本矛盾**：如果把 RGB 滤色片做得很窄以减少串扰，会挡掉大量宝贵光子，夜景噪点爆炸；因此现实中的 CMOS 滤色片必须做得**宽而重叠**（红滤片漏进大量黄绿光，绿滤片同时吞进红与蓝）。

结果：即使白平衡已经把灰色拉正，传感器直接拍出的红苹果里混进了大量绿通道响应，绿树叶里混进了红和蓝——**画面整体发灰、发泥、饱和度极低（且在未白平衡前偏绿）**。**色彩校正矩阵（CCM）**的核心任务，就是利用对角线大于 1、非对角线为负的 3×3 矩阵做“**跨通道减法解耦**”（把混入红通道的绿信号减掉，把混入绿通道的红蓝减掉），将设备相关的 Camera Linear RGB 映射到与人眼一致的 CIE XYZ 与标准工作色彩空间！

---

#### 2. Adobe DNG 1.7 双照明体色彩管线与精确 Bradford 色适应矩阵

因为 CMOS 不满足 Luther-Ives 条件，在钨丝灯（StdA, 2856K）下拟合最优的色彩矩阵，拿到日光（D65, 6504K）下就会偏色。**Adobe DNG Specification 1.7 (2023)** 定义了行业通用的双照明体色彩架构：

1. **双照明体逆色温插值（Inverse-CCT / Mired Interpolation）**：
   相机标定文件内置两组 `ColorMatrix`（如 `ColorMatrix1` 对应 $T_1 = 2856\text{ K}$ StdA，`ColorMatrix2` 对应 $T_2 = 6504\text{ K}$ D65，DNG 1.6+ 支持第三光源 `ColorMatrix3`）。对任意拍摄场景估测色温 $T$，按**倒数色温（Mired）**线性插值（超出 $[T_1, T_2]$ 则钳位到端点）：
   $$w_1 = \mathrm{clamp}\!\left(\frac{\frac{1}{T} - \frac{1}{T_2}}{\frac{1}{T_1} - \frac{1}{T_2}},\; 0,\; 1\right),\qquad CM(T) = w_1\,CM_1 + (1 - w_1)\,CM_2$$
2. **DNG 映射路径**：
   - `XYZtoCamera = AB · CC · CM(T)`（其中 `AB` 为 `AnalogBalance`，`CC` 为相机个体校准 `CameraCalibration`）。
   - 若提供 `ForwardMatrix`（直接映射白平衡后 Camera RGB → **CIE XYZ D50**，Profile Connection Space）：
     $$\mathbf{XYZ}_{\text{D50}} = FM(T) \cdot D_{\text{WB}} \cdot \mathbf{RGB}_{\text{cam}}$$
   - 若仅提供 `ColorMatrix`：先求场景白点 $\mathbf{W}_{\text{scene}} = (\text{XYZtoCamera})^{-1}\,\mathbf{AsShotNeutral}$（归一化至 $Y=1$），再通过 **Bradford 色适应变换（CAT）**将场景白点适应到标准 **D50 PCS** 白点：
     $$\mathbf{XYZ}_{\text{D50}} = M_{\text{CAT}}(\mathbf{W}_{\text{scene}} \to \mathbf{W}_{\text{D50}}) \cdot (\text{XYZtoCamera})^{-1} \cdot \mathbf{RGB}_{\text{cam}}$$
   - 最后从 `XYZ_D50` 经 Bradford `D50 → D65`（或目标空间白点）乘以 `XYZ → WorkingRGB` 矩阵，得到最终的线性工作空间 RGB！

3. **精确 Bradford 色适应矩阵（Lam 1985 / Lindbloom / Adobe DNG 1.7 / ICC v4）**：
   Bradford 锥响应变换矩阵 $M_{\text{Bradford}}$ 及其精确逆矩阵 $M_{\text{Bradford}}^{-1}$：
   $$M_{\text{Bradford}} = \begin{bmatrix}
   0.8951 & 0.2664 & -0.1614 \\
   -0.7502 & 1.7135 & 0.0367 \\
   0.0389 & -0.0685 & 1.0296
   \end{bmatrix},\qquad
   M_{\text{Bradford}}^{-1} = \begin{bmatrix}
   0.9869929 & -0.1470543 & 0.1599627 \\
   0.4323053 & 0.5183603 & 0.0492912 \\
   -0.0085287 & 0.0400428 & 0.9684867
   \end{bmatrix}$$
   *(工程注记：$M_{\text{Bradford}}$ 第一行四位小数之和为 `1.0001`，这是 Lam 1985 历史经典表值；但在复合公式 $M_{\text{CAT}} = M_{\text{Bradford}}^{-1}\,\mathrm{diag}(\boldsymbol{\rho}_d / \boldsymbol{\rho}_s)\,M_{\text{Bradford}}$ 中，精确求逆 $M_{\text{Bradford}}^{-1}$ 会将其完全抵消，保证 $M_{\text{CAT}} \cdot \mathbf{W}_s = \mathbf{W}_d$ 精确到机器精度 $10^{-15}$！)*

   给定源白点 $\mathbf{W}_s$ 与目标白点 $\mathbf{W}_d$（归一化至 $Y=1$），令 $[\rho_s, \gamma_s, \beta_s]^T = M_{\text{Bradford}}\mathbf{W}_s$、$[\rho_d, \gamma_d, \beta_d]^T = M_{\text{Bradford}}\mathbf{W}_d$：
   $$M_{\text{CAT}}(\mathbf{W}_s \to \mathbf{W}_d) = M_{\text{Bradford}}^{-1} \begin{bmatrix} \rho_d/\rho_s & 0 & 0 \\ 0 & \gamma_d/\gamma_s & 0 \\ 0 & 0 & \beta_d/\beta_s \end{bmatrix} M_{\text{Bradford}}$$

   - **CIE D50 `[0.96422, 1.00000, 0.82521]` $\longrightarrow$ CIE D65 `[0.95047, 1.00000, 1.08883]`**：
     $$M_{\text{CAT}}(\text{D50}\to\text{D65}) = \begin{bmatrix}
     0.9555766 & -0.0230393 & 0.0631636 \\
     -0.0282895 & 1.0099416 & 0.0210077 \\
     0.0122982 & -0.0204830 & 1.3299098
     \end{bmatrix}$$
   - **CIE D65 `[0.95047, 1.00000, 1.08883]` $\longrightarrow$ CIE D50 `[0.96422, 1.00000, 0.82521]`**：
     $$M_{\text{CAT}}(\text{D65}\to\text{D50}) = \begin{bmatrix}
     1.0478112 & 0.0228866 & -0.0501270 \\
     0.0295424 & 0.9904844 & -0.0170491 \\
     -0.0092345 & 0.0150436 & 0.7521316
     \end{bmatrix}$$
   - *(白点精度备忘：若与 ICC v4 PCS `D50 = [0.9642, 1.0000, 0.8249]` 和由精确色度 `(0.3127, 0.3290)` 算出的 `D65_xy = [0.9504559, 1.0000000, 1.0890578]` 对接，只需用上述同一 `bradford_cat()` 函数代入精确白点动态计算即可确保零白点漂移。)*

---

#### 3. 四大目标线性工作空间：精确原色 xy 坐标与经机器验算的 3×3 矩阵

所有矩阵均由标准 CIE 1931 $(x, y)$ 原色与白点按精确公式推导，严格满足 $M_{\text{RGB}\to\text{XYZ}}\cdot[1,1,1]^T = \mathbf{W}$ 与 $M_{\text{XYZ}\to\text{RGB}}\cdot M_{\text{RGB}\to\text{XYZ}} = I$：

| 色彩空间 | 国际标准 | Red $(x_R, y_R)$ | Green $(x_G, y_G)$ | Blue $(x_B, y_B)$ | 白点 $(x_W, y_W)$ | 白点 XYZ（$Y=1$） |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Linear sRGB / Rec.709** | IEC 61966-2-1 / ITU-R BT.709 | $(0.6400, 0.3300)$ | $(0.3000, 0.6000)$ | $(0.1500, 0.0600)$ | D65 $(0.3127, 0.3290)$ | `[0.9504559, 1.0, 1.0890578]` |
| **Display P3** | SMPTE RP 431-2 + D65 | $(0.6800, 0.3200)$ | $(0.2650, 0.6900)$ | $(0.1500, 0.0600)$ | D65 $(0.3127, 0.3290)$ | `[0.9504559, 1.0, 1.0890578]` |
| **Rec. 2020** | ITU-R BT.2020 | $(0.7080, 0.2920)$ | $(0.1700, 0.7970)$ | $(0.1310, 0.0460)$ | D65 $(0.3127, 0.3290)$ | `[0.9504559, 1.0, 1.0890578]` |
| **ACEScg (AP1)** | AMPAS S-2014-004 | $(0.7130, 0.2930)$ | $(0.1650, 0.8300)$ | $(0.1280, 0.0440)$ | ACES D60 $(0.32168, 0.33767)$ | `[0.9526461, 1.0, 1.0088252]` |

1. **Linear sRGB / Rec. 709（D65，高精度派生 vs IEC 61966-2-1 文本 4 位表）**：
   $$M_{\text{sRGB}\to\text{XYZ}} = \begin{bmatrix}
   0.4123908 & 0.3575843 & 0.1804808 \\
   0.2126390 & 0.7151687 & 0.0721923 \\
   0.0193308 & 0.1191948 & 0.9505322
   \end{bmatrix},\qquad
   M_{\text{XYZ}\to\text{sRGB}} = \begin{bmatrix}
   3.2409699 & -1.5373832 & -0.4986108 \\
   -0.9692436 & 1.8759675 & 0.0415551 \\
   0.0556301 & -0.2039770 & 1.0569715
   \end{bmatrix}$$
   *(注：IEC 61966-2-1 原文为 8-bit 时代印刷了四位截断矩阵 `[[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]]`，在 16/32-bit 浮点往返中会引入约 $3.7\times 10^{-4}$ 误差，现代浮点渲染内核与 W3C CSS Color 4 均推荐上方 7 位以上高精度精确逆矩阵。)*

2. **Display P3（D65）**：
   $$M_{\text{P3}\to\text{XYZ}} = \begin{bmatrix}
   0.4865709 & 0.2656677 & 0.1982173 \\
   0.2289746 & 0.6917385 & 0.0792869 \\
   0.0000000 & 0.0451134 & 1.0439444
   \end{bmatrix},\qquad
   M_{\text{XYZ}\to\text{P3}} = \begin{bmatrix}
   2.4934969 & -0.9313836 & -0.4027108 \\
   -0.8294890 & 1.7626641 & 0.0236247 \\
   0.0358458 & -0.0761724 & 0.9568845
   \end{bmatrix}$$

3. **Rec. 2020（D65）**：
   $$M_{\text{2020}\to\text{XYZ}} = \begin{bmatrix}
   0.6369580 & 0.1446169 & 0.1688810 \\
   0.2627002 & 0.6779981 & 0.0593017 \\
   0.0000000 & 0.0280727 & 1.0609851
   \end{bmatrix},\qquad
   M_{\text{XYZ}\to\text{2020}} = \begin{bmatrix}
   1.7166512 & -0.3556708 & -0.2533663 \\
   -0.6666844 & 1.6164812 & 0.0157685 \\
   0.0176399 & -0.0427706 & 0.9421031
   \end{bmatrix}$$

4. **ACEScg（AP1，ACES D60 白点）及到 Linear sRGB（D65）的 Bradford 组合直转矩阵**：
   $$M_{\text{AP1}\to\text{XYZ(D60)}} = \begin{bmatrix}
   0.6624542 & 0.1340042 & 0.1561877 \\
   0.2722287 & 0.6740818 & 0.0536895 \\
   -0.0055746 & 0.0040607 & 1.0103391
   \end{bmatrix},\qquad
   M_{\text{XYZ(D60)}\to\text{AP1}} = \begin{bmatrix}
   1.6410234 & -0.3248033 & -0.2364247 \\
   -0.6636629 & 1.6153316 & 0.0167563 \\
   0.0117219 & -0.0082844 & 0.9883949
   \end{bmatrix}$$
   $$\text{经 Bradford D60}\to\text{D65 直转：}\quad
   M_{\text{ACEScg}\to\text{sRGB}} = \begin{bmatrix}
   1.7050510 & -0.6217921 & -0.0832589 \\
   -0.1302564 & 1.1408047 & -0.0105483 \\
   -0.0240034 & -0.1289690 & 1.1529723
   \end{bmatrix}\quad (\text{每行和严格 }= 1.0)$$
   $$\text{常用同白点直转：}\quad
   M_{\text{sRGB}\to\text{P3}} = \begin{bmatrix}
   0.8224620 & 0.1775380 & 0.0000000 \\
   0.0331942 & 0.9668058 & 0.0000000 \\
   0.0170826 & 0.0723974 & 0.9105199
   \end{bmatrix},\qquad
   M_{\text{P3}\to\text{sRGB}} = \begin{bmatrix}
   1.2249402 & -0.2249402 & 0.0000000 \\
   -0.0420570 & 1.0420570 & 0.0000000 \\
   -0.0196376 & -0.0786360 & 1.0982736
   \end{bmatrix}$$

---

#### 4. CCM 两大铁律：行和恒等于 1 与色彩噪声方差放大（$\sum m_{ij}^2$）

1. **中性灰不变性（行和 = 1 约束）**：
   因为 AWB 已经把中性灰拉成了 $R_{\text{wb}} = G_{\text{wb}} = B_{\text{wb}} = v$，为了保证 CCM 变换后中性灰依然保持中性（不重新引入色偏），矩阵 $M = [m_{ij}]$ 必须满足：
   $$M \begin{bmatrix} v \\ v \\ v \end{bmatrix} = \begin{bmatrix} v \\ v \\ v \end{bmatrix} \iff \sum_{j=1}^{3} m_{ij} = 1, \quad \forall i \in \{1, 2, 3\}$$
2. **极硬核的工程权衡：为什么追求高饱和 CCM 必然导致暗部彩噪爆炸？**
   假设输入白平衡后的三通道存在近似独立噪声 $\epsilon_1, \epsilon_2, \epsilon_3$，方差分别为 $\sigma_1^2, \sigma_2^2, \sigma_3^2$（若做等方差近似 $\sigma_j^2 = \sigma^2$），经 CCM 线性组合 $y_i = \sum_j m_{ij} x_j$ 后，信号项因正负系数相消而保持中性灰增益为 $1$（$\sum m_{ij} = 1$），但**噪声方差只加不减（负号平方变正号！）**：
   $$\mathrm{Var}(y_i) = \sum_{j=1}^{3} m_{ij}^2\,\sigma_j^2 \;\xrightarrow{\text{等方差}}\; \left(\sum_{j=1}^{3} m_{ij}^2\right)\sigma^2$$

   **直观对比（实测验算）**：
   - **克制型/夜景 CCM**：第一行 `[1.55, -0.45, -0.10]`（行和 = `1.00`）→ 噪声方差放大因子 $1.55^2 + (-0.45)^2 + (-0.10)^2 = \mathbf{2.615\times}$（标准差放大 `1.62×`）。
   - **高饱和/宽重叠滤色片 CCM**：第一行 `[2.10, -0.90, -0.20]`（行和 = `1.00`）→ 噪声方差放大因子 $2.10^2 + (-0.90)^2 + (-0.20)^2 = \mathbf{5.260\times}$（标准差放大 `2.29×`，相当于白白损失超过 **1.2 EV** 的信噪比！）。
   - **相机厂商的高 ISO 秘密**：在 ISO 6400+ 极弱光环境下，几乎所有相机/手机 ISP 都会**主动向单位矩阵退缩 CCM 系数（Adaptive Desaturated CCM）**，用轻微的色彩饱和度让步，换取暗部彩噪方差砍半！

> **小白直觉类比**：CCM 像是一个**“去混音器”**——如果红绿两个麦克风离得太近（宽滤色片高透光），红麦里录进了一半绿麦的声音，你只能用“$2\times\text{红麦} - 1\times\text{绿麦}$”把人声分出来；虽然人声清亮了，但两个麦克风各自的电流底噪不但不会相消，反而会叠加放大 $\sqrt{2^2 + (-1)^2} = 2.24$ 倍！

---

### 7.4 3D LUT 与胶片模拟：三线性 vs 四面体插值

#### 1. 为什么 3×3 线性矩阵永远调不出“胶片感”？
一个 $3\times 3$ 矩阵是全局刚性线性变换：它对亮部、暗部和中间调施加**完全相同的色彩旋转与缩放**，而且直线永远映射为直线（色相轴与饱和度无法分区弯曲）。而真实化学胶片（如 Kodak Portra 400、Fujifilm Classic Chrome）与电影级色彩科学需要的是**高度非线性的局部三维变形**：
- **高光偏暖、阴影偏青（Split Toning）**：相同中性灰在低亮度偏蓝青、在高亮度偏暖黄；
- **肤色保护（Skin-Tone Protection）**：把天空蓝压深压青、把树叶绿偏黄，唯独把橙红肤色区牢牢钉在原地不动；
- **高饱和色相扭转与柔顺色域压缩（Hue Twist & Gamut Roll-off）**：如大红高亮向金橙偏转、亮蓝向青色过渡，防止单通道硬裁切产生难看的数字塑料边。

这类任意连续非线性映射 $\mathbf{f}: [0,1]^3 \to [0,1]^3$ 在实时 ISP 与调色软件（DaVinci Resolve / OpenColorIO / 相机内建富士胶片模拟）中，全部通过 **3D LUT（三维查找表，Lookup Table）** 实现。

#### 2. $N^3$ 格点立方体几何结构
将归一化输入 RGB 立方体 $[0, 1]^3$ 沿三轴均匀划分为 $N \times N \times N$ 个采样格点（常见 $N = 17$，含 4,913 个节点，约 58 KB；电影/专业调色常用 $N = 33$，含 35,937 个节点，约 421 KB；高精度母版 $N = 65$）。
给定输入颜色 $(r, g, b) \in [0, 1]^3$，先映射到网格浮点坐标并提取基准单元角点索引与小数偏移：
$$s_r = r(N - 1),\quad s_g = g(N - 1),\quad s_b = b(N - 1)$$
$$i = \min(\lfloor s_r \rfloor, N-2),\quad j = \min(\lfloor s_g \rfloor, N-2),\quad k = \min(\lfloor s_b \rfloor, N-2)$$
$$d_r = s_r - i,\quad d_g = s_g - j,\quad d_b = s_b - k \in [0, 1]$$
记该单位小立方体的 8 个顶点查找值为 $C_{abc} = \text{LUT}[i+a][j+b][k+c]$（$a,b,c \in \{0,1\}$）。

#### 3. 三线性插值（Trilinear）vs 四面体插值（Tetrahedral，6 分支精确公式）

- **三线性插值（Trilinear）**：动用立方体全部 **8 个顶点**（7 次线性插值 / 8 次查表）：
  $$C_{\text{tri}} = \sum_{a \in \{0,1\}} \sum_{b \in \{0,1\}} \sum_{c \in \{0,1\}} w_a(d_r)\,w_b(d_g)\,w_c(d_b)\,C_{abc}, \qquad w_0(d)=1-d,\; w_1(d)=d$$

- **四面体插值（Tetrahedral，Sakamoto & Itooka 1981 US Patent 4,275,413；Kasson et al. 1995；OpenColorIO 标准）**：
  将单位立方体沿着**主灰阶对角线 $C_{000} \to C_{111}$** 无缝剖分为 **6 个共轴四面体**！任何输入点落入且仅落入其中一个四面体，**只需查 4 个顶点**，按 $(d_r, d_g, d_b)$ 大小排序唯一判定：

| 分支编号 | 精确判定条件 | 选用的 4 个顶点 | 精确重心权重插值公式（权重和恒等于 1） |
| :---: | :--- | :--- | :--- |
| **T1** | $d_r \ge d_g \ge d_b$ | $C_{000}, C_{100}, C_{110}, C_{111}$ | $(1 - d_r)C_{000} + (d_r - d_g)C_{100} + (d_g - d_b)C_{110} + d_b C_{111}$ |
| **T2** | $d_r \ge d_b > d_g$ | $C_{000}, C_{100}, C_{101}, C_{111}$ | $(1 - d_r)C_{000} + (d_r - d_b)C_{100} + (d_b - d_g)C_{101} + d_g C_{111}$ |
| **T3** | $d_b > d_r \ge d_g$ | $C_{000}, C_{001}, C_{101}, C_{111}$ | $(1 - d_b)C_{000} + (d_b - d_r)C_{001} + (d_r - d_g)C_{101} + d_g C_{111}$ |
| **T4** | $d_b \ge d_g > d_r$ | $C_{000}, C_{001}, C_{011}, C_{111}$ | $(1 - d_b)C_{000} + (d_b - d_g)C_{001} + (d_g - d_r)C_{011} + d_r C_{111}$ |
| **T5** | $d_g > d_b \ge d_r$ | $C_{000}, C_{010}, C_{011}, C_{111}$ | $(1 - d_g)C_{000} + (d_g - d_b)C_{010} + (d_b - d_r)C_{011} + d_r C_{111}$ |
| **T6** | $d_g > d_r > d_b$ | $C_{000}, C_{010}, C_{110}, C_{111}$ | $(1 - d_g)C_{000} + (d_g - d_r)C_{010} + (d_r - d_b)C_{110} + d_b C_{111}$ |

#### 4. 为什么专业调色与相机胶片模拟偏爱四面体插值？
1. **中性灰轴绝对保真（Neutral Axis Invariance）**：所有 6 个四面体共享主对角线 $C_{000}\to C_{111}$。当输入为中性灰 $d_r = d_g = d_b = t$ 时，四面体插值中所有彩色侧角点（$C_{100}, C_{010}, C_{001}, C_{110}, C_{101}, C_{011}$）的权重**全部严格归零**，结果恒为 $(1-t)C_{000} + t C_{111}$——即使周边高饱和色做极端风格化扭曲，**灰阶永远不会串色**！而三线性插值在中心点 $(0.5, 0.5, 0.5)$ 把全部 8 个顶点各乘 $1/8$ 混在一起，周边色相扭曲会直接“漏进”中性灰里造成灰阶色偏（详见第 8 章 Golden Test Case 8）！
2. **更高的色相精度与更少的内存带宽**：四面体只需读取 4 个顶点（三线性需读 8 个）且为 $C^0$ 分片线性（无三线性的双曲马鞍面弯曲伪影），在 $17^3$ 等紧凑 LUT 尺寸下能显著减少肤色与天空色带阶跃。

---

## 第八章：Codex 工程落地——Golden Test Cases 与边界规范

本节为 TypeScript ISP / 色彩内核提供**零歧义单元测试基准（Golden Test Cases）**，全部数值经双精度脚本验算，建议单元测试容差 `1e-5`（8-bit 输出精确匹配）。

### GTC-1：BLC 黑电平扣除与负噪声保留
- **输入**：14-bit 传感器，`WL = 16383`，`BL = { R: 512, Gr: 512, Gb: 512, B: 512 }`
- **样本与预期输出**：
  - `R = 508`（负读出噪声）→ `unclamped = -0.00025203`（流水线内部保留），`clamped = 0.00000000`
  - `Gr = 512` → `0.00000000`
  - `Gb = 4480` → `0.25001575`
  - `B = 16383` → `1.00000000`

### GTC-2：同色 3×3 动态 DPC（修热像素 + 保护细亮线）
- **参数**：`thresh_abs = 0.05`, `thresh_rel = 0.25`
- **用例 2A（水平边缘上的热像素）**：
  - 同色 8 邻（行主序）`[0.10, 0.10, 0.10, 0.40, 0.40, 0.70, 0.70, 0.70]`，中心 `P_c = 0.95`
  - 预期：`isHot = true`（`0.95 - 0.70 = 0.25 > max(0.05, 0.175)`），最小梯度方向为水平 `gH = |0.40 - 0.40| = 0.0`，修复输出 `0.400000`（精准贴合所在灰阶，不模糊边缘）。
- **用例 2B（1px 宽竖直亮线，禁止误杀）**：
  - 同色 8 邻 `[0.10, 0.80, 0.10, 0.10, 0.10, 0.10, 0.80, 0.10]`，中心 `P_c = 0.82`
  - 预期：`isHot = false`（`0.82 - 0.80 = 0.02 < 0.20`），输出保持原值 `0.820000`。

### GTC-3：17×13 Mesh LSC 双线性增益插值
- **输入**：图像 `W = 4000, H = 3000`，网格 `17 × 13`，左上网格单元四角增益 `g[0][0]=2.40, g[0][1]=2.10, g[1][0]=2.15, g[1][1]=1.90`
- **查询像素**：`(x = 100, y = 100)`
- **预期中间值与输出**：`u = 0.400100, v = 0.400133`，插值增益 `G = 2.187941`。

### GTC-4：广义 Anscombe 变换（GAT）正逆闭环
- **参数**：`alpha = 0.0025`, `sigma = 0.005`
- **预期**：
  - `z = 0.01` → `GAT(z) = 5.787918` → 代数逆 `0.010000`
  - `z = 0.10` → `GAT(z) = 13.322913` → 代数逆 `0.100000`
  - `z = 0.50` → `GAT(z) = 28.591957` → 代数逆 `0.500000`

### GTC-5：AWB Minkowski 框架、McCamy CCT 与粉红高光复现
- **4 像素样本**：`[(0.18, 0.36, 0.24), (0.42, 0.72, 0.52), (0.10, 0.22, 0.15), (0.30, 0.54, 0.37)]`
  - Gray World ($p=1$)：`e = (0.250000, 0.460000, 0.320000)` → `gains = (1.840000, 1.000000, 1.437500)`
  - Shades of Gray ($p=6$)：`e = (0.340674, 0.588638, 0.421838)` → `gains = (1.727866, 1.000000, 1.395415)`
  - Max-RGB ($p=\infty$)：`e = (0.420000, 0.720000, 0.520000)` → `gains = (1.714286, 1.000000, 1.384615)`
- **粉红高光复现**：场景白光响应比 `(0.52, 1.00, 0.65)` → WB 增益 `(1.923077, 1.0, 1.538462)`；当曝光达 `1.4×` 满阱时，`raw = (0.728, 1.000, 0.910)` → 乘 WB 后 `(1.400, 1.000, 1.400)` → 归一化至 `1.0` 得 `(1.0000, 0.7143, 1.0000)`（鲜明洋红）。

### GTC-6：去马赛克在锐利垂直中性阶跃边缘的表现对比
- **输入**：`7 × 7` RGGB Bayer 图，列 `0..2` 为中性暗灰 `0.10`，列 `3..6` 为中性亮白 `0.90`（真实图像完全无色，任何 $|R-G| > 0$ 或 $|B-G| > 0$ 均为伪色/拉链误差）。
- **边缘紧邻像素对比**：

| 像素坐标与位置 | 真值 RGB | Bilinear 输出 | Malvar 5×5 输出 | Hamilton-Adams 阶段 1 绿通道 $\hat{G}$ |
| :--- | :---: | :---: | :---: | :--- |
| `(2, 2)` R（边缘左侧） | `(0.10, 0.10, 0.10)` | `(0.10, 0.30, 0.50)` (`\|R-G\|=0.20`) | `(0.10, 0.20, 0.35)` (`\|R-G\|=0.10`) | $\Delta H = 1.60, \Delta V = 0.00 \Rightarrow \mathbf{G = 0.1000}$（**零误差！**） |
| `(2, 3)` $G_r$（边缘右侧） | `(0.90, 0.90, 0.90)` | `(0.50, 0.90, 0.90)` (`\|R-G\|=0.40`) | `(0.80, 0.90, 1.05)` (`\|R-G\|=0.10`) | 已知 $G = 0.9000$ |
| `(3, 3)` B（边缘右侧） | `(0.90, 0.90, 0.90)` | `(0.50, 0.70, 0.90)` (`\|B-G\|=0.20`) | `(0.65, 0.80, 0.90)` (`\|B-G\|=0.10`) | $\Delta H = 1.60, \Delta V = 0.00 \Rightarrow \mathbf{G = 0.9000}$（**零误差！**） |

*(注：注意 `(2, 3)` 处 Malvar 输出 `B = 1.05` 出现轻微线性过冲，验证了算法 3 关于高频阶跃过冲的理论说明，实现时在进入显示前或按需 clamp。)*

### GTC-7：DNG ColorMatrix → Bradford D50/D65 → Linear sRGB → 8-bit sRGB 端到端链路
- **双照明体逆色温插值**：`T1 = 2856 K`, `T2 = 6504 K`, 目标 `T = 4500 K` → `w_StdA = 0.348649`, `w_D65 = 0.651351`。
- **D65 场景端到端矩阵校验**：
  设相机 `ColorMatrix2 (XYZ -> CamRGB)` 为：
  ```
  [[ 0.6722, -0.0635, -0.0963],
   [-0.4287,  1.2460,  0.2028],
   [-0.0908,  0.2162,  0.5668]]
  ```
  1. D65 白点原生响应（归一化至 `G=1`）：`AsShotNeutral = [0.444138, 1.000000, 0.705282]` → `WB gains = [2.251551, 1.000000, 1.417872]`。
  2. 派生 `ForwardMatrix (CamWB -> XYZ_D50)`（每列之和映射 `[1,1,1] -> [0.96422, 1.0, 0.82521]`）：
     ```
     [[ 0.765733,  0.077601,  0.120886],
      [ 0.265045,  0.917455, -0.182501],
      [ 0.013861, -0.245658,  1.057007]]
     ```
  3. 派生 `CCM (CamWB -> Linear sRGB)`（每行之和严格等于 `1.000000`）：
     ```
     [[ 1.964573, -1.119944,  0.155371],
      [-0.241138,  1.673799, -0.432661],
      [ 0.013882, -0.549676,  1.535794]]
     ```
     各通道噪声方差放大因子 $\sum m_{ij}^2 = [5.1380,\; 3.0469,\; 2.6610]$。
  4. **单像素端到端测试**：输入 `raw = [0.18, 0.30, 0.14]` → 白平衡归一化 `camWB = [0.382555, 0.283179, 0.187372]` → `Linear sRGB = [0.463525, 0.300668, 0.137419]` → `sRGB OETF = [0.710802, 0.584423, 0.406429]` → **8-bit `(181, 149, 104)`**。

### GTC-8：3D LUT 三线性 vs 四面体插值（中性灰轴保真对比）
- **输入单位立方体 8 顶点**（模拟胶片风格化分色：灰轴 `C000=(0,0,0), C111=(1,1,1)` 保持纯中性，6 个彩色角点做非线性色相偏移）：
  - `C100=(0.95, 0.12, 0.04)`, `C010=(0.08, 0.88, 0.15)`, `C001=(0.04, 0.10, 0.90)`
  - `C110=(0.98, 0.92, 0.10)`, `C101=(0.92, 0.15, 0.88)`, `C011=(0.10, 0.92, 0.95)`
- **用例 8A（中性灰中点 `dr=0.5, dg=0.5, db=0.5`）**：
  - Trilinear 输出：`(0.508750, 0.511250, 0.502500)`（**偏暖黄绿！灰阶被污染！**）
  - Tetrahedral 输出：`(0.500000, 0.500000, 0.500000)`（**绝对精准中性灰！**）
- **用例 8B（一般色点 `dr=0.7, dg=0.4, db=0.2`，落入 T1 分支）**：
  - Trilinear 输出：`(0.683520, 0.425160, 0.235360)`
  - Tetrahedral 输出：`(0.681000, 0.420000, 0.232000)`

---

## 第九章：交互实验台蓝图建议（Ch.6–Ch.7）

为达到 Bartosz Ciechanowski 级的“读懂即玩透”沉浸体验，建议在 Ch.6–Ch.7 共布置 **7 个渐进式交互实验台**，核心主打 **Lab 7.0 全链路 RAW→ISP 分步像素显微镜**：

| 编号 | 章节归属 | 实验台名称 | 核心交互控件与实时可视化 | 内置必杀“一键震撼预设” |
| :---: | :---: | :--- | :--- | :--- |
| **Lab 6.1** | Ch.6.2 | **黑电平显微镜（Zero-Light Pedestal Lab）** | 拖动黑电平 `BL`（0 / 64 / 512 / 2048）与读出噪声 $\sigma$，实时对比**暗部直方图截断动画**（看左半高斯钟形如何被 `0` 墙切平导致均值右移）、以及开启“黑电平错设”后暗部发紫/发绿的直观对比 | **“关闭 Pedestal 截断负噪声”**：直观目睹 100 帧平均后纯黑背景依然泛灰偏紫 |
| **Lab 6.2** | Ch.6.3–6.5 | **RAW 前端体检室（DPC / Mesh LSC / GIC）** | 三个独立开关 + 局部 $16\times 16$ 放大镜：① 注入热像素+1px 细线，切换“跨色误判 vs 同色方向 DPC”；② 叠加 17×13 网格热力图拖动四角暗角/紫边增益 $G$，同步显示四角噪声标准差 $G\cdot\sigma$ 读数；③ 调节 $G_r/G_b$ 偏差 0%–8%，亲眼看平坦灰墙长出“迷宫伪影” | **“满格拉亮暗角看噪点爆炸”** + **“开启 5% Gr/Gb 偏差召唤迷宫纹”** |
| **Lab 6.3** | Ch.6.5 | **Anscombe 方差稳定器（Shot+Read Noise Lab）** | 展示从黑到白的线性灰阶条带（左侧暗部细噪、右侧亮部粗散粒噪），提供“直接阈值滤波” vs “GAT 变换→统一滤波→逆变换”对比滑块与实时方差曲线图 | **“亮暗方差拉平动画”**：拖动平滑过渡滑块，看着原本斜坡状的噪声包络线被 GAT 瞬间熨平为水平直线 |
| **Lab 7.1** | Ch.7.1 | **白平衡陷阱与粉红高光解剖台** | 提供 4 个测试场景（混合光静物、大面积绿草地、过曝蓝天白云、日落灯泡）；可切换 Gray World / Max-RGB / Shades of Gray ($p$ 滑块 1→20) / 黑体轨迹约束；实时显示 RGB 满阱水位柱状图 | **“一键触发粉红高光”**：拉高曝光至 1.4× 满阱，亲眼看着绿色水位柱率先撞顶溢流，乘以 WB 后云朵瞬间变粉红；再点“开启高光恢复”瞬间救回洁白层次 |
| **Lab 7.2** | Ch.7.2 | **去马赛克四档擂台（2D 频谱 + 像素显微镜）** | 内置西门子星 / 斜光栅 / ColorChecker 合成源，支持 **分屏卷帘（Split Wipe）** + **20× 像素网格放大镜**（浮层显示当前像素的 5×5 Malvar 卷积核或 Hamilton-Adams $\Delta H/\Delta V$ 箭头），同步联动 2D FFT 频谱亮斑 | **“一键触发西门子星彩色摩尔纹”** + **“4 档切换：Nearest → Bilinear（拉链）→ Malvar 5×5 → Hamilton-Adams（零拉链）”** |
| **Lab 7.3** | Ch.7.3 | **CCM 矩阵与噪声爆炸天平** | 左侧交互式 3×3 CCM 矩阵（锁定行和=1，提供“色彩饱和度/解耦强度”单滑块与 Luther-Ives 滤色片重叠宽度滑块）；中间实时渲染 ColorChecker 24 色块与实景暗部放大窗；右侧实时计量表显示 **$\sum m_{ij}^2$ 噪声方差倍率** 与 CIE xy 色度三角形 | **“拖大 CCM 饱和度看噪声爆炸”**：把滤色片调宽或把饱和度拉到 150%，色彩鲜艳的瞬间暗部彩噪方差飙升 5×，直击硬件物理边界 |
| **Lab 7.4** | Ch.7.4 | **3D LUT 立方体解剖与实时 RAW→ISP 总流水线显微镜** | ① 可旋转交互式 $17^3$ WebGL 色彩立方体（切片显示 6 个四面体剖分，切换 Trilinear vs Tetrahedral 查看灰轴偏移）；② **全章压轴总装台**：一条贯穿 Ch.6–Ch.7 的可点击节点管线 `RAW → BLC → LSC → AWB → Demosaic(4档) → CCM → 3D LUT(富士/柯达风) → Gamma`，点击任意节点即刻查看该阶段真实画面与单像素 RGB 数值流！ | **“一键逐帧复活 RAW”**：从一张冷冰冰的黑白马赛克格子开始，按顺序点亮每一个 ISP 模块，看着它 7 步复活成电影级高清彩照 |

---

## 第十章：中英双语核心术语规范对照表

| # | 英文术语 | 推荐中文译名 | 所属环节 | 精炼技术定义 |
| :-: | :--- | :--- | :---: | :--- |
| 1 | Image Signal Processor (ISP) | 图像信号处理器 | 全局 | 将传感器原始马赛克数据转化为可显示/可编码图像的专用管线 |
| 2 | Bayer Color Filter Array (CFA) | 拜耳滤色片阵列 | 全局 | 每 2×2 单元含 2 绿 1 红 1 蓝的单传感器彩色采样阵列（RGGB 等） |
| 3 | Scene-Linear Domain | 场景线性域 | 全局 | 像素数值与场景物理光通量严格成正比的线性编码空间 |
| 4 | Display-Referred Domain | 显示参考域 | 全局 | 经色调映射与 Gamma/OETF 编码、面向特定屏幕发光特性的空间 |
| 5 | Black Level Correction (BLC) | 黑电平校正 | Ch.6.2 | 扣除传感器直流偏置与暗电流底噪并映射到线性零点 |
| 6 | Optical Black (OB) Pixels | 光学黑区像素 | Ch.6.2 | 传感器边缘被金属完全遮光的像素，用于每帧实时测量黑电平 |
| 7 | Pedestal / Bias Offset | 黑电平偏置（底座） | Ch.6.2 | 为防零光读出噪声负半周被截断而主动抬升的数字零点（如 512） |
| 8 | Dark Current | 暗电流 | Ch.6.2 | 无光照下硅晶格热激发产生的漏电子流，随温度与曝光时长增长 |
| 9 | Defective Pixel Correction (DPC) | 坏点校正 | Ch.6.3 | 检测并修复死点、亮点与粘滞像素的前端模块 |
| 10 | Hot / Dead / Stuck Pixel | 亮点（热像素）/ 死点 / 粘滞像素 | Ch.6.3 | 暗电流异常高、无响应、或电平卡死的三种典型缺陷像素 |
| 11 | Lens Shading Correction (LSC) | 镜头阴影校正 | Ch.6.4 | 补偿画面由中心向边缘的亮度衰减与色彩偏移 |
| 12 | Luma Shading / Vignetting | 亮度阴影 / 暗角 | Ch.6.4 | 由 $\cos^4\theta$ 自然照度衰减与镜筒口径蚀导致的边缘变暗 |
| 13 | Color Shading | 色彩阴影 / 边缘色偏 | Ch.6.4 | 斜入射光线在滤色片与硅深阱引发通道差异衰减造成的边缘偏色 |
| 14 | Chief Ray Angle (CRA) | 主光线入射角 | Ch.6.4 | 镜头边缘光束中心轴与传感器法线的夹角，手机大广角可达 35°+ |
| 15 | Mesh Shading / GainMap | 2D 网格阴影补偿表 | Ch.6.4 | 按通道存储的二维增益网格（如 17×13），运行时双线性插值 |
| 16 | Green Imbalance Correction (GIC) | 绿通道不平衡校正 | Ch.6.5 | 消除红行绿像素 $G_r$ 与蓝行绿像素 $G_b$ 的灵敏度差异 |
| 17 | Maze Artifact | 迷宫伪影 | Ch.6.5 | $G_r/G_b$ 不平衡经方向去马赛克后在平坦区产生的网格/迷宫纹 |
| 18 | Poisson-Gaussian Noise | 泊松-高斯混合噪声 | Ch.6.5 | 光子散粒噪声（方差与亮度成正比）叠加恒定方差高斯读出噪声 |
| 19 | Variance-Stabilizing Transform (VST) | 方差稳定变换 | Ch.6.5 | 将信号相关异方差噪声映射为近似恒定单位方差噪声的非线性变换 |
| 20 | Generalized Anscombe Transform (GAT) | 广义安斯科姆变换 | Ch.6.5 | 专为泊松-高斯噪声设计的标准方差稳定变换 |
| 21 | Color Constancy | 色彩恒常性 | Ch.7.1 | 视觉系统在不同色温光源下仍能感知物体固有颜色的能力 |
| 22 | Auto White Balance (AWB) | 自动白平衡 | Ch.7.1 | 估计场景光源色度并通过 RGB 通道增益还原中性白点的算法 |
| 23 | Gray World / Max-RGB / Shades of Gray | 灰世界 / 白点法 / 灰影法 | Ch.7.1 | 对应 Minkowski $p=1, \infty, 6$ 范数的经典统计白平衡算法族 |
| 24 | Correlated Color Temperature (CCT) | 相关色温 | Ch.7.1 | 与光源色度最接近的普朗克黑体辐射温度（单位：开尔文 K） |
| 25 | Planckian Locus | 普朗克黑体轨迹 | Ch.7.1 | 理想黑体在不同温度下的辐射色度在 CIE 图上连成的曲线 |
| 26 | Magenta Highlight Clipping | 高光粉红化 | Ch.7.1 | 绿通道提前饱和而红蓝未饱和，乘以 WB 增益后使白高光变洋红 |
| 27 | Highlight Reconstruction | 高光恢复 / 重建 | Ch.7.1 | 利用未饱和通道梯度或邻域色比修复单通道削顶高光的技术 |
| 28 | Demosaicing / CFA Interpolation | 去马赛克 / 色彩插值 | Ch.7.2 | 从单通道 Bayer 马赛克重建每像素完整 RGB 三通道的算法 |
| 29 | Quincunx Lattice | 梅花棋盘格采样 | Ch.7.2 | Bayer 绿通道构成的交错 $45^\circ$ 旋转晶格采样结构 |
| 30 | False Color / Color Moiré | 伪色 / 彩色摩尔纹 | Ch.7.2 | 亮度高频混叠侵入色度载波频带引发的错误彩虹色纹 |
| 31 | Zipper Effect | 拉链效应 | Ch.7.2 | 跨边缘插值失配导致高反差边缘呈锯齿交替的彩色条纹伪影 |
| 32 | Adaptive Homogeneity-Directed (AHD) | 自适应均齐度导向去马赛克 | Ch.7.2 | 分别沿水平/垂直插值并在 CIE Lab 选局部最均齐方向的经典算法 |
| 33 | Siemens Star | 西门子星测试靶 | Ch.7.2 | 放射状黑白扇形条纹靶，用于直观测试分辨力极限与彩色摩尔纹 |
| 34 | Luther-Ives Condition | 卢瑟-艾夫斯条件 | Ch.7.3 | 相机光谱灵敏度须为人眼 CIE 配色函数线性组合的理想色准准则 |
| 35 | Color Correction Matrix (CCM) | 色彩校正矩阵 | Ch.7.3 | 将白平衡后的相机原生 RGB 线性映射到标准色彩空间的 3×3 矩阵 |
| 36 | Chromatic Adaptation Transform (CAT) | 色适应变换 | Ch.7.3 | 模拟人眼视锥适应、在不同参考白点（如 D50↔D65）间转换色度 |
| 37 | Bradford Matrix | 布拉德福德矩阵 | Ch.7.3 | DNG/ICC 标准推荐的锥响应空间色适应核心 3×3 矩阵 |
| 38 | Profile Connection Space (PCS) | 特性文件连接空间 | Ch.7.3 | ICC 与 DNG 色彩架构中以 CIE XYZ D50 为锚点的中间交换空间 |
| 39 | 3D Lookup Table (3D LUT) | 三维色彩查找表 | Ch.7.4 | 用 $N^3$ 格点立方体离散表达任意非线性 RGB→RGB 风格映射 |
| 40 | Trilinear Interpolation | 三线性插值 | Ch.7.4 | 使用立方体单元全部 8 个顶点进行三轴顺序线性加权的插值方法 |
| 41 | Tetrahedral Interpolation | 四面体插值 | Ch.7.4 | 沿灰轴把立方体剖为 6 个四面体、仅用 4 顶点加权的保灰插值法 |
| 42 | OETF (Opto-Electronic Transfer Function) | 光电转换函数（伽马编码） | Ch.6.1 | 将场景线性光编码为适应人眼感知非线性分布的信号曲线（如 sRGB） |

---

## 第十一章：一手参考文献与国际标准目录

### 一、经典 ISP 流水线与传感器工程专著 / 论文
1. **Karaimer, H. C., & Brown, M. S.** (2016). *A Software Platform for Manipulating the Camera Imaging Pipeline*. European Conference on Computer Vision (ECCV 2016), LNCS 9905, pp. 429–444.
2. **Delbracio, M., Kelly, D., Brown, M. S., & Milanfar, P.** (2021). *Mobile Computational Photography: A Tour*. Annual Review of Vision Science, 7, 571–604.
3. **Ramanath, R., Snyder, W. E., Yoo, Y., & Drew, M. S.** (2005). *Color Image Processing Pipeline*. IEEE Signal Processing Magazine, 22(1), 34–43. DOI: `10.1109/MSP.2005.1407713`.
4. **Nakamura, J. (Ed.)** (2005). *Image Sensors and Signal Processing for Digital Still Cameras*. CRC Press / Taylor & Francis Group.
5. **Hasinoff, S. W., Sharlet, D., Geiss, R., Adams, A., Barron, J. T., Kainz, F., Chen, J., & Levoy, M.** (2016). *Burst Photography for High Dynamic Range and Low-Light Imaging on Mobile Cameras*. ACM Transactions on Graphics (SIGGRAPH Asia 2016), 35(6), Article 192.
6. **Bayer, B. E.** (1976). *Color Imaging Array*. United States Patent US 3,971,065 (Eastman Kodak Company, issued July 20, 1976).

### 二、RAW 噪声建模、方差稳定变换与 AWB 色彩恒常性
7. **Foi, A., Trimeche, M., Katkovnik, V., & Egiazarian, K.** (2008). *Practical Poissonian-Gaussian Noise Modeling and Fitting for Single-Image Raw-Data*. IEEE Transactions on Image Processing, 17(10), 1737–1754.
8. **Mäkitalo, M., & Foi, A.** (2013). *Optimal Inversion of the Generalized Anscombe Transformation for Poisson-Gaussian Noise*. IEEE Transactions on Image Processing, 22(1), 91–103.
9. **Finlayson, G. D., & Trezzi, E.** (2004). *Shades of Gray and Colour Constancy*. Proceedings of the 12th IS&T/SID Color Imaging Conference (CIC 2004), pp. 37–41.
10. **Buchsbaum, G.** (1980). *A Spatial Processor Model for Object Colour Perception*. Journal of the Franklin Institute, 310(1), 1–26.（Gray World 奠基论文）
11. **McCamy, C. S.** (1992). *Correlated Color Temperature as an Explicit Function of Chromaticity Coordinates*. Color Research & Application, 17(2), 142–144.

### 三、去马赛克（Demosaicing）核心文献
12. **Alleysson, D., Süsstrunk, S., & Hérault, J.** (2005). *Linear Demosaicing Inspired by the Human Visual System*. IEEE Transactions on Image Processing, 14(4), 439–449.
13. **Malvar, H. S., He, L.-w., & Cutler, R.** (2004). *High-Quality Linear Interpolation for Demosaicing of Bayer-Patterned Color Images*. IEEE International Conference on Acoustics, Speech, and Signal Processing (ICASSP 2004), Vol. 3, pp. iii-485–488.
14. **Getreuer, P.** (2011). *Malvar-He-Cutler Linear Image Demosaicking*. Image Processing On Line (IPOL), 1, 83–89. DOI: `10.5201/ipol.2011.g_mhcd`.
15. **Hamilton, J. F., Jr., & Adams, J. E., Jr.** (1997). *Adaptive Color Plan Interpolation in Single Sensor Color Electronic Camera*. United States Patent US 5,629,734 (Eastman Kodak Company, issued May 13, 1997).
16. **Hirakawa, K., & Parks, T. W.** (2005). *Adaptive Homogeneity-Directed Demosaicing Algorithm*. IEEE Transactions on Image Processing, 14(3), 360–369.

### 四、色彩科学、国际标准、CCM、色适应与 3D LUT 插值
17. **Adobe Inc.** (2023). *Digital Negative (DNG) Specification, Version 1.7.0.0*.（定义 `ColorMatrix1/2/3`, `ForwardMatrix`, `AsShotNeutral`, Bradford CAT, `OpcodeList2` `GainMap` 及双照明体逆色温插值规范）
18. **IEC 61966-2-1:1999** (1999). *Multimedia Systems and Equipment – Colour Measurement and Management – Part 2-1: Colour Management – Default RGB Colour Space – sRGB*. International Electrotechnical Commission.
19. **ITU-R Recommendation BT.2020-2** (2015). *Parameter Values for Ultra-High Definition Television Systems for Production and International Programme Exchange*. International Telecommunication Union.
20. **Academy of Motion Picture Arts and Sciences (AMPAS)** (2015). *Specification S-2014-004: ACEScg – A Working Space for CGI Render and Compositing* (AP1 Primaries & ACES D60 White Point).
21. **Lam, K. M.** (1985). *Metamerism and Colour Constancy*. Ph.D. Thesis, University of Bradford, UK.（Bradford 色适应变换矩阵原出处；标准工程推导亦见 Bruce Lindbloom Chromatic Adaptation 与 ICC.1:2022 v4.4）
22. **Sakamoto, T., & Itooka, A.** (1981). *Linear Interpolator for Color Correction*. United States Patent US 4,275,413 (Fuji Photo Film Co., Ltd.)；及 **Kasson, J. M., Nin, S. I., Plouffe, W., & Hafner, J. L.** (1995). *Performing Color Space Conversions with Three-Dimensional Linear Interpolation*. Journal of Electronic Imaging, 4(3), 226–250.
23. **McCamy, C. S., Marcus, H., & Davidson, J. G.** (1976). *A Color-Rendition Chart*. Journal of Applied Photographic Engineering, 2(3), 95–99；及 **Pascale, D.** (2006). *RGB Coordinates of the Macbeth ColorChecker*. The BabelColor Company Technical Report.
