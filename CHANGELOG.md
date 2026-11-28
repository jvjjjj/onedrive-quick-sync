# 更新日志 (Changelog)

本文档记录 **OneDrive Quick Sync** 的所有重要版本更新。版本号遵循语义化版本规范（Semantic Versioning）。

---

## [1.0.9] - 2026-11-28

### 优化
- **无变更静默完成**：同步完成后仅在存在实际文件变更（上传、下载、删除、冲突）或发生错误时显示弹窗/通知；当本地与云端已一致、无任何变更时不再弹出弹窗或通知，减少打扰。

---

## [1.0.8] - 2026-11-28

### 修复
- 使用 `requireApiVersion("1.13.0")` 守卫包裹声明式设置页中的 `this.update()` 调用，在保持 `minAppVersion: "1.6.6"` 向下兼容的同时通过 `obsidianmd/no-unsupported-api` 自动审核检查。
- 将仓库主 `README.md` 调整为英文说明文档以符合 Obsidian 社区插件目录审核要求，并将完整中文使用指南保留在 `README_ZH.md`（双方顶部均提供中英文一键切换链接）。

---

## [1.0.7] - 2026-11-27

### 新增与改进
- **支持 Obsidian 1.13+ 声明式设置 API**：为设置页实现 `getSettingDefinitions()`、`getControlValue()` 与 `setControlValue()`，所有插件配置项现已支持在 Obsidian 全局设置搜索中直接检索，同时完整保留 `display()` 向下兼容 Obsidian `1.6.6` 及以上版本。
- **消除已弃用 API 调用**：重构旧版设置页内部刷新逻辑，不再直接调用已弃用的 `this.display()` 方法。
- **添加 GitHub Actions 工件证明自动发布工作流**：新增 `.github/workflows/release.yml`，推送版本标签时自动运行类型检查、单元测试、构建，并通过 `actions/attest-build-provenance` 为 `main.js`、`manifest.json`、`styles.css` 生成加密构建来源证明（Artifact Attestations）。
- **完善中文说明与更新日志**：重写 `README.md` 中文完整使用指南（含快速开始、冲突策略、错误码速查表、隐私说明与 FAQ），新增 `CHANGELOG.md`。

---

## [1.0.6] - 2026-11-27

### 修复
- 将 `manifest.json` 中的 `minAppVersion` 调整为 `1.6.6`（同步更新 `versions.json`），以匹配 `FileManager.trashFile` API 的最低版本要求，顺利通过 Obsidian 社区插件自动审核。

---

## [1.0.5] - 2026-11-27

### 修复与规范优化
- 将进度条宽度赋值由内联 `.style.width` 改为 Obsidian 推荐的 `setCssProps`，修复 `obsidianmd/no-static-styles-assignment` 审核报错。
- 移除 `builtin-modules` 依赖，改为使用 Node.js 内置 `node:module` 的 `builtinModules`。
- 使用 `window.setTimeout` / `window.clearTimeout` 替代全局定时器，以兼容 Obsidian 独立弹出窗口（Pop-out Windows）。
- 将配置目录引用由硬编码 `.obsidian` 改为动态读取 `vault.configDir`。
- 本地删除操作统一使用 `fileManager.trashFile`，尊重用户的回收站偏好设置。
- 使用原生 `Modal` 替代 `window.prompt` 创建云端文件夹，并规范异步回调与 Promise 拒绝类型。

---

## [1.0.4] - 2026-11-27

### 新增与优化
- **单通知防叠加保护**：同一时刻仅保留一个同步状态消息窗，解决手机端多次通知重叠显示的问题。
- **自动创建 `.nomedia` 文件**：默认在仓库根目录自动生成本地 `.nomedia`（且排除在同步之外），防止 Android 手机系统相册扫描到笔记附件图片。
- **首次同步详细进度 + 后续静默提示**：仅在首次同步时弹出完整进度窗，后续常规同步静默执行，仅在同步完成或发生错误时弹出一次结果提示。
- **错误详情单击复制**：在同步结果弹窗中，单击任意错误码分组或单条错误明细即可直接复制对应详情与排查建议。

---

## [1.0.3] - 2026-11-27

### 新增
- 内置微软官方第一方 **Microsoft Graph CLI** 公共 Client ID（`14d82eec-204b-4c2f-b7e8-296a70dab67e`）作为默认配置，新用户无需注册 Azure 应用即可直接登录。
- 保护用户已有配置：已自定义 Client ID 的用户在升级插件后会自动保留原配置，不被默认值覆盖，并支持随时自由切换或一键恢复默认 ID。

---

## [1.0.2] - 2026-11-27

### 新增
- 引入完整结构化错误码体系（`E_AUTH_*`、`E_NET_*`、`E_API_*`、`E_DL_*`、`E_UL_*`、`E_FS_*`）与中文排查建议。
- 新增实时同步进度弹窗，展示当前阶段、已完成文件数、已传输字节数及实时错误计数。
- 同步结果弹窗新增按错误码归类统计与「复制全部错误详情 / 诊断日志」功能。

---

## [1.0.1] - 2026-11-27

### 修复
- 修复个人版 Microsoft OneDrive 因 `$select` 参数导致不返回 `@microsoft.graph.downloadUrl`、从而引起文件批量下载失败的问题；新增 `/content` 下载兜底策略。
- 为单次网络请求增加 45 秒超时保护与 `429` / `5xx` 退避重试，提升手机端弱网与代理环境下的稳定性。

---

## [1.0.0] - 2026-11-26

### 首次发布
- 实现基于 Microsoft Graph API 与 OAuth 2.0 Device Code Flow 的手机端（iOS / Android）与桌面端全平台 OneDrive 双向同步。
- 纯 TypeScript 实现微软 160-bit QuickXorHash 算法与三路增量同步规划器。
- 支持大文件（> 4 MiB）Upload Session 分片上传、云端文件夹浏览器、多种冲突处理策略、启动/定时自动同步与凭据强制隔离。
