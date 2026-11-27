import { Notice, Platform, Plugin } from "obsidian";
import {
  DEFAULT_PLUGIN_DATA,
  mergePluginSettings,
} from "./constants";
import { OneDriveAuthManager } from "./onedrive/auth";
import { OneDriveClient } from "./onedrive/client";
import { SyncEngine } from "./sync/engine";
import type { PluginData, SyncDirection, SyncReport } from "./types";
import { OneDriveSyncSettingTab } from "./ui/settingsTab";
import { SyncProgressModal } from "./ui/syncProgressModal";
import { SyncPreviewModal, SyncResultModal } from "./ui/syncResultModal";
import { classifyError, formatBytes } from "./utils/errors";

export default class OneDriveSyncPlugin extends Plugin {
  public data: PluginData = structuredClone(DEFAULT_PLUGIN_DATA);
  public authManager!: OneDriveAuthManager;
  public client!: OneDriveClient;
  public syncEngine!: SyncEngine;
  public lastReport: SyncReport | null = null;

  private isSyncing = false;
  private statusBarEl: HTMLElement | null = null;
  private autoSyncIntervalId: number | null = null;
  private startupTimeoutId: number | null = null;
  private activeNotice: Notice | null = null;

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
      fileManager: this.app.fileManager,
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

    void this.ensureNoMediaFile();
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
    this.clearActiveNotice();
  }

  public async ensureNoMediaFile(): Promise<void> {
    if (!this.data.settings.createNoMediaFile) return;
    try {
      const exists = await this.app.vault.adapter.exists(".nomedia");
      if (!exists) {
        await this.app.vault.adapter.write(".nomedia", "");
      }
    } catch {
      // Non-fatal: ignore adapter write failures
    }
  }

  private clearActiveNotice(): void {
    if (this.activeNotice) {
      this.activeNotice.hide();
      this.activeNotice = null;
    }
  }

  private showSingleNotice(message: string, timeout = 5000): Notice {
    this.clearActiveNotice();
    const notice = new Notice(message, timeout);
    this.activeNotice = notice;
    return notice;
  }

  public async loadPluginData(): Promise<void> {
    const raw = (await this.loadData()) as Partial<PluginData> | null;
    const hasSnapshot = Object.keys(raw?.snapshot ?? {}).length > 0;
    this.data = {
      settings: mergePluginSettings(raw?.settings),
      auth: raw?.auth ?? null,
      snapshot: raw?.snapshot ?? {},
      lastSyncTime: raw?.lastSyncTime ?? null,
      lastSyncSummary: raw?.lastSyncSummary ?? null,
      initialSyncCompleted:
        raw?.initialSyncCompleted ?? (hasSnapshot || Boolean(raw?.lastSyncTime)),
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
      this.showSingleNotice("OneDrive 正在同步中，请稍候...");
      return;
    }
    if (!this.authManager.isSignedIn()) {
      this.showSingleNotice("请先在 OneDrive 同步设置中登录账号。");
      return;
    }

    this.isSyncing = true;
    this.setStatusBarText("OneDrive: 扫描中...");
    const scanNotice = Platform.isMobile
      ? this.showSingleNotice("OneDrive 正在扫描云端目录...", 0)
      : null;
    try {
      const plan = await this.syncEngine.planSync(direction, (p) => {
        if (p.detailText) {
          this.setStatusBarText(`OneDrive: ${p.detailText}`);
          scanNotice?.setMessage(p.detailText);
        }
      });
      this.clearActiveNotice();
      new SyncPreviewModal(this.app, {
        plan,
        onConfirm: () => {
          void this.runSync(direction, { showResultModal: true });
        },
      }).open();
    } catch (err) {
      const classified = classifyError(err);
      this.showSingleNotice(
        `[${classified.code}] 预览失败: ${classified.message}\n提示: ${classified.hint}`,
        10000
      );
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
      this.showSingleNotice("OneDrive 正在同步中，请勿重复操作。");
      return;
    }
    if (!this.authManager.isSignedIn()) {
      this.showSingleNotice(
        "[E_AUTH_NOT_SIGNED_IN] 尚未登录 OneDrive，请先前往设置完成授权。"
      );
      return;
    }

    const startedAt = Date.now();
    const isFirstSync = !this.data.initialSyncCompleted;
    this.isSyncing = true;
    this.setStatusBarText("OneDrive: 同步中...");

    let progressModal: SyncProgressModal | null = null;
    let progressNotice: Notice | null = null;
    let lastNoticeAt = 0;

    const ensureBackgroundNotice = () => {
      if (!progressNotice) {
        progressNotice = this.showSingleNotice("OneDrive 正在同步...", 0);
      }
    };

    // Only show detailed progress modal during the very first sync
    if (isFirstSync) {
      progressModal = new SyncProgressModal(this.app, {
        onBackground: () => {
          progressModal = null;
          ensureBackgroundNotice();
        },
      });
      progressModal.open();
    }

    this.client.setRetryListener((info) => {
      progressModal?.showRetry(info);
      const now = Date.now();
      if (progressNotice && now - lastNoticeAt >= 400) {
        lastNoticeAt = now;
        const codeLabel =
          info.status === 429
            ? "HTTP 429 限流"
            : info.status > 0
              ? `HTTP ${info.status}`
              : "网络波动";
        progressNotice.setMessage(
          `OneDrive ${codeLabel}，${info.waitSec}s 后第 ${info.attempt}/${info.maxRetries} 次重试...`
        );
      }
    });

    try {
      const plan = await this.syncEngine.planSync(direction, (p) => {
        progressModal?.updateProgress(p);
        if (p.detailText) {
          this.setStatusBarText(`OneDrive: ${p.detailText}`);
        }
        const now = Date.now();
        if (progressNotice && now - lastNoticeAt >= 400) {
          lastNoticeAt = now;
          progressNotice.setMessage(p.detailText || "OneDrive 正在扫描...");
        }
      });

      const report = await this.syncEngine.executePlan(plan, (p) => {
        progressModal?.updateProgress(p);
        if (p.phase === "executing") {
          this.setStatusBarText(
            `OneDrive: ${p.completed}/${p.total} (↓${p.downloadedCount ?? 0} ↑${p.uploadedCount ?? 0} 错${p.failedCount ?? 0})`
          );
          const now = Date.now();
          if (
            progressNotice &&
            (now - lastNoticeAt >= 400 || p.completed === p.total)
          ) {
            lastNoticeAt = now;
            const sizePart =
              p.totalBytes && p.totalBytes > 0
                ? ` · ${formatBytes(p.transferredBytes ?? 0)}/${formatBytes(p.totalBytes)}`
                : "";
            progressNotice.setMessage(
              `OneDrive (${p.completed}/${p.total}${sizePart}) ↓${p.downloadedCount ?? 0} ↑${p.uploadedCount ?? 0} 错${p.failedCount ?? 0}\n${p.currentPath ?? ""}`
            );
          }
        }
      });

      await this.ensureNoMediaFile();

      this.lastReport = report;
      const changedCount =
        report.uploaded +
        report.downloaded +
        report.deletedLocal +
        report.deletedRemote +
        report.conflictsResolved;
      const summary = `↑${report.uploaded} ↓${report.downloaded} 删${report.deletedLocal + report.deletedRemote} 冲突${report.conflictsResolved}${report.errors.length > 0 ? ` 错${report.errors.length}` : ""}`;

      if (changedCount > 0 || report.skippedUnchanged > 0 || report.errors.length === 0) {
        this.data.initialSyncCompleted = true;
      }
      this.data.lastSyncTime = report.finishedAt;
      this.data.lastSyncSummary = summary;
      await this.savePluginData();

      this.setStatusBarText(`OneDrive: ${summary}`);
      progressModal?.close();
      progressModal = null;
      this.clearActiveNotice();
      progressNotice = null;

      if (report.errors.length > 0) {
        new SyncResultModal(this.app, report, {
          version: this.manifest.version,
          remoteFolderPath: this.data.settings.remoteFolderPath,
        }).open();
      } else if (isFirstSync || opts?.showResultModal) {
        new SyncResultModal(this.app, report, {
          version: this.manifest.version,
          remoteFolderPath: this.data.settings.remoteFolderPath,
        }).open();
      } else if (this.data.settings.showNotifications) {
        this.showSingleNotice(
          changedCount === 0
            ? "OneDrive 同步完成：已是最新，无变更"
            : `OneDrive 同步完成 (${summary})`
        );
      }
    } catch (err) {
      const classified = classifyError(err);
      const errReport: SyncReport = {
        direction,
        startedAt,
        finishedAt: Date.now(),
        uploaded: 0,
        downloaded: 0,
        deletedLocal: 0,
        deletedRemote: 0,
        conflictsResolved: 0,
        skippedUnchanged: 0,
        skippedOther: 0,
        errors: [
          {
            code: classified.code,
            httpStatus: classified.httpStatus,
            graphCode: classified.graphCode,
            hint: classified.hint,
            path: "(同步流程)",
            action: "download",
            message: classified.message,
          },
        ],
      };
      this.lastReport = errReport;
      progressModal?.close();
      progressModal = null;
      this.clearActiveNotice();
      progressNotice = null;
      this.setStatusBarText(`OneDrive: 失败 [${classified.code}]`);
      new SyncResultModal(this.app, errReport, {
        version: this.manifest.version,
        remoteFolderPath: this.data.settings.remoteFolderPath,
      }).open();
    } finally {
      this.client.setRetryListener(null);
      if (progressNotice) {
        this.clearActiveNotice();
      }
      this.isSyncing = false;
    }
  }
}
