# 从设计导出到交付 HTML：转换示例

这些示例来自设计导出页面的改造与实际失败复查，描述布局关系和可观察结果，不要求新页面复用某个业务、类名或尺寸。无需原始样例文件也能使用本 skill。

其中侧栏、双栏和桌面画布均为局部示例；根据目标端选用，不直接套到移动页面。移动端至 Pad 的限宽处理见第 7 节。

## 1. 从样例中学到什么

| before 的实现 | after 的改造意图 | 应推广的规则 |
| --- | --- | --- |
| 多层 `1920px × 1080px` 画布，外加 24px 展示边距 | `.app` 承载侧栏和主区，占满视口 | 去掉导出展示壳，让应用参与真实页面布局。 |
| 1640px 主区、1520px 内容区、350px 卡片 | 主区分配剩余空间，内容相对父级伸缩，卡片均分 | 保持原比例和间距关系，区分固定与弹性尺寸。 |
| 左右栏分别用 absolute 坐标定位 | 两栏通过 Flex 组织 | 从内容关系推导布局，不逐个换算坐标。 |
| 文档固定高度，正文比容器长，外层裁切 | 正文自然高度，详情内部滚动，头部 sticky | 明确滚动归属，并建立完整的高度约束。 |
| Tailwind 任意值样式长串 | 分区 CSS、语义类与状态类 | 重构可维护结构，不以代码行数减少为目标。 |
| 搜索只是一个 span，列表和页签只是静态外观 | input 与 JavaScript 驱动过滤、选中、折叠和编辑 | 控件具备与外观相符的行为，相关状态同步。 |

样例中的 14.5833% 侧栏、20.2429% 列表栏、40px 卡片间距只是某张设计稿的选择，适用范围见开头说明。

## 2. 画布宽度 → 空间关系

假设输入画布为 1920px，侧栏为 280px。下面仅展示这一例的弹性关系；颜色、间距和边界宽度应按当前页面调整。

```css
* { box-sizing: border-box; }
body { margin: 0; }
.app { display: flex; width: 100%; height: 100vh; }
.sidebar { flex: 0 0 clamp(240px, 14.5833vw, 280px); }
.main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.stats-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 40px;
}
```

以当前界面最稳定的阅读宽度选择固定值、比例或 `clamp()`。

## 3. 应用型页面的内部滚动

下面的 `.workspace` 放在 `.main` 的固定顶栏、标题与工具栏之后。它先获得剩余高度，再把左右栏约束在该高度内。

```css
.topbar, .page-heading, .stats-row, .toolbar { flex: 0 0 auto; }
.workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: grid;
  grid-template-columns: clamp(200px, 22%, 300px) minmax(0, 1fr);
  gap: 24px;
}
.list-pane {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.search-box { flex: 0 0 auto; }
.list-items { flex: 1; min-height: 0; overflow-y: auto; }
.detail-scroll { min-height: 0; min-width: 0; overflow-y: auto; }
.detail-header {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #fff;
}
```

实际 DOM 如果多套了一层，该层也要参与高度分配，不能丢掉 `min-height: 0`。桌面窗口高度变小时，验证上方固定区与内容区的总高度，不要用一个过大的面板 `min-height` 把页面撑出视口。

## 4. 长路径与操作区共存

```css
.detail-header { display: flex; gap: 16px; align-items: flex-start; }
.detail-heading { flex: 1; min-width: 0; }
.detail-path {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.detail-actions { flex: 0 0 auto; }
.detail-body { white-space: pre-wrap; overflow-wrap: anywhere; }
```

这让路径使用标题列剩余宽度，操作区保留自身宽度。应移除标题和路径上导出的固定宽度，不能只在更外层加 `overflow: hidden` 掩盖遮挡。

## 5. 状态组合的可观察结果

| 操作序列 | 应观察到的结果 |
| --- | --- |
| 折叠一个含子项的分组 | 子项实际从布局中消失，箭头／展开属性同步。 |
| 折叠后搜索组内文件，再清空 | 搜索期间匹配项可见；清空后恢复搜索前的折叠状态。 |
| 搜索无匹配词，再清空 | 有空结果反馈；清空后列表完整恢复。 |
| 编辑 A，加一行文字，切到 B，再切回 A | 修改仍在 A 中，B 内容不被污染，当前选中和详情一致。 |
| 当前项处于选中态，把鼠标移入再移出 | 持久选中样式始终可辨认。 |
| 点击耗时处理按钮后立即重复点击 | 只开始一次处理，结束后可再次操作，按钮宽度稳定。 |
| 菜单对 A 执行编辑，关闭菜单后修改，再查看 B 和 A | 进入可编辑状态，目标仍是 A，只有 A 的本地数据改变。不能关闭菜单时先清空操作对象。 |
| 选择已有筛选条件，再清除 | 控件显示实际选项；结果符合条件，清除后恢复原列表，不以提示文字代替筛选。 |
| 移动端长按后松手，另一次手势中途滚动 | 长按只触发对应动作，松手不再触发普通点击；滚动时取消长按，不阻止正常滚动。 |

## 6. 参考实现中应修正的残留问题

- `width: 867px` 的路径、按原画布百分比再叠加固定缩进、用负 margin 修补对齐，都可能在另一桌面宽度下产生溢出。缩进项通常用父级 padding 或 `calc(100% - 缩进)` 表达。
- 非固定区域使用过大的最小高度会破坏内部滚动。
- 点击任意菜单只改高亮、页签随机展示某个现有文档、按钮延迟恢复文案，都不足以代表对应业务已完成。交互应与页面语义一致；本地演示范围要说明。
- 用伪元素加负 z-index（如 `z-index: -1`）重建"今日圆点"等垫底装饰时，若载体元素自身未建立层叠上下文，装饰会沉没到不透明祖先背景之后而不可见。给载体加 `z-index: 0` 或 `isolation: isolate`，或把背景直接设在元素自身；"浅色文字 + 深色装饰"的组合必须截图验证文字与装饰同时可见。

## 7. 移动页面 → 流式布局与 768px 内容上限

以下仅适用于已判断为移动端的页面或双端页面中的移动分支。768px 是默认内容上限（CSS 像素），其语义见第2节；已有明确上限或新的用户指定值时相应调整变量。

```html
<meta name="viewport" content="width=device-width, initial-scale=1" />
```

```css
:root {
  --mobile-content-max: 768px;
}

*, *::before, *::after {
  box-sizing: border-box;
}

body {
  margin: 0;
}

.mobile-page {
  width: 100%;
  max-width: var(--mobile-content-max);
  margin-inline: auto;
  min-width: 0;
  min-height: 100vh;
  min-height: 100dvh;
}

.mobile-main {
  min-width: 0;
  padding: 16px;
  overflow-wrap: anywhere;
}

/* 仅原页面已有固定底栏时使用；64px 示例值应替换为实际占用高度。 */
.mobile-page--with-bottom-bar {
  --bottom-bar-base-height: 64px;
  padding-bottom: calc(var(--bottom-bar-base-height) + env(safe-area-inset-bottom, 0px));
}

.mobile-bottom-bar {
  position: fixed;
  inset-inline: 0;
  bottom: 0;
  width: 100%;
  max-width: var(--mobile-content-max);
  margin-inline: auto;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
}
```

- 小屏时外壳随视口收缩；1024px 宽视口中，768px 内容区左右各留 128px。固定底栏同步居中与限宽，规则见第2节。
- 默认独立移动页面可核对下列测量结果（CSS px，允许像素舍入）：视口 360 → 外壳宽 360、左侧 0；390 → 390、0；768 → 768、0；1024 → 768、128。真正的正文内边距放在壳内，导出展示用的 24px 外边距不应缩窄手机页面。用户指定上限或宿主容器时按对应可用宽度计算。
- 实际底栏高度会受到按钮、文字换行和安全区影响；正文预留空间按其实际高度确定。
- 自然长页面保持页面滚动；应用型页面需要内部滚动时再建立可收缩的高度链。`100dvh` 随动态视口变化，但不保证所有设备的软键盘行为相同，表单页面仍需按实际运行条件检查。
- 已有双端页面将相关类和变量限制在移动布局范围，保留 PC 分支的宽度规则。这里的 body 重置仅适用于独立页面；宿主项目已有基础样式时沿用项目约定。

技术依据：[max-width](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/max-width)、[viewport](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport)、[视口长度单位](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/length)、[安全区 env()](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env)。

## 8. 叠层与初始状态

导出 HTML 可能表现的是“详情与操作菜单已展开”，而非空白初态。初始可见状态判断见第1节规则。独立详情没有可靠的列表记录映射时保留其原始展示，不猜配到某条记录。

背景与交互遮罩不同。纯色背景通常直接写在外壳上即可；作为背景的独立装饰层应位于正文后方，且不拦截正文操作（坑见第2节层级规则）。不要一律给所有层增加巨大 z-index。

| 要验证的状态 | 实际操作与证据 |
| --- | --- |
| 初始画面 | 重新加载最终文件，查看截图中原有详情、菜单和遮罩的可见性、顺序及边界。 |
| 浮层关闭后 | 通过已有关闭入口、返回或遮罩关闭，查看正文截图，再正常点击正文控件；点击被拦截时可用 `elementFromPoint` 辅助识别覆盖层。 |
| 切换对象 | 操作两条不同记录，检查每条已有的不同字段；不能只看面板打开。原字段相同也不擅自改数据凑差异。 |
| 窄屏与宽屏 | 测量外壳、遮罩和面板边界，确认遮罩覆盖实际交互区域，面板内容能滚动并且关闭入口可达，不能仍沿用原画布固定高度。 |

验证规则见第5节。没有浏览器时只报告静态发现及未验证范围。
