import {
  App,
  Notice,
  PluginSettingTab,
  requireApiVersion,
  Setting,
  type SettingDefinitionItem,
} from "obsidian";
import { DEFAULT_PUBLIC_CLIENT_ID } from "../constants";
import type OneDriveSyncPlugin from "../main";
import type { ConflictStrategy, TenantType } from "../types";
import { DeviceAuthModal } from "./deviceAuthModal";
import { FolderPickerModal } from "./folderPickerModal";
import { SyncResultModal } from "./syncResultModal";

const TENANT_OPTIONS: Record<TenantType, string> = {
  common: "通用 (个人 + 工作/学校)",
  consumers: "仅个人 Microsoft 账号",
  organizations: "仅工作或学校账号",
};

const CONFLICT_OPTIONS: Record<ConflictStrategy, string> = {
  "keep-both": "保留两个版本（最安全，生成 .conflict 副本）",
  "newer-wins": "修改时间较新者覆盖",
  "local-wins": "始终以本地为准",
  "remote-wins": "始终以云端为准",
};

export class OneDriveSyncSettingTab extends PluginSettingTab {
  private plugin: OneDriveSyncPlugin;

  constructor(app: App, plugin: OneDriveSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const settings = this.plugin.data.settings;
    const auth = this.plugin.data.auth;

    const statusLines: string[] = [];
    if (auth) {
      statusLines.push(auth.accountEmail || "Microsoft 账号已授权");
    } else {
      statusLines.push(
        "手机端与桌面端均通过微软设备码（Device Code）安全授权，无需回调端口。"
      );
    }
    if (this.plugin.data.lastSyncTime) {
      const timeStr = new Date(this.plugin.data.lastSyncTime).toLocaleString();
      statusLines.push(
        `上次同步: ${timeStr}${this.plugin.data.lastSyncSummary ? ` (${this.plugin.data.lastSyncSummary})` : ""}`
      );
    }

    return [
      {
        type: "group",
        heading: "OneDrive 同步设置",
        items: [
          {
            name: auth ? `已连接: ${auth.accountName}` : "尚未登录 OneDrive",
            desc: statusLines.join(" · "),
            aliases: ["OneDrive", "登录", "退出登录", "账号", "login", "account"],
            render: (setting) => {
              setting.addButton((btn) => {
                if (auth) {
                  btn.setButtonText("退出登录").onClick(() => {
                    void (async () => {
                      await this.plugin.authManager.signOut();
                      new Notice("已退出 OneDrive 登录。");
                      this.refreshDeclarative();
                    })();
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
                        onSuccess: () => this.refreshDeclarative(),
                      }).open();
                    });
                }
              });
            },
          },
        ],
      },
      {
        type: "group",
        heading: "微软 Azure 应用配置",
        items: [
          {
            name: "Client ID（应用程序客户端 ID）",
            desc: "默认已填入微软官方 Microsoft Graph CLI 公共 Client ID（免注册开箱即用）；已设置的值不会覆盖，您也可以随时替换为自己的 Azure 应用 ID。",
            aliases: ["Client ID", "Azure", "公共 ID", "应用注册"],
            render: (setting) => {
              setting
                .addText((text) =>
                  text
                    .setPlaceholder(DEFAULT_PUBLIC_CLIENT_ID)
                    .setValue(settings.clientId)
                    .onChange((val) => {
                      void (async () => {
                        settings.clientId = val.trim();
                        this.plugin.authManager.updateConfig(
                          settings.clientId,
                          settings.tenant
                        );
                        await this.plugin.savePluginData();
                      })();
                    })
                )
                .addButton((btn) =>
                  btn.setButtonText("恢复默认 ID").onClick(() => {
                    void (async () => {
                      settings.clientId = DEFAULT_PUBLIC_CLIENT_ID;
                      this.plugin.authManager.updateConfig(
                        settings.clientId,
                        settings.tenant
                      );
                      await this.plugin.savePluginData();
                      new Notice("已恢复默认公共 Client ID。");
                      this.refreshDeclarative();
                    })();
                  })
                );
            },
          },
          {
            name: "Microsoft 账户类型",
            desc: "个人版 OneDrive 推荐选 common 或 consumers；学校/公司账号选 organizations。",
            aliases: ["tenant", "个人账号", "工作账号", "学校账号"],
            control: {
              type: "dropdown",
              key: "tenant",
              options: TENANT_OPTIONS,
            },
          },
          {
            name: "自定义 Azure 应用配置指南",
            desc: "免注册即可直接使用默认公共 ID；若需使用自有 Azure 应用，可展开查看 4 步注册方法。",
            searchable: false,
            render: (setting) => {
              this.appendAzureGuide(setting.descEl);
            },
          },
        ],
      },
      {
        type: "group",
        heading: "OneDrive 同步目录",
        items: [
          {
            name: "云端仓库路径",
            desc: "OneDrive 中对应当前 Obsidian 仓库的文件夹路径（例如 /Obsidian/MyVault）。",
            aliases: ["remote folder", "同步目录", "云端路径", "文件夹"],
            render: (setting) => {
              setting
                .addText((text) =>
                  text
                    .setPlaceholder("/Obsidian")
                    .setValue(settings.remoteFolderPath)
                    .onChange((val) => {
                      void (async () => {
                        settings.remoteFolderPath = val.trim() || "/";
                        await this.plugin.savePluginData();
                      })();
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
                          this.refreshDeclarative();
                        })();
                      },
                    }).open();
                  })
                );
            },
          },
        ],
      },
      {
        type: "group",
        heading: "同步策略与安全选项",
        items: [
          {
            name: "冲突处理方式",
            desc: "当本地与云端同时修改了同一个文件时如何处理。",
            aliases: ["conflict", "冲突", "保留双份"],
            control: {
              type: "dropdown",
              key: "conflictStrategy",
              options: CONFLICT_OPTIONS,
            },
          },
          {
            name: "允许删除本地文件",
            desc: "当云端删除了某文件时，同步将本地对应文件移入系统回收站/Obsidian 回收站。",
            aliases: ["delete local", "删除本地"],
            control: {
              type: "toggle",
              key: "allowLocalDelete",
            },
          },
          {
            name: "允许删除云端文件",
            desc: "当本地删除了某文件时，同步将云端对应文件移入 OneDrive 回收站。",
            aliases: ["delete remote", "删除云端"],
            control: {
              type: "toggle",
              key: "allowRemoteDelete",
            },
          },
          {
            name: `同步 ${this.app.vault.configDir} 配置目录`,
            desc: "开启后可同步外观主题与插件配置（已自动强制排除本插件登录凭据及 workspace.json）。",
            aliases: ["configDir", "配置目录", "主题", "插件同步"],
            control: {
              type: "toggle",
              key: "syncConfigDir",
            },
          },
          {
            name: "在仓库根目录自动创建 .nomedia",
            desc: "防止 Android 手机系统相册扫描到笔记中的图片附件；该文件仅保留在本地不同步到云端。",
            aliases: ["nomedia", "Android", "相册"],
            control: {
              type: "toggle",
              key: "createNoMediaFile",
            },
          },
          {
            name: "单文件大小上限 (MB)",
            desc: "手机端建议控制在 50 MB 以内，防止大附件导致内存溢出 (OOM)。设为 0 表示不限制。",
            aliases: ["maxFileSizeMB", "大小限制", "大文件"],
            control: {
              type: "number",
              key: "maxFileSizeMB",
              min: 0,
              placeholder: "50",
            },
          },
          {
            name: "忽略规则（每行一条）",
            desc: "支持目录前缀（如 .git/）、通配符（如 *.tmp）或精确文件名。",
            aliases: ["ignore", "忽略", "排除"],
            control: {
              type: "textarea",
              key: "ignorePatterns",
              rows: 4,
              placeholder: ".git/\n*.tmp",
            },
          },
        ],
      },
      {
        type: "group",
        heading: "自动同步",
        items: [
          {
            name: "启动 Obsidian 时自动同步",
            desc: "打开仓库 3 秒后自动执行一次双向同步。",
            aliases: ["startup", "启动同步"],
            control: {
              type: "toggle",
              key: "syncOnStartup",
            },
          },
          {
            name: "定时自动同步间隔（分钟）",
            desc: "设为 0 关闭定时同步；建议手机端设为 10 或 15 分钟以节省电量。",
            aliases: ["interval", "定时同步"],
            control: {
              type: "number",
              key: "autoSyncIntervalMinutes",
              min: 0,
              step: 1,
              placeholder: "0",
            },
          },
          {
            name: "显示同步通知",
            desc: "仅在有文件变更同步完成或发生错误时弹出提示（无变更时不弹窗）。",
            aliases: ["notifications", "通知"],
            control: {
              type: "toggle",
              key: "showNotifications",
            },
          },
        ],
      },
      {
        type: "group",
        heading: "手动操作",
        items: [
          {
            name: "立即双向同步",
            desc: "立即执行本地与 OneDrive 的双向三路同步。",
            aliases: ["sync", "双向同步"],
            action: () => {
              void this.plugin.runSync("bidirectional", {
                showResultModal: true,
              });
            },
          },
          {
            name: "预览同步变更",
            desc: "仅扫描并预览将要上传、下载或删除的文件，不实际修改任何内容。",
            aliases: ["preview", "dry run", "预览"],
            action: () => {
              void this.plugin.previewSync("bidirectional");
            },
          },
          {
            name: "仅从云端拉取",
            desc: "仅下载云端新增或更新的文件到本地，不上传本地变更。",
            aliases: ["pull", "拉取", "下载"],
            action: () => {
              void this.plugin.runSync("pull-only", { showResultModal: true });
            },
          },
          {
            name: "仅推送到云端",
            desc: "仅将本地新增或修改的文件上传到 OneDrive。",
            aliases: ["push", "推送", "上传"],
            action: () => {
              void this.plugin.runSync("push-only", { showResultModal: true });
            },
          },
          {
            name: "重置同步快照缓存",
            desc: "清空本地同步基准快照，下次同步将显示完整进度窗口并重新比对全部文件哈希。",
            aliases: ["reset", "快照", "缓存"],
            action: () => {
              void (async () => {
                this.plugin.data.snapshot = {};
                this.plugin.data.initialSyncCompleted = false;
                await this.plugin.savePluginData();
                new Notice(
                  "已清空本地同步快照缓存。下次同步将显示详细进度并重新比对所有文件哈希。"
                );
              })();
            },
          },
          {
            name: "查看上次同步报告 / 错误详情",
            desc: "打开最近一次同步的详细统计与错误排查弹窗（支持一键复制诊断日志）。",
            aliases: ["report", "error", "错误详情", "诊断日志"],
            visible: () => Boolean(this.plugin.lastReport),
            action: () => {
              if (this.plugin.lastReport) {
                new SyncResultModal(this.app, this.plugin.lastReport, {
                  version: this.plugin.manifest.version,
                  remoteFolderPath: this.plugin.data.settings.remoteFolderPath,
                }).open();
              }
            },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    const settings = this.plugin.data.settings;
    switch (key) {
      case "tenant":
        return settings.tenant;
      case "conflictStrategy":
        return settings.conflictStrategy;
      case "allowLocalDelete":
        return settings.allowLocalDelete;
      case "allowRemoteDelete":
        return settings.allowRemoteDelete;
      case "syncConfigDir":
        return settings.syncConfigDir;
      case "createNoMediaFile":
        return settings.createNoMediaFile;
      case "maxFileSizeMB":
        return settings.maxFileSizeMB;
      case "ignorePatterns":
        return settings.ignorePatterns.join("\n");
      case "syncOnStartup":
        return settings.syncOnStartup;
      case "autoSyncIntervalMinutes":
        return settings.autoSyncIntervalMinutes;
      case "showNotifications":
        return settings.showNotifications;
      default:
        return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.data.settings;
    switch (key) {
      case "tenant":
        settings.tenant = value as TenantType;
        this.plugin.authManager.updateConfig(
          settings.clientId,
          settings.tenant
        );
        break;
      case "conflictStrategy":
        settings.conflictStrategy = value as ConflictStrategy;
        break;
      case "allowLocalDelete":
        settings.allowLocalDelete = Boolean(value);
        break;
      case "allowRemoteDelete":
        settings.allowRemoteDelete = Boolean(value);
        break;
      case "syncConfigDir":
        settings.syncConfigDir = Boolean(value);
        break;
      case "createNoMediaFile":
        settings.createNoMediaFile = Boolean(value);
        await this.plugin.savePluginData();
        if (settings.createNoMediaFile) {
          await this.plugin.ensureNoMediaFile();
        }
        return;
      case "maxFileSizeMB": {
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed >= 0) {
          settings.maxFileSizeMB = parsed;
        }
        break;
      }
      case "ignorePatterns":
        settings.ignorePatterns = String(value ?? "")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      case "syncOnStartup":
        settings.syncOnStartup = Boolean(value);
        break;
      case "autoSyncIntervalMinutes": {
        const parsed = Math.max(0, Math.floor(Number(value) || 0));
        settings.autoSyncIntervalMinutes = parsed;
        await this.plugin.savePluginData();
        this.plugin.resetAutoSyncTimer();
        return;
      }
      case "showNotifications":
        settings.showNotifications = Boolean(value);
        break;
      default:
        return;
    }
    await this.plugin.savePluginData();
  }

  /**
   * Refreshes declarative settings on Obsidian 1.13.0+.
   */
  private refreshDeclarative(): void {
    if (requireApiVersion("1.13.0")) {
      this.update();
    }
  }

  /**
   * Legacy fallback for Obsidian versions earlier than 1.13.0.
   * On Obsidian 1.13.0+, getSettingDefinitions() is used instead.
   */
  display(): void {
    this.renderLegacySettings();
  }

  private renderLegacySettings(): void {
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
        text: "请先确认下方 Client ID，然后点击“登录 OneDrive”。",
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
          btn.setButtonText("退出登录").onClick(() => {
            void (async () => {
              await this.plugin.authManager.signOut();
              new Notice("已退出 OneDrive 登录。");
              this.renderLegacySettings();
            })();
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
                onSuccess: () => this.renderLegacySettings(),
              }).open();
            });
        }
      });

    // 2. Azure App Configuration
    new Setting(containerEl).setName("微软 Azure 应用配置").setHeading();
    this.appendAzureGuide(containerEl);

    new Setting(containerEl)
      .setName("Client ID（应用程序客户端 ID）")
      .setDesc(
        "默认已填入微软官方 Microsoft Graph CLI 公共 Client ID（免注册开箱即用）；已设置的值不会覆盖，您也可以随时替换为自己的 Azure 应用 ID。"
      )
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_PUBLIC_CLIENT_ID)
          .setValue(settings.clientId)
          .onChange((val) => {
            void (async () => {
              settings.clientId = val.trim();
              this.plugin.authManager.updateConfig(
                settings.clientId,
                settings.tenant
              );
              await this.plugin.savePluginData();
            })();
          })
      )
      .addButton((btn) =>
        btn.setButtonText("恢复默认 ID").onClick(() => {
          void (async () => {
            settings.clientId = DEFAULT_PUBLIC_CLIENT_ID;
            this.plugin.authManager.updateConfig(
              settings.clientId,
              settings.tenant
            );
            await this.plugin.savePluginData();
            new Notice("已恢复默认公共 Client ID。");
            this.renderLegacySettings();
          })();
        })
      );

    new Setting(containerEl)
      .setName("Microsoft 账户类型")
      .setDesc("个人版 OneDrive 推荐选 common 或 consumers；学校/公司账号选 organizations。")
      .addDropdown((dd) =>
        dd
          .addOptions(TENANT_OPTIONS)
          .setValue(settings.tenant)
          .onChange((val) => {
            void (async () => {
              settings.tenant = val as TenantType;
              this.plugin.authManager.updateConfig(
                settings.clientId,
                settings.tenant
              );
              await this.plugin.savePluginData();
            })();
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
          .onChange((val) => {
            void (async () => {
              settings.remoteFolderPath = val.trim() || "/";
              await this.plugin.savePluginData();
            })();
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
                this.renderLegacySettings();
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
          .addOptions(CONFLICT_OPTIONS)
          .setValue(settings.conflictStrategy)
          .onChange((val) => {
            void (async () => {
              settings.conflictStrategy = val as ConflictStrategy;
              await this.plugin.savePluginData();
            })();
          })
      );

    new Setting(containerEl)
      .setName("允许删除本地文件")
      .setDesc("当云端删除了某文件时，同步将本地对应文件移入系统回收站/Obsidian 回收站。")
      .addToggle((toggle) =>
        toggle.setValue(settings.allowLocalDelete).onChange((val) => {
          void (async () => {
            settings.allowLocalDelete = val;
            await this.plugin.savePluginData();
          })();
        })
      );

    new Setting(containerEl)
      .setName("允许删除云端文件")
      .setDesc("当本地删除了某文件时，同步将云端对应文件移入 OneDrive 回收站。")
      .addToggle((toggle) =>
        toggle.setValue(settings.allowRemoteDelete).onChange((val) => {
          void (async () => {
            settings.allowRemoteDelete = val;
            await this.plugin.savePluginData();
          })();
        })
      );

    new Setting(containerEl)
      .setName(`同步 ${this.app.vault.configDir} 配置目录`)
      .setDesc("开启后可同步外观主题与插件配置（已自动强制排除本插件登录凭据及 workspace.json）。")
      .addToggle((toggle) =>
        toggle.setValue(settings.syncConfigDir).onChange((val) => {
          void (async () => {
            settings.syncConfigDir = val;
            await this.plugin.savePluginData();
          })();
        })
      );

    new Setting(containerEl)
      .setName("在仓库根目录自动创建 .nomedia")
      .setDesc("防止 Android 手机系统相册扫描到笔记中的图片附件；该文件仅保留在本地不同步到云端。")
      .addToggle((toggle) =>
        toggle.setValue(settings.createNoMediaFile).onChange((val) => {
          void (async () => {
            settings.createNoMediaFile = val;
            await this.plugin.savePluginData();
            if (val) {
              await this.plugin.ensureNoMediaFile();
            }
          })();
        })
      );

    new Setting(containerEl)
      .setName("单文件大小上限 (MB)")
      .setDesc("手机端建议控制在 50 MB 以内，防止大附件导致内存溢出 (OOM)。设为 0 表示不限制。")
      .addText((text) =>
        text
          .setPlaceholder("50")
          .setValue(String(settings.maxFileSizeMB))
          .onChange((val) => {
            void (async () => {
              const parsed = Number(val);
              if (Number.isFinite(parsed) && parsed >= 0) {
                settings.maxFileSizeMB = parsed;
                await this.plugin.savePluginData();
              }
            })();
          })
      );

    new Setting(containerEl)
      .setName("忽略规则（每行一条）")
      .setDesc("支持目录前缀（如 .git/）、通配符（如 *.tmp）或精确文件名。")
      .addTextArea((ta) => {
        ta.setValue(settings.ignorePatterns.join("\n"));
        ta.inputEl.rows = 4;
        ta.onChange((val) => {
          void (async () => {
            settings.ignorePatterns = val
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.savePluginData();
          })();
        });
      });

    // 5. Auto Sync
    new Setting(containerEl).setName("自动同步").setHeading();

    new Setting(containerEl)
      .setName("启动 Obsidian 时自动同步")
      .setDesc("打开仓库 3 秒后自动执行一次双向同步。")
      .addToggle((toggle) =>
        toggle.setValue(settings.syncOnStartup).onChange((val) => {
          void (async () => {
            settings.syncOnStartup = val;
            await this.plugin.savePluginData();
          })();
        })
      );

    new Setting(containerEl)
      .setName("定时自动同步间隔（分钟）")
      .setDesc("设为 0 关闭定时同步；建议手机端设为 10 或 15 分钟以节省电量。")
      .addText((text) =>
        text
          .setPlaceholder("0")
          .setValue(String(settings.autoSyncIntervalMinutes))
          .onChange((val) => {
            void (async () => {
              const parsed = Math.max(0, Math.floor(Number(val) || 0));
              settings.autoSyncIntervalMinutes = parsed;
              await this.plugin.savePluginData();
              this.plugin.resetAutoSyncTimer();
            })();
          })
      );

    new Setting(containerEl)
      .setName("显示同步通知")
      .setDesc("仅在有文件变更同步完成或发生错误时弹出提示（无变更时不弹窗）。")
      .addToggle((toggle) =>
        toggle.setValue(settings.showNotifications).onChange((val) => {
          void (async () => {
            settings.showNotifications = val;
            await this.plugin.savePluginData();
          })();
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
        new Notice(
          "已清空本地同步快照缓存。下次同步将显示详细进度并重新比对所有文件哈希。"
        );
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

  private appendAzureGuide(parent: HTMLElement): void {
    const guide = parent.createEl("details", { cls: "ods-guide-box" });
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
  }
}
