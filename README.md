
# Blinko 同步助手

### 功能介绍

初始版本主要将 [Memos 同步助手](https://github.com/Yimien/plugin-memos-sync-helper) 的相关功能对接到 Blinko 上，目前仅保证常用同步功能正常。以下内容未完全测试。

1. 支持将 [Blinko](https://github.com/blinkospace/blinko) 的数据同步到思源笔记中，包括但不限于文本、图片、标签、引用等。
2. 支持三种同步保存方案：Daily Notes、单独的文档、同一份文档。
3. 支持识别 Blinko 的嵌入内容、引用。
4. 支持识别 Blinko 自动链接。
5. 支持识别双向链接。
6. 支持标签管理。
7. 支持标签过滤。

#### 项目说明

本插件改编自 [Memos 同步助手](https://github.com/Yimien/plugin-memos-sync-helper)，专门用于同步 [Blinko](https://github.com/blinkospace/blinko) 笔记到思源笔记。

与 Memos 同步插件相比的主要变化：

1. 支持 Blinko API。
2. 优化已编辑的 Blinko 闪念笔记同步，同步后直接修改原数据块, 免去手动删除老数据块的烦恼。同步数据显示原始创建时间和修改时间。
3. 加入日记模板标题适配，可将闪念笔记同步到设定标题下。`## blinko` 表示将闪念笔记同步到名为 `blinko` 的二级标题下。若不填写或找不到该标题，则默认追加到日记末尾。

### 使用说明

1. 安装插件。
2. 填写 `Blinko 服务器地址` 和 `Access Token`，点击 `校验` 按钮。
3. 按需调整插件配置，带 `*` 标识为必填项。
4. 点击顶栏插件图标开始同步。

### 特别感谢

本项目受到诸多开源项目的帮助，特此感谢。

- [Yimien](https://github.com/Yimien)：[plugin-memos-sync-helper](https://github.com/Yimien/plugin-memos-sync-helper) - Memos 同步助手
- [frostime](https://github.com/frostime)：[plugin-sample-vite-svelte](https://github.com/siyuan-note/plugin-sample-vite-svelte)
- [winter60](https://github.com/winter60)：[plugin-flomo-sync](https://github.com/winter60/plugin-flomo-sync)
- [Zuoqiu-Yingyi / 颖逸](https://github.com/Zuoqiu-Yingyi)：[siyuan-packages-monorepo](https://github.com/Zuoqiu-Yingyi/siyuan-packages-monorepo)

### 最后的话

本插件功能以自身需求出发，可能无法满足各位的所有需求。

如果出现 Bug 或者有好的想法，欢迎提交 issues，当然，也欢迎各位大手子提交 PR。
