# Reman Workspace

语言：[English](README.md) | 简体中文

**Reman Workspace** 是基于 [PandoraReads/apex-dashboard](https://github.com/PandoraReads/apex-dashboard) 定制的个人 Obsidian 工作台。它以一个主页集中承载备忘录、待办、笔记、文件入口、轻量数据库和可选数据追踪，不引入通用工作流引擎。

插件 ID 和 GitHub 仓库名均为 `reman-workspace`。公共组件库联测默认从与 `reman-obsidian-ui/` 同级的 `obsidian-workspace/` 目录读取本项目。

## 核心功能

- Memo 与 Todo 卡片：支持就地编辑、任务排序、提醒、模板、归档与恢复。
- 可选的本月／当日来源卡：从现有 Vault 笔记读取任务，并将勾选状态直接写回来源笔记。
- 在[月历](docs/使用说明.md#月历与日程)中新增、编辑日程或拖动改期，事项保存在独立的 Markdown 笔记中。
- [用量概览](docs/使用说明.md#用量概览)可显示 ChatGPT / Codex 额度、DeepSeek API 余额、丽萨主机流量及自定义项目。桌面端可按设备开启自动采集，手机可查看同步的快照。
- 快捷操作、最近文档与文件搜索：覆盖 Markdown、Bases、Canvas、PDF 和支持的媒体文件。
- 统一笔记卡片：支持可选封面、多个关联文档及顺序调整。
- 从 Obsidian 文件浏览器拖入多个文件，可批量添加双链、待办或关联文档。
- 数据库表格可自选列、就地编辑笔记的 frontmatter 属性，另有数值追踪器与热力图。
- 自适应明暗外观、可编辑名言横幅、分区折叠及桌面／移动端响应式布局。
- 兼容读取旧工作区视图、设置、本地状态及 `notes` 分区。

## 快速安装

插件要求 Obsidian 1.8.7 或更高版本。从源码构建时，请使用 Node.js 22 或更高版本，并确保系统可运行 `tar`。

```sh
npm ci
npm run build
```

升级前先停用插件，保留 `data.json`、已有的用量快照（`usage-*.json`）、主页和日程笔记及历史备份。只将同一版本的 `main.js`、`styles.css` 和 `manifest.json` 复制到以下目录。

```text
<Vault>/.obsidian/plugins/reman-workspace/
```

重新加载 Obsidian 并启用 **Reman Workspace**。在 **设置 → Reman Workspace → 数据文件 → 主页文件**（Dashboard file）中选择主页笔记，或填写库内相对路径，例如 `Home` 或 `Home.md`。修改路径后请重新打开工作台。

## 文档

- [使用说明](docs/使用说明.md)
- [变更日志](CHANGELOG.md)
- [文档导航](docs/README.md)
- [架构说明](docs/架构说明.md)
- [开发指南](docs/开发指南.md)
- [迁移与兼容](docs/迁移与兼容.md)
- [主页示例](examples/dashboard-template.md)

项目采用 MIT 许可证，并保留原上游署名。
