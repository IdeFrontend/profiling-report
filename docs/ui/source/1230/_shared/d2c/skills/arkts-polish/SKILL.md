---
name: arkts-polish
description: 润色由设计稿算法生成的单稿 ArkTS 参考代码，整理代码及图片语义化命名、导出噪声和相对锚定，同步更新图片引用并保存原名/新名映射。可独立处理静态 .ets 并用内置 PNG 补齐缺失本地图片，也可由 multi-pages-to-arkts 在初始稿出码后按需调用；多状态业务实现和最终组件拆分交给主 skill。
---

# 单稿 ArkTS 参考代码润色

输入是算法生成的一个静态 `.ets`，通常由固定尺寸的根 `Stack`、区域 `@Builder` 和 `.position()` 组成。根据内容整理命名和布局表达，保留设计尺寸下的位置、尺寸、层级、文字与资源；并按证据补示意级语义交互（可点击 + 按压回弹 + toast 提示），真实业务仍交主 skill 第 5 步实现。

## 文本编码

所有文本文件按 UTF-8 读取；本流程新建或修改的 JSON、ETS、Markdown、日志及临时脚本均以 **UTF-8（无 BOM）** 保存。原始 JSON、输入参考稿和 assets 按原有只读约定保留，不为统一编码批量重写原始素材。

Windows PowerShell 5.1 下不依赖默认编码，也不通过 ASCII 管道传递中文。其 `-Encoding UTF8` 会写入 BOM，不能作为无 BOM 的写法；优先用文件编辑工具或 Node 的 `readFile`／`writeFile` 显式指定 `utf8`，临时 `.cjs`／`.mjs` 本身也须正确保存为 UTF-8。出现中文异常时先核实磁盘内容与原稿文案，区分终端显示问题和文件内容损坏，再修复。

## 与主 skill 协作

本 skill 可独立使用。处理多个 JSON 和 assets 时，由 [multi-pages-to-arkts](../multi-pages-to-arkts/SKILL.md) 负责完整流程；它在第 3 步后按需调用本 skill，并遵循以下约定（同级未安装主 skill 时，协作条目不会被触发，仅按下方独立模式规则执行）：

- 读取主 skill 返回的组目录中的 `initial.ets`（默认 `<工程根>/.octo/merged-page/group-xxx/`），保留它不变；输出同目录的 `initial.polished.ets`。图片语义化名称和副本随 `initial.resource-map.json` 交回主 skill，原图片保留。
- 组内已有 `report.md` 时先读它了解页面和初始态，再按需查询 JSON。润色完成后在同一报告补充参考稿与图片映射路径、缺图和保留项，不另建报告，也不改写主流程的最终编译结论。
- 此文件是第 5 步 AI 编写多状态页面的可选参考，不替代原始 JSON 或可逆 `diff.json`。
- 保留输入中每组 `// @region <区域ID> begin/end` 的 ID、配对、顺序与实际代码归属，包含新增区域的空插入位；改 Builder 名不改区域 ID。主 skill 将据此按区域查 diff、更新片段，扫描会检查区域边界契约。
- 这里的资源、文字、状态契约和“不拆组件”只约束本次单稿润色。主 skill 第 5 步可以根据全部状态重写布局、增加业务状态和拆分最终组件，无需对最终 `page.ets` 运行本 skill 的契约对比。最终页面优先根据宿主可用区域采用锚点和弹性布局，不默认整页缩放；参考稿的固定画布及容器保留要求不延伸到最终页面。
- 不把 `initial.polished.ets` 单独装入工程；最终页面由主 skill 统一 `finalize`、安装和编译。

独立使用时也保留输入文件，另存 `<原名>.polished.ets`。本 skill 自带占位 PNG，独立模式的缺图处理见[图片与占位规则](references/image-resources.md)，无需安装主 skill。需要在用户已有工程验证编译时遵循 [build.md](references/build.md)。

## 用户可见进度

由主 skill 调用时，更新其第 3 项 Todo：“初始参考代码整理中”→“参考代码已整理”。共用主流程清单，完成后返回主 skill 继续处理；参考稿整理完成不代表最终页面编译通过。

用户独立调用本 skill 时，在对话中展示并维护以下清单，然后直接执行。任务由 Agent 完成，只有确实缺少输入时才列出需要用户补充的信息。

```text
- [ ] 1. 扫描原稿，确认画布、图片资源与现有工程布局约定
- [ ] 2. 整理代码、布局与图片语义名，按需补示意交互与缺图占位并另存润色稿
- [ ] 3. 验证本次单稿契约并说明保留项
- [ ] 4. 在已有工程中完成目标模块 ArkTS 编译
```

完成一步或遇到阻塞时更新状态，并说明当前任务。未执行的编译保持未完成，只有真实的目标模块编译成功后才勾选；结束时附输出路径和剩余事项。

## 单稿润色约束

1. **设计尺寸下保持构图。** 保存原画布 W×H。锚定改写后在 W×H 下回算位置，偏差不超过 1vp；保留尺寸、叠放顺序和裁切。无法证明等价的区域保留原定位。
2. **保留输入契约。**
   - 可见文字、`// @node` 锚点、`// @region` 成对边界、已有 `@State` 字段与状态分支数不增不减；已有 `onClick` 及其回调逐字保留、不可减少。示意级交互按 [interaction.md](references/interaction.md) 允许新增；开关行绑定与用户明确要求的选中态扩展允许新增 `@State`，均须按该文件登记偏离、经 `--allow-state` 放行后交付。
   - 图片内容保持不变，允许通过已验证的映射重命名并同步更新资源引用；原始图片和输入 ETS 保留。图片和图标一律用 `Image` 表达，不用 `Path`、`Canvas` 或组合线条重画。协作模式把缺图交回主 skill；独立模式使用内置 PNG 占位并记录待替换项（[image-resources.md](references/image-resources.md)）。
   - **产物一律不生成顶部系统状态栏（时间、信号、WiFi、电量）**：状态栏由系统呈现，产物中不保留、不新画，检出即删；判定与删除流程见 [codegen-output.md](references/codegen-output.md)「系统栏」，登记见「契约扫描与登记」。用户明确要求在页面内恢复时属裁定项，逐条 `--allow-add` 登记，不构成默认豁免。扫描只做粗检，不能代替对回调内容的人工核对。
3. **换锚点，谨慎换容器。** 已有 `Row`/`Column` 的流式结构保留；`Stack + position` 的固定构图优先保持容器，只改贴边或居中方式，不默认用整页缩放代替适配。不为整理代码强行流式化，不抽组件、不引入设计系统。改锚点或放开画布宽度时，必须同时保持并显式声明相关容器的水平对齐轴：ArkUI 的 Column 与 Row 默认居中，不写 `alignItems` 不等于左对齐；原稿已有的显式 `alignItems(HorizontalAlign.Start)` 或 `alignItems(HorizontalAlign.Center)` 属于构图契约，改写中不得丢失，流式根容器的对齐轴必须与锚定判定表结论一致（见 [relative-layout.md](references/relative-layout.md)）。
4. **名字要有证据。** 代码区域和图片都优先使用可见文字、原图、原稿中可核实的语义和几何位置；生成器的词表名不是证据。证据不足用中性名称。图片使用小写下划线语义名，同步更新输出代码引用并保存原名/新名映射。参见 [codegen-output.md](references/codegen-output.md) 与[图片命名与映射](references/resource-names.md)。
5. **沿用宿主布局契约。** 先确认稿件是整屏坐标还是安全区坐标，再结合现有工程选择根布局。不要为润色自动改变 `EntryAbility` 或窗口整屏设置。参见 [relative-layout.md](references/relative-layout.md)。工程根 `AGENTS.md` 等项目布局规则主要约束最终页面实现；与本文约束冲突时（如项目要求主体内容 Column 流式而本文要求不改容器类型），参考稿按本文执行并把冲突记入保留项说明，最终页面按项目规则实现。

## 参考文件与阅读时机

按下述时机按需阅读，不整体加载与本次任务无关的参考：

- [codegen-output.md](references/codegen-output.md)：codegen 产物的固定模式、可当作证据的信息、`arkUIDSL.json` 样式溯源、系统栏识别、合成图片与常见噪声。**改写前必读。**
- [relative-layout.md](references/relative-layout.md)：锚定判定表、贴边/居中写法、根容器与安全区、基准回算、文字壳容器转写（气泡/标签/chip）、验收标准。**改锚点时必读。**
- [adaptive-layout.md](references/adaptive-layout.md)：单稿锚定之外的自适应口径（零缩放口径、拆分传播、等距行换行、滚动/安全区、常见转换错误），由 relative-layout.md、codegen-output.md 交叉引用。涉及根容器或整棵子树的重构，或跟随交叉引用时阅读。
- [interaction.md](references/interaction.md)：示意交互的判定与挂载、按压反馈、toast 文案模板、多页工程真实导航边界、扩展模式偏离登记、交互清单。**补交互前必读。**
- [interaction-patterns.md](references/interaction-patterns.md)：交互证据质量反模式、装饰层命中测试豁免、`attributeModifier` 按压双态陷阱。加包装层/装饰叠层或实现按压反馈时查阅。
- [arkui-patterns.md](references/arkui-patterns.md)：API 签名禁则、Modifier 链检查、状态所有权、多重阴影拆解、深浅色令牌、蒙版组与占位色的识别、复合拍平与背景虚化恢复。改滚动容器或加提示前先读「API 签名禁则」；材料转写折平蒙版组前先读「蒙版组与占位色的识别」；其余遇到对应问题时查阅。
- [resource-names.md](references/resource-names.md)：命名计划写法、`rename-images.mjs` 契约、映射表与各模式保存位置、占位规则。**图片改名前必读。**
- [image-resources.md](references/image-resources.md)：缺图核实、占位流程与占位清单。独立模式确认缺图时阅读。
- [build.md](references/build.md)：独立模式在已有工程中的编译验证全流程：工具链定位、命令拼装、结果判定、错误修复闭环、交付记录。**编译前必读。**

## 契约扫描与登记

`scan.mjs` 双文件对照的退出码：`0` 全部通过；`1` 硬门命中——契约/几何不一致、系统栏时间文字、`width('100%')`+水平 margin 同链、`width('100%')` 挂不定宽父级、负 margin 坐标补偿、标题带悬浮图、近透明填充缺毛玻璃、形状手势条、系统组件模板默认值与双重转写、设计背景落空、转写色校验失败、引号边界损坏；`2` 参数用法错误。**登记不是免检**：登记只代表"有意取舍已由证据/用户裁定"，`--allow-drop` 的色声明仍会被 assets PNG 采样比对（见下「材料转写」）；残留区的说明性豁免不适用于任何硬门。

**没有登记出口、只能修稿**：可见文字、`// @node` 锚点、`// @region` 边界的删减或改写；已有 `onClick` 及回调、已有 `@State` 字段与状态分支数的丢失（`--allow-state` 只放行登记过的新增，原稿已有字段丢一个仍报错）；引号边界损坏；`width('100%')` 挂不定宽父级（父级链无 `.width/.layoutWeight` 时不得写百分比宽——文字自然撑大，封顶换行用 `.constraintSize({ maxWidth })`，需满宽给父级显式宽度。写法本身即错误，与引号边界同类）。

### 登记门一览

| 参数 | 放行对象 | 格式与要求 |
|---|---|---|
| `--allow` | 确证删除的系统 UI（手势条、状态栏） | `名1,名2,text:08:08`，逗号分隔；不放普通图片、普通文字 |
| `--allow-add` | 用户裁定的页面内恢复/新增项 | `res:名` 或 `text:xx`，前缀必带 |
| `--allow-state` | 开关行绑定、选中态扩展登记的新增 `@State` | `字段名`，逗号分隔 |
| `--allow-geometry` | 配对区块背景容器有意展开 `'100%'` | `"区块内任一可见文字"`，零缩放例外的逐处登记 |
| `--allow-drop` | 材料转写删除图片（合成底图折平、系统令牌折平、0×0 占位、装饰图被等价样式替换） | `图片名:理由`，逗号多条；理由必带真实转写色 `#AARRGGBB`；`sys.color.*` 令牌与 `sys.media.*` 模板默认图标原样登记；模板噪声 `@State` 按 `state.字段名:理由` 随层删除登记；业务内容图片禁用 |
| `--allow-page-bg` | 有意背离设计全画布底色 | `"理由"` |
| `--allow-margin` | `width('100%')` 与水平 margin 同链保留 | `"理由"`；首选改法能过就不要登记 |
| `--allow-titlebar-float` | 标题带内悬浮装饰图保留 | `图片名:理由`；首选收编进系统组件插槽（imageItem 等） |
| `--allow-translucent` | 低 alpha 填充不带 `.backdropBlur` 保留 | `"理由"`；须采样证明无底层实色或设计即透纱 |
| `--allow-shape-bar` | 无 Image 的细长圆角胶囊条保留 | `"理由"`；说明业务用途（如进度条），默认按系统手势条阻断 |
| `--allow-negmargin` | 负 margin 保留 | `"理由"`；仅限设计稿明确的视觉重叠（角标/徽标叠放）；画布坐标补偿禁止登记，改用容器结构表达 |
| `--allow-template` | 系统组件融合模板默认值/双重转写保留 | `"理由"`；确属设计内容才登记。首选二选一：语义不符整层删模板层（`--allow-drop state.字段名`/`sys.media.*` 登记），语义匹配逐项换稿内真值 |

`--resource-map`（映射抵消改名）、`--plan-check`（计划完整性）、`--dsl`（显式指定 dsl 路径，缺省取原文件同目录 `dsl.json`）是工具参数，不放行任何对比项。

### 首选改法优先于登记

同一个硬门先试首选改法，登记是裁定后的最后出口：

- 系统栏时间文字（`hh:mm` Text）命中 → 删除后 `--allow text:` 登记；用户明确要求保留才升级为 `--allow-add text:`。
- `width('100%')` + 水平 margin 同链 → 改父级 padding 或 `.constraintSize({ maxWidth })` 后自然通过。
- 近透明材料缺 `.backdropBlur` → 同链补齐后自然通过；毛玻璃折平产物必须逐层重建。
- 标题带悬浮装饰 → 收编进系统组件插槽后自然通过。
- 小卡背景展开 `'100%'` → 先回到零缩放口径（[adaptive-layout.md](references/adaptive-layout.md)），确属例外才 `--allow-geometry` 逐处登记。
- 文字壳容器（气泡/标签/chip 等带背景包文案的容器）定宽 → 设计稿定宽是测量值：去 width 让文字自然撑大，封顶换行用 `.constraintSize({ maxWidth: 可用宽 })`（推导见 [relative-layout.md](references/relative-layout.md)「文字壳容器」），空间关系用结构 `Row(头像, Column(名字, 气泡))` 还原，自然通过。
- 负 margin 命中 → 坐标补偿改容器结构表达后自然通过；设计稿明确的视觉重叠（角标/徽标叠放）保留并 `--allow-negmargin "理由"` 登记。
- 系统组件模板命中 → 语义不符整层删模板层（组件节点+`@State`+import，DSL 视觉行保留，`state.字段名:理由`/`sys.media.*` 走 `--allow-drop`）；语义匹配逐项用稿内内容替换默认值；toast 演示按钮按 dsl Toast 组件真值还原中文提示胶囊——均自然通过（判定与登记见 [interaction.md](references/interaction.md)「系统组件融合的双重转写」）；确属设计内容才 `--allow-template` 登记。

### 几何配对锁

几何断言按“可见文字集一一配对”锁定原稿卡片区块，小卡背景容器在无 `--allow-geometry` 登记时不得展开成 `'100%'`。配对指纹允许缺 `.height`；色值按 `Color.White`≡`#FFFFFF` 归一。改高度或换色值字面量不构成绕过——门认的是配对区块本身，不是某条指纹。

### 设计背景门与材料转写

**全屏背景图（dsl bg 节点）**：删除转写为纯色时，色值取自 dsl `background_color` 或 PNG 采样，落到新稿根容器 `.backgroundColor` 承接设计底色。对照时在原文件同目录发现 `dsl.json` 且设计含全画布 bg 节点色，新稿必须以根容器等效色或保留的全屏背景 Image 承接，落空即退出码 1（白卡落白底会全部隐形）；有意背离须 `--allow-page-bg "理由"`。

**材料转写（`--allow-drop` 通道）的做法**：

1. 先在 image-name-plan.json 的 `dropped` 声明（推荐结构化条目 `{ "name": 图片名, "reason": 理由, "replacedBy": "转写去向" }`，reason 必填；legacy 字符串条目兼容但会提示升级），`--plan-check` 校验改名 ∪ dropped 覆盖原稿全部 `app.media` 引用；再逐条 `--allow-drop 图片名:理由`。
2. **采样优先**：折平前采样合成图（GetPixel 多点）或读 dsl 填色，按真实颜色含 alpha 转写——浅色页白卡才是 `Color.White`，深色/半透明卡写 `#AARRGGBB` 字面量；dsl 中不存在的实心色（如 `#C4C4C4` 一类浅灰）视为出码占位，一律采样/dsl 实色替换，禁止沿用。
3. **半透明链**：alpha ≤ 0x59 的同链必须配 `.backdropBlur(半径)`。
4. **蒙版组**：dsl“蒙版”组的可见背景取被蒙版的底层实色（如黑面板 `#000000`），alpha 曲线等效 `.linearGradient` 柔边（同链不得留不透明 `backgroundColor`）；识别与判定先读 [arkui-patterns.md](references/arkui-patterns.md)「蒙版组与占位色的识别」。
5. **复组拍平**：合成图仅当含不可替代的渐变/纹理/插画才保留 Image 引用，并设固定设计稿高度（禁止在 Scroll 内 `.height('100%')`）。
6. **色声明校验（机器拦截）**：`--allow-drop` 理由中的 `#AARRGGBB` 与 `assets/<图片名>.png` 5×5 内采样中位比对，RGB 容差 ±8、alpha 容差 ±3；声明缺色、与真值不符、声明色未写入新稿均退出码 1。`sys.*` 令牌无本地真值，校验声明色并要求写入新稿；无 PNG 素材、非均匀或近全透明材料降为提示。

## 执行

`<node>` 为 Node 18 及以上；脚本无 npm 依赖。PATH 没有 Node 时，可使用 DevEco 自带版本，macOS 常见路径为 `/Applications/DevEco-Studio.app/Contents/tools/node/bin/node`。

**API 红线（改写全程适用，详见 [arkui-patterns.md](references/arkui-patterns.md)「API 签名禁则」）：**

- 滚动容器构造参数只接受控制器：`Scroll(...)` 里禁止传 `ScrollDirection` 等方向枚举，方向用 `.scrollable(ScrollDirection.X)` 属性表达；
- 滚动条枚举是 `BarState`（`Off`/`On`/`Auto`/`Loading`），`.scrollBar(...)` 禁止传 `BarStyle`——那是 Navigation 标题栏/工具栏的布局枚举（`STANDARD`/`STACK`/`SAFE_AREA_PADDING`），近形名能被 SDK 全局声明解析、只在成员处报 `Property 'Off' does not exist on type 'typeof BarStyle'`；
- 提示一律经 `this.getUIContext().getPromptAction().showToast(...)`，禁用已废弃的 `promptAction` 顶层 API。

1. 扫描并阅读完整输入：

   ```bash
   <node> <本 skill 目录>/scripts/scan.mjs <原文件.ets>
   ```

   扫描后从原稿确认原画布 W×H、根直接子项的 x/y/w/h 和叠放顺序、是否有内容超出画布；从现有工程配置确认工程 API 级别和宿主安全区约定——后两项来自工程与原稿，不是扫描输出。扫描把“页面没有整屏布局”列为疑点，**不代表必须开启整屏**；按宿主约定说明保留即可。

   **双文件定点对照（本步必做）**：以扫描的原文件（源 ets，如 `index.ets`、协作模式的 `initial.ets`）为结构基线，对同目录 `arkUIDSL.json` 按 [codegen-output.md](references/codegen-output.md)「ets 与 JSON 的样式位置溯源」的索引式方法（指纹 grep + 命中行 ±60 行窗口，禁止整读）核对根级节点 bbox 与扫描输出的 x/y/w/h、叠放顺序；几何不一致以 `arkUIDSL.json` 为准记入区域表坐标基准，结构改写仍以源 ets 为准。

2. 对每个根子项过一遍 [relative-layout.md](references/relative-layout.md) 的锚定判定表，对需要改动的项在区域表记录“内容依据、命名、锚定、设计值、基准回算 x/y、坐标基准（含 codegen 移除系统 UI 造成的画布差值）”。扫描残留逐项处理或写出保留原因，不必为原本合理的区域制造改动。

3. 另存并改写：清理浮点噪声和确无作用的包装；按证据同步 Builder 名及注释；按 [relative-layout.md](references/relative-layout.md) 计算贴边、居中或整宽锚定。图片保持比例与出血裁切。文字宽度仅在能维持原构图时改成最小宽度，不能机械替换全部固定宽度。再按 [interaction.md](references/interaction.md) 依证据补示意级交互并产出交互清单；触发扩展模式时按该文件登记偏离。

4. 按[图片命名与映射](references/resource-names.md)编写命名计划，运行 `scripts/rename-images.mjs` 创建语义名图片副本、更新输出代码并生成映射表。独立模式默认交付 `resource-map.json`，协作模式交付 `initial.resource-map.json`。然后运行契约检查：

   ```bash
   <node> <本 skill 目录>/scripts/scan.mjs <原文件.ets> <输出文件.ets> --resource-map <本次映射文件.json>
   # 例：确证删除了系统 UI（手势条/状态栏）→ --allow 图片名,text:时间文字；登记新增 @State → --allow-state 字段
   # 例：配对区块背景有意展开 '100%'（零缩放例外，逐处）→ --allow-geometry "区块内任一可见文字"
   # 例：材料转写删除图片（合成底图折平、系统令牌折平、0×0 占位、全屏背景）→ 先在计划 dropped 声明，再 --allow-drop 图片名:理由（含真实转写色 #AARRGGBB）
   # 例：系统组件融合模板层（ToolBar 4×share 模板噪声等）→ 语义不符整层删除，--allow-drop state.字段名:理由,sys.media.ohos_ic_public_share:理由；确属设计内容 → --allow-template "理由"
   # 全部登记门的格式、首选改法与采样校验见「契约扫描与登记」；参数用法错误退出码 2
   ```

   计划先行自检（跑 `rename-images.mjs` 之前或之后均可）：

   ```bash
   <node> <本 skill 目录>/scripts/scan.mjs --plan-check <image-name-plan.json> <原文件.ets>
   # mappings 的改名登记 ∪ dropped 的有意删除，必须覆盖原稿全部 app.media 引用；有缺口先补计划再重命名
   ```

   没有资源改名或占位映射时可省略 `--resource-map`。**验证闭环**：退出码非 0 时，先按「契约扫描与登记」的首选改法修稿；确属用户裁定的有意取舍，再逐条登记放行后重跑，以退出码 0 为唯一交付标准——任何对比项不允许带非 0 交付。扫描只做粗检，不能代替对回调内容、分支逻辑、基准位置和叠放顺序的人工核对；保留项写明理由。协作模式把参考文件交回主 skill；独立模式继续第 5 步。

5. 独立模式：编译前 API 预检（fail-fast，避免带着已知错误进入 [build.md](references/build.md) 修复闭环）。五条各查一类问题，零命中再进编译：

   ```bash
   grep -nE 'Scroll\((ScrollDirection|Horizontal|Vertical)' <输出文件.ets>   # 滚动容器构造参数混入方向枚举
   grep -nE 'promptAction\.showToast|import \{ promptAction' <输出文件.ets>  # 已废弃的顶层 promptAction API 与残留 import
   grep -nE 'BarStyle\.' <输出文件.ets>                                      # 滚动条枚举近形误用（应为 BarState）
   grep -nE 'Stack\(\)' <输出文件.ets> -A 20 | grep '\.alignItems\('         # Stack 上误用 .alignItems（应改 .alignContent）
   grep -nE 'showToast' <输出文件.ets> | grep -v 'try'                       # showToast 未包 try-catch
   ```

   Windows 无 grep 时：前三条和第五条用 `Select-String -Pattern '<同上正则>' <输出文件.ets>`；第四条用 `$t = Get-Content <输出文件.ets> -Raw; [regex]::Matches($t, 'Stack\(\)[\s\S]{0,800}') | Where-Object { $_.Value -match '\.alignItems\(' }`。命中即按 [arkui-patterns.md](references/arkui-patterns.md)「API 签名禁则」和「ArkUI 特有检查项」修复并复查；零命中再按 [build.md](references/build.md) 在已有工程验证编译。

## 交付

给出输出文件、主要改名及依据、锚定回算和保留项、交互清单、扫描结果和原名/新名映射表路径。协作模式说明“参考稿已润色，最终安装编译由主 skill 执行”；独立模式给出实际编译命令、完整日志位置及结论。使用占位图时附占位清单路径和待替换位置，不把占位图称为已补齐的真实素材。默认不要求预览器、模拟器、截图或多尺寸检查。
