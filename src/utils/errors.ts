import type { SyncReport } from "../types";

export type SyncErrorCode =
  | "E_AUTH_NOT_SIGNED_IN"
  | "E_AUTH_MISSING_CLIENT_ID"
  | "E_AUTH_DEVICE_CODE"
  | "E_AUTH_EXPIRED"
  | "E_AUTH_REFRESH_FAILED"
  | "E_NET_TIMEOUT"
  | "E_NET_REQUEST_FAILED"
  | "E_API_UNAUTHORIZED"
  | "E_API_FORBIDDEN"
  | "E_API_NOT_FOUND"
  | "E_API_RATE_LIMIT"
  | "E_API_CONFLICT"
  | "E_API_SERVER"
  | "E_API_BAD_RESPONSE"
  | "E_DL_NO_URL"
  | "E_DL_FAILED"
  | "E_UL_FAILED"
  | "E_UL_SESSION_FAILED"
  | "E_DEL_REMOTE_FAILED"
  | "E_FS_READ_FAILED"
  | "E_FS_WRITE_FAILED"
  | "E_FS_DELETE_FAILED"
  | "E_UNKNOWN";

export const ERROR_HINTS: Record<SyncErrorCode, string> = {
  E_AUTH_NOT_SIGNED_IN: "尚未登录 OneDrive，请先在插件设置中点击「登录 OneDrive」。",
  E_AUTH_MISSING_CLIENT_ID: "请先填写 Client ID，或点击「使用免 Azure 公共 ID」。",
  E_AUTH_DEVICE_CODE: "获取或轮询设备登录码失败，请检查网络/代理或核对 Client ID。",
  E_AUTH_EXPIRED: "登录授权已过期，请在插件设置中退出并重新登录 OneDrive。",
  E_AUTH_REFRESH_FAILED: "自动刷新访问令牌失败，请退出后重新登录 OneDrive。",
  E_NET_TIMEOUT: "单次网络请求超过 45 秒未响应，请检查手机代理节点是否稳定或切换网络。",
  E_NET_REQUEST_FAILED: "网络请求未能发出（DNS/代理/断网），请检查代理或 Wi-Fi/蜂窝网络。",
  E_API_UNAUTHORIZED: "访问令牌无效或已失效 (HTTP 401)，请尝试退出后重新登录。",
  E_API_FORBIDDEN: "权限不足或账号受限 (HTTP 403)，请确认已授予 Files.ReadWrite 权限。",
  E_API_NOT_FOUND: "云端目标文件或目录不存在 (HTTP 404)，请确认云端仓库路径是否正确。",
  E_API_RATE_LIMIT: "微软接口触发限流 (HTTP 429)，插件会自动退避重试；若频繁出现请降低并发或稍后再试。",
  E_API_CONFLICT: "云端文件或目录存在冲突 (HTTP 409)，请稍后重试同步。",
  E_API_SERVER: "微软 OneDrive 服务端临时异常 (5xx)，请稍后再试。",
  E_API_BAD_RESPONSE: "微软接口返回格式异常或空响应，请稍后重试。",
  E_DL_NO_URL: "未能获取文件下载链接，请检查文件权限或稍后重试。",
  E_DL_FAILED: "从 OneDrive 下载文件内容失败，请检查代理稳定性或重试。",
  E_UL_FAILED: "上传文件到 OneDrive 失败，请检查网络与剩余云端空间。",
  E_UL_SESSION_FAILED: "大文件分片上传会话失败，请检查网络稳定性或适当调小单文件上限。",
  E_DEL_REMOTE_FAILED: "删除云端文件失败，请确认文件未被锁定或权限充足。",
  E_FS_READ_FAILED: "读取本地仓库文件失败，请检查文件是否被占用或损坏。",
  E_FS_WRITE_FAILED: "写入手机/本地存储失败，请检查剩余存储空间及文件名是否含非法字符。",
  E_FS_DELETE_FAILED: "删除本地文件失败，请检查文件权限。",
  E_UNKNOWN: "发生未知错误，可复制诊断日志进行排查。",
};

export type HttpErrorContext = "download" | "upload" | "delete" | "api";

export class SyncError extends Error {
  public readonly code: SyncErrorCode;
  public readonly httpStatus?: number;
  public readonly graphCode?: string;
  public readonly hint: string;
  public readonly detail: string;

  constructor(opts: {
    code: SyncErrorCode;
    message: string;
    httpStatus?: number;
    graphCode?: string;
    hint?: string;
    detail?: string;
  }) {
    super(opts.message);
    this.name = "SyncError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.graphCode = opts.graphCode;
    this.hint = opts.hint ?? ERROR_HINTS[opts.code];
    this.detail = opts.detail ?? opts.message;
  }
}

export function httpStatusToErrorCode(
  status: number,
  context: HttpErrorContext = "api"
): SyncErrorCode {
  if (status === 401) return "E_API_UNAUTHORIZED";
  if (status === 403) return "E_API_FORBIDDEN";
  if (status === 404) return "E_API_NOT_FOUND";
  if (status === 409) return "E_API_CONFLICT";
  if (status === 429) return "E_API_RATE_LIMIT";
  if (status >= 500 && status <= 599) return "E_API_SERVER";

  if (context === "download") return "E_DL_FAILED";
  if (context === "upload") return "E_UL_FAILED";
  if (context === "delete") return "E_DEL_REMOTE_FAILED";
  return "E_API_BAD_RESPONSE";
}

export function classifyError(
  err: unknown,
  fallbackCode: SyncErrorCode = "E_UNKNOWN"
): SyncError {
  if (err instanceof SyncError) {
    return err;
  }

  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (lower.includes("超时") || lower.includes("timeout")) {
    return new SyncError({
      code: "E_NET_TIMEOUT",
      message: rawMsg,
    });
  }

  if (
    lower.includes("err_network") ||
    lower.includes("failed to fetch") ||
    lower.includes("network") ||
    lower.includes("econn") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("socket")
  ) {
    return new SyncError({
      code: "E_NET_REQUEST_FAILED",
      message: rawMsg,
    });
  }

  return new SyncError({
    code: fallbackCode,
    message: rawMsg,
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatDiagnosticReport(
  report: SyncReport,
  meta: { version: string; platform: string; remoteFolderPath: string }
): string {
  const durationSec = ((report.finishedAt - report.startedAt) / 1000).toFixed(1);
  const lines: string[] = [
    "=== OneDrive Quick Sync 诊断日志 ===",
    `插件版本: ${meta.version} | 平台: ${meta.platform}`,
    `同步方向: ${report.direction} | 云端路径: ${meta.remoteFolderPath}`,
    `时间: ${new Date(report.startedAt).toISOString()} (耗时 ${durationSec}s)`,
    `结果: 上传 ${report.uploaded} | 下载 ${report.downloaded} | 删本地 ${report.deletedLocal} | 删云端 ${report.deletedRemote} | 冲突 ${report.conflictsResolved} | 跳过 ${report.skippedUnchanged + report.skippedOther} | 失败 ${report.errors.length}`,
  ];

  if (report.errors.length > 0) {
    const grouped = new Map<SyncErrorCode, { count: number; hint: string }>();
    for (const e of report.errors) {
      const existing = grouped.get(e.code);
      if (existing) {
        existing.count++;
      } else {
        grouped.set(e.code, { count: 1, hint: e.hint });
      }
    }

    lines.push("", "--- 错误码汇总与排查建议 ---");
    for (const [code, info] of grouped.entries()) {
      lines.push(`[${code}] × ${info.count} -> ${info.hint}`);
    }

    lines.push("", "--- 错误明细 (最多显示 50 条) ---");
    for (const e of report.errors.slice(0, 50)) {
      const statusPart = e.httpStatus ? ` HTTP ${e.httpStatus}` : "";
      const graphPart = e.graphCode ? ` (${e.graphCode})` : "";
      lines.push(`[${e.code}${statusPart}${graphPart}] ${e.action} ${e.path}: ${e.message}`);
    }
    if (report.errors.length > 50) {
      lines.push(`... 另有 ${report.errors.length - 50} 条错误`);
    }
  }

  return lines.join("\n");
}
