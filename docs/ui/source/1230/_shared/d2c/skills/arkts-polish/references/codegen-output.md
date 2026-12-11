# codegen 产物长什么样

本 skill 的输入来自 new-figma-layout 的 `generatePartitionedArkUICode`。先认清它的固定模式，才知道哪些可以信、哪些要改、哪些不能碰。

## 目录

- 骨架 · 命名不是证据 · 可以当证据的
- ets 与 JSON 的样式位置溯源
- 保持内容与构图 · 系统栏 · 常见噪声
- 已经流式化的部分 · 还在 Stack + position 里的部分

## 骨架

```ts
@Entry
@Component
struct XxxPage {
  build() {
    Scroll() {
      Stack() {
          // 背景层
          this.BackgroundLayer()
          // 顶部状态栏
          this.StatusBar()
          this.ContentArea()
          this.ContentArea_1()
      }
        .width(W)
        .height(H)
        .backgroundColor("#111111")
        .clip(true)
    }
  }

  // #region 背景层
  @Builder
  BackgroundLayer() {
      Image($r('app.media.7_25970'))
        .width(617)
        .height(792)
      .position({ x: -128, y: 0 })
  }
  // #endregion
}
```

- 外层 `Scroll` 每一页都有，是生成器默认加的，不代表页面真的需要滚动。
- 根 `Stack` 的 `.width(W).height(H)` 默认等于设计画布尺寸；例外：codegen 识别并移除画布内系统 UI（状态栏/手势条 mock）时会同步压缩画布并整体平移坐标。例如 DSL 画布 360×792、内嵌 36vp 状态栏 mock 时，生成结果为 360×756，其余元素的 top 坐标整体 -36，手势条 mock 被直接删除。核对方法：对比 DSL 画布宽高与生成根容器宽高，差值就是被移除的系统区；此后所有生成坐标相对压缩后的画布，不能当作未平移的设计坐标使用。
- `build()` 里 `this.Xxx()` 的调用顺序就是叠放顺序，后调用的盖在先调用的上面。改名、加包装层都不能改变这个顺序。
- 每个 Builder 的根节点用 `.position({ x, y })` 定位，坐标相对根 `Stack`；发生过系统 UI 移除时相对的是压缩后的画布（见上条），不是原设计画布。

## 命名不是证据

Builder 名由 `detectRegionType` 决定，只看这块区域的纵向范围、节点数和节点类型：

| 判定条件 | 区域类型 | Builder 名 | 注释 |
|---|---|---|---|
| 背景节点 | background | `BackgroundLayer` | 背景层 |
| 顶边在 50vp 内，第一个节点不是 Image，且有 `hh:mm` 文字或不超过 3 个节点 | topBar | `StatusBar` | 顶部状态栏 |
| 底边进入底部 50vp，且只有一个 Image | gestureBar | `HomeIndicator` | 底部手势条 |
| 底边进入底部 50vp，其他情况 | bottomBar | `BottomBar` | 底部导航栏 |
| 只有一个宽 < 100、高 < 30 的 Image | indicator | `PageIndicator` | 页面指示器 |
| 含 Row/Column 且像图标网格 | appGrid | `AppGrid` | 应用图标区 |
| 高度 > 100 | card | `CardArea` | 卡片区域 |
| 其余 | content | `ContentArea` | 内容区域 |

同名第二次出现就加 `_1`、`_2`。规则假设页面是竖屏手机，所以名字经常是错的。以烟花页（横屏 792×360）为例：

| 生成的名字 | 实际内容 |
|---|---|
| `StatusBar` | 一块 616×360、整屏高的半透明蓝色矩形 |
| `HomeIndicator` | 一张 280×360 的整屏高图片 |
| `BottomBar` | 246×6、贴底居中的图片，这才是真正的手势条 |
| `ContentArea` | 792×56 的整宽顶栏图片 |
| `BottomBar_1` | 左侧竖排工具栏（AI 修图、动态、光圈）加「设为封面」按钮 |

下面这些同样不是证据：

- `_1`、`_2` 后缀：只说明撞了名。
- `// 背景层`、`// #region 内容区域`：和上表同一套词，同一页里会出现多个相同的 `#region`。
- 设计稿图层名，如 `组合 2`、`矩形 542885`、`蒙版`、`Group`：设计师没改过的默认名。
- `// @node 163:374318 组合 2` 里 octoId 后面的文字：design-diff 抄的图层名。有用的是 octoId 本身。
- 图片资源名，如 `app.media.7_26091`：只是节点 id。

## 可以当证据的

从强到弱：

1. 子树里的可见文字，如 `Text("设为封面")`、`Text("AI 修图")`。
2. 原始 JSON 中可核实的语义名；若实际输入另有带 `// @node <octoId>` 的走查报告，也可按节点 id 查证。不要把历史工具的 `diff-ai-polish.json` 或 `report.md` 当作必需输入，新主 skill 不要求生成它们。
3. 几何位置：贴顶整宽是顶栏，贴底居中的细条是手势条，铺满画布的是背景。
4. 都没有：用中性的位置名，如 `TopCenterImage`、`LeftPanel`，不编业务含义。

## ets 与 JSON 的样式位置溯源（索引式，不整读）

两种触发才查：发现位置/尺寸/边框/光晕等与设计不符，或源 ets 缺该样式描述时。源 ets 指扫描输入的原文件（如独立/codegen 直出的 `index.ets`、协作模式的 `initial.ets`）。源 ets 几何完整而再生成弄丢的（内容图变 `100%+Cover`、单边 inset 归零），按源码回改即止、不查 JSON；效果被 codegen 截断的（多重 boxShadow 只落一条、filter/虚化丢失）才查——唯一权威是**与源稿同目录的 `arkUIDSL.json`**，同目录其它 json（dsl.json、resource-map.json 等）不是查询对象；严禁以"生成代码即基线"放行截断。

查 `arkUIDSL.json` 禁止整文件通读，关键词直达：

1. **指纹检索**：拿已知线索 grep——octoId 数字（`349688`）、节点名、宽高值、**色值**（`247, 181, 1` 或 `#F7B501` 等价形式）、效果词（`boxShadow`/`filter`/`gradient`），只取行号。
2. **窗口阅读**：只读命中行 ±60 行；一问题一窗，不展开其它节点。
3. **bbox = [left, top, right, bottom]**：尺寸=差值；两 bbox 差=内嵌/对齐（白条 64..344 对光晕 56..352 → 内嵌 8/4）。
4. **换算**：`boxShadow` 逗号分层、逐层 1:1 还原（普通容器多阴影拆等形透明矩形，见 arkui-patterns.md）；`position/top/left` 是画布绝对坐标，先扣「系统栏」坐标基准再对 `meta.bbox` 核对。

交付前用效果词对 `arkUIDSL.json` grep 一遍出效果清单，逐项"已实现/登记偏差/待定"闭环，一次还原后不再回头查。

## 保持内容与构图

- 图片资源内容保持不变。`$r('app.media.<id>')` 可以改成语义名，但须同步创建对应图片文件、更新代码引用并保存旧名/新名映射，通过哈希核对；具体见[图片命名与映射](resource-names.md)。不能只改引用字符串。
- **合成图片**：设计稿里的一组元素可能被烘焙成一张图（代码里是没有子项的 `Image`，原稿里是带文字的组）。图里的按钮和文字是图片内容，不能拆出来，也不能按它们给这个 `Image` 起交互性的名字、按图片内容绑 onClick；交互判定见 [interaction.md](interaction.md)。
- **出血构图**：负坐标或超出画布的背景图，如 `.width(999).height(1287).position({ x: -103, y: -464 })`，是故意的裁切构图，靠根容器的 `.clip(true)` 裁掉多余部分。

## 系统栏

**任何页面的产物不得包含顶部系统状态栏（时间、信号、WiFi、电量）**——顶部状态栏一律由系统呈现；设计稿画了状态栏的，润色产物也必须删除，没有保留豁免。扫描器把 `hh:mm` 时间文字列为**阻断项**（退出码 1）：删除后用 `--allow text:` 登记放行，仅用户明确裁定时才可用 `--allow-add text:` 保留；"残留说明"不适用于状态栏内容。先从原始 JSON 和画布布局判断是否包含设计师绘制的系统手势条/状态栏，不按 Builder 名或单一尺寸删除。贴底、水平居中、不超过 8vp 高且大于 40vp 宽的图片只是候选；普通进度条、分隔线和业务控件可能有相同几何特征。

状态栏 mock 的候选特征：贴顶整宽、约 24~40vp 高、含 `hh:mm` 时间文本或信号/WiFi/电量图标组的行；是否属于系统 UI 以原始 JSON 为准。移动端页面一律不生成、不保留自己的状态栏。按 codegen 产物分两种情况处理：

- codegen 已移除状态栏 mock（DSL 画布宽高与生成根容器宽高不一致）：差值就是被裁掉的区间，把它登记为坐标基准（见「骨架」），润色时无需再处理，也不得对坐标做统一平移补偿。
- codegen 保留了状态栏 mock（根容器宽高等于 DSL 画布、顶部仍是状态栏候选行）：确证后润色时删除该区域（独立 Builder 或流式行），连同时间文字与图标引用一起消失；不画任何替代状态栏，顶部避让交给宿主的安全区方案（见 relative-layout.md「根容器和安全区」与 adaptive-layout.md E 节），不做常数平移补偿。

主 skill 的初始出码会尝试用 `removeGestureBars` 清除已识别手势条，避免重复处理。如果仍发现确证为系统绘制内容的胶囊条，可删除该独立 Builder 或流式末尾节点，保持其他子项不变；把确实消失的资源名传给扫描脚本：

```bash
# 仅删手势条
<node> <本 skill 目录>/scripts/scan.mjs <原文件.ets> <输出文件.ets> --allow 7_26175
# 删状态栏：被删图标名 + text: 时间文字
<node> <本 skill 目录>/scripts/scan.mjs <原文件.ets> <输出文件.ets> --allow 13_455,13_483,13_441,13_426,text:08:08
```

`--allow` 只放行这次已核实的系统 UI 删除（手势条/状态栏图片和 `text:` 时间文字），不能用来放行普通图片或普通文字丢失。合成底图改写为 `backgroundColor` 等材料转写确需删除普通图片时，走 `--allow-drop` 材料转写登记——先在命名计划 `dropped` 声明，登记格式与采样校验以 [SKILL.md](../SKILL.md)「契约扫描与登记」为准，该通道同样不得放行业务内容图片。没有独立删除边界或证据不足时保留并说明——但时间文字属扫描器阻断项，保留它必须 `--allow-add text:` 登记，不允许只写说明。用户明确要求在页面内恢复状态栏等系统 UI 时，属用户裁定项：用 `--allow-add res:图片名,text:时间文字` 逐条登记新增放行；默认无恢复豁免，该参数不构成对上述删除规则的放宽。画布是整屏还是安全区坐标另行核实，见 [relative-layout.md](relative-layout.md)，不能由“有手势条”直接推导为必须修改宿主窗口。

## 常见噪声

| 噪声 | 例子 | 处理 |
|---|---|---|
| 浮点误差 | `-2.180000000000007`、`350.49999999999994` | 取两位小数 |
| 空包装 | `Column() { Image(...).width(246).height(6) }.alignItems(HorizontalAlign.Center).width(246).height(6).position(...)` | 容器和唯一子项一样大、没有自身样式时去掉容器，把 `.position()` 移到子项上 |
| 量出来的文字宽度 | `Text("设为封面").width(56)` | 能证明基准构图不变时，考虑 `.constraintSize({ minWidth: 56 })` |
| 文字壳的定宽 | `Column() { Text("…") }.width(168)`（气泡/标签/chip 等带背景包文案） | 壳的定宽是测量值：去 width、保 padding/背景，`.constraintSize({ maxWidth: 可用宽 })` 封顶换行；禁壳 minWidth 保底＋子级 `width('100%')` 组合（见 [relative-layout.md](relative-layout.md)「文字壳容器」） |
| 系统组件融合模板 | `ToolBar(activateIndex, toolBarList)` + `@State toolBarList` 4×`sys.media.ohos_ic_public_share`、`Button('toast of the TOPMOST type')` 演示按钮、menuItems 默认 `circle_dashed` | D2C 组件识别注入的模板默认值，dsl 无对应内容；与 DSL 视觉行并存即双重转写（模板层悬浮遮挡）。二选一：语义不符整层删模板（组件+@State+import，视觉行保留），语义匹配逐项换稿内真值；判定与登记见 [interaction.md](interaction.md)「系统组件融合的双重转写」 |

## 已经流式化的部分

带 `space`、`padding`、`justifyContent`、`alignItems` 的 `Row`/`Column` 子树，是 codegen 在 stage 9–14 推断出方向、间距和对齐之后判定可以流式的。保留结构，只处理里面的噪声和文字宽度。流式根 Column 的子项定位同样是烘焙坐标：子项的 `margin({ left: N })`、`constraintSize({ minWidth: 设计文本框宽 })` 和外层包装 `Column().alignItems(...).width(画布宽)` 分别对应画布 x=N、文本框宽和居中意图；润色时对这些子项同样过 relative-layout.md 的锚定判定表与基准回算，流式根容器的对齐轴按判定结论显式声明，不依赖默认值。

## 还在 Stack + position 里的部分

codegen 在 stage 12 做过 flex 可行性判断，判为不能流式的容器降回了绝对定位。降级原因记在 pipeline 内部的 `hintConflicts` 里，不会写进 `.ets`，所以从代码上看不出哪些是刻意保留的。一律当作刻意保留：不改容器类型，只改锚定方式。
