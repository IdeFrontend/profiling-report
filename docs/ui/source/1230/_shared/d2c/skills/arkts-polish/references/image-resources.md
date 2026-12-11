# 单稿润色的图片与占位

本 skill 自带 [assets/missing_image.png](../assets/missing_image.png)，可以独立使用，不依赖主 skill 的文件。图片和图标使用 `Image` 引用，不用 `Path`、`Canvas` 或组合线条重画替代；已有 SVG 文件内部的 `path` 标签照常保留。

内置 PNG 为透明背景，保留灰色图片图标和“图片待补充”文字。复制与使用时保留 Alpha 通道，让宿主背景透出；不要将它另存成带实色底的图片。容器本身的背景仍按设计稿设置。

## 独立模式

1. 根据输入 ETS 的图片引用核对素材、目标模块及依赖中的资源，包括实际使用的资源限定目录。先查看原图、节点和实际用途，再确定有依据的语义名称；已有清晰的名字可以保留。
2. 图片改名按[图片命名与映射](resource-names.md)执行：保留原图和输入代码，复制出语义名图片，同步更新输出 ETS，保存 `resource-map.json`。资源同步与 `projectMedia`、`target` 的脚本契约以该文件为准（缺省自动探测工程根并同步到 `entry/src/main/resources/base/media`，使 `$r('app.media.xxx')` 引用在编译时正确解析；组内副本固定放在计划目录的 `media/` 子目录）。保留深浅色等限定目录的对应关系，不覆盖内容不同的已有资源。
3. 确认图片确实缺失时，命名计划的 `source` 使用本 skill 内置 PNG，设置 `placeholder: true`，目标使用例如 `album_photo_placeholder.png` 的名称；代码引用一并更新。已有原资源名清晰时可以保留同名，映射仍明确标记占位。保持原节点尺寸、裁切和层级。
4. 映射表默认放在 `<工程根>/.octo/polish/<页面名>/resource-map.json`。占位情况另记录到同目录的 `placeholders.json`，包含原资源引用、最终语义引用、实际文件、代码位置和原因。不同输入不要覆盖彼此的清单。
5. 运行 `scan.mjs <原> <输出> --resource-map <映射文件>`，按映射比较资源并验证图片哈希。文字、状态与交互契约仍须通过；放行参数（`--allow` 系列）的适用范围与格式见 [SKILL.md](../SKILL.md)「契约扫描与登记」，`--allow` 不用于资源改名。
6. 在已有工程编译目标模块。交付映射表、新资源目录、占位清单和待替换位置，分别说明编译结果与真实图片缺失情况。

网络、动态表达式或模板中的图源需要单独核对，不猜测其实际资源，不用图片改名掩盖未解决的来源。原图未找到时不能声称已恢复真实图片。

## 与主 skill 协作

原始 `initial.ets` 和资源副本保留不动；只修改 `initial.polished.ets` 中的引用，创建语义名图片副本并交付 `initial.resource-map.json`。缺图记录交回主 skill，由其在最终实现中使用占位 PNG、更新最终 `resource-map.json`，并用 `placeholders` 命令登记到组 `manifest.json`，统一安装编译。不在参考稿阶段安装图片到主工程，也不依赖读取主 skill 的 PNG。
