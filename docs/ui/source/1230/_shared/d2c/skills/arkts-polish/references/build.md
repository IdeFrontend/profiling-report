# 在用户已有鸿蒙工程中验证编译

本文件的命令面向 Windows PowerShell；其他平台按对应 shell 形式替换（`.bat` 以外的等价启动脚本、环境变量写法），工具链定位优先级、结果判定与修复闭环规则不变。

## 与主 skill 协作

本 skill 的 `initial.polished.ets` 是单稿参考，不单独安装工程。把结果交回 [multi-pages-to-arkts](../../multi-pages-to-arkts/SKILL.md)，由主 skill 第 5 步生成最终 `page.ets` 和组件，第 6 步统一安装当前已 `finalize` 的版本并编译。具体命令及修复闭环见[主 skill 编译说明](../../multi-pages-to-arkts/references/compile.md)。

## 独立单稿润色

使用用户提供的现有鸿蒙工程，不另搭验证工程。读取工程根 `build-profile.json5` 中的 product、所选 module 和 target，确认润色文件被有效路由或 import 引用，实际参与该模块编译。整合前保留原文件；沿用工程的资源和布局设置。用户明确指定其他模块或产物类型时按对应任务名替换并在交付中写明。

### 步骤 1：定位工具链

Node、SDK、Java 与该工程匹配，不擅自升级工程；兼容 API 从工程配置读取，API 12 以下不能直接采用 `position({ right, bottom })`（写法见 [relative-layout.md](relative-layout.md)）。按以下优先级获取 `DEVECO_HOME`：

1. 环境变量 `$env:DEVECO_HOME`；
2. 探测 `C:\Program Files\Huawei\DevEco Studio`；
3. 探测 `$env:LOCALAPPDATA\Huawei\DevEco Studio`；
4. 都没有：询问用户 DevEco Studio 安装路径，收到路径前不得执行编译。

路径有效的条件是存在 `<DEVECO_HOME>\tools\hvigor\bin\hvigorw.bat`。首次成功获取后把 `DEVECO_HOME` 与 hvigorw 完整路径记录到会话上下文复用；路径失效时按本步骤重新获取。

### 步骤 2：拼接并执行编译命令

先设置 SDK 路径，再在项目根（以 `workdir` 指定，不 `cd`）执行：

```powershell
$env:DEVECO_SDK_HOME = "$DEVECO_HOME\sdk"

& "$DEVECO_HOME\tools\hvigor\bin\hvigorw.bat" assembleHap `
  --mode module `
  -p product=<product> `
  -p module=<module>@<target> `
  -p buildMode=debug `
  --no-daemon
```

参数替换为工程实际值。必须使用从 `DEVECO_HOME` 拼接的完整 hvigorw 路径，禁止直接调项目里的 `build.sh` 或裸 `hvigorw`；`--no-daemon` 避免守护进程残留。任务名不混用：HAP 用 `assembleHap`，HSP 用 `assembleHsp`，HAR 用 `assembleHar`。运行时保存完整 stdout/stderr 到日志文件，并记录真实进程退出码；直接调用工程已配置的 `CompileArkTS` 任务时，同样记录其命令并保存日志。向用户展示的摘要最多保留最后 50 行，禁止把完整 hvigor 日志贴入上下文。

### 步骤 3：解析结果

验收条件是**指定模块的 `CompileArkTS` 实际成功或有效缓存命中，且无 ArkTS 编译错误**。不能将其他模块的成功、单独的 `BUILD SUCCESSFUL` 字样或没有错误输出当作证据；只含 `WARN` 没有 `ERROR` 时，仍以 `CompileArkTS` 任务实际成功为准。后续打包、签名失败不否定已确认的 ArkTS 编译结果，但必须分别报告；不要求完整 HAP 打包成功。失败时进入步骤 4。

### 步骤 4：错误修复闭环（最多 3 轮）

读取具体编译错误后修正润色代码并重试，最多三轮有实际改动的修复，每轮修复后重新执行步骤 2 再解析：

| 错误特征 | 修复动作 |
| --- | --- |
| `arkts-no-*` | 按规则修复 ArkTS 语法，例如补类型、删除不允许的断言等 |
| `not assignable to parameter of type 'Scroller'` | 滚动容器构造参数被塞入方向枚举：`Scroll(ScrollDirection.X)` 改回 `Scroll()`，方向用 `.scrollable(ScrollDirection.X)` 属性表达（见 arkui-patterns.md「API 签名禁则」） |
| `Property 'Off' does not exist on type 'typeof BarStyle'` | 滚动条枚举近形误用：`.scrollBar(BarStyle.Off)` 改为 `.scrollBar(BarState.Off)`（`BarState`：`Off`/`On`/`Auto`/`Loading`）；`BarStyle` 是 Navigation 标题栏布局枚举，不可用于 scrollBar。无滚动条需求时删除该行（见 arkui-patterns.md「API 签名禁则」） |
| `'showToast' has been deprecated` | `promptAction.showToast(...)` 改为 `this.getUIContext().getPromptAction().showToast(...)`，并删除不再使用的 `promptAction` import |
| `Function may throw exceptions` / `Special handling is required` | `showToast` 等 throws 方法缺少 try-catch：用 `try { ... } catch (e) { }` 包裹调用（见 arkui-patterns.md「API 签名禁则」） |
| `Property 'alignItems' does not exist on type 'StackAttribute'` | `Stack` 不支持 `.alignItems()`，改为 `.alignContent(Alignment.Xxx)`：`HorizontalAlign.Start → Alignment.TopStart`、`HorizontalAlign.Center → Alignment.Center`、`HorizontalAlign.End → Alignment.TopEnd`（垂直方向同理）（见 arkui-patterns.md「ArkUI 特有检查项」） |
| `Property 'xxx' does not exist`（`.space()`、Flex `alignItems`、`LengthMetrics`） | 空间参数走构造参数不走链式属性：`Row({ space })`/`Column({ space })`；Flex 的 `alignItems`、`space` 经 FlexOptions 传入，`main` 用 `LengthMetrics.vp(n)`（见 adaptive-layout.md B.2） |
| `ERR_MODULE_NOT_FOUND` | 在工程根执行 `ohpm install` |
| `node not found` | 检查并修正 `DEVECO_SDK_HOME` 设置 |
| `ENOSPC` | 提示用户删除 `.hvigor` 和 `build` 目录后重试 |
| 资源引用错误 | 先核对原引用与工程资源位置；确实缺失的本地图片按[图片与占位规则](image-resources.md)使用自带 PNG 补齐，并把原引用与最终语义名记录到映射表，不依赖主 skill |
| 权限相关 | 检查 `module.json5` 声明 |

禁止跳过错误分析直接重试。第 3 轮仍失败时，输出完整的未解决错误汇总与适用建议（如删除 `.hvigor` 和 `build` 后全量重建），保留输出与日志，明确标记编译未通过；没有工具链或没有该模块编译成功证据时标记未编译。

### 交付记录

工程、模块、实际命令、`CompileArkTS` 结果、真实进程退出码、完整日志路径、修复轮次及剩余错误。无需模拟器、预览器、截图、多尺寸或交互验收。语义化图片命名与映射按[图片命名与映射](resource-names.md)执行（脚本缺省自动探测工程根并同步语义名图片到工程资源目录，使 `$r('app.media.xxx')` 编译时能解析）。保留仍被输入或其他页面使用的原图片。
