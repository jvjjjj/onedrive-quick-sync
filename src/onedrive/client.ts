import {
  GRAPH_BASE_URL,
  SIMPLE_UPLOAD_LIMIT,
  UPLOAD_CHUNK_SIZE,
} from "../constants";
import type { DriveItem, RemoteFileMeta } from "../types";
import { runWithConcurrency, sleep } from "../utils/concurrency";
import {
  classifyError,
  type HttpErrorContext,
  httpStatusToErrorCode,
  SyncError,
} from "../utils/errors";
import {
  encodeGraphPath,
  normalizeRemoteRoot,
  normalizeVaultPath,
} from "../utils/pathUtils";
import {
  defaultHttpRequester,
  type HttpRequestOptions,
  type HttpRequester,
  type HttpResponse,
  OneDriveAuthManager,
} from "./auth";

interface ChildrenResponse {
  value?: DriveItem[];
  "@odata.nextLink"?: string;
}

interface UploadSessionResponse {
  uploadUrl?: string;
  expirationDateTime?: string;
}

const REQUEST_TIMEOUT_MS = 45_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} 请求超时 (${Math.round(ms / 1000)}s)`));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    );
  });
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function parseJsonBody<T>(res: HttpResponse): T | null {
  try {
    if (res.json !== undefined && res.json !== null) {
      return res.json as T;
    }
    if (res.text) {
      return JSON.parse(res.text) as T;
    }
  } catch {
    // ignore
  }
  return null;
}

export interface RetryEvent {
  status: number;
  attempt: number;
  maxRetries: number;
  waitSec: number;
}

export interface ScanProgressInfo {
  foldersScanned: number;
  filesFound: number;
  currentFolder: string;
}

export class OneDriveClient {
  private authManager: OneDriveAuthManager;
  private requester: HttpRequester;
  private retryListener: ((info: RetryEvent) => void) | null = null;

  constructor(authManager: OneDriveAuthManager, requester?: HttpRequester) {
    this.authManager = authManager;
    this.requester = requester ?? defaultHttpRequester;
  }

  public setRetryListener(listener: ((info: RetryEvent) => void) | null): void {
    this.retryListener = listener;
  }

  private async requestWithRetry(
    options: HttpRequestOptions,
    useAuth: boolean,
    maxRetries = 4
  ): Promise<HttpResponse> {
    let refreshedOn401 = false;
    let lastStatus = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const headers: Record<string, string> = { ...(options.headers ?? {}) };
      if (useAuth) {
        const token = refreshedOn401
          ? await this.authManager.forceRefreshAccessToken()
          : await this.authManager.getValidAccessToken();
        headers["Authorization"] = `Bearer ${token}`;
      }

      let res: HttpResponse;
      try {
        res = await withTimeout(
          this.requester({
            ...options,
            headers,
          }),
          REQUEST_TIMEOUT_MS,
          options.method ?? "GET"
        );
      } catch (err) {
        const classified = classifyError(err, "E_NET_REQUEST_FAILED");
        if (attempt < maxRetries) {
          const waitMs = Math.min(15_000, 1000 * Math.pow(2, attempt));
          this.retryListener?.({
            status: 0,
            attempt: attempt + 1,
            maxRetries,
            waitSec: Math.ceil(waitMs / 1000),
          });
          await sleep(waitMs);
          continue;
        }
        throw classified;
      }

      lastStatus = res.status;

      if (res.status === 401 && useAuth && !refreshedOn401) {
        refreshedOn401 = true;
        continue;
      }

      if (
        (res.status === 429 ||
          res.status === 500 ||
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504) &&
        attempt < maxRetries
      ) {
        const retryAfterRaw = getHeaderCaseInsensitive(res.headers, "retry-after");
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const waitMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? retryAfterSec * 1000
            : Math.min(30_000, 1000 * Math.pow(2, attempt));
        this.retryListener?.({
          status: res.status,
          attempt: attempt + 1,
          maxRetries,
          waitSec: Math.ceil(waitMs / 1000),
        });
        await sleep(waitMs);
        continue;
      }

      return res;
    }

    throw new SyncError({
      code: lastStatus === 429 ? "E_API_RATE_LIMIT" : "E_API_SERVER",
      httpStatus: lastStatus || undefined,
      message: `请求 OneDrive 超过最大重试次数 (HTTP ${lastStatus})。`,
    });
  }

  private assertOk(
    res: HttpResponse,
    context: string,
    errContext: HttpErrorContext = "api"
  ): void {
    if (res.status >= 200 && res.status < 300) return;
    const errBody = parseJsonBody<{ error?: { code?: string; message?: string } }>(res);
    const graphCode = errBody?.error?.code;
    const msg = errBody?.error?.message || res.text || `HTTP ${res.status}`;
    throw new SyncError({
      code: httpStatusToErrorCode(res.status, errContext),
      httpStatus: res.status,
      graphCode,
      message: `${context} (HTTP ${res.status}): ${msg}`,
    });
  }

  public async getFolderByPath(remotePath: string): Promise<DriveItem | null> {
    const clean = normalizeRemoteRoot(remotePath);
    const url = clean
      ? `${GRAPH_BASE_URL}/me/drive/root:/${encodeGraphPath(clean)}`
      : `${GRAPH_BASE_URL}/me/drive/root`;

    const res = await this.requestWithRetry({ url, method: "GET" }, true);
    if (res.status === 404) return null;
    this.assertOk(res, `查询文件夹 ${remotePath} 失败`);
    return parseJsonBody<DriveItem>(res);
  }

  public async ensureFolderPath(remotePath: string): Promise<DriveItem> {
    const clean = normalizeRemoteRoot(remotePath);
    if (!clean) {
      const root = await this.getFolderByPath("");
      if (!root) throw new Error("无法访问 OneDrive 根目录。");
      return root;
    }

    const existing = await this.getFolderByPath(clean);
    if (existing) {
      if (!existing.folder) {
        throw new Error(`云端路径 "${clean}" 已存在且不是文件夹。`);
      }
      return existing;
    }

    const segments = clean.split("/").filter(Boolean);
    let currentPath = "";
    let currentItem = await this.getFolderByPath("");
    if (!currentItem) throw new Error("无法访问 OneDrive 根目录。");

    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      const found = await this.getFolderByPath(currentPath);
      if (found) {
        currentItem = found;
        continue;
      }

      const parentUrl =
        currentPath === seg
          ? `${GRAPH_BASE_URL}/me/drive/root/children`
          : `${GRAPH_BASE_URL}/me/drive/items/${currentItem.id}/children`;

      const createRes = await this.requestWithRetry(
        {
          url: parentUrl,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: seg,
            folder: {},
            "@microsoft.graph.conflictBehavior": "fail",
          }),
        },
        true
      );

      if (createRes.status === 409) {
        const retryFound = await this.getFolderByPath(currentPath);
        if (retryFound) {
          currentItem = retryFound;
          continue;
        }
      }

      this.assertOk(createRes, `创建云端文件夹 "${currentPath}" 失败`);
      const created = parseJsonBody<DriveItem>(createRes);
      if (!created) {
        throw new Error(`创建云端文件夹 "${currentPath}" 返回空响应。`);
      }
      currentItem = created;
    }

    return currentItem;
  }

  public async listChildFolders(remotePath: string): Promise<DriveItem[]> {
    const clean = normalizeRemoteRoot(remotePath);
    let nextUrl: string | undefined = clean
      ? `${GRAPH_BASE_URL}/me/drive/root:/${encodeGraphPath(clean)}:/children?$top=200`
      : `${GRAPH_BASE_URL}/me/drive/root/children?$top=200`;

    const folders: DriveItem[] = [];
    while (nextUrl) {
      const res = await this.requestWithRetry({ url: nextUrl, method: "GET" }, true);
      this.assertOk(res, `列出目录 "${remotePath || "/"}" 失败`);
      const data = parseJsonBody<ChildrenResponse>(res);
      for (const item of data?.value ?? []) {
        if (item.folder) {
          folders.push(item);
        }
      }
      nextUrl = data?.["@odata.nextLink"];
    }

    folders.sort((a, b) => a.name.localeCompare(b.name));
    return folders;
  }

  public async listAllFilesRecursive(
    remoteRootPath: string,
    concurrency = 3,
    onScanProgress?: (info: ScanProgressInfo) => void
  ): Promise<RemoteFileMeta[]> {
    const cleanRoot = normalizeRemoteRoot(remoteRootPath);
    const rootItem = await this.getFolderByPath(cleanRoot);
    if (!rootItem) {
      return [];
    }

    const files: RemoteFileMeta[] = [];
    let foldersScanned = 0;
    let queue: Array<{ folderId: string; prefix: string }> = [
      { folderId: rootItem.id, prefix: "" },
    ];

    while (queue.length > 0) {
      const batch = queue;
      queue = [];

      await runWithConcurrency(batch, concurrency, async ({ folderId, prefix }) => {
        let nextUrl: string | undefined =
          `${GRAPH_BASE_URL}/me/drive/items/${folderId}/children?$top=200`;

        while (nextUrl) {
          const res = await this.requestWithRetry({ url: nextUrl, method: "GET" }, true);
          this.assertOk(res, `列举云端目录 "${prefix || "/"}" 失败`);
          const data = parseJsonBody<ChildrenResponse>(res);

          for (const item of data?.value ?? []) {
            const relPath = prefix ? `${prefix}/${item.name}` : item.name;
            if (item.folder) {
              queue.push({ folderId: item.id, prefix: relPath });
            } else if (item.file) {
              files.push({
                path: normalizeVaultPath(relPath),
                id: item.id,
                eTag: item.eTag ?? "",
                mtime: item.lastModifiedDateTime
                  ? Date.parse(item.lastModifiedDateTime)
                  : 0,
                size: item.size ?? 0,
                quickXorHash: item.file.hashes?.quickXorHash ?? "",
                downloadUrl: item["@microsoft.graph.downloadUrl"],
              });
            }
          }

          nextUrl = data?.["@odata.nextLink"];
        }

        foldersScanned++;
        onScanProgress?.({
          foldersScanned,
          filesFound: files.length,
          currentFolder: prefix || "/",
        });
      });
    }

    return files;
  }

  /**
   * Downloads file bytes via pre-authenticated `@microsoft.graph.downloadUrl` WITHOUT Authorization header,
   * or falls back to `/me/drive/items/{id}/content`.
   */
  public async downloadFile(item: RemoteFileMeta): Promise<ArrayBuffer> {
    let downloadUrl = item.downloadUrl;
    if (!downloadUrl) {
      const metaRes = await this.requestWithRetry(
        {
          url: `${GRAPH_BASE_URL}/me/drive/items/${item.id}`,
          method: "GET",
        },
        true
      );
      if (metaRes.status >= 200 && metaRes.status < 300) {
        const meta = parseJsonBody<DriveItem>(metaRes);
        downloadUrl = meta?.["@microsoft.graph.downloadUrl"];
      }
    }

    if (downloadUrl) {
      // IMPORTANT: Do NOT send Authorization header to pre-authenticated downloadUrl
      const res = await this.requestWithRetry(
        { url: downloadUrl, method: "GET" },
        false
      );
      this.assertOk(res, `下载文件 "${item.path}" 失败`, "download");
      return res.arrayBuffer;
    }

    // Ultimate fallback: Graph /content endpoint
    const contentRes = await this.requestWithRetry(
      {
        url: `${GRAPH_BASE_URL}/me/drive/items/${item.id}/content`,
        method: "GET",
      },
      true
    );
    this.assertOk(contentRes, `下载文件 "${item.path}" 失败`, "download");
    return contentRes.arrayBuffer;
  }

  public async uploadFile(
    remoteFullPath: string,
    data: ArrayBuffer
  ): Promise<DriveItem> {
    const encodedPath = encodeGraphPath(remoteFullPath);
    if (!encodedPath) {
      throw new Error("无效的云端文件路径。");
    }

    if (data.byteLength <= SIMPLE_UPLOAD_LIMIT) {
      const url = `${GRAPH_BASE_URL}/me/drive/root:/${encodedPath}:/content`;
      const res = await this.requestWithRetry(
        {
          url,
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: data,
        },
        true
      );
      this.assertOk(res, `上传文件 "${remoteFullPath}" 失败`, "upload");
      const item = parseJsonBody<DriveItem>(res);
      if (!item) {
        throw new SyncError({
          code: "E_API_BAD_RESPONSE",
          message: `上传 "${remoteFullPath}" 返回空响应。`,
        });
      }
      return item;
    }

    // Large file (> 4 MiB): Upload Session with 320 KiB-aligned chunks & NO Authorization header on chunk PUTs
    const sessionUrl = `${GRAPH_BASE_URL}/me/drive/root:/${encodedPath}:/createUploadSession`;
    const sessionRes = await this.requestWithRetry(
      {
        url: sessionUrl,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item: {
            "@microsoft.graph.conflictBehavior": "replace",
          },
        }),
      },
      true
    );
    this.assertOk(sessionRes, `创建大文件上传会话 "${remoteFullPath}" 失败`, "upload");
    const session = parseJsonBody<UploadSessionResponse>(sessionRes);
    const uploadUrl = session?.uploadUrl;
    if (!uploadUrl) {
      throw new SyncError({
        code: "E_UL_SESSION_FAILED",
        message: `创建上传会话 "${remoteFullPath}" 未返回 uploadUrl。`,
      });
    }

    const total = data.byteLength;
    let offset = 0;
    let finalItem: DriveItem | null = null;

    while (offset < total) {
      const endExclusive = Math.min(offset + UPLOAD_CHUNK_SIZE, total);
      const chunk = data.slice(offset, endExclusive);
      const contentRange = `bytes ${offset}-${endExclusive - 1}/${total}`;

      const chunkRes = await this.requestWithRetry(
        {
          url: uploadUrl,
          method: "PUT",
          headers: {
            "Content-Range": contentRange,
            "Content-Type": "application/octet-stream",
          },
          body: chunk,
        },
        false
      );
      this.assertOk(chunkRes, `分片上传 "${remoteFullPath}" (${contentRange}) 失败`, "upload");

      if (chunkRes.status === 200 || chunkRes.status === 201) {
        finalItem = parseJsonBody<DriveItem>(chunkRes);
      }

      offset = endExclusive;
    }

    if (!finalItem) {
      throw new SyncError({
        code: "E_UL_SESSION_FAILED",
        message: `分片上传 "${remoteFullPath}" 完成但未返回文件元数据。`,
      });
    }
    return finalItem;
  }

  public async deleteItem(itemId: string): Promise<void> {
    const url = `${GRAPH_BASE_URL}/me/drive/items/${itemId}`;
    const res = await this.requestWithRetry({ url, method: "DELETE" }, true);
    if (res.status === 404) return; // Already deleted
    this.assertOk(res, `删除云端文件 (${itemId}) 失败`, "delete");
  }
}
