import { App, Modal, Setting } from "obsidian";
import type { RetryEvent } from "../onedrive/client";
import type { SyncErrorItem, SyncProgress } from "../types";
import { formatBytes } from "../utils/errors";

export class SyncProgressModal extends Modal {
  private onBackground: () => void;
  private phaseEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private pathEl!: HTMLElement;
  private fillEl!: HTMLElement;
  private dlCountEl!: HTMLElement;
  private ulCountEl!: HTMLElement;
  private errCountEl!: HTMLElement;
  private retryEl!: HTMLElement;
  private errBoxEl!: HTMLElement;
  private recentErrors: SyncErrorItem[] = [];

  constructor(app: App, opts: { onBackground: () => void }) {
    super(app);
    this.onBackground = opts.onBackground;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    new Setting(contentEl).setName("OneDrive 同步进度").setHeading();

    this.phaseEl = contentEl.createDiv({ cls: "ods-status-card-sub" });
    this.phaseEl.setText("准备中...");

    const bar = contentEl.createDiv({ cls: "ods-progress-bar" });
    this.fillEl = bar.createDiv({ cls: "ods-progress-fill" });

    this.statusEl = contentEl.createDiv({ cls: "ods-status-card-title" });
    this.statusEl.setText("正在初始化同步...");

    this.pathEl = contentEl.createDiv({ cls: "ods-folder-path" });
    this.pathEl.setText("等待开始");

    const grid = contentEl.createDiv({ cls: "ods-summary-grid" });
    this.dlCountEl = this.addCell(grid, "已下载", "0");
    this.ulCountEl = this.addCell(grid, "已上传", "0");
    this.errCountEl = this.addCell(grid, "失败", "0");

    this.retryEl = contentEl.createDiv({ cls: "ods-retry-banner" });
    this.retryEl.hide();

    this.errBoxEl = contentEl.createDiv({ cls: "ods-error-box" });
    this.errBoxEl.hide();

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const bgBtn = btnRow.createEl("button", {
      text: "转入后台运行",
    });
    bgBtn.addEventListener("click", () => {
      this.close();
      this.onBackground();
    });
  }

  private addCell(parent: HTMLElement, label: string, initial: string): HTMLElement {
    const cell = parent.createDiv({ cls: "ods-summary-item" });
    cell.createSpan({ text: label });
    return cell.createSpan({ text: initial, cls: "ods-summary-count" });
  }

  public updateProgress(p: SyncProgress): void {
    if (!this.statusEl) return;

    if (p.phase === "scanning-local" || p.phase === "scanning-remote") {
      this.phaseEl.setText("阶段 1/2：扫描本地与云端目录");
      this.fillEl.setCssProps({
        width: p.phase === "scanning-remote" ? "25%" : "10%",
      });
      this.statusEl.setText(p.detailText || "正在扫描文件...");
      if (p.currentPath) {
        this.pathEl.setText(p.currentPath);
      }
      return;
    }

    if (p.phase === "planning") {
      this.phaseEl.setText("阶段 1/2：生成同步计划");
      this.fillEl.setCssProps({ width: "30%" });
      this.statusEl.setText(p.detailText || "正在比对文件哈希...");
      return;
    }

    if (p.phase === "executing") {
      this.phaseEl.setText("阶段 2/2：传输与同步文件");
      const pct =
        p.total > 0
          ? Math.min(100, Math.round((p.completed / p.total) * 100))
          : 100;
      this.fillEl.setCssProps({ width: `${pct}%` });

      const sizeInfo =
        p.totalBytes && p.totalBytes > 0
          ? ` · ${formatBytes(p.transferredBytes ?? 0)} / ${formatBytes(p.totalBytes)}`
          : "";
      this.statusEl.setText(`进度 ${p.completed}/${p.total} (${pct}%)${sizeInfo}`);
      this.pathEl.setText(p.detailText || p.currentPath || "");

      this.dlCountEl.setText(String(p.downloadedCount ?? 0));
      this.ulCountEl.setText(String(p.uploadedCount ?? 0));
      this.errCountEl.setText(String(p.failedCount ?? 0));

      if (p.latestError) {
        this.recentErrors.unshift(p.latestError);
        if (this.recentErrors.length > 5) {
          this.recentErrors.pop();
        }
        this.renderRecentErrors();
      }
    }
  }

  public showRetry(info: RetryEvent): void {
    if (!this.retryEl) return;
    const label = info.status === 429 ? "微软限流 (HTTP 429)" : info.status > 0 ? `服务端异常 (HTTP ${info.status})` : "网络波动";
    this.retryEl.setText(
      `⚠ ${label}，${info.waitSec} 秒后进行第 ${info.attempt}/${info.maxRetries} 次自动重试...`
    );
    this.retryEl.show();
  }

  private renderRecentErrors(): void {
    this.errBoxEl.empty();
    this.errBoxEl.createEl("strong", { text: "最近失败记录：" });
    for (const e of this.recentErrors) {
      const row = this.errBoxEl.createDiv({ cls: "ods-error-line" });
      row.createSpan({ text: `[${e.code}]`, cls: "ods-error-code" });
      row.createSpan({ text: ` ${e.path}: ${e.message}` });
    }
    this.errBoxEl.show();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
