# OneDrive Quick Sync

**简体中文** | [English](./README_EN.md)

一款专为 **Obsidian 手机端（Android / iOS）与桌面端（Windows / macOS / Linux）** 打造的 Microsoft OneDrive 双向同步插件。免自建服务器、免注册 Azure 应用即可开箱即用，直接与微软官方接口通信。

> Synchronize your Obsidian vault with any folder in **Microsoft OneDrive** (Personal or Work/School) across **Mobile (iOS / Android)** and **Desktop** — zero third-party relays, pure QuickXorHash three-way sync, and OAuth 2.0 Device Code login.

---

## 核心特性

- **全平台原生支持（手机端 + 桌面端）**：`isDesktopOnly: false`，零 Node.js 内置模块依赖，所有请求均通过 Obsidian 原生 `requestUrl` 发出，避免手机端 WebView 跨域（CORS）限制。
- **开箱即用，无需注册 Azure**：内置微软官方第一方 **Microsoft Graph CLI** 公共 Client ID（`14d82eec-204b-4c2f-b7e8-296a70dab67e`），安装后直接点击登录即可；若你已配置自己的 Azure 应用 Client ID，更新插件时会自动保留，不会覆盖。
- **微软设备码安全登录（OAuth 2.0 Device Code）**：手机端与桌面端无需开放本地回调端口，打开微软登录页输入 8 位设备码即可完成授权；同时支持个人版 OneDrive（`@outlook.com` / `@hotmail.com` 等）与学校/企业 Entra ID 账号。
- **三路对比 + QuickXorHash 精准增量同步**：纯 TypeScript 实现微软 160-bit QuickXorHash 算法，直接与 OneDrive 服务端文件哈希比对，结合本地快照精准识别新增、修改、删除与冲突，避免重复传输。
- **安全冲突保护**：默认采用 **保留两个版本（Keep Both）** 策略，冲突时自动生成 `.conflict-YYYYMMDD-HHmmss` 副本，绝不悄悄覆盖你的笔记；同时也支持「修改时间较新者覆盖」「以本地为准」「以云端为准」。
- **大文件分片上传 + 防内存溢出**：超过 4 MiB 的文件自动切换为 Microsoft Graph Upload Session（320 KiB 对齐分片上传），并支持设置单文件大小上限（默认 50 MB），防止手机端大附件 OOM。
- **手机端贴心优化**：
  - **自动创建 `.nomedia`**：默认在仓库根目录创建本地 `.nomedia` 文件，防止 Android 系统相册扫描到笔记里的图片附件（且不会上传到云端）。
  - **清爽不打扰的通知机制**：仅在首次同步时弹出完整进度窗，后续常规同步静默进行，仅在同步完成或出错时弹出单条结果提示，避免通知叠加刷屏。
  - **错误码 + 一键复制诊断日志**：内置结构化错误码与中文排查建议，在错误详情弹窗中单击任意错误即可复制该条详情或一键复制完整诊断日志。
- **凭据强制隔离**：即使开启了 `.obsidian` 配置目录同步，也会始终强制排除本插件的登录凭据 `data.json`、本地布局 `workspace.json` / `workspace-mobile.json` 以及 `.nomedia`。
- **支持 Obsidian 1.13+ 声明式设置与全局搜索**：在 Obsidian 1.13.0 及以上版本中，所有设置项均支持在 Obsidian 设置搜索栏直接搜索，同时完整向下兼容至 Obsidian 1.6.6。

---

## 快速开始

### 1. 安装插件

#### 方式一：社区插件市场（推荐）
1. 打开 Obsidian **设置 → 第三方插件（Community plugins）**，关闭安全模式。
2. 点击 **浏览（Browse）**，搜索 **OneDrive Quick Sync**。
3. 点击 **安装** 并 **启用**。

#### 方式二：手机端 / 桌面端手动安装
1. 前往 [GitHub Releases](https://github.com/jvjjjj/onedrive-quick-sync/releases) 下载最新版本的 3 个文件：`main.js`、`manifest.json`、`styles.css`。
2. 在你的 Obsidian 仓库目录下创建文件夹：`<你的仓库>/.obsidian/plugins/onedrive-quick-sync/`，将上述 3 个文件放进去。
3. 重启 Obsidian，在 **设置 → 第三方插件** 中开启 **OneDrive Quick Sync**。

### 2. 登录与配置（约 1 分钟）

1. 打开 **设置 → OneDrive Quick Sync**。
2. 直接点击 **登录 OneDrive**（默认已内置免注册公共 Client ID）。
3. 在弹出的设备码窗口中，点击 **复制设备码**，再打开微软官方验证页面 `https://microsoft.com/devicelogin`，粘贴设备码并登录你的 Microsoft 账号授权。
4. 授权成功后返回 Obsidian，在 **云端仓库路径** 点击 **浏览选择**，选中（或新建）你在 OneDrive 中存放笔记的文件夹（例如 `/Obsidian/MyVault`）。
5. 建议先点击 **预览同步变更** 确认要同步的文件列表，确认无误后点击 **立即双向同步**。

---

## 同步模式与策略说明

### 支持的同步命令
插件在左侧功能栏图标和命令面板（`Ctrl/Cmd + P`）中提供以下操作：
- **立即双向同步**：自动比对本地、云端与上次同步快照，完成双向同步。
- **预览同步变更（Dry Run）**：只扫描对比并展示变更清单，不实际修改任何本地或云端文件。
- **仅从云端拉取**：仅下载云端新增或更新的文件到本地。
- **仅推送到云端**：仅上传本地新增或修改的文件到云端。
- **重置同步快照缓存**：清空本地快照基准，下次同步将重新比对全部文件哈希并展示完整进度弹窗。

### 冲突处理策略
| 策略 | 说明 | 推荐场景 |
| --- | --- | --- |
| **保留两个版本（默认）** | 本地与云端同时修改同一文件时，自动另存 `.conflict-YYYYMMDD-HHmmss` 副本 | **最安全，强烈推荐** |
| **修改时间较新者覆盖** | 比较文件修改时间，较新的版本覆盖较旧版本 | 习惯单设备交替编辑 |
| **始终以本地为准** | 冲突时本地文件覆盖云端 | 以当前设备为主力库 |
| **始终以云端为准** | 冲突时云端文件覆盖本地 | 手机端只读或以电脑端为主 |

### 删除与安全保护
- **允许删除本地文件**：开启后，云端删除的文件在同步时会移入系统/Obsidian 回收站（不会永久抹除）。
- **允许删除云端文件**：开启后，本地删除的文件在同步时会移入 OneDrive 回收站。
- **忽略规则**：每行一条，支持目录前缀（如 `.git/`）、通配符（如 `*.tmp`、`*.bak`）或精确文件名。

---

## 常见错误码速查表

当同步发生异常时，结果弹窗会自动按错误码归类并给出中文排查建议，单击即可复制详情：

| 错误码 | 含义 | 排查建议 |
| --- | --- | --- |
| `E_AUTH_NOT_SIGNED_IN` | 尚未登录 OneDrive | 请先在插件设置中点击「登录 OneDrive」 |
| `E_AUTH_MISSING_CLIENT_ID` | 未填写 Client ID | 请填入自定义 Client ID，或点击「恢复默认 ID」 |
| `E_AUTH_DEVICE_CODE` | 获取或轮询设备码失败 | 检查网络连接/代理节点，或核对自定义 Client ID 配置 |
| `E_AUTH_EXPIRED` / `E_AUTH_REFRESH_FAILED` | 登录授权过期或令牌刷新失败 | 请在插件设置中退出登录并重新授权 |
| `E_NET_TIMEOUT` | 单次请求超过 45 秒超时 | 检查手机代理稳定性或切换 Wi-Fi / 蜂窝网络 |
| `E_NET_REQUEST_FAILED` | DNS / 代理 / 断网导致请求未发出 | 检查代理开关与网络连接 |
| `E_API_UNAUTHORIZED` | HTTP 401 访问令牌失效 | 请退出登录并重新授权 |
| `E_API_FORBIDDEN` | HTTP 403 权限不足或账号受限 | 确认授权时已同意 `Files.ReadWrite` 权限 |
| `E_API_NOT_FOUND` | HTTP 404 云端路径不存在 | 在设置中重新点击「浏览选择」确认云端同步目录 |
| `E_API_RATE_LIMIT` | HTTP 429 触发微软限流 | 插件会自动退避重试；若频繁出现请稍后再试 |
| `E_API_CONFLICT` / `E_API_SERVER` | HTTP 409 冲突或 5xx 服务端临时异常 | 微软 OneDrive 临时波动，稍后重试即可 |
| `E_DL_NO_URL` / `E_DL_FAILED` | 下载链接缺失或下载失败 | 检查网络代理稳定性后重试 |
| `E_UL_FAILED` / `E_UL_SESSION_FAILED` | 上传或大文件分片上传失败 | 检查网络与 OneDrive 剩余空间，或适当调小单文件上限 |
| `E_FS_READ_FAILED` / `E_FS_WRITE_FAILED` | 本地文件读写失败 | 检查设备剩余存储空间、权限及文件名非法字符 |

---

## 可选进阶：使用自定义 Azure 应用 Client ID

大多数用户直接使用插件内置的默认公共 Client ID 即可。如果你希望使用自己独立的 Azure 应用，可按以下步骤免费创建：

1. 访问 [Azure 门户 (portal.azure.com)](https://portal.azure.com/) 并登录 Microsoft 账号。
2. 搜索并进入 **Microsoft Entra ID** → **应用注册（App registrations）** → **新注册（New registration）**。
3. 填写任意应用名称（例如 `OneDrive Quick Sync`）。
4. **受支持的账户类型** 选择：**「任何组织目录中的账户和个人 Microsoft 账户」**。
5. 点击注册后，在 **概述（Overview）** 页面复制 **应用程序(客户端) ID**。
6. **关键步骤**：点击左侧 **身份验证（Authentication）** → 滚动到 **高级设置** → 将 **「允许公共客户端流」** 设为 **「是」** 并点击保存。
7. 回到 Obsidian 插件设置，将复制的 ID 粘贴到 **Client ID** 输入框即可。

---

## 隐私、权限与网络访问说明

- **仅直连微软官方接口**：本插件**不会**连接任何第三方中转服务器，不含任何遥测、统计或广告代码，仅与以下微软官方域名通信：
  - `https://login.microsoftonline.com`（OAuth 2.0 设备码登录与令牌刷新）
  - `https://graph.microsoft.com`（Microsoft Graph OneDrive API）
  - 微软 Graph 返回的预签名下载/分片上传地址
- **Vault 文件遍历权限**：作为双向同步插件，插件需要读取仓库内文件列表与内容以计算 QuickXorHash 并执行增量对比。
- **剪贴板写入权限**：仅在用户**主动点击**「复制设备码」或「复制错误详情 / 诊断日志」按钮时调用 `navigator.clipboard.writeText` 写入剪贴板；插件**绝不读取**系统剪贴板中的任何内容。
- **本地凭据安全**：OAuth 令牌仅保存在本机仓库插件目录的 `data.json` 中，且已被硬编码排除，永远不会上传至 OneDrive。

---

## 常见问题（FAQ）

**Q：个人版 Microsoft 账号（如 QQ / Outlook 邮箱）无法打开 Azure 门户怎么办？**  
A：完全不需要打开 Azure！本插件已内置微软官方公共 Client ID，安装后直接点击「登录 OneDrive」即可使用。

**Q：Android 手机相册里出现了 Obsidian 笔记的截图和图片怎么办？**  
A：请确认插件设置中的「在仓库根目录自动创建 `.nomedia`」已开启（默认开启）。开启后会在仓库根目录生成 `.nomedia`，部分手机相册可能需要几分钟或重启相册后刷新隐藏。

**Q：为什么第二次同步后不再弹出完整进度窗口？**  
A：为了不打断手机端记笔记体验，插件默认仅在**首次全量同步**时展示详细进度窗，后续同步会在后台静默执行，仅在完成或出错时弹出一次结果提示。若想重新查看完整全量同步进度，可在设置中点击「重置同步快照缓存」。

---

## 更新日志

查看完整版本历史请访问：[CHANGELOG.md](./CHANGELOG.md)

---

## 开发与构建

```bash
npm install        # 安装开发依赖
npm run typecheck  # TypeScript 严格类型检查
npm test           # 运行 Vitest 单元测试
npm run build      # 构建生产版 main.js
```

## License

[MIT](./LICENSE)
