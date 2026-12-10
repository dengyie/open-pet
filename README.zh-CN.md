<div align="center">

# OpenPet

一个带 Control Center、AI 聊天、插件、宠物包和本地 Agent API 的 Electron 桌面宠物平台。

[![Tests](https://img.shields.io/badge/tests-core%20%2B%20ui-success)](./tests)
[![Build](https://img.shields.io/badge/build-passing-success)](./package.json)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.1-blue.svg)](./package.json)

[English](./README.md) | [简体中文](./README.zh-CN.md)

</div>

OpenPet 会把一只小宠物放在你的桌面上。它能走动、说话、播放动作、切换宠物包，也可以通过 AI 回复触发行为，并通过面向开发者的本地扩展生态继续成长。

当前交付目标是 demo。项目包含 Electron Shell、Backend sidecar、React Control Center（`apps/control-center/`）、独立网页控制台（`apps/web-control/`）、内置宠物包、OpenAI-compatible AI 设置、本地扩展运行时控制、loopback-only 自动化 API 和发布证据工具。原生/窗口服务保留在 `apps/desktop/src/`，已迁移的管理与长任务逻辑位于 `services/backend/`。

当前 demo 发布轨道优先验证 macOS。macOS 和 Windows 使用未签名或本地自签名构建；项目不会购买 Apple Developer ID、公证服务、Windows 发布者证书或第三方签名服务。自签名不代表通过 Gatekeeper、获得 SmartScreen 信誉或建立发布者信任。仍可通过目标平台的运行烟测验证 demo 功能。

Backend 支持托管在自建 mesh 主机上，仅绑定本机回环端口并通过可配置的 SSH 别名（例如基于 EasyTier 私有网络的 SSH 转发，`sshAlias` 可在 Service 设置中配置）连接；配置和部署说明见 [mesh Backend 部署文档](docs/deployment/openpet-mesh-backend.md)。

## 能做什么

- 透明桌宠窗口，支持拖拽、散步、动作播放和气泡对话。
- React + Vite Control Center，覆盖 Pet、Actions、AI、Plugins、Catalog、Service、About，并优化了窄窗口布局。
- Pet pack runtime，兼容 legacy cat、动作帧文件夹、`.codex-pet.zip`，以及 `pet.json` + `spritesheet.webp` 的 Codex pet atlas。
- 内置 `doro`、`duodong`、`chispa` 三个只读宠物包。
- OpenAI-compatible 聊天和图片 Provider 配置；桌面端 API Key 由 Shell 持久化，resident host 使用独立管理的受保护密钥存储。
- Creator Studio 工作流，支持 prompt 规划、基于图片的 atlas 生成、帧修复、审批、dashboard review，以及宠物/动作导入。
- 面向开发者的本地扩展模型，支持显式 command、dashboard、service 控制、creator-tools 动作、包内资产桥接、cleanup evidence tooling、校验、日志、catalog 安装和卸载流程。
- 可选的本地 HTTP / MCP API，仅 loopback，默认关闭。
- 平台原生辅助工具：支持 macOS 与 Windows（`build/native/x64/OpenPetSystemCursor.exe`）全局自定义光标，以及 Windows 插件进程树隔离（`build/native/x64/OpenPetJobRunner.exe`）。
- 渐进式 TypeScript 迁移基线，已覆盖共享 contracts 和 Control Center API facade。

## 快速开始

要求：

- Node.js 22.12.0 或更新版本
- npm 9 或更新版本
- 当前已验证的打包路径为 macOS

```bash
git clone https://github.com/dengyie/OpenPet.git
cd OpenPet
npm install
npm start
```

常用命令：

```bash
npm start                    # 构建 Control Center 并启动 Electron
npm run dev:control-center   # Control Center 热重载：http://127.0.0.1:5173
npm run test:core            # 核心运行时 Node 回归
npm run test:core:all        # 核心 Node 回归 + Control Center Playwright
npm run test:tools           # 发布 / 工具 Node 测试
npm test                     # 全量 Node 测试
npm run test:control-center  # Playwright UI 回归
npm run test:web-control    # 独立网页控制台 Playwright 回归
npm run typecheck            # TypeScript no-emit 检查
npm run check:syntax         # Node 语法 + typecheck + Control Center build
npm run pack                 # electron-builder 目录打包
npm run dist                 # 在 macOS 生成 DMG/ZIP
```

## 项目结构

OpenPet 由桌宠渲染窗口、Electron Shell（`apps/desktop/`）、Backend sidecar（`services/backend/`）、内嵌 Control Center（`apps/control-center/`）与独立网页控制台（`apps/web-control/`）组成。

```text
apps/desktop/main.js + apps/desktop/src/services/bootstrap/
  组装 service、Sidecar coordinator 和 Electron 生命周期

apps/desktop/src/sidecar/
  Backend 拉起、就绪探测、重启、配置注入与反向桥接

services/backend/
  HTTP 路由/中间件、业务域、Job 队列、SQLite 仓储、SSE 与 Shell 桥接

apps/desktop/src/services/ + apps/desktop/src/native/
  Shell 原生与窗口能力、系统光标辅助工具及迁移期服务

apps/desktop/src/services/plugin-*.js
  插件发现、JSON/storage/log/network helper，以及本地 runner 边界模块

apps/control-center/
  Electron 内嵌的 React + Vite 控制台

apps/web-control/
  面向远程/自建 Backend 访问的独立 React + Vite 网页控制台

apps/desktop/src/pet/pet-pack/
  pet.json schema、loader、importer、Codex atlas adapter

build/native/x64/
  Windows 原生辅助程序：OpenPetSystemCursor.exe（全局系统光标）与 OpenPetJobRunner.exe（基于 Windows Job Object 的插件进程运行器），通过 npm run build:system-cursor 从 native/ 编译生成
```

几个不能破坏的约束：

- `PetService` 是宠物状态唯一事实源。
- 面向用户的新配置必须能在 Control Center 操作。
- API Key 不暴露给 renderer。
- 第三方扩展是本地软件：OpenPet 应展示扩展声明并管理生命周期、日志和卸载流程，但不应宣称能完整沙箱化任意本地进程。
- 不改动既有 `cat_anime/` 素材结构。

## 宠物包

OpenPet 支持：

- `cat_anime/` 内置 legacy cat。
- 用户导入的动作帧文件夹。
- 带 `pet.json` 的 OpenPet pet pack。
- 包含 `pet.json` 和 `spritesheet.webp` 的 Codex-compatible pet 目录。
- Codex pet zip 包。
- `assets/pet-packs/` 下的内置只读宠物包。

手动添加新动作时，把有透明通道的有序帧放到 `cat_anime/flames/<action>/`，然后运行：

```bash
npm run generate-sprites
```

日常使用建议直接从 Control Center -> Actions -> Pet Packs 导入。

## 扩展开发

OpenPet 使用统一的第三方包模型：扩展。出于兼容性，包清单文件仍叫 `plugin.json`。宿主现在可以规范化并审查 `entries.setup`、`entries.commands`、`entries.services`、`entries.dashboards`、`manifest`、`config` 和 `assets` 声明；JavaScript 兼容包可以通过现有 runner 暴露 `entries.commands`，仅声明本地扩展也可以在用户显式触发时运行短生命周期的 `entries.commands`，通过 stdin 接收 JSON 上下文，并在运行期间获得短时 bridge 以调用 `pet.say`、`pet.action`、`pet.event`、受限 context、creator-tools 动作读写、当前激活已安装用户包的 manifest 元数据工作流、包内 frame inspection/import，以及用户批准 picker frame inspection/import。已启用插件可以从 Control Center 显式运行声明的 setup entry、打开声明的 HTTP/HTTPS dashboard、启动或停止声明的 service entry，手动检查声明的 loopback service health endpoint，并为已运行的 service 启用宿主管理的周期健康检查。Command、setup 和 service 进程启动都不经过 shell 展开，service 不会自动启动，setup 和 command 不会在 install 或 enable 时自动执行；任意 shell 控制台、任意文件写入、原始文件系统授权、通用 pet-pack 写入和硬性的完整进程树清理保证仍属于后续 runtime 工作。

当前兼容性示例仍可用于开发与迁移参考：

- [Focus Timer](./examples/plugins/focus-timer/)：storage 和宠物发言。
- [Weather Status](./examples/plugins/weather-status/)：legacy network allowlist。
- [RSS Reader](./examples/plugins/rss-reader/)：公开 feed 拉取和缓存播报。

目标扩展结构：

```text
my-extension/
  plugin.json
  config.schema.json   # 可选
  commands/
  service/
  web/
  assets/
```

当前校验和提交工具仍沿用历史上的 `plugin` 命令名：

```bash
npm run validate:plugin -- <plugin-dir-or-zip>
npm run create-plugin-submission-bundle -- <plugin-dir-or-zip> --output-dir plugin-submission-bundle
npm run validate-plugin-submission-bundle -- plugin-submission-bundle --require-ready
```

扩展开发流程见 [plugin-development.md](./docs/plugin-development.md)、[plugin-submission-workflow-playbook.md](./docs/plugin-submission-workflow-playbook.md) 和 [plugin-ecosystem-rules.md](./docs/plugin-ecosystem-rules.md)。Windows command 进程由 Job Object runner 管理；其它平台的进程约束以当前宿主实现为准。扩展不获得任意 Node/Electron 或 unrestricted filesystem 权限。

## 文档

- [CHANGELOG.md](./CHANGELOG.md)：版本记录。
- [docs/README.md](./docs/README.md)：文档地图和阅读顺序。
- [docs/plugin-ecosystem-rules.md](./docs/plugin-ecosystem-rules.md)：扩展生态边界、生命周期规则和三方作者指导。
- [docs/HANDOFF.md](./docs/HANDOFF.md)：当前状态的维护交接文档。
- [docs/jishuwendang.md](./docs/jishuwendang.md)：当前架构与服务职责图。
- [docs/project-context.json](./docs/project-context.json)：给程序/代理读取的紧凑项目上下文。

优先从 `docs/README.md` 进入，不需要逐个浏览 `docs/` 下所有文件；历史 phase / review 文档保留为审计记录。

## 验证基线

当前 release-candidate 基线：

```bash
npm run check:syntax         # Node 语法 + typecheck + Control Center build
npm run test:core            # 核心运行时 Node 回归
npm run test:tools           # 发布、证据、脚手架和维护工具测试
npm test                     # 完整 Node native test suite
npm run test:control-center  # Playwright UI 回归基线
npm run test:web-control    # 独立网页控制台 Playwright 基线
npm run typecheck            # TypeScript no-emit checks
```

## 许可证

MIT，见 [LICENSE](./LICENSE)。
