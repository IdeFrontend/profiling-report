# 图片语义化命名与映射

AI 根据原图、可见文案、原始节点和实际用途确定名称，脚本负责复制文件、同步引用与保存映射。使用小写下划线，例如 `album_cover`、`retouch_original_photo`、`album_toolbar_back_icon`。证据不足时用 `album_top_left_icon` 等中性名称，不猜业务含义。已有清晰语义的名称可以保留。

不同页面、状态或不同内容的图片使用不同名称，必要时增加页面/状态前缀或短哈希。相同资源的深浅色等限定目录变体保持同一新资源名，并逐个记录源文件和对应目标目录。只改名称，不改变图片内容、格式、尺寸或 SVG 内部路径。

## 写计划，再执行

先完成输出 ETS 的布局和命名整理，再写 `image-name-plan.json`。`codeFiles` 只列要交付的输出代码，包括需要更新的组件；保留输入 ETS、原始 assets 和 `initial.ets`。路径相对计划文件所在目录解析，也支持绝对路径。映射文件名使用 `resource-map.json` 或 `initial.resource-map.json`，不能覆盖原稿、diff 或 manifest。**`target` 固定写成 `media/<新名>.<ext>`（计划目录下的 `media/` 子目录），`rename-images.mjs` 强制校验，散落在组根或上级目录直接报错**；已生成的旧映射表读取（`scan.mjs --resource-map`）不追溯此规则。

```json
{
  "version": 1,
  "codeFiles": ["Album.polished.ets"],
  "outputMap": "resource-map.json",
  "mappings": [
    {
      "oldReference": "app.media.7_26091",
      "newReference": "app.media.album_cover",
      "source": "assets/7_26091.png",
      "target": "media/album_cover.png",
      "reason": "已查看原图，确认为相册封面"
    }
  ]
}
```

`projectMedia` 为可选字段：**不填时脚本自动从计划文件位置向上探测工程根（含 `build-profile.json5` 的目录），固定同步到 `entry/src/main/resources/base/media`**；找不到工程根或该目录时跳过工程同步。显式传入时按给定目录（须为已有目录），路径相对计划文件所在目录解析，也支持绝对路径。无论哪种方式，脚本都会在 `.octo/media/` 创建语义名副本，并将语义名图片复制到工程资源目录，使润色后的 ETS 代码引用能直接编译通过。目标已存在且内容相同则跳过；内容不同时报错不覆盖。回滚时同步删除已复制的工程资源文件。

```bash
<node> <本 skill 目录>/scripts/rename-images.mjs <命名计划.json>
```

脚本保留原文件，创建新名称副本，更新输出代码中的静态 `$r('app.media...')` 引用，并生成 `resource-map.json`。映射记录原名、新名、原/新引用、源/目标路径、命名依据、SHA-256；可额外保留 `stateId`、`nodeKey` 等来源信息。目标存在且内容不同、名字冲突、图片格式变化时停止，不覆盖已有图片。不替换注释或普通文字里的同名文本。当前自动处理本地静态 `$r('app.media...')`；网络 URL、rawfile、相对路径、动态表达式和模板中的图源需单独核对，不能当作已自动改名。

同一个原资源只能对应一个新资源名。不同原资源不能凭名称合并；同一原资源的多个限定目录变体可以重复列出相同的旧/新引用，但每个源文件都要有自己的目标路径。

## 各模式保存位置

| 模式 | 映射文件 | 新图片放置位置 |
|---|---|---|
| polish 独立使用 | `<工程根>/.octo/polish/<页面名>/resource-map.json` | `.octo/` 下副本 + 工程资源目录（缺省自动探测，固定 `entry/src/main/resources/base/media`） |
| 主流程第 3 步整理参考稿 | `<组目录>/initial.resource-map.json` | `<组目录>/media/`，与原导出资源并存 |
| 主流程第 5 步最终实现 | `<组目录>/resource-map.json` | `<组目录>/media/`，由安装脚本复制到模块 |

协作模式在映射中补充 `originalExportName`（原始 assets 内的名称）、`originalSource` 和 `stateId`，把原始文件、分组资源名和最终语义名串联起来。只改 `initial.polished.ets`，计划中的 `outputMap` 明确设为 `initial.resource-map.json`。`source` 使用组内已命名空间隔离的原图片，不能把它的资源名直接套到另一状态的同名原图。主流程生成最终页面时复用已确认的语义名，把仍使用的初始映射和其他状态图片纳入最终命名计划，更新最终 `page.ets` 和组件，生成完整 `resource-map.json`；原始状态资源对应关系仍保留在组 `manifest.json.resources`。

## 契约与缺图

polish 重命名后运行单稿契约检查；主流程第 5 步的最终多状态实现使用自身 `finalize` 校验，不要求单稿对照：

```bash
<node> <arkts-polish 目录>/scripts/scan.mjs <原文件.ets> <输出文件.ets> --resource-map <映射文件.json>
```

扫描按映射比较资源引用，同时验证原图、新图的哈希。未映射的引用变化、图片内容变化、文字或状态契约变化仍报错。改名由 `--resource-map` 抵消，不需要任何放行参数；`--allow` 系列登记门的适用范围与格式以 [SKILL.md](../SKILL.md)「契约扫描与登记」为准，均不用于资源改名。确需删除图片（材料转写）时，先在本文件的命名计划 `dropped` 中声明，再经 `--allow-drop` 逐条登记，做法以该节为准。原资源还被其他代码使用时保留原文件；需要同步修改其他输出文件时把它们一并列入 `codeFiles`。

确实缺图时，映射的 `source` 指向本 skill 内置 `assets/missing_image.png`，加上 `"placeholder": true`，目标使用明确的语义名，例如 `album_photo_placeholder.png`。脚本会验证它确实是内置占位图。原文件不存在时，映射保留原引用和原名，`originalFile` 为 null；在占位清单中记录缺图，并把清单的替代引用同步成最终新资源名。占位资源不是已恢复的真实原图。

主流程在全部图片和引用更新后重新 `finalize`；最终映射表纳入版本登记，内容变化后也需要重新登记并编译。交付列出映射表、新资源目录、更新的代码文件和待补图片。
