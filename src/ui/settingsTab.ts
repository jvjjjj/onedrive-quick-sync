import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { DEFAULT_PUBLIC_CLIENT_ID } from "../constants";
import type OneDriveSyncPlugin from "../main";
import type { ConflictStrategy, TenantType } from "../types";
import { DeviceAuthModal } from "./deviceAuthModal";
import { FolderPickerModal } from "./folderPickerModal";
import { SyncResultModal } from "./syncResultModal";

export class OneDriveSyncSettingTab extends PluginSettingTab {
  private plugin: OneDriveSyncPlugin;

  constructor(app: App, plugin: OneDriveSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const settings = this.plugin.data.settings;
    const auth = this.plugin.data.auth;

    new Setting(containerEl).setName("OneDrive 同步设置").setHeading();

    // 1. Account Status Card
    const card = containerEl.createDiv({ cls: "ods-status-card" });
    const title = card.createDiv({ cls: "ods-status-card-title" });
    if (auth) {
      title.setText(`✅ 已连接: ${auth.accountName}`);
      card.createDiv({
        cls: "ods-status-card-sub",
        text: auth.accountEmail || "Microsoft 账号已授权",
      });
    } else {
      title.setText("⚪ 尚未登录 OneDrive");
      card.createDiv({
        cls: "ods-status-card-sub",
        text: "请先填写下方 Client ID，然后点击“登录 OneDrive”。",
      });
    }

    if (this.plugin.data.lastSyncTime) {
      const timeStr = new Date(this.plugin.data.lastSyncTime).toLocaleString();
      card.createDiv({
        cls: "ods-status-card-sub",
        text: `上次同步: ${timeStr}${this.plugin.data.lastSyncSummary ? ` (${this.plugin.data.lastSyncSummary})` : ""}`,
      });
    }

    new Setting(containerEl)
      .setName(auth ? "账号管理" : "登录 OneDrive")
      .setDesc("手机端与桌面端均通过微软设备码（Device Code）安全授权，无需回调端口。")
      .addButton((btn) => {
        if (auth) {
          btn.setButtonText("退出登录").onClick(async () => {
            await this.plugin.authManager.signOut();
            new Notice("已退出 OneDrive 登录。");
            this.display();
          });
        } else {
          btn
            .setButtonText("登录 OneDrive")
            .setCta()
            .onClick(() => {
              if (!settings.clientId.trim()) {
                new Notice("请先填写 Azure 应用 Client ID。");
                return;
              }
              new DeviceAuthModal(this.app, {
                authManager: this.plugin.authManager,
                clientId: settings.clientId.trim(),
                tenant: settings.tenant,
                onSuccess: () => this.display(),
              }).open();
            });
        }
      });

    // 2. Azure App Configuration
    new Setting(containerEl).setName("微软 Azure 应用配置").setHeading();

    const guide = containerEl.createEl("details", { cls: "ods-guide-box" });
    guide.createEl("summary", { text: "如何免费获取 Client ID？（约 2 分钟）" });
    const ol = guide.createEl("ol");
    ol.createEl("li", {
      text: "访问 Azure 门户 (portal.azure.com) → 搜索并进入「Microsoft Entra ID」→「应用注册」→「新注册」。",
    });
    ol.createEl("li", {
      text: "「受支持的账户类型」选择：任何组织目录中的账户和个人 Microsoft 账户。",
    });
    ol.createEl("li", {
      text: "注册后在「概述」页复制「应用程序(客户端) ID」并粘贴到下方。",
    });
    ol.createEl("li", {
      text: "进入左侧「身份验证」→ 高级设置 → 将「允许公共客户端流」设为「是」并保存。",
    });

    new Setting(containerEl)
      .setName("Client ID（应用程序客户端 ID）")
      .setDesc(
        "默认已填入微软官方 Microsoft Graph CLI 公共 Client ID（免注册开箱即用）；已设置的值不会覆盖，您也可以随时替换为自己的 Azure 应用 ID。"
      )
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_PUBLIC_CLIENT_ID)
          .setValue(settings.clientId)
          .onChange(async (val) => {
            settings.clientId = val.trim();
            this.plugin.authManager.updateConfig(
              settings.clientId,
              settings.tenant
            );
            await this.plugin.savePluginData();
          })
      )
      .addButton((btn) =>
        btn.setButtonText("恢复默认 ID").onClick(async () => {
          settings.clientId = DEFAULT_PUBLIC_CLIENT_ID;
          this.plugin.authManager.updateConfig(
            settings.clientId,
            settings.tenant
          );
          await this.plugin.savePluginData();
          new Notice("已恢复默认公共 Client ID。");
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("Microsoft 账户类型")
      .setDesc("个人版 OneDrive 推荐选 common 或 consumers；学校/公司账号选 organizations。")
      .addDropdown((dd) =>
        dd
          .addOption("common", "通用 (个人 + 工作/学校)")
          .addOption("consumers", "仅个人 Microsoft 账号")
          .addOption("organizations", "仅工作或学校账号")
          .setValue(settings.tenant)
          .onChange(async (val) => {
            settings.tenant = val as TenantType;
            this.plugin.authManager.updateConfig(
              settings.clientId,
              settings.tenant
            );
            await this.plugin.savePluginData();
          })
      );

    // 3. Remote Folder
    new Setting(containerEl).setName("OneDrive 同步目录").setHeading();

    new Setting(containerEl)
      .setName("云端仓库路径")
      .setDesc("OneDrive 中对应当前 Obsidian 仓库的文件夹路径（例如 /Obsidian/MyVault）。")
      .addText((text) =>
        text
          .setPlaceholder("/Obsidian")
          .setValue(settings.remoteFolderPath)
          .onChange(async (val) => {
            settings.remoteFolderPath = val.trim() || "/";
            await this.plugin.savePluginData();
          })
      )
      .addButton((btn) =>
        btn.setButtonText("浏览选择").onClick(() => {
          if (!this.plugin.authManager.isSignedIn()) {
            new Notice("请先登录 OneDrive 再浏览云端文件夹。");
            return;
          }
          new FolderPickerModal(this.app, {
            client: this.plugin.client,
            initialPath: settings.remoteFolderPath,
            onSelect: (selected) => {
              void (async () => {
                settings.remoteFolderPath = selected;
                await this.plugin.savePluginData();
                this.display();
              })();
            },
          }).open();
        })
      );

    // 4. Sync Strategy
    new Setting(containerEl).setName("同步策略与安全选项").setHeading();

    new Setting(containerEl)
      .setName("冲突处理方式")
      .setDesc("当本地与云端同时修改了同一个文件时如何处理。")
      .addDropdown((dd) =>
        dd
          .addOption("keep-both", "保留两个版本（最安全，生成 .conflict 副本）")
          .addOption("newer-wins", "修改时间较新者覆盖")
          .addOption("local-wins", "始终以本地为准")
          .addOption("remote-wins", "始终以云端为准")
          .setValue(settings.conflictStrategy)
          .onChange(async (val) => {
            settings.conflictStrategy = val as ConflictStrategy;
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("允许删除本地文件")
      .setDesc("当云端删除了某文件时，同步将本地对应文件移入系统回收站/Obsidian 回收站。")
      .addToggle((toggle) =>
        toggle.setValue(settings.allowLocalDelete).onChange(async (val) => {
          settings.allowLocalDelete = val;
          await this.plugin.savePluginData();
        })
      );

    new Setting(containerEl)
      .setName("允许删除云端文件")
      .setDesc("当本地删除了某文件时，同步将云端对应文件移入 OneDrive 回收站。")
      .addToggle((toggle) =>
        toggle.setValue(settings.allowRemoteDelete).onChange(async (val) => {
          settings.allowRemoteDelete = val;
          await this.plugin.savePluginData();
        })
      );

    new Setting(containerEl)
      .setName(`同步 ${this.app.vault.configDir} 配置目录`)
      .setDesc("开启后可同步外观主题与插件配置（已自动强制排除本插件登录凭据及 workspace.json）。")
      .addToggle((toggle) =>
        toggle.setValue(settings.syncConfigDir).onChange(async (val) => {
          settings.syncConfigDir = val;
          await this.plugin.savePluginData();
        })
      );

    new Setting(containerEl)
      .setName("在仓库根目录自动创建 .nomedia")
      .setDesc("防止 Android 手机系统相册扫描到笔记中的图片附件；该文件仅保留在本地不同步到云端。")
      .addToggle((toggle) =>
        toggle.setValue(settings.createNoMediaFile).onChange(async (val) => {
          settings.createNoMediaFile = val;
          await this.plugin.savePluginData();
          if (val) {
            await this.plugin.ensureNoMediaFile();
          }
        })
      );

    new Setting(containerEl)
      .setName("单文件大小上限 (MB)")
      .setDesc("手机端建议控制在 50 MB 以内，防止大附件导致内存溢出 (OOM)。设为 0 表示不限制。")
      .addText((text) =>
        text
          .setPlaceholder("50")
          .setValue(String(settings.maxFileSizeMB))
          .onChange(async (val) => {
            const parsed = Number(val);
            if (Number.isFinite(parsed) && parsed >= 0) {
              settings.maxFileSizeMB = parsed;
              await this.plugin.savePluginData();
            }
          })
      );

    new Setting(containerEl)
      .setName("忽略规则（每行一条）")
      .setDesc("支持目录前缀（如 .git/）、通配符（如 *.tmp）或精确文件名。")
      .addTextArea((ta) => {
        ta.setValue(settings.ignorePatterns.join("\n"));
        ta.inputEl.rows = 4;
        ta.onChange(async (val) => {
          settings.ignorePatterns = val
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          await this.plugin.savePluginData();
        });
      });

    // 5. Auto Sync
    new Setting(containerEl).setName("自动同步").setHeading();

    new Setting(containerEl)
      .setName("启动 Obsidian 时自动同步")
      .setDesc("打开仓库 3 秒后自动执行一次双向同步。")
      .addToggle((toggle) =>
        toggle.setValue(settings.syncOnStartup).onChange(async (val) => {
          settings.syncOnStartup = val;
          await this.plugin.savePluginData();
        })
      );

    new Setting(containerEl)
      .setName("定时自动同步间隔（分钟）")
      .setDesc("设为 0 关闭定时同步；建议手机端设为 10 或 15 分钟以节省电量。")
      .addText((text) =>
        text
          .setPlaceholder("0")
          .setValue(String(settings.autoSyncIntervalMinutes))
          .onChange(async (val) => {
            const parsed = Math.max(0, Math.floor(Number(val) || 0));
            settings.autoSyncIntervalMinutes = parsed;
            await this.plugin.savePluginData();
            this.plugin.resetAutoSyncTimer();
          })
      );

    new Setting(containerEl)
      .setName("显示同步通知")
      .addToggle((toggle) =>
        toggle.setValue(settings.showNotifications).onChange(async (val) => {
          settings.showNotifications = val;
          await this.plugin.savePluginData();
        })
      );

    // 6. Manual Actions
    new Setting(containerEl).setName("手动操作").setHeading();

    const actionRow = containerEl.createDiv({ cls: "ods-btn-row" });
    const syncBtn = actionRow.createEl("button", {
      text: "立即双向同步",
      cls: "mod-cta",
    });
    syncBtn.addEventListener("click", () => {
      void this.plugin.runSync("bidirectional", { showResultModal: true });
    });

    const previewBtn = actionRow.createEl("button", { text: "预览同步变更" });
    previewBtn.addEventListener("click", () => {
      void this.plugin.previewSync("bidirectional");
    });

    const actionRow2 = containerEl.createDiv({ cls: "ods-btn-row" });
    const pullBtn = actionRow2.createEl("button", { text: "仅从云端拉取" });
    pullBtn.addEventListener("click", () => {
      void this.plugin.runSync("pull-only", { showResultModal: true });
    });

    const pushBtn = actionRow2.createEl("button", { text: "仅推送到云端" });
    pushBtn.addEventListener("click", () => {
      void this.plugin.runSync("push-only", { showResultModal: true });
    });

    const resetBtn = actionRow2.createEl("button", { text: "重置同步快照缓存" });
    resetBtn.addEventListener("click", () => {
      void (async () => {
        this.plugin.data.snapshot = {};
        this.plugin.data.initialSyncCompleted = false;
        await this.plugin.savePluginData();
        new Notice("已清空本地同步快照缓存。下次同步将显示详细进度并重新比对所有文件哈希。");
      })();
    });

    if (this.plugin.lastReport) {
      const reportRow = containerEl.createDiv({ cls: "ods-btn-row" });
      const viewReportBtn = reportRow.createEl("button", {
        text: "查看上次同步报告 / 错误详情",
      });
      viewReportBtn.addEventListener("click", () => {
        if (this.plugin.lastReport) {
          new SyncResultModal(this.app, this.plugin.lastReport, {
            version: this.plugin.manifest.version,
            remoteFolderPath: this.plugin.data.settings.remoteFolderPath,
          }).open();
        }
      });
    }
  }
}
