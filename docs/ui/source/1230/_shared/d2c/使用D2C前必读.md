# 通过 Skill，将 D2C 页面优化为 Flex 布局、语义化页面

使用随包的 skill（页面优化规则），指导 AI 将 D2C 导出的页面改造为采用 Flex 布局、语义化结构的页面，并完善自适应和已有交互，保留原有设计与内容。支持 HTML 与 ArkTs 两种页面类型：

- **html-polish skill**：适用于 HTML 页面优化
- **arkts-polish skill**：适用于 ArkTs（鸿蒙）页面优化

## HTML 页面优化（html-polish skill）

使用随包的 **html-polish skill**（HTML 页面优化规则），指导 AI 将 D2C 导出的 HTML 改造为采用 Flex 布局、语义化结构的页面，并完善自适应和已有交互，保留原有设计与内容。

### 使用方法

解压后，用 AI 编程工具打开整个目录，复制以下提示词：

```text
请完整读取并遵循 ./skills/html-polish/SKILL.md 及所需引用文件，
帮我润色和完善 ./index.html。
保留原文件，输出 ./index.polished.html，并验证页面布局和交互。
```

文件名不同时，替换提示词中的输入和输出名称。请保留完整的 `skills/` 目录。

## ArkTs 页面优化（arkts-polish skill）

使用随包的 **arkts-polish skill**（ArkTs 页面优化规则），指导 AI 将 D2C 导出的 ArkTs 改造为采用 Flex 布局、语义化结构的页面，并完善自适应和已有交互，保留原有设计与内容。

### 使用方法

推荐在鸿蒙工程中使用，便于进行静态检查和编译验证。

1. 将 `index.ets` 放入你的鸿蒙工程（例如 `entry/src/main/ets/pages/` 下）。
2. 在 AI 编程工具中按其方式配置 arkts-polish skill（随包 `skills/` 目录即 skill 源文件）。
3. 用 AI 编程工具打开该鸿蒙工程，调用 arkts-polish skill 去优化完善该代码，示例提示词：

```text
帮我润色和完善 xxx 目录下 index.ets 文件中的 arkts 代码。
```

## 推荐使用 Octo MCP 获取设计数据

请参考：[Octo MCP 使用方式](https://wiki.huawei.com/domains/15252/wiki/269237/WIKI2026042010830289)

## 咨询支持

使用上有问题，请联系 张涵宇（00577114）。