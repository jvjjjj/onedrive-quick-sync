import { App, Modal } from "obsidian";
import type { SyncActionType, SyncPlan, SyncReport } from "../types";

function actionLabel(type: SyncActionType): { text: string; cls: string } {
  switch (type) {
    case "upload":
      return { text: "上传", cls: "ods-badge-upload" };
    case "download":
      return { text: "下载", cls: "ods-badge-download" };
    case "delete-local":
      return { text: "删本地", cls: "ods-badge-delete" };
    case "delete-remote":
      return { text: "删云端", cls: "ods-badge-delete" };
    case "conflict-keep-both":
      return { text: "保留双份", cls: "ods-badge-conflict" };
    case "skip-too-large":
      return { text: "过大跳过", cls: "ods-badge-skip" };
    case "skip-protected":
      return { text: "受保护跳过", cls: "ods-badge-skip" };
    default:
      return { text: "无变更", cls: "ods-badge-skip" };
  }
}

export class SyncPreviewModal extends Modal {
  private plan: SyncPlan;
  private onConfirm: () => void;

  constructor(
    app: App,
    opts: { plan: SyncPlan; onConfirm: () => void }
  ) {
    super(app);
    this.plan = opts.plan;
    this.onConfirm = opts.onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "同步变更预览 (Dry Run)" });

    const c = this.plan.counts;
    const grid = contentEl.createDiv({ cls: "ods-summary-grid" });
    this.addSummaryCell(grid, "准备上传", c.upload);
    this.addSummaryCell(grid, "准备下载", c.download);
    this.addSummaryCell(grid, "删除本地", c.deleteLocal);
    this.addSummaryCell(grid, "删除云端", c.deleteRemote);
    this.addSummaryCell(grid, "冲突保留双份", c.conflictKeepBoth);
    this.addSummaryCell(grid, "无变更跳过", c.skipUnchanged);

    const visibleActions = this.plan.actions.filter(
      (a) => a.type !== "skip-unchanged"
    );

    if (visibleActions.length === 0) {
      contentEl.createEl("p", {
        text: "本地与 OneDrive 已完全一致，无需执行任何操作。",
      });
    } else {
      const list = contentEl.createDiv({ cls: "ods-action-list" });
      for (const action of visibleActions.slice(0, 200)) {
        const row = list.createDiv({ cls: "ods-action-row" });
        const badge = actionLabel(action.type);
        row.createSpan({ text: badge.text, cls: `ods-badge ${badge.cls}` });
        row.createSpan({ text: action.path, cls: "ods-action-path" });
      }
      if (visibleActions.length > 200) {
        list.createDiv({
          cls: "ods-status-card-sub",
          text: `... 还有 ${visibleActions.length - 200} 项未展开`,
        });
      }
    }

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const hasChanges =
      c.upload +
        c.download +
        c.deleteLocal +
        c.deleteRemote +
        c.conflictKeepBoth >
      0;

    if (hasChanges) {
      const runBtn = btnRow.createEl("button", {
        text: "确认执行同步",
        cls: "mod-cta",
      });
      runBtn.addEventListener("click", () => {
        this.close();
        this.onConfirm();
      });
    }

    const closeBtn = btnRow.createEl("button", { text: "关闭" });
    closeBtn.addEventListener("click", () => this.close());
  }

  private addSummaryCell(parent: HTMLElement, label: string, count: number): void {
    const cell = parent.createDiv({ cls: "ods-summary-item" });
    cell.createSpan({ text: label });
    cell.createSpan({ text: String(count), cls: "ods-summary-count" });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class SyncResultModal extends Modal {
  private report: SyncReport;

  constructor(app: App, report: SyncReport) {
    super(app);
    this.report = report;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    const durationSec = (
      (this.report.finishedAt - this.report.startedAt) /
      1000
    ).toFixed(1);

    contentEl.createEl("h3", {
      text:
        this.report.errors.length === 0
          ? "OneDrive 同步完成"
          : "OneDrive 同步完成（部分失败）",
    });

    contentEl.createDiv({
      cls: "ods-status-card-sub",
      text: `耗时 ${durationSec} 秒`,
    });

    const grid = contentEl.createDiv({ cls: "ods-summary-grid" });
    this.addCell(grid, "已上传", this.report.uploaded);
    this.addCell(grid, "已下载", this.report.downloaded);
    this.addCell(grid, "已删本地", this.report.deletedLocal);
    this.addCell(grid, "已删云端", this.report.deletedRemote);
    this.addCell(grid, "冲突保留双份", this.report.conflictsResolved);
    this.addCell(grid, "无变更跳过", this.report.skippedUnchanged);

    if (this.report.errors.length > 0) {
      const errBox = contentEl.createDiv({ cls: "ods-error-box" });
      errBox.createEl("strong", {
        text: `错误详情 (${this.report.errors.length} 项):`,
      });
      for (const e of this.report.errors) {
        errBox.createDiv({ text: `• ${e.path}: ${e.message}` });
      }
    }

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const okBtn = btnRow.createEl("button", { text: "确定", cls: "mod-cta" });
    okBtn.addEventListener("click", () => this.close());
  }

  private addCell(parent: HTMLElement, label: string, count: number): void {
    const cell = parent.createDiv({ cls: "ods-summary-item" });
    cell.createSpan({ text: label });
    cell.createSpan({ text: String(count), cls: "ods-summary-count" });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
