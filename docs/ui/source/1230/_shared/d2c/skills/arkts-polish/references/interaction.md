# 交互语义补全

设计稿 DSL 只携带视觉数据，不携带事件，codegen 产物因此没有任何交互。润色稿在视觉还原之上补**示意级交互**：可点击 + 按压回弹 + 点击后按语义给出 toast 提示。只做反馈，不做真实业务——路由跳转、数据操作、状态切换（如页签高亮迁移）默认仍由主 skill 第 5 步实现。两个例外已标准化：**开关行默认必须绑定示意开关状态**（见「开关行绑定（标准）」）；用户明确要求选中态等视觉反馈时，按「选中态高亮（扩展模式）」一节登记偏离后一并交付。

## 目录

- 判定：什么元素加交互 · 按压反馈（契约安全，默认加） · 开关行绑定（标准）
- 提示文案 · 多页工程的真实导航边界 · 系统组件融合的双重转写
- 代码规范 · 选中态高亮（扩展模式，仅用户明确要求时）
- 交互清单 · 验收

## 判定：什么元素加交互

证据优先级沿用 [codegen-output.md](codegen-output.md)「可以当证据的」：可见文字最硬，几何特征次之，图层名不算。满足任一分类特征且证据充分的才加；**宁可少加，不凭空造语义**。

| 类别 | 判定特征 | onClick 挂载点 |
|---|---|---|
| 页签 | 横向相邻 2–5 个等高小组件组成一组，通常带当前态指示（下划线、高亮底）；或可见文字为短名词标签 | 每个页签项的容器 |
| 按钮 | 带底色/描边/胶囊的容器，文字是动词或动宾（「添加」「新建」「完成」「立即开启」等）；无文字时需有按钮形几何 | 按钮整个可点击区（视觉热区） |
| 列表行 | `ComposeListItem` 等系统组件、或纵向重复 ≥2 的等行高结构 | 每一行组件实例 |
| 开关行 | 列表行右侧带 `operateItem.switch`（`isCheck`）或独立 `Toggle` 的行 | 不绑 onClick，按「开关行绑定（标准）」绑 `onChange` |
| 卡片 | 带圆角背景的整块区域，内含标题/副文本且暗示可进入（整卡箭头、说明文字） | 卡片根节点 |
| 链接/详情入口 | 文字与右箭头图标（chevron）的组合 | 文字 + 图标整体 |
| 图标按钮 | 单独成区的小尺寸 Image（一般 < 64×64），位于标题栏、工具行、行尾，语义名可考（如「更多」「二维码」） | 该 Image |

**不添加**的情形：

- 纯装饰图、背景图、氛围光斑、手势条候选图；
- 烘焙合成图：`Image` 内容里画着的“按钮”是像素不是组件，不能按图片内容绑 onClick（见 [codegen-output.md](codegen-output.md)「合成图片」）；若该区域另有可见文字证据，交互挂在**包裹它的容器**上，而不是给 Image 编造语义；
- 原稿是纯视觉 `isCheck: true/false`（codegen 无事件）的开关行**必须**按「开关行绑定（标准）」绑 `onChange`，不允许静默保留纯静态开关；`EditableTitleBar` 菜单项等其他系统组件自带交互的不叠 onClick，在交互清单里记"系统组件自带交互，不重复提示"；
- 证据不足、语义存疑的元素一律不加，并写进保留项。

叠放在一起的多个兄弟 Builder 组成同一个交互元素（按钮底板、按钮辉光、按钮文字分属不同 Builder）时，onClick 绑在**视觉最上层且尺寸等于热区**的那一个；不要绑在铺满整行的透明包装层上，避免热区失真。透明包装层须带 `.hitTestBehavior(HitTestMode.Transparent)`，防止挡住相邻交互元素（见 [relative-layout.md](relative-layout.md)）。

## 按压反馈（契约安全，默认加）

示意交互不止 toast：每个挂了 onClick 的交互根节点，在 `.onClick` 之前追加通用属性 `.clickEffect({ level: ClickEffectLevel.LIGHT })`（API 10+，LIGHT 默认回弹缩放 0.90，官方文档「点击回弹效果」）。它不引入 @State、状态分支或可见文字变化，不影响任何契约项，直接缓解"点了没反应"的观感。注意：

- 只加在能响应点击、尺寸固定的节点上；被遮挡、disabled 或尺寸动态变化的组件不生效或不建议；
- 挂载点与 onClick 同节点（视觉最上层的热区节点），透明包装层上不加。

## 提示文案

文案必须来自稿内证据（组件可见文字或经核实的语义命名），模板统一，末尾带「（示意）」区分于真实业务：

| 类别 | 模板 | 示例 |
|---|---|---|
| 页签 | `已切换到「X」页签（示意）` | `已切换到「频道」页签（示意）` |
| 按钮 | `X（示意）`，X 为按钮文字；无文字时用语义名 | `添加第一件藏品（示意）` |
| 列表行（chevron/带值行） | `打开「主文本」（示意）` | `打开「业务与隐私的声明」（示意）` |
| 列表行（开关行） | `已开启「主文本」（示意）` / `已关闭「主文本」（示意）`，X 为该行主文本 | `已开启「定时开启」（示意）` |
| 卡片 | `进入「标题」（示意）` | `进入「收藏家」（示意）` |
| 链接/详情 | `查看「文字」（示意）` | `查看「收集的个人信息清单」（示意）` |
| 图标按钮 | `X（示意）`，X 为图标语义名 | `更多（示意）` |

同一页出现多个同类行时逐行使用各自的主文本，不用同一个文案敷衍。

## 开关行绑定（标准）

带开关的行（列表行右侧 `operateItem.switch` 写着静态 `isCheck: true/false`，或独立 `Toggle`）不允许只做静态视觉还原——静态开关点不动、翻不了，是典型观感缺陷。默认按下述绑定示意级开关状态：

- 每个开关行新增一个布尔 `@State`（命名取该行主文本语义，如 `@State isMuted: boolean = true`），初值取原稿 `isCheck`，拨动开关即刷新；
- `ComposeListItem` 用官方 `OperateCheck` 绑定（`isCheck`/`onChange` 均 API 11+）：`switch: { isCheck: this.isMuted, onChange: (value: boolean) => { this.hintTap(value ? '已开启"静音"（示意）' : '已关闭"静音"（示意）'); } }`；独立 `Toggle` 用组件 `.onChange((isOn: boolean) => ...)`；
- 回调用参数值/属性三元选 toast 文案，不写 `if (this.` 状态分支；文案按上表「列表行（开关行）」模板；
- 开关组件自带按压滑动反馈，按需叠加 `.clickEffect`，**不挂 `onClick`**；
- 新增 `@State` 属登记偏离：交付登记"开关行绑定：@State 0→N"，`scan.mjs <原> <新> --allow-state 字段1,字段2` 放行这些新增；原稿已有 `@State` 仍不得删除。

## 多页工程的真实导航边界

工程内 `main_pages.json` 注册了两个及以上页面时，导航语义可从工程核实的图标按钮允许执行真实路由，不再降级为 toast：

- 返回类图标按钮执行 `router.back()`，前提是工程内同时交付了到达本页的 `router.pushUrl` 挂点（入口与返回成对出现，否则维持示意边界）；
- 入口类图标按钮执行 `router.pushUrl({ url: '<已注册页面路径>' })`，目标页必须已在 `main_pages.json` 注册；
- 执行真实路由的节点同样叠加 `.clickEffect`，但不再补「（示意）」toast；
- 未注册目标、跨应用或依赖服务端的跳转仍守示意边界，不得编造路由。

登记偏离时注明「真实导航：onClick 成对交付（入口/返回）」，逐项可核。

## 系统组件融合的双重转写（模板默认值 / 演示按钮）

D2C 组件识别阶段会把疑似系统组件的区域融合成 ArkUI 系统组件（证据：`arkUIDSL.json` 节点的 `componentName`，如 `ToolBar`、`EditableTitleBar`），并注入**演示模板默认值**：`ToolBar(activateIndex, toolBarList)` 配 `@State toolBarList` 4×`$r('sys.media.ohos_ic_public_share')`、menuItems 默认 `sys.symbol.circle_dashed`、提示区用 `Button('toast of the TOPMOST type')` 英文占位按钮。这些值在 `dsl.json` 里对不上任何设计内容，却都是合法 ArkTS，原稿 `index.ets` 又同构保留——契约对比因此一致，缺陷以两种形式漏出：

- **双重转写**：同容器内系统组件模板层与 DSL 视觉转写行并存，模板浮在真实内容上方（如聊天输入栏上浮 4 个 share 图标遮挡输入框）；
- **演示件顶替设计 UI**：设计稿的真实提示胶囊被换成英文演示按钮。

识别证据链：构造参数里的模板字面量（`ohos_ic_public_share`、`'toast of the TOPMOST type'`）→ `dsl.json` 对应区域只有视觉内容、无该系统组件语义 → `arkUIDSL.json` 的 `componentName` 指认融合来源；三者齐即可定性，不看 Builder 名。

处理二选一，同容器不允许模板层与视觉转写行并存：

1. **语义不符 → 整层删模板层**：系统组件节点、模板 `@State`、对应 import 一并删除，DSL 视觉行原样保留（胶囊样式移挂到视觉行链上）。登记：`@State` 走 `--allow-drop state.字段名:理由`；`sys.media.*` 随模板删除同通道原样登记（无本地素材，不做采样校验）。
2. **语义匹配 → 逐项替换默认值**：menuItems 等插槽用稿内真实图标/文案（如 `app.media.title_more_icon`），副标题等纯文本收编进组件属性，替换后不留任何模板默认。

确属设计内容（如设计稿真画了分享工具栏）才 `--allow-template "理由"` 登记放行。

**toast 演示按钮的真值还原**：占位按钮不是设计 UI，真实形态在 `dsl.json` 的 Toast 组件（背景色含 alpha、背景模糊、圆角、阴影、真实中文文案、stackPadding）。按真值改写为提示胶囊（带背景的容器包 `Text`），样式逐项取自 dsl——背景 `#AARRGGBB` 直接转写并同时配 `.backdropBlur(半径)`，文案用设计稿中文。交互照常：`.clickEffect` + `.onClick(() => this.hintTap('设计稿文案'))`。登记三件套：英文占位文字删除 `--allow text:`、设计真实文案恢复 `--allow-add text:`、onClick 一减一增即持平。

`scan.mjs` 硬门「系统组件模板」检测 `ohos_ic_public_share` 模板字面量与 `ToolBar` 同容器双重转写；命中先按上面二选一修稿，登记豁免只有 `--allow-template`。

## 代码规范

提示统一走一个私有方法，成页结构如下（只示意与本文件相关的部分）：

```ts
@Entry
@Component
struct XxxPage {
  // 示意交互的统一提示出口；真实业务提示仍由主 skill 决定。
  // 禁用已废弃的 promptAction 顶层 API（promptAction.showToast 产生 deprecation WARN，且引入多余 import）
  // showToast 在 ArkTS 严格模式下标注为 throws，必须 try-catch，否则编译 WARN
  private hintTap(message: string) {
    try {
      this.getUIContext().getPromptAction().showToast({ message, duration: 2000 });
    } catch (e) {
    }
  }

  // #region 按钮
  @Builder
  AddButton() {
    Row() {
      Text("添加第一件藏品")
        // …原样式链保持不变…
    }
    .width('100%')           // 锚定改写产物，见 relative-layout.md
    .backgroundColor("#DFA222")
    // …其余修饰保持原样…
    .clickEffect({ level: ClickEffectLevel.LIGHT })
    .onClick(() => { this.hintTap('添加第一件藏品（示意）'); })
  }
  // #endregion
}
```

- `onClick` 追加在交互元素修饰链的**末尾**，不改动原链中的任何属性与顺序；
- `.onClick` 回调体内只调用 `this.hintTap(...)`，不引入路由跳转或数据操作，不写 `if (this.` 状态分支——契约扫描要求状态分支数与原稿一致、`@State` 除「开关行绑定」与扩展模式登记的新增（`--allow-state` 放行）外与原稿一致；
- toast 文案写在 `showToast` 参数里（统一经 `this.getUIContext().getPromptAction()` 调用，不再 import `promptAction`），不会构成 `Text("...")` 可见文字，不受可见文字契约限制；
- 原稿已有的 `onClick` 一律原样保留，不改写其回调，也不叠加提示。

## 选中态高亮（扩展模式，仅用户明确要求时）

toast 只解决"可感知"，标签点完没有任何视觉痕迹同样会被当成缺陷。用户明确给出原话（如"被点击的标签要有样式"）时开启本模式，登记为**有意偏离**后实施：

- 每组互斥的可选项配一个 `@State` 索引字段（如 `@State selectedHistoryTag: number = -1`），同组互斥、再次点击不取消，语义与"已选择"toast 对齐；
- 选中样式用**属性级三元**插在原样式链之后、`.clickEffect`/`.onClick` 之前，ELSE 分支必须等于原稿样式（`Color.Transparent` 或原色值），保证未选中时构图逐像素还原；
- **禁止**用 padding/width/margin 表达选中——会挪动 `SpaceBetween` 分布、破坏构图；推荐 `backgroundColor` + `borderRadius` + `.animation({ duration: 150 })`；
- 写状态只用属性三元、不引入 `if (this.` 状态分支，契约上只新增 @State 一项偏离（0→N）；
- `.onClick` 回调改为先设索引、再保留原 toast 文案，两件事在同一回调里完成；
- 选中样式经 `@Builder` 按值实参传入不随状态刷新：实参只传 key 或组标识，在 builder 体内用组件方法读取 `@State` 计算样式；`string` 与 `Resource` 不混用于同一三元表达式，推荐用返回 `ResourceColor` 的组件方法承载；
- 交付必须登记"扩展模式偏离：@State 0→N"并引用用户原话；`scan.mjs` 会如实显示 `@State 不一致`，这是预期偏离，既不用修复糊弄、也不得静默混入。

## 交互清单

补交互时同步登记，随交付输出（协作模式并入既有 report，独立模式存同目录 `interaction-list.md`）：

| Builder/元素 | 证据 | 类别 | 提示语 |
|---|---|---|---|
| `AddButton` | `Text("添加第一件藏品")` + 胶囊底色 | 按钮 | 添加第一件藏品（示意） |
| `PrivacyRow` | `ComposeListItem` 主文本「业务与隐私的声明」+ chevron | 列表行 | 打开「业务与隐私的声明」（示意） |
| `MuteRow` | `operateItem.switch`（静态 `isCheck: false`，主文本「静音」） | 开关行 | 已开启「静音」（示意）/ 已关闭「静音」（示意） |

逐项可核：每个 onClick 都能指到稿内证据；无法指向证据的列不存在。

## 验收

- 每个登记的交互元素按压有回弹、点击后出现对应 toast，约 2 秒自动消失，不遮挡关键内容；
- 原稿已有的 onClick 与回调行为逐字节未动；
- 新增包装层不挡点：相邻两个交互元素互不影响命中；
- `scan.mjs` 契约通过：`onClick 数量` 只增不减，`状态分支数`/`可见文字`/`@region` 完全一致，`@State` 除「开关行绑定」与扩展模式经 `--allow-state` 登记的新增外完全一致，登记偏离逐项能指向稿内证据或用户原话；人工复核回调内容与提示文案证据链。