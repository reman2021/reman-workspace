# Reman Workspace

Language: English | [简体中文](README_ZH.md)

**Reman Workspace** is a focused personal workspace for Obsidian, derived from [PandoraReads/apex-dashboard](https://github.com/PandoraReads/apex-dashboard). It keeps memos, todos, notes, file access, lightweight databases and optional tracking on one home page without introducing a general workflow engine.

The GitHub repository and plugin ID are both `reman-workspace`. By default, the shared UI integration tests look for this project in `obsidian-workspace/` alongside `reman-obsidian-ui/`.

## Core features

- Memo and Todo cards with inline editing, task ordering, reminders, templates, archive and restore.
- Optional monthly and daily source cards that read tasks from existing Vault notes and write checkbox changes back to those source notes.
- A [monthly calendar](docs/使用说明.md#月历与日程) for adding, editing and rescheduling events stored in a separate Markdown note.
- An optional [usage overview](docs/使用说明.md#用量概览) for ChatGPT / Codex, DeepSeek API, LisaHost and custom items. Automatic collection is opt-in on each desktop. Mobile devices can read synced snapshots.
- Quick actions, recent documents and compact search across Markdown, Bases, Canvas, PDF and supported media.
- Unified note cards with optional covers and linked-document ordering.
- Drag files from Obsidian’s file explorer onto cards to add links, tasks or related documents in batches.
- Database tables with configurable columns and inline editing of frontmatter properties, plus numeric trackers and heatmaps.
- An adaptive light/dark appearance, editable quote banner, section folding and responsive desktop/mobile layouts.
- Compatibility reads for legacy workspace views, settings, local state and `notes` sections.

## Quick install

The plugin requires Obsidian 1.8.7 or later. To build from source, use Node.js 22 or later and make sure `tar` is available.

```sh
npm ci
npm run build
```

When upgrading, disable the plugin first. Keep `data.json`, any usage snapshots (`usage-*.json`), your dashboard and calendar notes, and your backups. Copy only `main.js`, `styles.css` and `manifest.json` from the same version to the plugin directory.

```text
<Vault>/.obsidian/plugins/reman-workspace/
```

Reload Obsidian and enable **Reman Workspace**. Under **Settings → Reman Workspace → Data files → Dashboard file**, select a dashboard note or enter its vault-relative path, such as `Home` or `Home.md`. Reopen the dashboard after changing the path.

## Documentation

Detailed documentation is maintained in Chinese:

- [使用说明](docs/使用说明.md)
- [Changelog](CHANGELOG.md)
- [文档导航](docs/README.md)
- [架构说明](docs/架构说明.md)
- [开发指南](docs/开发指南.md)
- [迁移与兼容](docs/迁移与兼容.md)
- [Starter dashboard](examples/dashboard-template.md)

Licensed under MIT. Original upstream attribution is retained.
