import { Notice, Platform, Plugin } from "obsidian";
import { DEFAULT_PLUGIN_DATA, DEFAULT_SETTINGS } from "./constants";
import { OneDriveAuthManager } from "./onedrive/auth";
import { OneDriveClient } from "./onedrive/client";
import { SyncEngine } from "./sync/engine";
import type { PluginData, SyncDirection } from "./types";
import { OneDriveSyncSettingTab } from "./ui/settingsTab";
import { SyncPreviewModal, SyncResultModal } from "./ui/syncResultModal";

export default class OneDriveSyncPlugin extends Plugin {
  public data: PluginData = structuredClone(DEFAULT_PLUGIN_DATA);
  public authManager!: OneDriveAuthManager;
  public client!: OneDriveClient;
  public syncEngine!: SyncEngine;

  private isSyncing = false;
  private statusBarEl: HTMLElement | null = null;
  private autoSyncIntervalId: number | null = null;
  private startupTimeoutId: number | null = null;

  async onload(): Promise<void> {
    await this.loadPluginData();

    this.authManager = new OneDriveAuthManager({
      auth: this.data.auth,
      clientId: this.data.settings.clientId,
      tenant: this.data.settings.tenant,
      onAuthChange: async (auth) => {
        this.data.auth = auth;
        await this.savePluginData();
      },
    });

    this.client = new OneDriveClient(this.authManager);

    this.syncEngine = new SyncEngine({
      vault: this.app.vault,
      client: this.client,
      getSettings: () => this.data.settings,
      getSnapshot: () => this.data.snapshot,
      saveSnapshot: async (snapshot) => {
        this.data.snapshot = snapshot;
        await this.savePluginData();
      },
    });

    this.addRibbonIcon("refresh-cw", "同步 OneDrive", () => {
      void this.runSync("bidirectional");
    });

    if (!Platform.isMobile) {
      this.statusBarEl = this.addStatusBarItem();
      this.setStatusBarText("OneDrive: 就绪");
    }

    this.addCommand({
      id: "sync-now",
      name: "立即双向同步 OneDrive",
      callback: () => void this.runSync("bidirectional"),
    });

    this.addCommand({
      id: "sync-preview",
      name: "预览 OneDrive 同步变更 (Dry Run)",
      callback: () => void this.previewSync("bidirectional"),
    });

    this.addCommand({
      id: "sync-pull",
      name: "仅从 OneDrive 拉取更新",
      callback: () => void this.runSync("pull-only", { showResultModal: true }),
    });

    this.addCommand({
      id: "sync-push",
      name: "仅推送本地变更到 OneDrive",
      callback: () => void this.runSync("push-only", { showResultModal: true }),
    });

    this.addCommand({
      id: "open-settings",
      name: "打开 OneDrive 同步设置",
      callback: () => {
        const appWithSetting = this.app as unknown as {
          setting?: { open: () => void; openTabById: (id: string) => void };
        };
        appWithSetting.setting?.open();
        appWithSetting.setting?.openTabById(this.manifest.id);
      },
    });

    this.addSettingTab(new OneDriveSyncSettingTab(this.app, this));

    this.resetAutoSyncTimer();

    if (this.data.settings.syncOnStartup && this.authManager.isSignedIn()) {
      this.startupTimeoutId = window.setTimeout(() => {
        this.startupTimeoutId = null;
        void this.runSync("bidirectional");
      }, 3000);
    }
  }

  onunload(): void {
    if (this.startupTimeoutId !== null) {
      window.clearTimeout(this.startupTimeoutId);
      this.startupTimeoutId = null;
    }
    if (this.autoSyncIntervalId !== null) {
      window.clearInterval(this.autoSyncIntervalId);
      this.autoSyncIntervalId = null;
    }
  }

  public async loadPluginData(): Promise<void> {
    const raw = (await this.loadData()) as Partial<PluginData> | null;
    this.data = {
      settings: {
        ...DEFAULT_SETTINGS,
        ...(raw?.settings ?? {}),
      },
      auth: raw?.auth ?? null,
      snapshot: raw?.snapshot ?? {},
      lastSyncTime: raw?.lastSyncTime ?? null,
      lastSyncSummary: raw?.lastSyncSummary ?? null,
    };
  }

  public async savePluginData(): Promise<void> {
    await this.saveData(this.data);
  }

  public resetAutoSyncTimer(): void {
    if (this.autoSyncIntervalId !== null) {
      window.clearInterval(this.autoSyncIntervalId);
      this.autoSyncIntervalId = null;
    }

    const minutes = this.data.settings.autoSyncIntervalMinutes;
    if (minutes > 0) {
      this.autoSyncIntervalId = window.setInterval(() => {
        if (!this.isSyncing && this.authManager.isSignedIn()) {
          void this.runSync("bidirectional");
        }
      }, minutes * 60_000);
      this.registerInterval(this.autoSyncIntervalId);
    }
  }

  private setStatusBarText(text: string): void {
    this.statusBarEl?.setText(text);
  }

  public async previewSync(direction: SyncDirection): Promise<void> {
    if (this.isSyncing) {
      new Notice("正在同步中，请稍候...");
      return;
    }
    if (!this.authManager.isSignedIn()) {
      new Notice("请先在 OneDrive 同步设置中登录账号。");
      return;
    }

    this.isSyncing = true;
    this.setStatusBarText("OneDrive: 扫描中...");
    try {
      const plan = await this.syncEngine.planSync(direction);
      new SyncPreviewModal(this.app, {
        plan,
        onConfirm: () => {
          void this.runSync(direction, { showResultModal: true });
        },
      }).open();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`预览同步失败: ${msg}`);
    } finally {
      this.isSyncing = false;
      this.setStatusBarText("OneDrive: 就绪");
    }
  }

  public async runSync(
    direction: SyncDirection,
    opts?: { showResultModal?: boolean }
  ): Promise<void> {
    if (this.isSyncing) {
      new Notice("OneDrive 正在同步中，请勿重复操作。");
      return;
    }
    if (!this.authManager.isSignedIn()) {
      new Notice("尚未登录 OneDrive，请先前往设置完成授权。");
      return;
    }

    this.isSyncing = true;
    this.setStatusBarText("OneDrive: 同步中...");
    const progressNotice = Platform.isMobile
      ? new Notice("OneDrive 正在扫描文件...", 0)
      : null;

    try {
      const plan = await this.syncEngine.planSync(direction, (p) => {
        if (p.currentPath) {
          this.setStatusBarText(`OneDrive: ${p.currentPath}`);
          progressNotice?.setMessage(`OneDrive: ${p.currentPath}`);
        }
      });

      const report = await this.syncEngine.executePlan(plan, (p) => {
        if (p.phase === "executing") {
          this.setStatusBarText(`OneDrive: ${p.completed}/${p.total}`);
          if (p.completed === 1 || p.completed % 5 === 0 || p.completed === p.total) {
            progressNotice?.setMessage(
              `OneDrive 同步中 (${p.completed}/${p.total}): ${p.currentPath ?? ""}`
            );
          }
        }
      });

      const summary = `↑${report.uploaded} ↓${report.downloaded} 删${report.deletedLocal + report.deletedRemote} 冲突${report.conflictsResolved}`;
      this.data.lastSyncTime = report.finishedAt;
      this.data.lastSyncSummary = summary;
      await this.savePluginData();

      this.setStatusBarText(`OneDrive: ${summary}`);

      if (opts?.showResultModal || report.errors.length > 0) {
        new SyncResultModal(this.app, report).open();
      } else if (this.data.settings.showNotifications) {
        new Notice(`OneDrive 同步完成 (${summary})`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatusBarText("OneDrive: 同步失败");
      new Notice(`OneDrive 同步失败: ${msg}`, 8000);
    } finally {
      progressNotice?.hide();
      this.isSyncing = false;
    }
  }
}
