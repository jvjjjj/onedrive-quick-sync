import { App, Modal, Notice, Platform, Setting } from "obsidian";
import type {
  SyncActionType,
  SyncErrorItem,
  SyncPlan,
  SyncReport,
} from "../types";
import { formatDiagnosticReport, type SyncErrorCode } from "../utils/errors";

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
    new Setting(contentEl).setName("同步变更预览 (Dry Run)").setHeading();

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

function copyToClipboard(text: string, successMsg: string): void {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(
      () => new Notice(successMsg),
      () => new Notice("复制失败，请检查剪贴板权限")
    );
  } else {
    new Notice("当前设备不支持剪贴板写入");
  }
}

export class SyncResultModal extends Modal {
  private report: SyncReport;
  private meta: { version: string; remoteFolderPath: string };

  constructor(
    app: App,
    report: SyncReport,
    meta?: { version?: string; remoteFolderPath?: string }
  ) {
    super(app);
    this.report = report;
    this.meta = {
      version: meta?.version ?? "1.0.7",
      remoteFolderPath: meta?.remoteFolderPath ?? "/",
    };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    const durationSec = (
      (this.report.finishedAt - this.report.startedAt) /
      1000
    ).toFixed(1);

    new Setting(contentEl)
      .setName(
        this.report.errors.length === 0
          ? "OneDrive 同步完成"
          : "OneDrive 同步完成（部分失败）"
      )
      .setHeading();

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
      const grouped = new Map<
        SyncErrorCode,
        { count: number; hint: string; sample: SyncErrorItem }
      >();
      for (const e of this.report.errors) {
        const cur = grouped.get(e.code);
        if (cur) {
          cur.count++;
        } else {
          grouped.set(e.code, { count: 1, hint: e.hint, sample: e });
        }
      }

      const groupBox = contentEl.createDiv({ cls: "ods-error-group" });
      groupBox.createEl("strong", { text: "错误码汇总与排查建议（点击可复制）：" });
      for (const [code, info] of grouped.entries()) {
        const item = groupBox.createDiv({ cls: "ods-error-group-item ods-clickable" });
        item.createSpan({ text: `[${code}] × ${info.count}`, cls: "ods-error-code" });
        item.createDiv({ text: info.hint, cls: "ods-error-hint" });
        item.addEventListener("click", () => {
          copyToClipboard(
            `[${code}] × ${info.count}\n排查建议: ${info.hint}`,
            "已复制该错误码排查建议"
          );
        });
      }

      const errBox = contentEl.createDiv({ cls: "ods-error-box" });
      errBox.createEl("strong", {
        text: `错误明细 (${this.report.errors.length} 项，单击任意一条可复制详情):`,
      });
      for (const e of this.report.errors.slice(0, 100)) {
        const line = errBox.createDiv({ cls: "ods-error-line ods-clickable" });
        const statusTag = e.httpStatus ? ` HTTP ${e.httpStatus}` : "";
        line.createSpan({
          text: `[${e.code}${statusTag}]`,
          cls: "ods-error-code",
        });
        line.createSpan({ text: ` ${e.path}: ${e.message}` });
        line.addEventListener("click", () => {
          const singleText = `[${e.code}${statusTag}] ${e.action} ${e.path}\n详情: ${e.message}\n排查建议: ${e.hint}`;
          copyToClipboard(singleText, "已复制该条错误详情");
        });
      }
      if (this.report.errors.length > 100) {
        errBox.createDiv({
          cls: "ods-status-card-sub",
          text: `... 另有 ${this.report.errors.length - 100} 条错误，可点击下方「复制全部错误详情」查看`,
        });
      }
    }

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    if (this.report.errors.length > 0) {
      const copyBtn = btnRow.createEl("button", { text: "复制全部错误详情" });
      copyBtn.addEventListener("click", () => {
        const logText = formatDiagnosticReport(this.report, {
          version: this.meta.version,
          platform: Platform.isMobile ? "mobile" : "desktop",
          remoteFolderPath: this.meta.remoteFolderPath,
        });
        copyToClipboard(logText, "已复制全部错误详情与诊断日志");
      });
    }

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
