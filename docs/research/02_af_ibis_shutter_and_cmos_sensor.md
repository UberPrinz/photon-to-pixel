# 权威一手文献调研报告（Track 2 / 4）：光圈/AF/防抖（Ch.3）、曝光/快门（Ch.4）与 CMOS 图像传感器及 EMVA 1288 物理模型（Ch.5）

> **项目**：Photon to Pixel · 光子到像素（现代数字相机全链路硬核交互式科普图鉴）  
> **交付路径**：`docs/research/02_af_ibis_shutter_and_cmos_sensor.md`  
> **读者对象**：
> 1. **Codex（物理与数值仿真内核）**：提供带明确坐标系、国际单位制（SI）、边界条件与真实器件量级的解析方程，以及可直接断言的 **Golden Test Cases**。
> 2. **agy（视觉表达、交互实验台与双语文案）**：提供直觉类比、常见摄影/科普误区拆穿、`anatomy` 等轴测精密机械/晶圆剖面设计规格、一键经典现象预设与中英双语术语规范。

---

## 0. 全局符号与坐标系约定（Codex 实现基准）

| 符号 | 物理含义 | 标准单位 | 约定与备注 |
| :--- | :--- | :--- | :--- |
| $z$ | 主光轴坐标（物体 $\to$ 镜头 $\to$ 传感器） | $\text{mm}$ | 光学主点为参考，像距向右为正 |
| $x, y$ | 像平面横/纵坐标（原点在传感器中心） | $\text{mm}$ 或 $\mu\text{m}$ | 纵走快门与卷帘快门沿 $y$ 轴（高度 $H_s$）扫描 |
| $f$ | 镜头有效焦距（Effective Focal Length） | $\text{mm}$ | 薄透镜/主平面定义 |
| $N$ | 相对孔径 F 数（f-number） | 无量纲 | $N = f / D_{\text{EP}}$ |
| $D_{\text{EP}}$ | 入射瞳直径（Entrance Pupil Diameter） | $\text{mm}$ | 从物方看到的孔径光阑虚像直径 |
| $c$ | 允许弥散圆直径（Circle of Confusion, CoC） | $\text{mm}$ | 35 mm 全画幅典型值 $0.029\text{–}0.030\text{ mm}$ |
| $t_{\text{exp}}$ | 有效曝光（积分）时间 | $\text{s}$ 或 $\text{ms}$ | 与快门行进时间 $T_{\text{transit}}$、读出时间 $T_{\text{read}}$ 严格区分 |
| $\mu_p, \mu_e, \mu_y$ | 单像素平均入射光子数 / 光生电子数 / 数字灰阶 | $\text{photons}$, $e^-$, $\text{DN}$ | 遵循 EMVA 1288 Release 4.0 Linear 记法 |
| $\eta(\lambda)$ | 量子效率（Quantum Efficiency, QE） | 无量纲 ($0\text{–}1$) | $\mu_e = \eta \cdot \mu_p$ |
| $K$ | EMVA 1288 系统总增益（区别于 ISO 2720 测光常数 $K_{\text{meter}}$） | $\text{DN}/e^-$ | 避免代码变量冲突，建议分别命名为 `systemGain_DN_per_e` 与 `meterK` |
| $q$ | 元电荷 | $\text{C}$ | $1.602176634 \times 10^{-19}\text{ C}$（SI 精确值） |

---

## 第三章：光圈、景深、自动对焦（AF）与防抖（OIS / IBIS）

### 3.1 光圈机制、光学瞳孔与景深物理

#### 3.1.1 F 数 vs T 数，入射瞳与出射瞳
- **孔径光阑（Aperture Stop）** 是镜头内部限制轴上光束截面的实体光圈叶片组件；
  - **入射瞳（Entrance Pupil, EP）**：从物体一侧透过前组镜片看到的孔径光阑虚像，直径记为 $D_{\text{EP}}$，决定进入镜头的总光通量与景深几何；
  - **出射瞳（Exit Pupil, XP）**：从传感器一侧透过后组镜片看到的孔径光阑虚像，到像平面的距离记为 $d_{\text{XP}}$，直接决定边缘像素的**主光线角（CRA）**、PDAF 基线与 EFCS 切散景几何。
- **几何 F 数（f-number）** 与 **有效工作 F 数（Working f-number）**：
  $$N = \frac{f}{D_{\text{EP}}}, \qquad N_w = N \left(1 + \frac{m}{P}\right)$$
  其中 $m$ 为横向放大倍率，$P = D_{\text{XP}} / D_{\text{EP}}$ 为瞳孔放大率（对称镜头 $P \approx 1$）。在 1:1 微距（$m=1, P=1$）下，$N_w = 2N$，有效进光量下降 2 档（$4\times$），这是微距摄影有效光圈自动缩小的物理原因。
- **T 数（Transmission-stop, T-number）**：F 数仅反映几何通光孔径，忽略玻璃内部吸收与镜片空气界面反射损耗时（镜片群总透光率 $\tau \in (0, 1]$，现代多层镀膜定焦典型 $\tau \approx 0.80\text{–}0.92$，复杂变焦 $\tau \approx 0.65\text{–}0.82$）。电影镜头采用按真实透光率校准的 T 数（Ray, 2002）：
  $$T = \frac{N}{\sqrt{\tau}}$$
  > **工程验证**：一只标称 $f/1.4$、总透光率 $\tau = 0.85$ 的镜头，其真实透光能力为 $T = 1.4 / \sqrt{0.85} = 1.5185$（约 $T1.5$），损失 $\log_2(1/0.85) \approx 0.234\text{ EV}$。

#### 3.1.2 弥散圆（CoC）、超焦距与精确景深公式
- **弥散圆 $c$ 的生理光学推导**：
  - 正常人眼在明视觉下的极限角分辨率约为 $1\text{ arcmin}$（$\theta_{\text{eye}} \approx \frac{1}{60}^\circ \approx 2.91 \times 10^{-4}\text{ rad}$）。在标准明视距离 $d_v = 250\text{ mm}$ 处，人眼可分辨的最小点间距约为 $250 \times 2.91 \times 10^{-4} \approx 0.073\text{ mm}$，而在正常观看一张对角线约 $D_{\text{print}} \approx 300\text{–}360\text{ mm}$（如 8×10 英寸）照片时，一般以人眼舒适分辨约 $5\text{ lp/mm}$（对应 $0.20\text{–}0.25\text{ mm}$ 点斑）作为清晰判据。
  - 若将画幅对角线为 $d$ 的传感器放大到对角线为 $D_{\text{print}}$ 的成片并在距离 $d_v \approx D_{\text{print}}$ 处观看，则传感面允许弥散圆为：
    $$c = \frac{d}{M_{\text{std}}}, \qquad M_{\text{std}} \in [1500, 1730] \quad (\text{Zeiss 公式常用 } d/1730\text{；经典摄影标准常用 } d/1500)$$
  - 对 35 mm 全画幅（$36 \times 24\text{ mm}$，对角线 $d = \sqrt{36^2 + 24^2} = 43.2666\text{ mm}$）：
    $$c_{1500} = \frac{43.2666}{1500} = 0.02884\text{ mm} \approx 0.029\text{–}0.030\text{ mm}, \qquad c_{1730} = 0.02501\text{ mm}$$
- **薄透镜精确超焦距与景深（Depth of Field, DoF）公式**（物距 $s > f$，对称瞳 $P=1$）：
  - **超焦距（Hyperfocal Distance）**：令远界 $D_f \to \infty$ 时的对焦距离：
    $$H = \frac{f^2}{N c} + f$$
  - **近界（Near Limit）与远界（Far Limit）**：
    $$D_n = \frac{s(H - f)}{H + s - 2f}, \qquad D_f = \begin{cases} \dfrac{s(H - f)}{H - s}, & s < H \\ \infty, & s \ge H \end{cases}$$
    $$\text{DoF} = D_f - D_n$$
  - **离焦弥散圆直径函数**（任意物距 $s'$ 相对于合焦距离 $s$ 在像平面上的几何弥散斑直径，供仿真内核渲染景深模糊核）：
    $$b(s') = \frac{f^2}{N(s - f)} \cdot \frac{|s' - s|}{s'}$$

#### 3.1.3 虹膜光圈联动几何、奇数/偶数叶片星芒物理与散景 PSF 分布
- **虹膜光圈（Iris Diaphragm）机械联动几何**：
  - 由 $n$ 片月牙形弯曲薄片（叶片）沿半径为 $R_{\text{ring}}$ 的固定环与旋转驱动环（Cam Ring）铰接而成。每片叶片一端以固定枢轴销（Pivot Pin）锚定，另一端滑入驱动环的径向槽内。当驱动环旋转角度 $\alpha$ 时，所有 $n$ 片叶片绕各自枢轴同步转动，其内缘曲线的**包络（Envelope）**围成一个中心对称、面积连续可调的圆角 $n$ 边形通光孔。
- **为什么奇数片光圈（如 9 片）产生 $2n=18$ 道星芒，而偶数片（如 8 片）产生 $n=8$ 道星芒？**
  - **物理本质（夫琅禾费衍射，Fraunhofer Diffraction）**：远场点扩散函数（PSF）是孔径函数 $A(x,y)$ 二维傅里叶变换的模平方 $|\mathcal{F}\{A(x,y)\}|^2$。孔径边界上**每一条直边**在傅里叶空间中都会沿着**垂直于该直边的正、反两个方向（相差 $180^\circ$）**产生一对对称的衍射尖峰（Spike）。
  - **偶数边正 $n$ 边形（$n = 2k$）**：每条边都存在一条与之严格**平行**的对边（夹角 $180^\circ$），它们各自产生的双向垂直衍射尖峰在空间角度上**完全重合叠加**。因此 $n$ 条边只产生 $n$ 道独立的星芒（如 8 片 $\to 8$ 道，相邻夹角 $360^\circ/8 = 45^\circ$），但单道星芒振幅叠加后相对更强。
  - **奇数边正 $n$ 边形（$n = 2k+1$）**：任意一条边都没有平行对边，其法线方向两两互异，因此每条边贡献的双向尖峰互不重合，共形成 **$2n$ 道星芒**（如 9 片 $\to 18$ 道，相邻夹角 $360^\circ/18 = 20^\circ$）：
    $$N_{\text{spikes}}(n) = \begin{cases} n, & n \text{ 为偶数} \\ 2n, & n \text{ 为奇数} \end{cases}, \qquad \theta_k = \frac{2\pi k}{N_{\text{spikes}}} \quad (k = 0,1,\dots,N_{\text{spikes}}-1)$$
  - **圆形叶片与星芒锐度**：若光圈在最大/次大光圈处采用弧形叶片围成近似圆形，则直边长度趋近于 0，星芒弥散成柔和的艾里斑晕；收缩光圈至小孔径（如 $f/11\text{–}f/16$）时，叶片交汇形成尖锐折角与较直边段，星芒显著锐化。
- **散景光斑（Bokeh PSF）强度分布与像差成因**（van Walree / Ray, 2002）：
  - 理想无像差镜头离焦斑呈**均匀圆盘（Top-hat）**，边缘清晰但不刺眼；
  - **欠校正球差（Under-corrected Spherical Aberration）**：边缘光线焦点短于近轴光线。在**后景（背景）散景**中能量向光斑中心集中、外缘平滑衰减 $\to$ **奶油化柔和焦外（Creamy Bokeh）**；在前景散景中反而出现亮边（典型如 Nikon DC / Sony STF 变迹滤镜以外的经典人像镜）；
  - **过校正球差（Over-corrected Spherical Aberration）**：后景散景能量向边缘堆积形成硬亮环 $\to$ **泡泡散景（Soap-Bubble Bokeh，俗称“二线性/硬边”）**，易产生杂乱的双重轮廓线；
  - **非球面镜片研磨刀纹（Aspherical Mold Micro-ripples）**：精密模压/CNC 抛光非球面表面残余纳米级同心环纹，在离焦光瞳映射中被直接放大成散景光斑内部的同心圆环 $\to$ **洋葱圈散景（Onion-Ring Bokeh）**。

---

### 3.2 自动对焦（AF）物理、算法与执行器闭环

#### 3.2.1 相位检测自动对焦（PDAF）：从独立模块到片上全像素
- **核心几何原理（左右光瞳视差位移）**：
  - 将镜头出射瞳沿水平（或垂直）方向逻辑分割为左、右两个子光瞳，质心间距（有效基线）为 $B$，出射瞳到传感器平面距离为 $d_{\text{XP}}$（等效对焦基线光圈数记为 $N_{\text{AF}} \equiv d_{\text{XP}} / B$）。
  - 当真实焦平面相对传感器存在轴向离焦量 $\Delta z$（规定 $\Delta z > 0$ 为焦点落在传感器后方即跑焦/后焦，$\Delta z < 0$ 为焦点落在传感器前方即前焦）时，由相似三角形可得左右两路子光瞳在传感器平面上形成的两幅子图像之间的**横向相位位移（视差 Disparity）** $\Delta x$ 为：
    $$\Delta x = \Delta z \cdot \frac{B}{d_{\text{XP}}} = \frac{\Delta z}{N_{\text{AF}}}$$
  - **为何 PDAF 一步就能知道方向与距离（Open-loop One-shot Prediction）？**
    - 通过计算左右子像信号 $I_L(x)$ 与 $I_R(x)$ 的互相关（Cross-Correlation）或绝对差值和（SAD）：
      $$\Delta x^* = \arg\min_{\delta} \sum_{x} \left| I_L(x) - I_R(x + \delta) \right|$$
    - **符号 $\text{sgn}(\Delta x^*)$** 唯一确定焦点在传感器前方还是后方（决定马达正转还是反转）；
    - **幅值 $|\Delta x^*|$** 结合镜头当前焦距/对焦敏感度查表（Sensitivity Factor $\partial z_{\text{img}} / \partial s_{\text{lens}}$）直接解算出对焦镜组需要移动的精确脉冲数，无需反复来回试探。
- **架构演进三代对比**：
  1. **单反独立 PDAF 模块时代**：主反光镜中央半透，光线经副反光镜折向下方的视野光阑、红外滤光片、**分离镜片阵列（Separator Lens Array）**，投影到专用的**双线阵 AF 传感器**上。缺点：光路与成像传感器物理分离，存在机械公差导致的“跑焦（Front/Back Focus）”需做 AF 微调，且覆盖范围局限于画面中央。
  2. **第一代片上 PDAF — 掩蔽像素（Masked / Shielded Pixel PDAF）**：在成像 CMOS 阵列中稀疏嵌入少量像素，用金属遮光层（Metal Shield）遮住像素左侧或右侧一半，使其仅接收来自出射瞳另一侧的光线。优点：零光路公差、覆盖广；缺点：遮光损失 50% 光通量且破坏该点成像采样，需通过邻域插值修补（在逆光极暗部偶现 PDAF 条纹伪影）。
  3. **现代全像素片上 PDAF**：
     - **Canon Dual Pixel CMOS AF（全像素双核，2013 EOS 70D 首发）**：每个像素的单个微透镜下方物理分割为左右两个独立光电二极管（PD-A 与 PD-B）。对焦时分别读出 A、B 信号做相位差计算；成像时合并 A+B 信号无损输出，100% 像素参与对焦且零光损（注：纯左右分核主要对垂直线条敏感，Canon R1/R5 II 等最新机型引入十字双核旋转微结构补齐水平线条敏感度）。
     - **Sony 2×2 OCL（On-Chip Lens / Quad-PD，如 IMX689 / IMX766 等）**：将单个大微透镜覆盖在共享同色滤光片的 2×2 四个子光电二极管上。可同时计算**左-右、上-下及对角方向**的相位差（天然具备全像素十字对焦能力），且极低照度下可 4 合 1 像素合并提升信噪比。

#### 3.2.2 反差检测自动对焦（CDAF）、混合 AF 与 AI 追踪
- **焦点评价函数（Focus Measure Operators, FMO）**（Pertuz et al., 2013, *Pattern Recognition*）：
  合焦时图像高频边缘能量达到全局极大值，常用三类算子：
  1. **Brenner 梯度**（计算极快，但对高频噪声敏感）：
     $$F_{\text{Brenner}} = \sum_{x,y} \left[ I(x+2, y) - I(x, y) \right]^2$$
  2. **Tenengrad 算子**（基于 $3\times 3$ Sobel 卷积核 $S_x, S_y$，抗噪性与单峰锐度均衡最佳）：
     $$F_{\text{Tenengrad}} = \sum_{x,y} \left[ G_x(x,y)^2 + G_y(x,y)^2 \right], \qquad G_x = S_x * I,\; G_y = S_y * I$$
  3. **拉普拉斯方差 / 改进拉普拉斯（Laplacian Variance / Modified Laplacian, LAPM）**（二阶微分，峰值极锐利；改进版取绝对值之和避免 $x,y$ 二阶导异号相消）：
     $$F_{\text{LAPM}} = \sum_{x,y} \left( \left| \frac{\partial^2 I}{\partial x^2} \right| + \left| \frac{\partial^2 I}{\partial y^2} \right| \right)$$
- **爬山搜索（Hill-Climbing）与“拉风箱（Focus Hunting）”物理成因**：
  - 仅凭单帧的 $F$ 值，CDAF **完全无法得知当前是前焦还是后焦**（$F(\Delta z)$ 关于 $\Delta z = 0$ 近似对称）。因此必须先向任意方向试探移动一步看 $F$ 增减；接近峰值时必须**故意越过峰值（Overshoot）**确认 $F$ 开始下降，再反向**回拉（Reversal）**锁定峰值。在低照度、低反差或周期性纹理下，噪声淹没梯度导致反复过冲往返，即产生明显的“拉风箱”现象。
- **混合 AF（Hybrid AF）与 AI 主体识别**：
  - 现代无反相机采用 **PDAF 粗对（毫秒级一步逼近 $\pm 1$ 倍焦深内）+ CDAF 精对（闭环消除大光圈镜头球差引起的焦点漂移 Focus Shift）**；并在前端叠加专用 NPU 实时运行轻量化 CNN/Transformer 检测器（人眼、鸟眼、车辆、飞机），将 AF ROI 动态锁定到瞳孔坐标系，同时结合卡尔曼滤波（Kalman Filter）预测高速运动主体的下一帧位置以补偿快门时滞。

#### 3.2.3 对焦马达物理与闭环响应尺度

| 马达类型 | 物理驱动机理 | 典型机械特点 | 典型响应 / 全程对焦时间尺度 | 代表应用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **VCM 音圈马达** (Voice Coil Motor) | 洛伦兹力 $F = B I L$；永磁体定子 + 动圈绕组 + 弹性悬丝/导轨 | 行程极短（$0.2\text{–}1.5\text{ mm}$）、无齿轮背隙、响应极快 | **5–20 ms** | 智能手机模组、轻量化微型镜组 |
| **STM 步进马达** (Stepping Motor) | 多相脉冲激励定子产生离散角步进，经丝杠（Lead Screw）转为直线位移 | 极安静平滑、天然开环精确微步、无视频焦段呼吸跳动；高速大镜组推力偏弱 | **100–300 ms** | 视频导向无反定焦/套机镜头 |
| **USM / SWM 环形超声波马达** (Ultrasonic Ring Motor) | 压电陶瓷激发定子产生高频（$>20\text{ kHz}$）行波椭圆振动，靠摩擦驱动转子环 | 低速大扭矩、断电自锁、支持全时手动（FTM）；推动沉重全镜组优势明显 | **50–150 ms** | 传统单反及大口径高扭矩中长焦镜头 |
| **高推力电磁线性马达** (Linear Motor, 如 XD / HLA / Nano USM) | 动磁/动圈式无铁芯直线洛伦兹力执行器 + 纳米级光栅/磁栅编码器闭环 | 无齿轮与丝杠摩擦损耗、加速度可达 $>10\text{–}30\,g$、双/四马达并联推动重型镜组 | **15–60 ms**（高刷追焦更新率 60–120 Hz） | 旗舰高速连拍无反镜头（如 400mm f/2.8、70-200mm GM II） |

---

### 3.3 光学防抖（OIS）与机身五轴防抖（IBIS）

#### 3.3.1 手持抖动的 5 个自由度与物理灵敏度分化
摄影师手持相机时（人手生理微震颤主频集中在 **$1\text{–}12\text{ Hz}$**，尤以 $2\text{–}8\text{ Hz}$ 能量最强），机身的刚体运动可分解为 **5 个影响像面清晰度的自由度**（第 6 自由度沿光轴 $z$ 的前后平移通常落在景深容差内）：
1. **俯仰（Pitch, $\Delta\theta_x$）** 与 **偏航（Yaw, $\Delta\theta_y$）**（角度抖动）；
2. **滚转（Roll, $\Delta\theta_z$）**（绕光轴旋转）；
3. **水平平移（Shift-X, $\Delta X$）** 与 **垂直平移（Shift-Y, $\Delta Y$）**。

**为何长焦怕角度抖动（Pitch/Yaw），而微距怕平移抖动（X/Y）？**
- 角度抖动引起的像面线性位移与**焦距 $f$ 成正比**：
  $$\Delta y_{\text{rot}} = f(1 + m) \tan(\Delta\theta_x) \approx f(1 + m)\Delta\theta_x \quad (\text{远摄 } m \ll 1 \implies \Delta y_{\text{rot}} \approx f \Delta\theta_x)$$
  在 $200\text{ mm}$ 长焦下，仅 $0.1^\circ$（$1.745\text{ mrad}$）的俯仰角晃动就会在传感器上划出 **$349.1\ \mu\text{m}$（约 93 个 $3.76\ \mu\text{m}$ 像素）** 的拖影；而在 $24\text{ mm}$ 广角下仅为 $41.9\ \mu\text{m}$。
- 平移抖动引起的像面位移与**放大倍率 $m$ 成正比**：
  $$\Delta y_{\text{trans}} = m \cdot \Delta Y$$
  拍风景时 $m \approx 0.001$，$0.5\text{ mm}$ 手平移只造成 $0.5\ \mu\text{m}$（不足 1 像素）的微弱模糊；但在 **1:1 微距（$m=1.0$）** 下，$0.5\text{ mm}$ 的手平移直接造成 **$500\ \mu\text{m}$（约 133 像素）** 的毁灭性模糊！
- 滚转抖动引起的边缘像面弧长位移与**像高 $r$ 成正比**：
  $$\Delta s_{\text{roll}} = r \cdot \Delta\theta_z$$
  镜头 OIS 只能垂直光轴平移镜片（仅能补偿 Pitch 与 Yaw 2 轴），**唯有 IBIS（传感器位移浮台）能够绕光轴旋转传感器补偿 Roll，并在近摄/微距时补偿 X/Y 平移**。

#### 3.3.2 传感器融合、电磁浮台闭环与 CIPA DC-011 防抖标准
- **高频感知与去漂移滤波**：机身内置 3 轴 MEMS 陀螺仪（测角速度 $\omega_x, \omega_y, \omega_z$）与 3 轴 MEMS 加速度计（测线加速度 $a_x, a_y, a_z$），采样率通常为 **$1\text{–}8\text{ kHz}$**。由于角速度积分 $\theta(t) = \int \omega(t)\,dt$ 会累积直流零偏漂移（Bias Drift），控制系统必须结合高通滤波器（HPF 剔除低于 $\sim 0.1\text{–}0.5\text{ Hz}$ 的慢速摇镜 Panning 与温漂）及互补滤波/卡尔曼滤波（并在现代旗舰机上融合 CMOS 实时的图像光流位移反馈），驱动音圈致动器（VCM）推动陶瓷球/磁悬浮平台上的传感器芯片，并由高分辨率霍尔传感器（Hall Sensor）构成纳米/亚微米级位置闭环。
- **OIS vs IBIS 与协同防抖（Coordinated / Sync IS）**：
  - 长焦段（如 $300\text{–}600\text{ mm}$）下，仅 $0.5^\circ$ 抖动在像面就需要高达 $2.6\text{–}5.2\text{ mm}$ 的传感器行程，极易撞击机身 IBIS 机械限位或引发像场边缘暗角；而在镜头内部偏移轻量化防抖镜组只需极小行程即可大幅偏折光轴。因此**协同防抖**采用频段与自由度分工：镜头 OIS 负责长焦大振幅/高频 Pitch/Yaw 粗补偿，机身 IBIS 负责 Roll、X/Y 平移及残余精细误差补偿。
- **CIPA DC-011（DC-X011）国际测量标准**：
  - 相机固定在多轴标准振动测试台（Hexapod Shaker Rig）上，按标准人手抖动波形（轻机身 `WB-L` / 重机身 `WB-H`，采样率 $500\text{ Hz}$，同时激励 Pitch/Yaw/Roll）施加振动；
  - 测试标靶为高反差黑白刃边图（标准尺寸 $1000 \times 750\text{ mm}$），测试距离严格设定为 **$20 \times f_{\text{eq35}}$**；
  - 分别在关闭与开启防抖下以不同快门速度连续拍摄大量样张（典型 $\ge 200$ 张/档），对比刃边模糊量与静态基准，寻找达到相同清晰率阈值的最长安全快门 $t_{\text{off}}$ 与 $t_{\text{on}}$，其防抖档数定义为：
    $$S_{\text{CIPA}} = \log_2 \left( \frac{t_{\text{on}}}{t_{\text{off}}} \right) \quad [\text{stops / EV}]$$
  - 例如 **5 档防抖**意味着安全快门可延长 $2^5 = 32$ 倍（如从 $1/250\text{ s}$ 延长至 $1/8\text{ s}$）；**5.5 档**对应 $2^{5.5} \approx 45.25$ 倍。

---

### 3.4 第三章 Golden Test Cases（Codex 数值内核单测基准）

```yaml
# Suite Ch3: Aperture, DoF, PDAF & Stabilization
- id: CH3_DOF_50MM_F28
  inputs: { f_mm: 50.0, N: 2.8, c_mm: 0.030, s_mm: 3000.0 }
  expected:
    H_mm: 29811.9048        # f^2/(N*c) + f
    D_near_mm: 2729.4563    # s*(H-f)/(H+s-2f)
    D_far_mm: 3330.0773     # s*(H-f)/(H-s)
    DoF_mm: 600.6210
    tol_rel: 1e-4

- id: CH3_TSTOP_AND_COC
  inputs: { N: 1.4, tau: 0.85, sensor_w_mm: 36.0, sensor_h_mm: 24.0 }
  expected:
    T_stop: 1.5185          # 1.4 / sqrt(0.85)
    diag_mm: 43.2666
    coc_1500_mm: 0.02884
    coc_1730_mm: 0.02501
    tol_rel: 1e-4

- id: CH3_IRIS_STARBURST_COUNT
  inputs: { blades_odd: 9, blades_even: 8 }
  expected:
    spikes_odd: 18
    spikes_even: 8

- id: CH3_PDAF_DISPARITY
  inputs: { defocus_dz_mm: 0.15, N_af: 5.6, pixel_pitch_um: 3.76 }
  expected:
    disparity_dx_um: 26.786  # dz / N_af
    disparity_px: 7.124
    tol_rel: 1e-3

- id: CH3_SHAKE_BLUR_AND_CIPA
  inputs:
    pitch_deg: 0.1
    f_tele_mm: 200.0
    f_wide_mm: 24.0
    shift_Y_mm: 0.5
    m_macro: 1.0
    m_portrait: 0.05
    cipa_stops: 5.5
    t_off_s: 0.005           # 1/200 s
  expected:
    blur_tele_um: 349.07
    blur_wide_um: 41.89
    blur_macro_um: 500.0
    blur_portrait_um: 25.0
    t_on_s: 0.2263           # (1/200) * 2^5.5
    tol_rel: 1e-3
```

---

## 第四章：测光、曝光控制与快门物理

### 4.1 测光体系、ISO 12232 标准与画幅等效性（Equivalence）

#### 4.1.1 曝光值（EV）与 ISO 2720 反射式测光校准
- **曝光值（Exposure Value, EV）**（APEX 系统定义，以 $f/1.0$、$1\text{ s}$ 为 $EV = 0$）：
  $$EV = \log_2 \left( \frac{N^2}{t_{\text{exp}}} \right)$$
  常说的 $EV_{100}$ 指 ISO 100 基准下的场景亮度等价曝光值。每增加 $1\text{ EV}$，单位面积曝光量减半（缩小 1 档光圈或快门提速一倍）。
- **ISO 2720:1974 反射式测光核心方程**：
  $$\frac{N^2}{t_{\text{exp}}} = \frac{L \cdot S}{K_{\text{meter}}} \iff L = \frac{2^{EV} \cdot K_{\text{meter}}}{S}$$
  其中 $L$ 为被摄场景平均亮度（$\text{cd/m}^2$），$S$ 为 ISO 感光度，$K_{\text{meter}}$ 为反射式测光表校准常数。
  - ISO 2720 允许 $K_{\text{meter}} \in [10.6, 13.4]\text{ cd}\cdot\text{s/m}^2$；业内形成两大流派：**Canon / Nikon / Sekonic 采用 $K_{\text{meter}} = 12.5$**，**Minolta / Pentax / Kenko 历史采用 $K_{\text{meter}} = 14$**（两者相差 $\log_2(14/12.5) = 0.1635\text{ EV}$，约 $1/6$ 档）。
- **12% vs 18% 中灰的历史真相与“白加黑减”成因**：
  - 反射式测光表**看不到场景原本的照度**，它只能假设镜头视野内所有反射光的平均值等于“标准中灰”。根据光度学推导，入射式校准常数 $C \approx 250\text{ lx}\cdot\text{s}$ 与 $K_{\text{meter}} = 12.5$ 联立时，假设的几何平均反射率满足：
    $$\rho_{\text{eff}} = \frac{\pi \cdot K_{\text{meter}}}{C} \cdot 100\% \approx \frac{\pi \times 12.5}{320\text{–}340} \approx \mathbf{12\%\text{–}12.5\%}$$
    （ANSI/ISO 标准指出普通户外场景平均反射率接近 $12\%\text{–}13\%$，而柯达 18% 灰卡最初源于印刷视觉等分中灰——人在非线性对数视觉下觉得反射率 $18\%$ 处于纯黑与纯白正中间）。
  - **直接后果**：若用 $K=12.5$ 的测光表不加补偿直接对着标准 **18% 灰卡**点测光，测光表会强行把 18% 灰压暗成 12.5% 灰，导致**欠曝 $\log_2(18/12.5) = 0.526\text{ EV}$（约半档）**！
  - **“白加黑减”法则**：拍摄大面积雪景（反射率 $\approx 80\%$）时，相机误以为“光线太亮”而自动压暗曝光，雪变成灰雪，必须手动**加曝光补偿（$+1.5\text{ to }+2.0\text{ EV}$）**；拍摄黑煤堆或暗夜舞台（反射率 $\approx 3\%$）时，相机误以为“光线不足”而强行提亮把黑煤拍成灰煤，必须**减曝光补偿（$-1.0\text{ to }-2.0\text{ EV}$）**。
- **现代测光模式演进**：
  - **矩阵/分区评价测光（Evaluative / Matrix Metering）**：将画面划分为数百至数千个测光分区，结合对焦点距离、颜色分布与场景数据库（逆光剪影、天空高光、人脸皮肤反射率）动态加权；
  - **高光重点测光（Highlight-Weighted Metering）**：优先监控最高亮度分区的传感器满阱裁剪线（Histogram Right Clipping），主动压低整体曝光以保住不可恢复的纯白高光细节（配合现代低读噪传感器后期拉起暗部，契合 **ETTR, Expose to the Right** 哲学）。

#### 4.1.2 ISO 12232:2019 国际标准与画幅等效性（Equivalence）科学澄清
- **ISO 12232:2019** 明确规定数码相机“ISO”并非单一物理量，而是通过像面曝光量 $H$（单位 $\text{lx}\cdot\text{s}$）映射输出亮度的规范体系：
  1. **饱和度基准感光度（Saturation-Based Speed, $S_{\text{sat}}$）**：由传感器刚好达到线性饱和裁剪时的曝光量 $H_{\text{sat}}$ 决定：
     $$S_{\text{sat}} = \frac{78}{H_{\text{sat}}}$$
     （常数 78 保证标称中灰以上留有约 $141\%$ 反射率即约 $+0.5\text{ EV}$ 以上经典高光余量，对比 SOS 约保留 $\log_2(78/10) \approx 2.96\text{ EV}$ 的中灰至饱和动态余量）。
  2. **标准输出灵敏度（Standard Output Sensitivity, SOS）**：指在标准设定下使输出 sRGB 8-bit 图像中心达到规定中灰码值（$118/255$，线性反射率约 $18\%$）所需的像面曝光量 $H_{\text{sos}}$：
     $$\text{SOS} = \frac{10}{H_{\text{sos}}}$$
  3. **推荐曝光指数（Recommended Exposure Index, REI）**：现代数码相机最常标注的指标——允许厂商结合自有色调映射曲线与降噪管线自行宣告“能输出良好画质的推荐曝光指数”，不必严格绑定噪声信噪比阈值（早期版本包含基于 $\text{SNR}=40$ 与 $\text{SNR}=10$ 的噪声基准 $S_{\text{noise}}$）。
- **彻底拆穿“大底 f/2.8 进光更亮”误区：画幅等效性（Equivalence）物理定律**
  - **误区**：很多人以为全画幅 $f/2.8$ 镜头打到传感器上的光“更亮”。
  - **真相 1（单位面积照度相同）**：根据光学辐射度学，像平面照度 $E$（$\text{lx}$ 或 $\text{W/m}^2$）仅取决于场景亮度 $L$、透光率 $\tau$ 与 **F 数 $N$**，**与传感器面积完全无关**：
    $$E_{\text{sensor}} = \frac{\pi \tau L}{4 N^2}$$
    因此全画幅 $f/2.8$ 与手机小底 $f/2.8$ 在相同快门下，**每平方微米接受到的光子数完全一致**，曝光参数（$N, t_{\text{exp}}, \text{ISO}$）完全一致！
  - **真相 2（总通光量与散粒噪声信噪比由传感器面积决定）**：整幅画面捕获的总光子数（总光通量 $\Phi_{\text{total}}$）等于照度乘以传感器有效面积 $A_{\text{sensor}}$：
    $$\Phi_{\text{total}} = E_{\text{sensor}} \cdot A_{\text{sensor}} \propto \frac{A_{\text{sensor}}}{N^2} \propto D_{\text{EP}}^2 \cdot \Omega_{\text{FOV}}$$
    设裁剪系数（Crop Factor）为 $C = d_{\text{FF}} / d_{\text{crop}}$（如 M4/3 的 $C = 2.0$，面积为全画幅的 $1/4$）。要获得**完全相同的视角、完全相同的景深、完全相同的整幅图像总光子数（因而同等量子效率下具有相同的散粒噪声信噪比）**，必须满足**等效变换**：
    $$f_{\text{eq}} = C \cdot f, \qquad N_{\text{eq}} = C \cdot N, \qquad \text{ISO}_{\text{eq}} = C^2 \cdot \text{ISO} \quad (\text{保持 } t_{\text{exp}} \text{ 不变})$$
    > **例证**：M4/3（$C=2$）使用 $25\text{ mm}\; f/1.4,\; 1/250\text{ s},\; \text{ISO } 100$，其入射瞳直径 $D_{\text{EP}} = 25/1.4 = 17.86\text{ mm}$；全画幅（$C=1$）使用 $50\text{ mm}\; f/2.8,\; 1/250\text{ s},\; \text{ISO } 400$，其入射瞳直径同样为 $D_{\text{EP}} = 50/2.8 = 17.86\text{ mm}$！两者收集的**整幅画面总光子数严格相等**（M4/3 单位面积光子密度高 $4\times$，但面积小 $4\times$，相乘抵消）。大底真正的低照度优势在于：当小底已触及 $f/1.4$ 物理制造极限时，大底还能使用 $f/1.4$ 获得 4 倍总光子数；以及在基准 ISO 下更大的总满阱光子容量。

---

### 4.2 快门物理全光谱：从机械帘幕到全局快门

#### 4.2.1 机械纵走式双帘幕焦平面快门（Focal-Plane Shutter）与 EFCS 切散景
- **运动学模型**：由前帘（First Curtain）和后帘（Second Curtain）两套碳纤维/铝合金轻量化多叶片帘幕组成，在焦平面前方极近距离沿传感器短边高度 $H_s$（全画幅 $H_s = 24\text{ mm}$）高速纵向行进。
  - **典型帘幕行进时间（Curtain Transit Time）**：现代专业全画幅相机典型 $T_{\text{transit}} \approx \mathbf{2.5\text{–}4.0\text{ ms}}$（普通无反可达 $4.0\text{–}6.0\text{ ms}$），对应平均帘幕线速度 $v_c = H_s / T_{\text{transit}} \approx 6.0\text{–}9.6\text{ m/s}$。
  - **全开窗极限与闪光同步速度（X-Sync）**：只有当曝光时间 $t_{\text{exp}} \ge T_{\text{transit}} + \Delta t_{\text{flash}}$（包含闪光灯主脉冲持续时间 $\sim 0.5\text{–}1.0\text{ ms}$）时，才存在一个“前帘完全打开、后帘尚未启动”的全画幅全开时间窗口，此时瞬时闪光能均匀照亮整块传感器。因此典型全画幅 X-Sync 为 **$1/250\text{ s}$ ($4.0\text{ ms}$)**（高阶机型可达 $1/320\text{ s}\text{–}1/400\text{ s}$）。
  - **超 X-Sync 高速窄缝扫描（Slit Exposure）**：当 $t_{\text{exp}} < T_{\text{transit}}$（如 $1/4000\text{ s} = 0.25\text{ ms}$）时，前帘还未走完全程，后帘就已经启动紧追，两帘之间构成一条**恒定宽度 $w_{\text{slit}}$ 的狭缝**扫过传感器：
    $$w_{\text{slit}} = v_c \cdot t_{\text{exp}} = H_s \cdot \frac{t_{\text{exp}}}{T_{\text{transit}}}$$
    例如 $T_{\text{transit}} = 3.5\text{ ms}$、$t_{\text{exp}} = 1/4000\text{ s}$ 时，狭缝宽仅 **$1.714\text{ mm}$**（仅占 24 mm 画面高度的 $7.14\%$）！因此焦平面快门在高速下**本质上也存在轻微的机械卷帘畸变**（时长 $\sim 3.5\text{ ms}$）。
  - **闪光灯高速同步（HSS / FP Sync）**：在 $t_{\text{exp}} < T_{\text{transit}}$ 时若单次闪光，画面上只会出现一条亮带与大片黑影；HSS 模式让闪光灯 IGBT 在整个 $T_{\text{transit}}$ 期间以 **$20\text{–}50\text{ kHz}$ 高频连续脉动发光**，化身为一只极短暂的“连续光源”，随狭缝扫过全画幅（代价是有效闪光功率大幅折损）。
- **电子前帘快门（EFCS）切散景（Bokeh Clipping）的精确几何本质**：
  - **机械前帘的痛点**：物理前帘启动释放瞬间的机械冲击波会在 $1/60\text{ s}\text{–}1/250\text{ s}$ 引发机身微震（Shutter Shock / 快门机震）。EFCS 用传感器逐行电子复位替代物理前帘，仅保留物理后帘遮光结束曝光，从而彻底消除机震与时滞。
  - **为什么 EFCS 在高速快门（$>1/1000\text{ s}$）+ 大光圈（$f/1.2\text{–}f/2.0$）会切掉散景圆斑的一角？**
    - 物理几何错位：电子前帘精准发生在**硅片表面（$z = 0$）**，而机械后帘在传感器前方 **$z_{\text{shutter}} \approx 1.5\text{–}4.0\text{ mm}$** 处高速掠过（之间还隔着盖板玻璃与滤镜组）。
    - 大光圈镜头射向焦外弥散斑的是一个张角很大的**汇聚/发散光锥**（半锥角 $\tan\theta \approx \frac{1}{2N}$）。电子前帘在 $z=0$ 处水平“平切”打开曝光，而距芯片前方 $z_{\text{shutter}}$ 处的物理后帘提前斜切遮挡了光锥的一侧边沿！
    - 当狭缝宽度 $w_{\text{slit}}$ 缩小到与光锥在后帘平面处的投影直径 $D_{\text{cone}} = z_{\text{shutter}} / N$ 相当（即 $w_{\text{slit}} \lesssim z_{\text{shutter}} / N$）时，光斑一侧被不对称裁切呈“柠檬/半月形”，同时伴随画面上下曝光渐晕。例如 $z_{\text{shutter}} = 3\text{ mm}, N = 1.4 \implies D_{\text{cone}} \approx 2.14\text{ mm}$，此时 $1/4000\text{ s}$ 的 $1.71\text{ mm}$ 狭缝已小于光锥截面，切散景极为显著！

#### 4.2.2 镜间快门（Leaf Shutter）
- 位于镜头内部孔径光阑附近的多片金属/复合材料叶片，由中心向四周打开再闭合。
- **优势**：整块传感器同时受光，**原生支持全域超高速闪光同步**（如中画幅镜间快门镜头可达 $1/1600\text{ s}\text{–}1/4000\text{ s}$，轻松压暗烈日环境光）。
- **物理权衡（高速有效光圈缩小与效率衰减）**：叶片存在有限的开启时间 $t_1$ 与闭合时间 $t_3$（总机械切换约 $0.5\text{–}1.0\text{ ms}$），中间全开时间为 $t_2$。快门效率定义为等效通光面积与矩形理想通光面积之比：
  $$\eta_{\text{shutter}} = \frac{\int_0^{t_{\text{total}}} A(t)\,dt}{A_{\max} \cdot t_{\text{total}}}$$
  在极高快门速度（如 $1/2000\text{ s}$）且全开光圈下，叶片尚未完全退到最大孔径边缘就必须立即折返闭合，导致平均有效通光孔径小于标称光圈——不仅快门效率下降，**实拍景深也会略微变深，焦外散景收缩**。

#### 4.2.3 电子卷帘快门（Electronic Rolling Shutter）：果冻倾斜与频闪条纹精确公式
- **逐行复位-逐行读出时序**：无机械部件，电子复位指针以固定行周期 $T_{\text{row}}$ 从第 $0$ 行逐行清零像素，间隔精准的 $t_{\text{exp}}$ 后，读出指针以相同的 $T_{\text{row}}$ 逐行采样并送入列级 ADC 量化。整幅画面的总读出扫描时间 $T_{\text{read}} = N_{\text{rows}} \cdot T_{\text{row}}$。
- **真实器件 14-bit 全画幅读出时间量级**（Jim Kasson / Horshack 实测基准）：
  - **传统非堆栈 BSI 全画幅**：$T_{\text{read}} \approx \mathbf{15\text{–}99\text{ ms}}$（如 Sony A7 IV 14-bit 约 $67\text{ ms}$ / $1/15\text{ s}$，A7R V 61MP 约 $99\text{ ms}$；高速读出非堆栈传感器如 A7S III / Z6 III 部分堆栈可压至 $8\text{–}15\text{ ms}$）；
  - **堆栈式全画幅（Stacked CMOS）**：$T_{\text{read}} \approx \mathbf{3.5\text{–}8.0\text{ ms}}$（如 Nikon Z9 约 **$3.7\text{ ms}$**，Sony A1 约 **$3.7\text{–}3.9\text{ ms}$**，已逼近甚至超越机械快门帘幕速度！）。
- **果冻效应（Rolling Shutter Skew）倾斜角精确推导**：
  设一根真实垂直的杆子（沿 $y$ 轴）在像平面上以水平速度 $v_{\text{img}}$（单位 $\text{mm/s}$）匀速平移，传感器有效高度为 $H_s$，行扫描方向沿 $y$ 轴自上而下耗时 $T_{\text{read}}$。则底端相对顶端晚曝光 $T_{\text{read}}$，产生的水平错位量为 $\Delta x_{\text{skew}} = v_{\text{img}} \cdot T_{\text{read}}$，竖直线在成片中的倾斜角 $\phi$ 为：
  $$\tan\phi = \frac{\Delta x_{\text{skew}}}{H_s} = \frac{v_{\text{img}} \cdot T_{\text{read}}}{H_s} \implies \phi = \arctan\!\left(\frac{v_{\text{img}} \cdot T_{\text{read}}}{H_s}\right)$$
  （对于高速旋转的螺旋桨，圆周运动叠加线性行扫描将把直桨叶扭曲为香蕉弧线甚至在图像空间中“断裂悬浮”）。
- **LED / 工频交流电频闪横条（Flicker Banding）精确周期公式**：
  工频交流市电频率 $f_{\text{ac}}$（中国/欧洲 $50\text{ Hz}$，北美/东日本 $60\text{ Hz}$）经整流驱动荧光灯或无恒流滤波 LED 时，光强在每个交流周期脉动两次，基频为：
  $$f_{\text{flicker}} = 2 f_{\text{ac}} \quad (100\text{ Hz} \text{ 或 } 120\text{ Hz}), \qquad T_{\text{flicker}} = \frac{1}{2 f_{\text{ac}}} \quad (10\text{ ms} \text{ 或 } 8.333\text{ ms})$$
  当电子快门曝光时间 $t_{\text{exp}}$ 不是 $T_{\text{flicker}}$ 的整数倍时，不同行积分到的光强相位不同，整幅画面沿垂直方向出现的明暗条纹周期数 $N_{\text{bands}}$ 与条纹空间间距 $\Lambda_y$ 为：
  $$N_{\text{bands}} = T_{\text{read}} \cdot f_{\text{flicker}} = 2 f_{\text{ac}} \cdot T_{\text{read}}, \qquad \Lambda_y = \frac{H_s}{N_{\text{bands}}} = \frac{H_s}{2 f_{\text{ac}} \cdot T_{\text{read}}}$$
  - **物理推论**：当 $T_{\text{read}} = 67\text{ ms}$（非堆栈）在 $50\text{ Hz}$ 市电下拍摄高速快门（如 $1/1000\text{ s}$），画面上将横贯 **$6.70$ 道刺眼的黑条**；而当 $t_{\text{exp}} = k \cdot T_{\text{flicker}}$（如 $1/100\text{ s}$ 或 $1/50\text{ s}$）时，任意起始相位积分满整周期后光强积分恒定，条纹**数学上精确归零**（此即防闪烁快门同步原理；对高频 PWM 调光 LED 屏，需相机支持可变高频快门微调至 $1/f_{\text{PWM}}$ 整数倍）。

#### 4.2.4 电子全局快门（Global Shutter CMOS）
- **像素内模拟存储节点机制（如 Sony A9 III 架构）**：
  - 传统 4T 卷帘像素只有一个光电二极管（PD），积分结束前必须排队等待逐行读出，无法同时锁存。
  - 全局快门像素在每个光电二极管旁增设一个**全遮光模拟存储节点（In-Pixel Light-Shielded Storage Node / Memory Node，常采用电荷域存储或电压域采样电容 + 堆栈式 Cu-Cu 键合下方逻辑电路）**。
  - 曝光时，全阵列数千万像素的全局复位同时撤销、同时开始积分；曝光结束瞬间，**所有像素的全局传输门同步导通**，将全部光生电荷在微秒级时间内同时锁存入各自的遮光存储节点，随后再从容逐行读出量化。
- **工程权衡（Trade-offs）**：
  - **绝对优势**：果冻畸变 $= 0$、闪光同步速度直达快门极限（如 Sony A9 III 实现 **$1/80{,}000\text{ s}$ 全域闪光同步**，彻底废除 HSS）、彻底消除电子卷帘多行相位差导致的局部频闪条纹。
  - **物理代价**：
    1. **满阱容量（FWC）与基准 ISO**：遮光存储节点及附加晶体管占据了有限的像元面积，压缩了光电二极管的满阱电子容积，导致典型全画幅全局快门相机（如 Sony A9 III）原生基准感光度被迫抬升至 **ISO 250**（相较非全局快门 24MP 传感器基准 ISO 100 损失约 $1\text{–}1.5\text{ stops}$ 满阱动态范围）；
    2. **寄生光敏度（PLS, Parasitic Light Sensitivity）与存储节点暗电流**：在等待逐行读出期间，若有极强高光绕射漏入遮光存储节点，或存储节点自身产生热暗电流，将引入额外噪声底与拖影，因此需极精密的金属光屏蔽与深沟槽隔离工艺。

---

### 4.3 第四章 Golden Test Cases（Codex 数值内核单测基准）

```yaml
# Suite Ch4: Exposure, ISO Standards, Shutter Kinematics & Banding
- id: CH4_SUNNY16_AND_ISO2720
  inputs: { N: 16.0, t_exp_s: 0.008, S_iso: 100.0, K_meter: 12.5 } # t=1/125 s
  expected:
    EV_100: 14.9658          # log2(256 / 0.008)
    luminance_cd_m2: 4000.0  # 2^EV * K / S
    graycard_18_vs_12p5_EV: 0.5261
    K14_vs_K12p5_EV: 0.1635
    tol_rel: 1e-4

- id: CH4_ISO12232_HEADROOM
  inputs: { S_sat: 100.0, SOS: 100.0 }
  expected:
    H_sat_lux_s: 0.780       # 78 / S_sat
    H_sos_lux_s: 0.100       # 10 / SOS
    highlight_headroom_EV: 2.9635  # log2(78 / 10)
    tol_rel: 1e-4

- id: CH4_FOCAL_PLANE_SLIT
  inputs: { H_s_mm: 24.0, T_transit_ms: 3.5, t_exp_ms: 0.25 } # 1/4000 s
  expected:
    curtain_v_m_s: 6.8571
    slit_width_mm: 1.7143
    slit_fraction: 0.07143
    tol_rel: 1e-4

- id: CH4_ROLLING_SHUTTER_SKEW_AND_BANDING
  inputs:
    H_s_mm: 24.0
    v_img_mm_s: 120.0
    f_ac_Hz: 50.0            # flicker = 100 Hz
    T_read_nonstacked_s: 0.067
    T_read_stacked_s: 0.0037
  expected:
    skew_nonstacked_mm: 8.040
    angle_nonstacked_deg: 18.521
    bands_nonstacked_100Hz: 6.70
    skew_stacked_mm: 0.444
    angle_stacked_deg: 1.060
    bands_stacked_100Hz: 0.37
    tol_rel: 1e-3
```

---

## 第五章：CMOS 图像传感器物理与 EMVA 1288 完整噪声模型

### 5.1 像素微观光学堆栈（自上而下纵剖面）

光子离开镜头最后一片镜片后，需穿越厚度仅数微米至数毫米的精密光学/半导体多层堆栈，才能抵达硅光电二极管：

1. **防尘玻璃与红外截止滤镜（IR-Cut Filter）**：
   - 硅的间接带隙 $E_g \approx 1.12\text{ eV}$（$300\text{ K}$），对应本征光电吸收截止波长 $\lambda_c = \frac{hc}{E_g} \approx \mathbf{1107\text{ nm}}$。这意味着硅对 $700\text{–}1100\text{ nm}$ 的近红外光（NIR）仍有显著响应，而人眼视锥细胞在 $>700\text{ nm}$ 几乎完全失明。若无 IR-Cut 滤镜（通常由蓝色磷酸盐吸收玻璃与多层介质反射膜复合构成，在 $\sim 650\text{–}700\text{ nm}$ 陡降截止），红/绿/蓝滤光片在近红外波段都会变透明，导致全画面严重偏紫红且对比度塌陷。
2. **双折射石英光学低通滤镜（OLPF / Anti-Aliasing Filter）**：
   - 离散像素阵列的空间采样率决定了奈奎斯特频率 $f_{\text{Nyq}} = \frac{1}{2p}$（$p$ 为像素间距）。高于 $f_{\text{Nyq}}$ 的高频周期纹理（如西装条纹、建筑百叶窗）会被折叠混叠为刺眼的伪色**摩尔纹（Moiré）**。
   - 传统 OLPF 由两片正交切割的双折射水晶/铌酸锂板（中间夹 $1/4$ 波片消除偏振相关性）构成：第一片将入射光沿水平方向分裂为寻常光（o-ray）与非常光（e-ray），第二片再沿垂直方向各分一次，最终将单点光斑分裂为间距 $\approx 1\text{ px}$ 的**四点菱形阵列**，其光学传递函数呈 $\cos(\pi f_x \Delta) \cos(\pi f_y \Delta)$ 形式，在奈奎斯特频率附近制造精准陷波零点以抑制混叠（现代超高像素无反如 45–61 MP 镜头衍射本身已起低通作用，常取消 OLPF 以换取极限锐度）。
3. **片上微透镜阵列（On-Chip Microlens Array）与边缘 CRA 偏移补偿**：
   - 聚合物折射微透镜将整个像元面积上的入射光重新会聚到面积更小的光电二极管有效区，大幅提升有效填充因子（Effective Fill Factor）。
   - **主光线角（Chief Ray Angle, CRA）与微透镜内移物理**：像平面中心（$h=0$）主光线垂直入射（$\text{CRA}=0^\circ$）；越靠近画幅四角（像高 $h$ 增大），来自出射瞳（距像面 $d_{\text{XP}}$）的主光线入射角越大：
     $$\tan\!\big(\text{CRA}(h)\big) = \frac{h}{d_{\text{XP}}}$$
     光线进入折射率为 $n_{\text{eff}}$（典型聚合物/氧化硅层 $n_{\text{eff}} \approx 1.46\text{–}1.55$）的光学堆栈后按斯涅尔定律折射为 $\theta_{\text{in}} = \arcsin\!\big(\sin(\text{CRA})/n_{\text{eff}}\big)$。若微透镜仍正对光电二极管正上方，斜射聚焦光斑就会偏移落到隔壁像素（导致边缘暗角与严重**光学串扰 Color Crosstalk**）。因此晶圆光刻时必须将边缘微透镜**向像场中心内移**偏移量 $\Delta x(h)$：
     $$\Delta x_{\text{exact}}(h) = H_{\text{phys}} \cdot \tan\!\left(\arcsin\!\left(\frac{\sin(\text{CRA}(h))}{n_{\text{eff}}}\right)\right) \;\approx\; \frac{H_{\text{phys}}}{n_{\text{eff}}} \cdot \tan\!\big(\text{CRA}(h)\big)$$
     > **量级实证**：全画幅四角 $h = 21.63\text{ mm}$、短法兰无反镜头 $d_{\text{XP}} = 45\text{ mm}$（$\text{CRA} = 25.68^\circ$）、堆栈高度 $H_{\text{phys}} = 2.0\ \mu\text{m}$、$n_{\text{eff}} = 1.5$ 时，微透镜必须向中心内移 **$\Delta x_{\text{exact}} = 603.4\text{ nm}$**（近轴近似 $641.0\text{ nm}$）！
4. **彩色滤光片阵列（Color Filter Array, CFA）**：
   - **Bayer RGGB**（Bryce E. Bayer, US Patent 3,971,065, 1976）：$2\times 2$ 周期（50% G、25% R、25% B），匹配人眼明视觉亮度主要由中波绿光主导的生理特性，实现最高亮度空间采样率。
   - **Quad-Bayer / Tetracell**：同色滤光片扩为 $2\times 2$ 簇（每 $4\times 4$ 单元含 4R/8G/4B）。暗光下硬件 4 合 1 合并成大像素提升信噪比；强光下利用同色相邻像素分时双曝光实现单帧硬件 HDR，或经 Remosaic 输出高像素。
   - **Fujifilm X-Trans（$6\times 6$ 准非周期阵列）**：打破 Bayer 规则行/列周期，降低彩色摩尔纹出现概率（允许取消 OLPF），代价是去马赛克（Demosaicing）计算更复杂，特定算法易出现树叶“水彩涂抹感”。
5. **像素架构演进与深沟槽隔离（FSI $\to$ BSI $\to$ Stacked + DTI）**：
   - **FSI（前照式，Front-Side Illuminated）**：金属布线层（Metal Interconnects）压在硅光电二极管上方，光线必须穿过狭窄的金属“隧道”，斜入射时大量光子被金属线反射挡住，开口率与低照度量子效率受限。
   - **BSI（背照式，Back-Side Illuminated）**：将硅晶圆翻转并精密减薄至数微米（$\sim 3\text{–}5\ \mu\text{m}$），金属布线层移到光电二极管**背面**，光子穿过微透镜与 CFA 后**无任何金属遮挡直接注入硅体**，峰值量子效率跃升至 $65\%\text{–}85\%$（裸硅单色传感器可达 $>90\%$），且大幅降低大角度 CRA 敏感度。
   - **Stacked（堆栈式，如 Sony Exmor RS / Cu-Cu 混合键合）**：采用晶圆级 **$\text{Cu-Cu}$ 直接混合键合（Hybrid Bonding）**（Kagawa et al., IEEE IEDM 2016）将顶层专注光敏的像素晶圆与底层先进制程逻辑/列级 ADC/高速 DRAM 晶圆直接三维互连。释放像素层面积并实现海量并行通道读出（将全幅读出时间从 $\sim 67\text{ ms}$ 压至 $\sim 3.7\text{ ms}$）。更前沿的**双层晶体管像素（2-Layer Transistor Pixel）**进一步把光电二极管与像素晶体管垂直分层，使光电二极管容量近乎翻倍。
   - **DTI（深沟槽隔离，Deep Trench Isolation）与防溢出（Anti-Blooming）**：在相邻像素硅壁间刻蚀微米级深沟槽并填充低折射率绝缘介质/反射层（如 $\text{SiO}_2$/高-$k$ 材料），形成全内反射光波导与电势垒，同时抑制**光学串扰**（红光斜射穿入邻像素）与**电学串扰**（深层光生电子横向扩散）。配合溢流漏极（Lateral Overflow Drain / TG 势垒微调），使过曝像素多余电子安全泄放到电源 $V_{DD}$，防止高光向四周溢出拖尾（Anti-Blooming）。

---

### 5.2 半导体光电效应、满阱容量与 4T-APS + CDS 读出物理

#### 5.2.1 硅的波长相关吸收深度与量子效率（Green, 2008）
单色光在晶体硅中沿深度 $z$ 的强度遵循比尔-朗伯定律 $I(z) = I_0 e^{-\alpha(\lambda) z}$，吸收深度 $L_\alpha(\lambda) = 1 / \alpha(\lambda)$ 定义为光强衰减至 $1/e$（吸收 $63.2\%$ 光子）的硅深度。根据 Martin A. Green（2008, $300\text{ K}$ 本征硅自洽光学常数表）：

| 波段 / 典型波长 $\lambda$ | 硅吸收系数 $\alpha(\lambda)$ ($\text{cm}^{-1}$) | 吸收深度 $L_\alpha = 1/\alpha$ ($\mu\text{m}$) | $3.0\ \mu\text{m}$ 厚 BSI 硅层吸收比例 $1 - e^{-\alpha d}$ | 物理意义 |
| :--- | :--- | :--- | :--- | :--- |
| **蓝光 450 nm** | $2.55 \times 10^4$ | **$0.392\ \mu\text{m}$** | **$99.95\%$** | 几乎全部在距硅表层 $<0.5\ \mu\text{m}$ 处吸收，对表面钝化质量极敏感 |
| **绿光 550 nm** | $6.39 \times 10^3$ | **$1.565\ \mu\text{m}$** | **$85.30\%$** | 在光电二极管核心耗尽区内高效吸收 |
| **红光 650 nm** | $2.79 \times 10^3$ | **$3.584\ \mu\text{m}$** | **$56.70\%$** | 穿透最深，需足够硅外延层厚度与深沟槽隔离（DTI）防串扰 |

- **有效量子效率 $\eta(\lambda)$** 与光生电子数：
  $$\mu_e = \eta(\lambda) \cdot \mu_p$$
  其中 $\eta(\lambda)$ 综合了微透镜透射率、CFA 滤光片透射率、抗反射镀膜反射损耗、硅层吸收比例与载流子收集效率。彩色传感器在拜耳滤光片之后单通道有效峰值 QE 典型为 **$50\%\text{–}70\%$**（无 CFA 单色传感器可达 $80\%\text{–}92\%$）。

#### 5.2.2 主流画幅像素尺寸与满阱容量（FWC）真实量级对照表

> 数据核验来源：Sony Exmor 公开规格、Teledyne FLIR EMVA 1288 报告、Photons to Photos 实测（Bill Claff）及旗舰器件公开参数。

| 传感器画幅与代表型号 | 有效尺寸 ($\text{mm}$) | 分辨率 | 像素间距 $p$ ($\mu\text{m}$) | 像元面积 ($\mu\text{m}^2$) | 典型满阱容量 FWC ($e^-$) | 典型最低读噪 $\sigma_d$ ($e^-$) | 电荷面密度 ($e^-/\mu\text{m}^2$) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **全画幅 24 MP**（Sony IMX410 / A7 III 级） | $35.9 \times 24.0$ | 24 MP | **$5.94\ \mu\text{m}$** | $35.28$ | **$95{,}000\text{–}120{,}000\ e^-$** | $1.2\text{–}2.5\ e^-$ | $\sim 2{,}700\text{–}3{,}400$ |
| **全画幅 61 MP**（Sony A7R V 级） | $35.7 \times 23.8$ | 61 MP | **$3.76\ \mu\text{m}$** | $14.14$ | **$35{,}000\text{–}51{,}000\ e^-$** | $1.1\text{–}3.8\ e^-$ | $\sim 2{,}500\text{–}3{,}600$ |
| **APS-C 26 MP**（Sony IMX571 / X-T4 级） | $23.5 \times 15.7$ | 26 MP | **$3.76\ \mu\text{m}$** | $14.14$ | **$\sim 50{,}000\text{–}51{,}000\ e^-$** | $1.1\text{–}3.5\ e^-$ | $\sim 3{,}550$ |
| **1 英寸 20 MP**（Sony IMX183 级） | $13.2 \times 8.8$ | 20 MP | **$2.40\ \mu\text{m}$** | $5.76$ | **$\sim 15{,}000\ e^-$** | $1.5\text{–}3.0\ e^-$ | $\sim 2{,}600$ |
| **手机 1/1.3" 50 MP**（$1.2\ \mu\text{m}$ 级如 IMX803 / GN1 单子像素） | $9.8 \times 7.3$ | 48–50 MP | **$1.20\text{–}1.22\ \mu\text{m}$**（四合一 $2.4\ \mu\text{m}$） | $1.44$（合并 $5.76$） | **$3{,}500\text{–}5{,}000\ e^-$**（四合一 $\sim 16\text{–}20\text{ ke}^-$） | $1.0\text{–}2.0\ e^-$ | $\sim 2{,}400\text{–}3{,}500$ |

> **关键物理洞察**：跨越从手机到全画幅的几乎所有常规单层 BSI 像素，受硅半导体电势深度与击穿场强物理约束，其满阱面密度惊人地集中在 **$2{,}500\text{–}4{,}000\ e^-/\mu\text{m}^2$**（最新双层晶体管像素或 LOFIC 架构可突破至 $>8{,}000\text{–}10{,}000\ e^-/\mu\text{m}^2$）。因此单像素 FWC 近似与像素面积 $p^2$ 成正比，而整幅传感器的总光子容量与**画幅总面积**成正比！

#### 5.2.3 4T-APS 钳位光电二极管结构与四步读出 + 相关双采样（CDS）
现代低噪声 CMOS 传感器的基石是 **4T-APS（4-Transistor Active Pixel Sensor）+ 钳位光电二极管（Pinned Photodiode, PPD）**（Fossum, 1997; Fossum & Hondongwa, 2014）：
- **器件组成**：
  - **PPD（$\text{p}^+\text{-n-p}$ 钳位光电二极管）**：表层重掺杂 $\text{p}^+$ 层将硅表面电势“钳位”在地电位并充满空穴，彻底钝化硅/氧化硅界面陷阱态，将表面暗电流压低 2–3 个数量级，并实现**无滞留完全电荷转移（Complete Charge Transfer）**；
  - **TG（Transfer Gate，传输管）**：控制 PPD 与 FD 之间的势垒开关；
  - **FD（Floating Diffusion，浮动扩散节点）**：微小的电容检测节点（寄生电容 $C_{FD} \sim 1\text{–}10\text{ fF}$），将电荷包 $Q = N_e q$ 转化为电压变化 $\Delta V = Q / C_{FD}$；
  - **RST（Reset Transistor，复位管）**：将 FD 充电复位至参考高电位 $V_{DD}$；
  - **SF（Source Follower，源极跟随器）**：高输入阻抗缓冲放大器，读取 FD 电压而不消耗电荷；
  - **SEL（Row Select，行选通管）**：将该像素接入垂直列总线（Column Bus）。
- **精确四步读出与相关双采样（CDS, Correlated Double Sampling）时序**：
  1. **Step 1 — 曝光积分（Integration）**：TG 与 RST 关断。入射光子在 PPD 耗尽区内产生电子-空穴对，光生电子被收集储存在 PPD 势阱中。
  2. **Step 2 — FD 复位与基准采样（Reset & Sample $V_{\text{rst}}$）**：SEL 导通；RST 短暂导通将 FD 复位到 $V_{DD}$ 后关断。由于热力学涨落，RST 关断瞬间会在 $C_{FD}$ 上冻结一个随机的 **$kTC$ 复位噪声电压**（均方根 $\sigma_{V,kTC} = \sqrt{k_B T / C_{FD}}$，若 $C_{FD} = 2\text{ fF}, T = 300\text{ K}$，则高达 $\approx 1.44\text{ mV}$，折合 $\approx 18\ e^-$ 巨大噪声！）。此时列电路先采样并保持该基准电压：
     $$V_{\text{rst}} = V_{\text{ref}} + v_{\text{offset}} + v_{kTC}$$
  3. **Step 3 — 完全电荷转移与信号采样（Transfer & Sample $V_{\text{sig}}$）**：脉冲开启 TG，PPD 内全部光生电子 $N_e$ 倾泻至 FD 节点（由于 FD 电容未被重新复位，刚才冻结的那个**一模一样的 $v_{kTC}$ 噪声依然完整留在 FD 上**！），使 FD 电压精确下降 $\Delta V_{\text{sig}} = \frac{N_e q}{C_{FD}}$。随后关闭 TG，列电路采样信号电压：
     $$V_{\text{sig}} = V_{\text{ref}} + v_{\text{offset}} + v_{kTC} - \frac{N_e q}{C_{FD}}$$
  4. **Step 4 — 相关双采样差分（CDS Subtraction）**：列级模拟/数字差分电路立即相减：
     $$V_{\text{CDS}} = V_{\text{rst}} - V_{\text{sig}} = \frac{N_e q}{C_{FD}} + v_{\text{read,residual}}$$
     **奇迹发生**：像素级的阈值直流偏置 $v_{\text{offset}}$（抑制 FPN）以及同一帧内完全相关的 $v_{kTC}$ 复位噪声被**精确抵消归零**！残余读出噪声仅剩源极跟随器 $1/f$ 闪烁噪声、热白噪声及后级电路噪声（现代传感器可压低至 **$< 1.0\text{–}1.5\ e^-$**）。

---

### 5.3 转换增益、双原生 ISO（DCG）与列级 ADC 量化

#### 5.3.1 转换增益与双原生 ISO（Dual Conversion Gain, DCG）物理本质
- **电荷-电压转换增益（Conversion Gain, CG）**：
  $$CG = \frac{q}{C_{FD}} \quad [\mu\text{V}/e^-]$$
  若后端模拟链路（源极跟随器 + 列级 PGA + 列级 ADC）的总输入等效电压噪声为 $\sigma_{V,\text{chain}}$（单位 $\mu\text{V}_{\text{rms}}$），则折算回光电二极管输入的**等效输入读出噪声（Input-Referred Read Noise）**（单位 $e^-$）为：
  $$\sigma_{d,\text{in}} = \frac{\sigma_{V,\text{chain}}}{CG} = \frac{\sigma_{V,\text{chain}} \cdot C_{FD}}{q}$$
- **核心矛盾**：若 $C_{FD}$ 做大，高光满阱大（不溢出）、动态范围宽，但 $CG$ 低导致读出噪声（$e^-$）偏高；若 $C_{FD}$ 做小，$CG$ 高使读出噪声骤降，但高光极易在 FD 节点饱和削顶。
- **双原生 ISO（DCG / Dual Gain Architecture）的电路破局**（Aptina DR-Pix / Solhusvik / Sony 广泛商用）：
  在 FD 节点旁串联一颗 **DCG 开关管** 和一只**附加存储电容 $C_{\text{ext}}$**，形成两档物理原生状态：
  - **低 ISO 模式（LCG, Low Conversion Gain）**：DCG 开关**闭合**，总电容 $C_{FD,\text{LCG}} = C_{FD,0} + C_{\text{ext}}$（例：$8.0\text{ fF} \implies CG \approx 20.0\ \mu\text{V}/e^-$）。电压摆幅能容纳海量电子 $\to$ **超高满阱容量与极限动态范围**。
  - **高 ISO 模式（HCG, High Conversion Gain）**：当用户拨盘超过硬件切换阈值 ISO（**第二原生 ISO**）时，DCG 开关**断开**，总电容骤降至仅剩寄生电容 $C_{FD,\text{HCG}} = C_{FD,0}$（例：$2.0\text{ fF} \implies CG \approx 80.1\ \mu\text{V}/e^-$，$4\times$ 提升）。微弱光电子在进入噪声较大的列级 PGA 和 ADC **之前**就在像素源头被“无噪放大”了 4 倍，导致折算到输入端的读出噪声**瞬间断崖式暴跌**！
- **真实商业相机 DCG 跳变实测证据**（Bill Claff, *Photons to Photos*）：
  - **Sony A7 III（24 MP）**：在 **ISO 640** 触发 DCG 切换，输入等效读出噪声从 ISO 100–500 的约 **$2.2\text{–}2.5\ e^-$** 瞬间跌落至 ISO 640+ 的 **$1.2\text{–}1.4\ e^-$**；
  - **Sony A7R V（61 MP）**：在 **ISO 320** 触发 DCG 切换，读出噪声从 ISO 100–250 的约 **$3.5\text{–}3.8\ e^-$** 断崖式跌落至 ISO 320+ 的 **$1.1\text{–}1.2\ e^-$**。
  > **拍摄实战启示**：在 Sony A7R V 上，用 ISO 320 拍摄的暗部纯净度与动态范围，反而**明显优于**用 ISO 250 拍摄再后期提亮 $1/3$ 档！

#### 5.3.2 列级 PGA 模拟增益、ISO 不变性（ISO Invariance）与 ADC 量化
- **列级 PGA vs 数字增益与 ISO 不变性**：
  - 模拟电压离开像素列总线后，经**列级可编程增益放大器（Column PGA）**按 ISO 倍率进行模拟放大，再送入 ADC。
  - 设信号链中存在 PGA 前噪声 $\sigma_{\text{pre}}$（如像素 SF 噪声）与 PGA 后噪声 $\sigma_{\text{post}}$（如 ADC 噪声与量化噪声），放大倍数为 $G_{\text{PGA}}$，则输入等效总读噪为：
    $$\sigma_{d,\text{total}}(G_{\text{PGA}}) = \sqrt{\sigma_{\text{pre}}^2 + \left(\frac{\sigma_{\text{post}}}{G_{\text{PGA}}}\right)^2}$$
  - **ISO 不变性（ISO Invariance）本质**：如果传感器后级 ADC 噪声极低（$\sigma_{\text{post}} \ll \sigma_{\text{pre}}$，特别是现代列并行 ADC 与开启 HCG 之后），提高机内模拟增益 $G_{\text{PGA}}$ 几乎不再降低输入等效读噪——此时机内调高 ISO（如从 ISO 640 调到 ISO 6400）与保持 ISO 640 欠曝拍摄再在 RAW 后期拉亮 $+3.3\text{ EV}$，暗部信噪比几乎完全一致，且欠曝拍摄还能额外保住 $3.3\text{ EV}$ 高光不裁剪！
- **列级 ADC 架构与量化噪声**：
  - **列并行单斜坡 ADC（Column-Parallel Single-Slope / Ramp ADC）**：主流 CMOS（含 Sony Exmor）霸主。每列配备一个微型比较器与数字计数器；全局斜坡发生器输出线性递增斜坡电压，当斜坡电压越过像素信号电压时比较器翻转锁存计数值。优点：结构极窄可塞进微米级像素列宽、极低功耗、天然高度单调线性、且支持多次斜坡采样数字 CDS；缺点：转换时钟周期随比特数呈 $2^B$ 增长（14-bit 比 12-bit 慢 $4\times$，故许多相机高速连拍或电子快门下会降回 12-bit 以提速）。
  - **SAR ADC（逐次逼近型 ADC）**：每次转换仅需 $B$ 个时钟周期（二分查找），速度极快，常见于高端高速工业/电影传感器或分块阵列，但单列版图面积与电容失配挑战高于单斜坡。
  - **均匀量化噪声方差**：理想 $B$-bit ADC 将连续模拟值四舍五入到最近整数数字码值（Digital Number, $\text{DN} \in [0, 2^B - 1]$，12-bit 为 $0\text{–}4095$，14-bit 为 $0\text{–}16383$），截断误差均匀分布在 $[-0.5, +0.5]\text{ DN}$，其方差为精确常数：
    $$\sigma_q^2 = \int_{-0.5}^{0.5} u^2\,du = \mathbf{\frac{1}{12}\text{ DN}^2} \approx 0.08333\text{ DN}^2 \quad (\sigma_q \approx 0.2887\text{ DN})$$

---

### 5.4 完整 EMVA 1288 线性相机噪声模型与光子转移曲线（PTC）

遵循 **EMVA Standard 1288 Release 3.1 (2016) & Release 4.0 Linear (2021)**，一个线性数字成像通道从入射光子到最终 RAW 数字码值的全链路严格由以下解析模型描述：

#### 5.4.1 信号链与总噪声方差方程
1. **均值响应（线性灵敏度模型）**：
   $$\mu_e = \eta \cdot \mu_p, \qquad \mu_y = \mu_{y,\text{dark}} + K \cdot \mu_e = \mu_{y,\text{dark}} + K \eta \mu_p$$
   其中 $K$ 为系统总增益（$\text{DN}/e^-$），$\mu_{y,\text{dark}} = \mu_{y,0} + K \mu_I(T) t_{\text{exp}}$ 包含人为设定的黑电平偏置（Black Level Offset，如 14-bit 典型 $512\text{ DN}$ 防止暗噪负值截断）与暗电流均值。
2. **各项物理噪声源展开**：
   - **光子散粒噪声（Photon Shot Noise）**：光子到达服从泊松分布，电子数方差严格等于均值：
     $$\sigma_{\text{shot}}^2 = \mu_e = \eta \mu_p \implies \sigma_{\text{shot}} = \sqrt{\mu_e}$$
   - **暗电流与温度倍增规律（Dark Current & Thermal Noise）**（Janesick, 2007）：硅中热激发电子-空穴对以平均速率 $\mu_I(T)$（单位 $e^-/\text{s}$）累积，其自身也服从泊松散粒噪声 $\sigma_{I}^2 = \mu_I(T) t_{\text{exp}}$。暗电流随绝对温度 $T$ 呈阿伦尼乌斯指数增长，工程上精确遵循**温度倍增律**：
     $$\mu_I(T) = \mu_I(T_0) \cdot 2^{\frac{T - T_0}{\Delta T_{\text{double}}}}, \qquad \Delta T_{\text{double}} \approx \mathbf{5.5\text{–}8.0\,^\circ\text{C}} \quad (\text{耗尽区产生主导典型 } \approx 7\,^\circ\text{C})$$
     （这就是为何深空天文相机必须采用半导体制冷片 TEC 将 CMOS 降温至 $-10\,^\circ\text{C}$ 甚至 $-20\,^\circ\text{C}$——每降温 $28\,^\circ\text{C}$，暗电流暴跌 $16\times$！）。
   - **时间暗噪声（Temporal Dark Noise / Read Noise）**：
     $$\sigma_d^2 = \sigma_{\text{read}}^2 + \mu_I(T) t_{\text{exp}}$$
     （短曝光下 $\mu_I t_{\text{exp}} \ll \sigma_{\text{read}}^2$，$\sigma_d \approx \sigma_{\text{read}}$）。
   - **总时间方差方程（EMVA 1288 核心定理）**：
     $$\sigma_y^2 = K^2 (\sigma_d^2 + \mu_e) + \sigma_q^2 = \underbrace{K^2 \sigma_d^2 + \sigma_q^2}_{\sigma_{y,\text{dark}}^2} + K \cdot (\mu_y - \mu_{y,\text{dark}})$$
     **光子转移曲线（PTC, Photon Transfer Curve）测定法**：改变均匀光照强度，以净信号均值 $(\mu_y - \mu_{y,\text{dark}})$ 为横轴、时间方差 $\sigma_y^2$ 为纵轴作图——在线性区内呈现一条严格直线：**斜率即为系统增益 $K$（$\text{DN}/e^-$），纵轴截距即为总暗方差 $\sigma_{y,\text{dark}}^2$！**
3. **空间非均匀性（固定模式噪声，FPN）**：
   - **DSNU（暗信号非均匀性，Dark Signal Non-Uniformity）**：无光下不同像素暗电平/热像素（Hot Pixels）的空间标准差 $s_{y,\text{dark}}$（可折算为电子 $s_{e,\text{dark}} = s_{y,\text{dark}} / K$），可通过拍暗场（Dark Frame Subtraction）标定扣除；
   - **PRNU（光响应非均匀性，Photo-Response Non-Uniformity）**：均匀光照下因像素微透镜、硅厚度、SF 增益微小制造公差导致的灵敏度空间相对标准差 $\text{PRNU}_{1288}$（典型现代 CMOS 为 **$0.3\%\text{–}1.5\%$**），可通过平场校准（Flat-Field Correction）扣除。
   - 计入空间噪声时的总像素方差为：
     $$\sigma_{y,\text{total}}^2 = \sigma_y^2 + s_{y,\text{dark}}^2 + \left[\text{PRNU}_{1288} \cdot (\mu_y - \mu_{y,\text{dark}})\right]^2$$

#### 5.4.2 信噪比（SNR）、绝对灵敏度阈值与动态范围（DR）
- **EMVA 1288 时间信噪比方程**：
  $$\text{SNR}(\mu_p) = \frac{\mu_y - \mu_{y,\text{dark}}}{\sigma_y} = \frac{\eta \mu_p}{\sqrt{\sigma_d^2 + \eta \mu_p + \dfrac{\sigma_q^2}{K^2}}}$$
  在双对数坐标（$\log \text{SNR}$ vs $\log \mu_p$）上清晰呈现 **三个物理主导区**：
  1. **读出噪声主导区**（极暗部，$\eta\mu_p \ll \sigma_d^2$）：分母近似恒定，$\text{SNR} \propto \mu_p$（对数斜率 **$+1$**）；
  2. **光子散粒噪声主导区**（中亮部，$\sigma_d^2 \ll \eta\mu_p < \mu_{e,\text{sat}}$）：光子量子随机性统治画质，$\text{SNR} \approx \sqrt{\eta \mu_p} = \sqrt{\mu_e}$（对数斜率 **$+1/2$**，即“曝光加倍，信噪比只涨 $\sqrt{2}$ 倍即 $+3\text{ dB}$”）；满阱处达到理论峰值：
     $$\text{SNR}_{\max} = \sqrt{\mu_{e,\text{sat}}} \qquad \left(\text{SNR}_{\max,\text{dB}} = 20\log_{10}\sqrt{\mu_{e,\text{sat}}} = 10\log_{10}\mu_{e,\text{sat}}\right)$$
  3. **PRNU 空间饱和区**（若未做平场校正且考虑空间总噪声）：当 $\text{PRNU}_{1288} \cdot \mu_e > \sqrt{\mu_e}$ 时，总 SNR 被硬性封顶在 $\text{SNR}_{\text{PRNU}} = 1 / \text{PRNU}_{1288}$（例如 $1\%$ PRNU 对应 $40\text{ dB}$ 上限）。
- **绝对灵敏度阈值（Absolute Sensitivity Threshold, $\mu_{p,\min}$）**：
  定义为令 $\text{SNR}(\mu_p) = 1$ 所需的最小入射光子数。解二次方程 $(\eta \mu_p)^2 = \sigma_d^2 + \eta\mu_p + \sigma_q^2/K^2$ 得 EMVA 1288 标准精确闭式解：
  $$\mu_{e,\min} = \sqrt{\sigma_d^2 + \frac{\sigma_q^2}{K^2} + \frac{1}{4}} + \frac{1}{2}, \qquad \mu_{p,\min} = \frac{\mu_{e,\min}}{\eta}$$
  （注：其中的 $\frac{1}{4}$ 与 $\frac{1}{2}$ 修正项源自极弱光下信号自身的泊松散粒噪声——即使存在理想零读噪传感器 $\sigma_d = 0, \sigma_q = 0$，要达到 $\text{SNR}=1$ 仍至少需要 $\mu_{e,\min} = 1\ e^-$！）。
- **动态范围（Dynamic Range, DR）及其单位换算**：
  $$\text{DR} = \frac{\mu_{p,\text{sat}}}{\mu_{p,\min}} = \frac{\mu_{e,\text{sat}}}{\mu_{e,\min}}$$
  $$\text{DR}_{\text{dB}} = 20 \log_{10}(\text{DR}), \qquad \text{DR}_{\text{stops (EV / bits)}} = \log_2(\text{DR}) = \frac{\text{DR}_{\text{dB}}}{20 \log_{10} 2} \approx \frac{\text{DR}_{\text{dB}}}{6.0206}$$

---

### 5.5 第五章 Golden Test Cases（Codex 数值内核单测基准）

```yaml
# Suite Ch5: CRA Shift, Silicon Absorption, DCG Circuit & EMVA 1288 Full Model
- id: CH5_CRA_MICROLENS_SHIFT
  inputs: { h_mm: 21.6333, d_xp_mm: 45.0, H_phys_um: 2.0, n_eff: 1.5 }
  expected:
    CRA_deg: 25.675
    theta_in_deg: 16.789
    shift_exact_nm: 603.42
    shift_paraxial_nm: 640.99
    tol_rel: 1e-3

- id: CH5_SILICON_ABSORPTION_3UM
  inputs:
    thickness_um: 3.0
    alpha_450_cm: 25500.0
    alpha_550_cm: 6390.0
    alpha_650_cm: 2790.0
  expected:
    L_450_um: 0.392
    L_550_um: 1.565
    L_650_um: 3.584
    abs_frac_450: 0.9995
    abs_frac_550: 0.8530
    abs_frac_650: 0.5670
    tol_rel: 1e-3

- id: CH5_DCG_CIRCUIT_NOISE_STEP
  inputs:
    C_fd_LCG_fF: 8.0
    C_fd_HCG_fF: 2.0
    v_noise_chain_uV: 70.0
    v_noise_sf_uV: 35.0
  expected:
    CG_LCG_uV_per_e: 20.0272
    CG_HCG_uV_per_e: 80.1088
    v_noise_total_uV: 78.262   # hypot(70, 35)
    read_noise_LCG_e: 3.908
    read_noise_HCG_e: 0.977    # 4x drop at DCG switch!
    tol_rel: 1e-3

- id: CH5_EMVA1288_FULL_MODEL_LCG_VS_HCG
  inputs:
    eta: 0.65
    sigma_q2: 0.0833333333     # 1/12 DN^2
    modes:
      LCG: { mu_e_sat: 50000.0, sigma_d: 2.5, K: 0.30 }
      HCG: { mu_e_sat: 12500.0, sigma_d: 1.2, K: 1.20 }
  expected:
    LCG:
      mu_p_sat: 76923.08
      sigma_y_dark2: 0.64583
      mu_e_min: 3.2251
      mu_p_min: 4.9616
      DR_ratio: 15503.61
      DR_dB: 83.81
      DR_stops: 13.92
      SNR_max: 223.61
      SNR_at_10ph: 1.758       # 4.90 dB (read-noise limited)
      SNR_at_100ph: 7.651
      SNR_at_1000ph: 25.356
      SNR_at_10000ph: 80.578   # 38.12 dB (shot-noise limited)
    HCG:
      mu_p_sat: 19230.77
      sigma_y_dark2: 2.15693
      mu_e_min: 1.8221
      mu_p_min: 2.8032
      DR_ratio: 6860.33
      DR_dB: 76.73
      DR_stops: 12.74
      SNR_max: 111.80
      SNR_at_10ph: 2.298       # 7.23 dB (+2.33 dB cleaner shadows than LCG!)
      SNR_at_100ph: 7.971
      SNR_at_1000ph: 25.466
      SNR_at_10000ph: 80.613   # converges to identical shot-noise limit
    tol_rel: 1e-3

- id: CH5_DARK_CURRENT_DOUBLING
  inputs: { I_dark_20C_e_s: 0.01, T0_C: 20.0, T_C: 48.0, T_double_C: 7.0 }
  expected:
    I_dark_48C_e_s: 0.16       # 0.01 * 2^((48-20)/7) = 16x
    tol_rel: 1e-6
```

---

## 第六章：交互实验台蓝图建议（Ch.3–Ch.5，供 agy 视觉/交互研发）

以下设计 **8 个高密度交互实验台**，重点标出了 **5 个最适合使用 `anatomy` 精密等轴测机械/半导体晶圆剖面构建的核心图解**，兼具小白直觉类比与硬核实时读数：

| # | 所属章节 | 实验台名称 | `anatomy` 等轴测适配度 | 核心可调控件 | 实时物理读数面板 | 小白一键经典现象预设（One-Click Presets） |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | Ch.3.1 | **虹膜光圈机构、星芒衍射与散景实验室** | **★ 极高（必做 `anatomy`）**：等轴测多叶片弧形联动环 + 驱动销槽机械解剖 | 叶片数 $n \in [5, 11]$、叶片弧度（直边 $\leftrightarrow$ 圆形）、光圈 $f/1.4\text{–}f/16$、球差系数（欠/无/过校正） | 通光面积占比、星芒道数 $N_{\text{spikes}}$、景深 $D_n\text{–}D_f$、右侧同步 FFT 衍射星芒 + 散景光斑剖面 | ① **「9 片光圈为何出 18 道星芒」**（切换 8 片 vs 9 片，高亮平行对边叠加动画）；② **「泡泡散景 vs 奶油焦外」** |
| **2** | Ch.3.2 | **PDAF 全像素双核视差 vs CDAF 爬山对比台** | **★ 极高（必做 `anatomy`）**：微透镜 + 左/右双光电二极管（Dual-PD）立体剖面，实时画出两束色光锥偏折 | 离焦量 $\Delta z$（滑块拖动合焦）、对焦模式（PDAF / CDAF / 混合）、噪点照度 | 视差 $\Delta x$ ($\mu\text{m}$ & px)、互相关曲线峰值位置、Tenengrad 锐度曲线、马达步数与耗时 | ① **「一键看 PDAF 一步锁定 vs CDAF 拉风箱」**（演示 CDAF 必须过冲回拉）；② **「暗光低反差拉风箱复现」** |
| **3** | Ch.3.3 | **五轴 IBIS 磁悬浮平台与长焦/微距抖动模拟器** | **★ 极高（必做 `anatomy`）**：陶瓷球导轨 + 四角音圈致动器 + MEMS 陀螺仪芯片等轴测机械浮台 | 焦距 $24\text{–}400\text{ mm}$、物距/放大率 $m$、抖动模式（角度 Pitch/Yaw vs 平移 X/Y vs 滚转 Roll）、IS 开关 | 实时陀螺仪角速度、像面模糊像素数、模拟 CIPA 档数增益、合成实拍拖影对比 | ① **「长焦最怕手腕歪，微距最怕身子晃」**；② **「一键开启 5 档 IBIS 冻结 $1/8\text{ s}$ 手持夜景」** |
| **4** | Ch.4.1 | **中灰测光“白加黑减”与画幅等效性天平** | 中（2D 光度仪 + 双画幅光通量天平图示） | 场景反射率（黑煤 $3\%$ / 灰卡 $18\%$ / 雪地 $80\%$）、曝光补偿 $\pm 3\text{ EV}$、双画幅切换（FF / APS-C / M43 / 手机） | 场景亮度 $L$ ($\text{cd/m}^2$)、像面照度 $E$ ($\text{lx}$)、整幅总光子数 $\Phi_{\text{total}}$、实时直方图与过曝警告 | ① **「为何雪地拍成灰雪（一键演示白加黑减）」**；② **「打破迷思：M4/3 $f/1.4$ vs 全画幅 $f/2.8$ 总光子数严格打平」** |
| **5** | Ch.4.2 | **双帘幕高速狭缝、EFCS 切散景与闪光同步实验室** | **★ 极高（必做 `anatomy`）**：焦平面前/后帘多叶片轨道 + 传感器间隔 $z_{\text{shutter}}$ 立体侧剖面（支持 1000× 慢动作回放） | 快门模式（全机械 / EFCS / 镜间快门）、快门速度 $1/60\text{–}1/8000\text{ s}$、光圈 $f/1.2\text{–}f/8$、闪光同步（普通 / HSS） | 帘幕速度 $v_c$、狭缝宽度 $w_{\text{slit}}$ (mm)、光锥截断比例、实时模拟画面与焦外光斑形状 | ① **「一键复现 $1/4000\text{ s}$ 双帘幕窄缝扫画」**；② **「一键复现 X-Sync 超速黑条与 HSS 破局」**；③ **「一键触发 EFCS + $f/1.2$ 切散景」** |
| **6** | Ch.4.2 | **卷帘快门果冻效应、频闪条纹与全局快门对比台** | 中（逐行扫描时序波前 + 旋转螺旋桨/高速列车实时光栅模拟器） | 读出模式（非堆栈 $67\text{ ms}$ / 堆栈 $3.7\text{ ms}$ / 全局快门 $0\text{ ms}$）、物体移速、交流电频闪（$50/60\text{ Hz}$ / 关）、快门速度 | 竖线倾斜角 $\phi$、条纹数 $N_{\text{bands}}$、安全防闪烁快门提示 | ① **「一键复现电子快门果冻倾斜与频闪黑条」**；② **「一键切换 $1/100\text{ s}$ 神奇消除 50Hz 频闪」**；③ **「一键切换全局快门定格高速螺旋桨」** |
| **7** | Ch.5.1–5.2 | **CMOS 像素纳米级纵剖面与 4T-APS + CDS 电荷水桶动画** | **★ 极高（必做 `anatomy`）**：由 IR-Cut $\to$ OLPF $\to$ 微透镜（可调 CRA 偏移）$\to$ Bayer $\to$ BSI 硅层 + DTI $\to$ 底层 Cu-Cu 逻辑晶圆的完整等轴测芯片切面 + 电子势阱动画 | 架构切换（FSI / BSI / Stacked）、像场位置（中心 $\leftrightarrow$ 边缘看 CRA 内移）、入射光波长（450/550/650 nm 看硅穿透深度）、4T 时序步进（复位 $\to$ 采样 $V_{\text{rst}}$ $\to$ 转移 $\to$ CDS 相减） | CRA 角度与微透镜偏移 (nm)、吸收深度 $L_\alpha$、量子效率 $\eta$、$kTC$ 噪声实时抵消读数 | ① **「蓝光浅、红光深：硅晶圆里的光子穿透赛跑」**；② **「看 CDS 如何一刀切掉 $18\ e^-$ 的 $kTC$ 噪声」**；③ **「FSI 金属挡光 vs BSI 翻转逆袭」** |
| **8** | Ch.5.3–5.4 | **双原生 ISO（DCG）开关与 EMVA 1288 光子转移曲线（PTC）工作台** | 中高（像素 FD 电容开关微型电路图 + 实时联动双对数 PTC/SNR 曲线 + 合成真实噪点样张） | ISO 滑块（$100\text{–}12800$，标记第二原生开关点）、环境光子数 $\mu_p$、传感器温度 $T$（$-10\text{–}50\,^\circ\text{C}$）、画幅 FWC 预设 | 转换增益 $CG$ ($\mu\text{V}/e^-$)、读噪 $\sigma_d$ ($e^-$)、暗电流、动态范围 DR (Stops & dB)、实时 SNR 主导区高亮 | ① **「一键切换双原生 ISO 640 看读出噪声断崖骤降」**；② **「ISO 不变性实测：机内 ISO 3200 vs 后期拉亮 +5 EV」**；③ **「升温 $28\,^\circ\text{C}$ 看暗电流暴涨 16 倍」** |

> **给 agy 的小白直觉类比锦囊**：
> - **光圈与星芒**：把光圈叶片想象成一扇多边形百叶窗，每条直缝都会把光线往**垂直方向两边各甩出一道光剑**——偶数边两边光剑对撞合二为一，奇数边错开各立门户，所以 9 片出 18 道！
> - **PDAF vs CDAF**：PDAF 像人类用**双眼立体视差**瞬间判断桌上的杯子远近，一步伸手抓准；CDAF 像**闭上一只眼**摸黑找焦，只能把杯子往前推推、再往后拉拉，直到发现刚过最清楚那一点再退回来（拉风箱）。
> - **CDS 相关双采样**：就像称一杯水时先把空杯放上电子秤按“去皮（Tare）”清零（哪怕每次拿的杯子轻重都随机波动 $kTC$），倒水后再称一次相减，杯子本身的随机误差被精确消掉。
> - **双原生 ISO（DCG）**：相当于同一个像素配了“大水桶（LCG）”和“细量筒（HCG）”。大太阳下用大水桶接雨水不容易满溢（动态范围宽）；毛毛细雨（暗光）时换成细量筒，几滴水就能让液面窜起很高，不用靠粗糙的尺子（后级电路）费力硬猜刻度！

---

## 第七章：中英双语核心术语规范对照表（42 项）

| # | 中文规范术语 | 英文规范术语 | 缩写 / 符号 | 所属章节 | 一句话工程定义 |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | 入射瞳 | Entrance Pupil | EP / $D_{\text{EP}}$ | Ch.3 | 从物方看到的孔径光阑虚像，决定通光量与景深 |
| 2 | 出射瞳 | Exit Pupil | XP / $d_{\text{XP}}$ | Ch.3 | 从像方看到的孔径光阑虚像，决定 CRA 与 EFCS 几何 |
| 3 | T 数（透光率光圈） | Transmission-stop / T-number | $T$ | Ch.3 | 计入镜片透光率损耗后的真实等效通光孔径 $N/\sqrt{\tau}$ |
| 4 | 允许弥散圆 | Circle of Confusion | CoC / $c$ | Ch.3 | 在标准观片条件下人眼仍判为清晰的最大像面点斑直径 |
| 5 | 超焦距 | Hyperfocal Distance | $H$ | Ch.3 | 令景深远界恰好延伸至无穷远时的最短对焦距离 |
| 6 | 虹膜光圈 | Iris Diaphragm | — | Ch.3 | 多片弯曲叶片联动旋转构成中心可调孔径的机械机构 |
| 7 | 散景 | Bokeh | — | Ch.3 | 焦外点光源经镜头离焦 PSF 成像的质感与光斑分布 |
| 8 | 相位检测自动对焦 | Phase-Detection Autofocus | PDAF | Ch.3 | 利用左右子光瞳视差直接一步解算离焦方向与距离的对焦 |
| 9 | 全像素双核对焦 | Dual Pixel CMOS AF | DPAF | Ch.3 | 每像素单微透镜下分割左右双光电二极管的无损全阵列 PDAF |
| 10 | 2×2 片上微透镜 | 2×2 On-Chip Lens | 2×2 OCL / QPD | Ch.3 | 单微透镜覆盖 2×2 同色四子像素，支持全向十字相位检测 |
| 11 | 反差检测自动对焦 | Contrast-Detection Autofocus | CDAF | Ch.3 | 通过高频边缘梯度爬山搜索最大值锁定焦点的闭环对焦 |
| 12 | 拉风箱（焦段往返搜寻） | Focus Hunting | — | Ch.3 | CDAF 在低反差或噪点干扰下反复过冲回拉的失锁现象 |
| 13 | 音圈马达 | Voice Coil Motor | VCM | Ch.3 | 基于洛伦兹力的微型短行程电磁直线驱动器 |
| 14 | 环形超声波马达 | Ring-Type Ultrasonic Motor | USM / SWM | Ch.3 | 利用压电行波摩擦驱动的高扭矩低速静音环形马达 |
| 15 | 光学镜头防抖 | Optical Image Stabilization | OIS / VR / IS | Ch.3 | 偏移镜头内部补偿镜片抵消俯仰/偏航角抖动的机构 |
| 16 | 机身五轴防抖 | In-Body Image Stabilization | IBIS | Ch.3 | 电磁悬浮位移传感器同时补偿俯仰/偏航/滚转/X/Y 五轴抖动 |
| 17 | 曝光值 | Exposure Value | EV | Ch.4 | 综合光圈与快门的对数曝光标尺 $EV=\log_2(N^2/t)$ |
| 18 | 反射式测光校准常数 | Reflected-Light Meter Calibration Constant | $K_{\text{meter}}$ | Ch.4 | ISO 2720 中将场景亮度映射至曝光参数的基准常数（典型 12.5） |
| 19 | 标准输出灵敏度 | Standard Output Sensitivity | SOS | Ch.4 | ISO 12232 定义下令标准输出达到规定中灰的曝光基准 $10/H_{\text{sos}}$ |
| 20 | 推荐曝光指数 | Recommended Exposure Index | REI | Ch.4 | 厂商结合自研画质管线声明的推荐 ISO 曝光指数 |
| 21 | 画幅等效性 | Format Equivalence | — | Ch.4 | 不同画幅获得相同视角、景深与整幅总光通量的参数换算规律 |
| 22 | 焦平面双帘幕快门 | Focal-Plane Dual-Curtain Shutter | — | Ch.4 | 位于传感器前方由前后双帘高速扫过控制曝光的机械快门 |
| 23 | 闪光同步速度 | Flash X-Sync Speed | X-Sync | Ch.4 | 焦平面快门全开窗瞬间能同步单次闪光的最高快门速度 |
| 24 | 高速频闪同步 | High-Speed Sync | HSS / FP Sync | Ch.4 | 超 X-Sync 时闪光灯高频脉动配合狭缝扫描全画幅的技术 |
| 25 | 电子前帘快门 | Electronic First Curtain Shutter | EFCS | Ch.4 | 电子逐行复位取代机械前帘、机械后帘结束曝光的混合模式 |
| 26 | 镜间快门 | Leaf Shutter | — | Ch.4 | 置于镜头光阑附近从中心开合、支持高速全域闪光同步的快门 |
| 27 | 电子卷帘快门 | Electronic Rolling Shutter | ERS | Ch.4 | 逐行电子复位与逐行读出的无机械快门，存在果冻与频闪条纹 |
| 28 | 电子全局快门 | Global Shutter | GS | Ch.4 | 借助像素内遮光存储节点实现全阵列同时积分与锁存的快门 |
| 29 | 主光线角 | Chief Ray Angle | CRA | Ch.5 | 穿过光阑中心射向像平面某高度像素的光线入射角 |
| 30 | 光学低通滤镜 | Optical Low-Pass Filter | OLPF | Ch.5 | 利用双折射石英四点分光抑制高于奈奎斯特频率摩尔纹的滤镜 |
| 31 | 彩色滤光片阵列 | Color Filter Array | CFA | Ch.5 | 铺设于传感器表面实现空分彩色的滤光片马赛克（如 Bayer） |
| 32 | 背照式图像传感器 | Back-Side Illuminated CMOS | BSI-CMOS | Ch.5 | 翻转减薄硅片使金属布线位于受光面背侧以大幅提升 QE 的架构 |
| 33 | 堆栈式与铜-铜混合键合 | Stacked CMOS & Cu-Cu Hybrid Bonding | — | Ch.5 | 像素晶圆与逻辑/ADC 晶圆三维垂直直连互连的高速架构 |
| 34 | 深沟槽隔离 | Deep Trench Isolation | DTI | Ch.5 | 像元间微米级绝缘光/电隔离墙，抑制像素串扰与高光溢出 |
| 35 | 钳位光电二极管 | Pinned Photodiode | PPD | Ch.5 | 表面 $\text{p}^+$ 钳位钝化的低暗电流、完全电荷转移光电探测器 |
| 36 | 四晶体管有源像素 | 4-Transistor Active Pixel Sensor | 4T-APS | Ch.5 | 含 PPD、TG、FD、RST、SF、SEL 的现代标准低噪 CMOS 像元 |
| 37 | 相关双采样 | Correlated Double Sampling | CDS | Ch.5 | 转移前后两次采样做差，精确抵消 $kTC$ 复位噪声与直流偏置 |
| 38 | 双原生 ISO（双转换增益） | Dual Conversion Gain / Dual Native ISO | DCG | Ch.5 | 切换 FD 并联电容在高 ISO 下抬高转换增益以骤降读噪的电路 |
| 39 | 满阱容量 | Full Well Capacity | FWC / $\mu_{e,\text{sat}}$ | Ch.5 | 单像素在饱和溢出前所能线性储存的最大光生电子总数 |
| 40 | 量子效率 | Quantum Efficiency | QE / $\eta(\lambda)$ | Ch.5 | 入射光子成功转化为可收集光生电子的概率比例 |
| 41 | 光子转移曲线 | Photon Transfer Curve | PTC | Ch.5 | 净信号均值与方差关系曲线，用于直接标定系统增益 $K$ 与噪声 |
| 42 | 暗信号/光响应非均匀性 | Dark Signal / Photo-Response Non-Uniformity | DSNU / PRNU | Ch.5 | 表征暗场与亮场下像素间固定模式空间偏差的 EMVA 1288 核心参数 |

---

## 第八章：一手参考文献与国际标准目录（20 条核验文献）

### 国际标准与行业规范
1. **EMVA Standard 1288 (Release 3.1, Dec 2016)**: *Standard for Characterization of Image Sensors and Cameras*, European Machine Vision Association (EMVA 1288 Working Group, ed. Bernd Jähne).
2. **EMVA Standard 1288 (Release 4.0 Linear & General, June 2021)**: *Standard for Characterization of Image Sensors and Cameras*, European Machine Vision Association.
3. **ISO 12232:2019**: *Photography — Digital still cameras — Determination of exposure index, ISO speed ratings, standard output sensitivity, and recommended exposure index*, International Organization for Standardization, 3rd ed., 2019.
4. **ISO 2720:1974**: *Photography — General purpose photographic exposure meters (photoelectric type) — Guide to product specification*, International Organization for Standardization, 1974.
5. **CIPA DC-011-2015 (DC-X011)**: *Measurement and Description Method for Image Stabilization Performance of Digital Cameras (Optical Systems)*, Camera & Imaging Products Association (CIPA).

### 奠基性学术论文与核心专利
6. **Fossum, E. R. (1997)**. "CMOS Image Sensors: Electronic Camera-on-a-Chip." *IEEE Transactions on Electron Devices*, 44(10), 1689–1698. DOI: `10.1109/16.628824`.
7. **Fossum, E. R., & Hondongwa, D. B. (2014)**. "A Review of the Pinned Photodiode for CCD and CMOS Image Sensors." *IEEE Journal of the Electron Devices Society (JEDS)*, 2(3), 33–43. DOI: `10.1109/JEDS.2014.2306412`.
8. **Green, M. A. (2008)**. "Self-consistent optical parameters of intrinsic silicon at 300 K including temperature coefficients." *Solar Energy Materials and Solar Cells*, 92(11), 1305–1310. DOI: `10.1016/j.solmat.2008.06.009`.
9. **Kagawa, Y., Fujii, N., Aoyagi, K., Kobayashi, Y., Nishi, S., Todaka, N., Takeshita, S., Taura, J., Takahashi, H., Nishimura, Y., Tatani, K., Kawamura, M., Nakayama, H., Nagano, T., Ohno, K., Iwamoto, H., Kadomura, S., & Hirayama, T. (2016)**. "Novel stacked CMOS image sensor with advanced Cu2Cu hybrid bonding." *2016 IEEE International Electron Devices Meeting (IEDM)*, Paper 8.4, pp. 8.4.1–8.4.4.
10. **Sakakibara, M., Ogawa, K., Sakai, S., Tochigi, Y., Honda, K., Kikuchi, H., Wada, T., Kamikubo, Y., Miura, T., Nakamizo, M., Jitsukawa, N., Takahashi, S., Ota, Y., & Iwamoto, H. (2018)**. "A Back-Illuminated Global-Shutter CMOS Image Sensor with Pixel-Parallel 14b Subthreshold ADC." *2018 IEEE International Solid-State Circuits Conference (ISSCC)*, pp. 80–82.
11. **Solhusvik, J., et al. (2009 / 2013)**. Aptina DR-Pix Dual Conversion Gain pixel architecture & HDR CMOS image sensor papers, *International Image Sensor Workshop (IISW)* proceedings.
12. **Pertuz, S., Puig, D., & Garcia, M. A. (2013)**. "Analysis of focus measure operators for shape-from-focus." *Pattern Recognition*, 46(5), 1415–1432. DOI: `10.1016/j.patcog.2012.11.011`.
13. **Bayer, B. E. (1976)**. *Color imaging array*. United States Patent No. 3,971,065, Eastman Kodak Company, filed March 5, 1975, issued July 20, 1976.
14. **Canon Inc. (2013–2015)** & **Sony Semiconductor Solutions (2019–2021)**. Technical whitepapers & IISW/IEDM publications on *Dual Pixel CMOS AF* (EOS 70D split-photodiode architecture) and *All-Pixel 2×2 On-Chip Lens (2×2 OCL / Quad-PD)* CMOS sensors (e.g., IMX689).

### 权威专著与实测工程数据集
15. **Janesick, J. R. (2007)**. *Photon Transfer: DN → λ*. SPIE Press Monograph, Vol. PM170, Bellingham, WA. ISBN: 978-0-8194-6722-5.
16. **Nakamura, J. (Ed.) (2005)**. *Image Sensors and Signal Processing for Digital Still Cameras*. CRC Press (Taylor & Francis Group), Boca Raton, FL. ISBN: 978-0-8493-3545-7.
17. **Ray, S. F. (2002)**. *Applied Photographic Optics: Lenses and Optical Systems for Photography, Film, Video, Electronic and Digital Imaging* (3rd ed.). Focal Press / Elsevier. ISBN: 978-0-240-51540-3.
18. **Claff, W. J. (Bill Claff)**. *Photons to Photos — Input-Referred Read Noise, Photographic Dynamic Range & Derived Sensor Characteristics Database* (empirical characterization of Sony ILCE-7M3, ILCE-7RM5, ILCE-9M3, Nikon Z9, etc.).
19. **Kasson, J. & Horshack (DPReview / GitHub Rolling Shutter Database)**. *Oscilloscope-based 14-bit Electronic Rolling Shutter Readout Time Measurements* (Sony A1, Nikon Z9, Sony A7 IV, A7R V).
20. **Teledyne FLIR / Sony Semiconductor Solutions**. *EMVA 1288 Machine Vision Sensor Characterization Datasheets* (IMX183, IMX410, IMX571 full-well capacity, QE, read noise, and dark current benchmarks).
