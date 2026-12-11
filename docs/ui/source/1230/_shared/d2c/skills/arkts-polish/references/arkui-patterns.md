# ArkUI 模式和常见问题

重构 ArkTS/ArkUI 时阅读本参考。遵循项目当前 SDK 版本和已有写法；其中的代码标识符用于说明关系，不代表可以直接引入项目不支持的 API。

## 目录

- 布局模型检查 · 状态和数据所有权 · Builder 和组件
- Styles、常量和重复代码 · ArkUI 特有检查项 · API 签名禁则
- 资源和无障碍 · 颜色令牌与深浅色模式 · 复组拍平与背景虚化的恢复

## 布局模型检查

把 Modifier 链当作布局模型的一部分来检查：

- 父容器的尺寸和对齐方式决定子项的 `width`、`height`、`layoutWeight` 和约束如何生效；
- `Stack` 子项处于同一平面，不要仅为了模拟纵向排列就把普通内容放进 `Stack`；
- `position()` 让元素脱离普通布局，适合真实叠层或按坐标构图。`offset()` 改变视觉位置但保留正常测量；如果把两者混用来弥补缺少的布局关系，应视为警告；
- `layoutWeight` 会参与父容器空间竞争，不要给所有子项都加，也不要给必须保持固有尺寸的子项加；
- `minWidth`/`minHeight` 和最大约束会影响文本、列表和滚动链，要确认约束由哪个祖先负责；
  **禁止**使用 `.minHeight()`/`.minWidth()`/`.maxHeight()`/`.maxWidth()` 链式简写——这些不是 `CommonAttribute` 的属性方法，编译报错。统一使用 `.constraintSize({ minHeight: value, minWidth: value, maxHeight: value, maxWidth: value })` 表达最小/最大约束；
- Modifier 顺序可能影响裁切、命中测试、背景、边框、阴影和材质效果。除非顺序本身是缺陷，不要随意移动已有顺序。

明确检查 `Row`/`Column` 的对齐轴：`Column` 主要控制水平方向，`Row` 主要控制垂直方向，`Stack` 还涉及内容对齐和子项对齐。一个看似居中的子项，可能由父容器、子项对齐或坐标实现；编辑前先找出真正负责的关系。典型失效模式：子项的 `margin-left` 按画布绝对坐标书写，而父容器依赖默认 `HorizontalAlign.Center` 或在放开画布后变为 Center——元素整体漂向屏幕中部，同组兄弟间出现恒定错位。文本的 `textAlign` 只决定文本框内部字形对齐，不决定文本框在父容器中的位置；定位问题必须在负责该关系的父容器处修复。

## 状态和数据所有权

使用当前架构支持的最小响应式机制：

- `@State`：组件拥有的本地 UI 状态；
- `@Prop`/`@Link`：父子状态流，或项目已有的观察模型；
- `@Provide`/`@Consume` 或存储装饰器：仅在应用已经采用共享状态时使用；
- 普通常量、不可变数据和 helper：不驱动渲染的值。

不要把每个字段都改成 `@State`。只有变化必须触发当前视图或依赖视图更新时，才使用响应式状态。列表和标签应从同一个源状态派生，不要维护互相可能冲突的可变副本。

列表项、页签或编辑器需要回看时，优先使用现有数据中的稳定内部 key。不要在数据已有更好标识时用可变标签、日期文本或当前数组索引推导身份。如果源代码无法建立关系，应保留这种不确定性，不要把一条详情复制给所有项目。

## Builder 和组件

使用 `@Builder` 表达有明确含义的局部区域或重复渲染结构，让主页面更容易理解。只有存在独立状态边界、可复用业务区域，或子树足够复杂且有清晰契约时，才使用组件。简单的 `Text`、图标或一次性 Modifier 链保持内联，不要抽取大量琐碎包装。

有意义的边界应由 UI 证据支持，例如 `SearchToolbar`、`UserProfileSection` 或 `NotificationPreview`。不要使用暗示了未知业务的名称。只传入该区域需要的数据和回调，不要把无关的全局状态藏进 Builder。

## Styles、常量和重复代码

当值或 Modifier 集合重复且具有稳定含义时，使用 `@Styles`、helper 或命名常量。孤立值如果抽取后更难理解，就保留内联。把设计值和业务数据分开。只有抽象结果比重复代码更容易读懂时，才消除重复。

不要把整理代码顺便变成列表排序、记录去重、文本规范化或初始状态修改。UI 重复不代表业务数据可以合并。

## ArkUI 特有检查项

重点检查以下具体问题：

- **`Stack` 不支持 `.alignItems()`，`Row`/`Column` 不支持 `.alignContent()`。** 二者互斥，混淆即编译报错：
  - `StackAttribute` 没有 `alignItems` → 报 `Property 'alignItems' does not exist on type 'StackAttribute'`。Stack 子项对齐只用 `.alignContent(Alignment.Xxx)`（如 `Alignment.TopStart`、`Alignment.Center`）。映射关系为 `HorizontalAlign.Start → Alignment.TopStart`、`HorizontalAlign.Center → Alignment.Center`、`HorizontalAlign.End → Alignment.TopEnd`（垂直方向同理 `VerticalAlign.Top → Alignment.TopStart` 等）。
  - `ColumnAttribute`/`RowAttribute` 没有 `alignContent` → 报 `Property 'alignContent' does not exist on type 'ColumnAttribute'`。Column/Row 子项对齐只用 `.alignItems()`（Column 用 `HorizontalAlign`，Row 用 `VerticalAlign`）。
  - 改写容器时必须逐项核查：`Stack` 上的 `.alignItems()` 改 `.alignContent()`，`Column`/`Row` 上的 `.alignContent()` 改 `.alignItems()`；不可双向混用。
- **`showToast` 可能抛异常，必须 try-catch。** `this.getUIContext().getPromptAction().showToast(...)` 在 ArkTS 严格模式下被标注为 `throws`，不包裹 try-catch 会产生编译 WARN（`Function may throw exceptions. Special handling is required.`）甚至阻断编译。统一用 `try { this.getUIContext().getPromptAction().showToast({ message, duration }) } catch (e) { }` 包裹，catch 块留空即可。
- `Row` 或 `Column` 使用了错误的对齐轴，或者 Spacer 把必需操作推到屏幕外；
- 弹性子项没有收缩空间，文本撑开 Row 并裁切操作按钮；
- `Stack` 内容依靠偶然坐标对齐，而不是明确的锚点；
- `Scroll`/`List` 所在祖先没有可用高度约束；
- 列表项内部子项使用固定宽高，导致列表无法适应；
- `ConstraintSize` 最小值大于可用区域；
- 安全区 padding 或扩展缺失、应用到了错误边缘，或被计算了两次；
- 固定头部/底部遮挡滚动内容；
- `position()` 和 `offset()` 混用但没有明确布局理由；
- 图片宽高破坏了原始比例；
- 移动 Modifier 后改变了裁切、阴影、命中测试或材质效果；
- 同一分组兄弟节点水平定位机制不一致（部分靠包装层居中、部分靠画布坐标 margin）；
- 容器未显式声明对齐轴，子项实际按默认 Center 排布但内容按左对齐设计；
- 通用属性 `shadow` 仅接受单个 `ShadowOptions | ShadowStyle`，数组形只有 `Text`/`Span` 支持；设计稿多重 boxShadow 落地时须拆成多个等尺寸透明矩形各挂一层 shadow 叠加（层序按 boxShadow 列表），不得给普通容器传数组。
- `boxShadow` 逗号串逐层拆解时先分族：**外投影层**按上条拆等形透明矩形；**inset 内辉光层**拆矩形法无效（组件内阴影无 API `ShadowOptions` 无 inset），玻璃底发丝线族转 `.border({ width: 1, color: 均值等效色 })`——等效色取显性白边 (上白α+下白α)/2 换 16 进制（实测两族：圆钮/FAB 上白 .6/下白 .3 → `#73FFFFFF`；筛选 chip 上白 .6/下白 .4 → `#80FFFFFF`）；侧边暗线 α≤.25 与大半径内暗晕 α≤.06 视觉弱，并入玻璃底登记省略；drop 层数值原样保留不动。
- `octoType: "SUPPOSITIONAL"` 的空样式层是管线推断层（典型如 chip 提亮覆盖 `#14FFFFFF`）：优先按 html 参考口径**合并进宿主单层背景**（html 常已合并为 `rgba(255,255,255,0.08)` 一层）；若保留分层，覆盖层**必须继承宿主 borderRadius**——无圆角方角层叠在圆角玻璃上会穿透宿主圆角，症状是"个别元素圆角不对"。

应在负责该关系的父容器处修复问题，不要用任意屏幕宽度分支掩盖问题。

## API 签名禁则

润色禁止引入以下用法；已有代码出现时必须修复（编译前预检命令见 SKILL.md 执行第 5 步，错误特征见 build.md 修复表）：

- **滚动容器构造参数只接受控制器。** `Scroll` 签名为 `Scroll(content, scroller?: Scroller)`——构造参数禁止传 `ScrollDirection` 等方向枚举（编译报 `Argument of type 'ScrollDirection' is not assignable to parameter of type 'Scroller'`）。方向用属性表达：`.scrollable(ScrollDirection.Horizontal)` / `.scrollable(ScrollDirection.Vertical)`；`Scroll` 内放 `Row`（横向）或 `Column`（纵向）时方向由内容布局自然决定，无需额外参数。修复既有错误时改回 `Scroll()` 并保留已有 `.scrollable()` 属性。`List`、`Grid`、`Swiper` 同理：构造参数只接受控制器或选项对象，不接受方向枚举。
- **滚动条枚举是 `BarState`，不是 `BarStyle`。** `.scrollBar(value: BarState)` 只接受 `BarState`（`Off`/`On`/`Auto`/`Loading`，声明于 `common.d.ts`）。`BarStyle` 是 Navigation 标题栏/工具栏布局枚举（`STANDARD`/`STACK`/`SAFE_AREA_PADDING`，API 12 起，声明于 `navigation.d.ts`）——两者同属 SDK 全局环境声明，近形名能通过标识符解析，只在成员检查处报 `Property 'Off' does not exist on type 'typeof BarStyle'`。修复：`.scrollBar(BarState.Off)`（或按需 `On`/`Auto`）；`Scroll` 默认即 `BarState.Auto`，无滚动条证据时直接删除该行。同理核对其他枚举成员名，禁止凭记忆补全 SDK 标识符。
- **禁用已废弃的 `promptAction` 顶层 API。** Toast 一律 `this.getUIContext().getPromptAction().showToast({ message, duration })`；其他提示类能力同样经 `this.getUIContext().getPromptAction()` 调用。修复后删除不再使用的 `import { promptAction } from '@kit.ArkUI';`，不留未使用 import。
- **`showToast` 调用必须 try-catch。** ArkTS 严格模式将 `showToast` 标注为 `throws`，不包裹 try-catch 产生编译 WARN。调用方式：`try { this.getUIContext().getPromptAction().showToast({ message, duration: 2000 }) } catch (e) { }`，catch 块留空。
- **Swiper 指示器属性按实际 API 签名书写，禁止凭记忆编造。** `DotIndicator` 没有 `itemSize`/`selectedItemSize` 属性——编译报 `Property 'itemSize' does not exist on type 'DotIndicator'`。正确属性为四个独立维度：`.itemWidth(number)`、`.itemHeight(number)`、`.selectedItemWidth(number)`、`.selectedItemHeight(number)`；正圆点时四值相等。`DigitIndicator` 同理按 SDK 签名逐项核对，禁止使用未声明的简化属性名。

## 资源和无障碍

保持 `$r()` 调用、资源 ID、字体和图片路径不变。资源缺失或 SDK 资源无法解析时，保留引用并说明。只有当目标元素和含义都明确，且不会改变视觉或业务契约时，才增加无障碍文本、分组或级别；不要根据猜测生成标签。

## 颜色令牌与深浅色模式

`$r('sys.color.*')` 是跟随应用 colorMode 的动态取值，不是固定色。设计稿为深色主题（深底白字、令牌字面值与 HarmonyOS dark 标准取值一致、HTML 预览使用 `--harmonyos-dark-*` 变量）而宿主跑在浅色模式时，模式敏感令牌会解析成等强度的反色，症状是“个别文字与设计稿黑白颠倒”。

1. **逐个盘点模式敏感性。** `font_on_primary` 等 on 系令牌两模式恒定；`font_primary`、`font_secondary` 等随模式翻转。只有全部 `sys.color` 引用都模式稳定时，才可容忍宿主任意模式。
2. **存在模式敏感令牌时钉死宿主模式。** 深色设计在宿主 Ability 设 `setColorMode(COLOR_MODE_DARK)`；脚手架默认 `COLOR_MODE_NOT_SET` 跟随系统，正是本坑来源。
3. **禁止在页面内换 token 或硬编码字面色。** scan 契约把 sys 引用作为资源跟踪，替换或删除即“资源引用 N→N−1”拦截；改宿主模式可让令牌名与设计字面值双双还原。
4. **静态门禁全盲，须实机核对。** scan、arkts_check、编译均无法发现模式解析漂移，交付前必须真机核对模式敏感令牌的实际渲染色。

## 蒙版组与占位色的识别

dsl 里的"蒙版"组（mask GROUP、alpha 渐变遮罩矩形）出码时语义常被误译：蒙版下层的实色板材（如黑面板 `#000000`）整块丢失，而蒙版矩形渐变 stops 里的占位色（典型 196,196,196 → `#C4C4C4`）被当作实心可见背景照抄——dsl 中并不存在任何实心浅灰块，代码里凭空出现的此类色一律视为出码占位产物。症状是"设计稿底部深色面板，代码里没有背景或只有一块刺眼浅灰"。

1. **溯源蒙版组取实色。** 码中遇到来源不明的浅灰/白灰实心背景且 dsl 无对应实心填色节点时，回溯 dsl 同区域：优先找"蒙版/mask"命名 GROUP 及其 children——可见背景取被蒙版遮盖的**底层实色矩形**（`background_color.type = "color"` 的实色 alpha=1 板材），而非蒙版 stops 色。
2. **alpha 曲线等效转写 `.linearGradient`。** 蒙版渐变 stops（如 0→4% 淡入、91%→100% 淡出）按比例映射为 `.linearGradient({ direction: GradientDirection.Bottom, colors: [["#00000000", 0], ["#FF000000", 0.04], ["#FF000000", 0.91], ["#00000000", 1]] })` 柔边；转写后**不得再保留同链不透明 `.backgroundColor`**——实色会从渐变透明段透出，柔边失效。
3. **占位色一律替换不沿用。** 无法溯源到 dsl 实色的颜色字面量（如 `#C4C4C4`）禁止沿用——采样设计稿渲染图（PNG 多点）或 dsl 填色取真值，随材料转写通道登记。

## 复组拍平与背景虚化的恢复

arkUIDSL.json 节点带 `octoImageSource: "composite"` 时，它是复组拍平产物：DSL 只剩几何与 src，其上游设计（dsl.json 同名复合组 children）中的活效果——`filter: { type: "background", value: N }` 背景虚化、逐层阴影——不随行。背景虚化是"实时作用在其下内容"的效果，静态导出必然丢失（填充/阴影参与像素合成、对底层的动态模糊烘不进；但合成形态可能是不透明实景而非透底纱，处置见规则 2 的 alpha 判定分支）；症状是"设计稿该区虚化/毛玻璃，成品却通透锐利"。这不是 ArkTS 语法限制：`.backdropBlur(N)` 完整可用，同稿简单节点的 backdropFilter 都能正常落地。

1. **拍平节点一律回溯源 DSL 核对效果。** 凡 `octoImageSource: composite` 节点，到 dsl.json 找同名复合组，逐一读取 children 的 box、library_style、filter，确认除填充/阴影外是否携带背景虚化等活效果。
2. **恢复用透明虚化遮罩，不改资产、不给整图 blur；遮罩是否补填色，先像素采样拍平 PNG 判定。** 按 dsl 各层 box（页面绝对坐标，减宿主容器基点换算相对位置）逐层重建：`borderRadius` 塑形 + `backdropBlur(N)`，再采样 PNG 材料区内圈的 alpha 分支：**A≥250 实底**＝材料层被合成成不透明实景、dsl 填充未存续——贴片以 `.opacity(0.1)` 压成残影（保暗环/晕影微结构；上机后可微调 0.05/0），各遮罩补 dsl 材料填充色（如白 α0.05→`#0DFFFFFF`）逐层恢复"虚化其下→覆色纱"栈序；例外：贴片同图混有须保持锐利的图形/文字时不可整片压制——登记素材级残留，重切须用户批准。**A≈13 透纱**＝填充已烘进像素——遮罩不补 `backgroundColor`，再填即加倍。给整张资产 `.blur()` 的禁令不变：会把本应锐利的部分一并虚化。
3. **遮罩层序=设计子序，作用域=其下内容。** backdropBlur 虚化执行时位于其下的全部已绘制内容：资产上方还有应保持锐利的内容层时（如贴纸图形），遮罩放内容层之下、资产之上；纯材料复组（资产即材料本体）则遮罩按设计子序叠在资产之上，多层依次累加，恢复同心逐层加深语义。
4. **遮罩一律 `hitTestBehavior(HitTestMode.None)`。** 装饰性虚化无交互语义，按"装饰层不得拦截触摸"规则逐节点豁免。
