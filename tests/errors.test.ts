import { describe, expect, it } from "vitest";
import {
  classifyError,
  formatBytes,
  formatDiagnosticReport,
  httpStatusToErrorCode,
  SyncError,
} from "../src/utils/errors";

describe("errors utilities", () => {
  it("maps HTTP status codes to structured SyncErrorCode", () => {
    expect(httpStatusToErrorCode(401)).toBe("E_API_UNAUTHORIZED");
    expect(httpStatusToErrorCode(403)).toBe("E_API_FORBIDDEN");
    expect(httpStatusToErrorCode(404)).toBe("E_API_NOT_FOUND");
    expect(httpStatusToErrorCode(429)).toBe("E_API_RATE_LIMIT");
    expect(httpStatusToErrorCode(503)).toBe("E_API_SERVER");
    expect(httpStatusToErrorCode(400, "download")).toBe("E_DL_FAILED");
    expect(httpStatusToErrorCode(400, "upload")).toBe("E_UL_FAILED");
  });

  it("classifies SyncError, timeout, and network errors", () => {
    const original = new SyncError({ code: "E_DL_NO_URL", message: "no url" });
    expect(classifyError(original)).toBe(original);

    const timeout = classifyError(new Error("GET 请求超时 (45s)"));
    expect(timeout.code).toBe("E_NET_TIMEOUT");

    const net = classifyError(new Error("net::ERR_NETWORK_CHANGED"));
    expect(net.code).toBe("E_NET_REQUEST_FAILED");
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(12 * 1024 * 1024)).toBe("12.0 MB");
  });

  it("formats diagnostic report with grouped error codes and hints", () => {
    const txt = formatDiagnosticReport(
      {
        direction: "bidirectional",
        startedAt: 1000,
        finishedAt: 3500,
        uploaded: 1,
        downloaded: 2,
        deletedLocal: 0,
        deletedRemote: 0,
        conflictsResolved: 0,
        skippedUnchanged: 10,
        skippedOther: 0,
        errors: [
          {
            code: "E_API_RATE_LIMIT",
            httpStatus: 429,
            hint: "微软接口限流",
            path: "a.md",
            action: "download",
            message: "Too Many Requests",
          },
        ],
      },
      { version: "1.0.2", platform: "mobile", remoteFolderPath: "/Obsidian" }
    );

    expect(txt).toContain("E_API_RATE_LIMIT");
    expect(txt).toContain("HTTP 429");
    expect(txt).toContain("a.md");
    expect(txt).toContain("版本: 1.0.2");
  });
});
