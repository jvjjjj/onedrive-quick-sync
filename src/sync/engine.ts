import { type FileManager, TFile, type Vault } from "obsidian";
import type { OneDriveClient } from "../onedrive/client";
import type {
  DriveItem,
  LocalFileMeta,
  PluginSettings,
  RemoteFileMeta,
  SnapshotEntry,
  SyncAction,
  SyncDirection,
  SyncErrorItem,
  SyncPlan,
  SyncProgress,
  SyncReport,
} from "../types";
import { runWithConcurrency } from "../utils/concurrency";
import { classifyError, SyncError } from "../utils/errors";
import {
  getParentDir,
  joinRemotePath,
  normalizeRemoteRoot,
  normalizeVaultPath,
  shouldIgnorePath,
} from "../utils/pathUtils";
import { computeQuickXorHash } from "../utils/quickXorHash";
import { buildSyncPlan } from "./planner";

export class SyncEngine {
  private vault: Vault;
  private fileManager: FileManager;
  private client: OneDriveClient;
  private getSettings: () => PluginSettings;
  private getSnapshot: () => Record<string, SnapshotEntry>;
  private saveSnapshot: (snapshot: Record<string, SnapshotEntry>) => Promise<void>;

  constructor(opts: {
    vault: Vault;
    fileManager: FileManager;
    client: OneDriveClient;
    getSettings: () => PluginSettings;
    getSnapshot: () => Record<string, SnapshotEntry>;
    saveSnapshot: (snapshot: Record<string, SnapshotEntry>) => Promise<void>;
  }) {
    this.vault = opts.vault;
    this.fileManager = opts.fileManager;
    this.client = opts.client;
    this.getSettings = getSettingsSafe(opts.getSettings);
    this.getSnapshot = opts.getSnapshot;
    this.saveSnapshot = opts.saveSnapshot;
  }

  private async listConfigDirFiles(configDir: string): Promise<string[]> {
    const collected: string[] = [];
    const queue: string[] = [normalizeVaultPath(configDir)];

    while (queue.length > 0) {
      const dir = queue.shift()!;
      try {
        const listed = await this.vault.adapter.list(dir);
        for (const f of listed.files) {
          collected.push(normalizeVaultPath(f));
        }
        for (const sub of listed.folders) {
          queue.push(normalizeVaultPath(sub));
        }
      } catch {
        // Ignore unreadable config subdirectories
      }
    }

    return collected;
  }

  public async scanLocalFiles(): Promise<LocalFileMeta[]> {
    const settings = this.getSettings();
    const snapshot = this.getSnapshot();
    const configDir = this.vault.configDir;

    const candidateMap = new Map<string, { path: string; mtime: number; size: number }>();

    for (const file of this.vault.getFiles()) {
      const norm = normalizeVaultPath(file.path);
      if (
        !shouldIgnorePath(
          norm,
          settings.ignorePatterns,
          configDir,
          settings.syncConfigDir
        )
      ) {
        candidateMap.set(norm.toLowerCase(), {
          path: norm,
          mtime: file.stat.mtime,
          size: file.stat.size,
        });
      }
    }

    if (settings.syncConfigDir) {
      const cfgFiles = await this.listConfigDirFiles(configDir);
      for (const norm of cfgFiles) {
        if (
          !shouldIgnorePath(
            norm,
            settings.ignorePatterns,
            configDir,
            settings.syncConfigDir
          )
        ) {
          const stat = await this.vault.adapter.stat(norm);
          if (stat && stat.type === "file") {
            candidateMap.set(norm.toLowerCase(), {
              path: norm,
              mtime: stat.mtime,
              size: stat.size,
            });
          }
        }
      }
    }

    const candidates = Array.from(candidateMap.values());
    const results = await runWithConcurrency(
      candidates,
      Math.max(1, settings.concurrency || 3),
      async (item): Promise<LocalFileMeta> => {
        const cached = snapshot[item.path.toLowerCase()];
        if (
          cached &&
          cached.localMtime === item.mtime &&
          cached.localSize === item.size &&
          cached.quickXorHash
        ) {
          return {
            path: item.path,
            mtime: item.mtime,
            size: item.size,
            quickXorHash: cached.quickXorHash,
          };
        }

        const buf = await this.vault.adapter.readBinary(item.path);
        const hash = computeQuickXorHash(new Uint8Array(buf));
        return {
          path: item.path,
          mtime: item.mtime,
          size: buf.byteLength,
          quickXorHash: hash,
        };
      }
    );

    return results;
  }

  public async scanRemoteFiles(
    onScanProgress?: (info: {
      foldersScanned: number;
      filesFound: number;
      currentFolder: string;
    }) => void
  ): Promise<RemoteFileMeta[]> {
    const settings = this.getSettings();
    const configDir = this.vault.configDir;
    const remoteRoot = normalizeRemoteRoot(settings.remoteFolderPath);

    const rawRemotes = await this.client.listAllFilesRecursive(
      remoteRoot,
      Math.max(1, settings.concurrency || 3),
      onScanProgress
    );

    return rawRemotes.filter(
      (item) =>
        !shouldIgnorePath(
          item.path,
          settings.ignorePatterns,
          configDir,
          settings.syncConfigDir
        )
    );
  }

  public async planSync(
    direction: SyncDirection,
    onProgress?: (p: SyncProgress) => void
  ): Promise<SyncPlan> {
    const settings = this.getSettings();
    onProgress?.({
      phase: "scanning-local",
      completed: 0,
      total: 2,
      detailText: "正在扫描本地与云端文件...",
    });

    const [locals, remotes] = await Promise.all([
      this.scanLocalFiles(),
      this.scanRemoteFiles((info) => {
        onProgress?.({
          phase: "scanning-remote",
          completed: 1,
          total: 2,
          currentPath: info.currentFolder,
          detailText: `正在扫描云端目录 (已扫 ${info.foldersScanned} 个文件夹，发现 ${info.filesFound} 个文件)`,
        });
      }),
    ]);

    onProgress?.({
      phase: "planning",
      completed: 2,
      total: 2,
      detailText: `扫描完成（本地 ${locals.length} / 云端 ${remotes.length}），正在比对差异...`,
    });

    return buildSyncPlan({
      locals,
      remotes,
      snapshot: this.getSnapshot(),
      direction,
      conflictStrategy: settings.conflictStrategy,
      allowLocalDelete: settings.allowLocalDelete,
      allowRemoteDelete: settings.allowRemoteDelete,
      maxFileSizeBytes: Math.max(0, settings.maxFileSizeMB) * 1024 * 1024,
    });
  }

  private async ensureLocalParentDirs(relPath: string): Promise<void> {
    const parent = getParentDir(relPath);
    if (!parent) return;

    const parts = parent.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const exists = await this.vault.adapter.exists(current);
      if (!exists) {
        await this.vault.adapter.mkdir(current);
      }
    }
  }

  private async deleteLocalFile(relPath: string): Promise<void> {
    const abstract = this.vault.getAbstractFileByPath(relPath);
    if (abstract instanceof TFile) {
      await this.fileManager.trashFile(abstract);
      return;
    }
    if (await this.vault.adapter.exists(relPath)) {
      await this.vault.adapter.remove(relPath);
    }
  }

  private buildSnapshotEntry(
    path: string,
    localMtime: number,
    localSize: number,
    quickXorHash: string,
    remoteItem: DriveItem
  ): SnapshotEntry {
    return {
      path,
      localMtime,
      localSize,
      quickXorHash,
      remoteId: remoteItem.id,
      remoteETag: remoteItem.eTag ?? "",
      remoteMtime: remoteItem.lastModifiedDateTime
        ? Date.parse(remoteItem.lastModifiedDateTime)
        : Date.now(),
      remoteSize: remoteItem.size ?? localSize,
    };
  }

  public async executePlan(
    plan: SyncPlan,
    onProgress?: (p: SyncProgress) => void
  ): Promise<SyncReport> {
    const startedAt = Date.now();
    const settings = this.getSettings();
    const remoteRoot = normalizeRemoteRoot(settings.remoteFolderPath);
    const nextSnapshot: Record<string, SnapshotEntry> = {
      ...this.getSnapshot(),
    };

    const report: SyncReport = {
      direction: plan.direction,
      startedAt,
      finishedAt: startedAt,
      uploaded: 0,
      downloaded: 0,
      deletedLocal: 0,
      deletedRemote: 0,
      conflictsResolved: 0,
      skippedUnchanged: plan.counts.skipUnchanged,
      skippedOther: plan.counts.skipTooLarge + plan.counts.skipProtected,
      errors: [],
    };

    // Refresh snapshot metadata for unchanged files
    for (const action of plan.actions) {
      if (action.type === "skip-unchanged" && action.local && action.remote) {
        nextSnapshot[action.path.toLowerCase()] = {
          path: action.path,
          localMtime: action.local.mtime,
          localSize: action.local.size,
          quickXorHash: action.local.quickXorHash,
          remoteId: action.remote.id,
          remoteETag: action.remote.eTag,
          remoteMtime: action.remote.mtime,
          remoteSize: action.remote.size,
        };
      }
    }

    const executableActions = plan.actions.filter(
      (a) =>
        a.type === "upload" ||
        a.type === "download" ||
        a.type === "delete-local" ||
        a.type === "delete-remote" ||
        a.type === "conflict-keep-both"
    );

    if (
      executableActions.some(
        (a) => a.type === "upload" || a.type === "conflict-keep-both"
      ) &&
      remoteRoot
    ) {
      await this.client.ensureFolderPath(remoteRoot);
    }

    let completed = 0;
    let transferredBytes = 0;
    const total = executableActions.length;
    const totalBytes = executableActions.reduce((acc, a) => {
      if (a.type === "upload") return acc + (a.local?.size ?? 0);
      if (a.type === "download") return acc + (a.remote?.size ?? 0);
      if (a.type === "conflict-keep-both") {
        return acc + (a.local?.size ?? 0) + (a.remote?.size ?? 0);
      }
      return acc;
    }, 0);

    const actionVerb = (a: SyncAction): string => {
      switch (a.type) {
        case "download":
          return "正在下载";
        case "upload":
          return "正在上传";
        case "delete-local":
          return "正在删除本地";
        case "delete-remote":
          return "正在删除云端";
        case "conflict-keep-both":
          return "正在处理冲突";
        default:
          return "正在处理";
      }
    };

    const executeOne = async (action: SyncAction): Promise<void> => {
      let latestError: SyncErrorItem | undefined;
      onProgress?.({
        phase: "executing",
        actionType: action.type,
        completed,
        total,
        downloadedCount: report.downloaded,
        uploadedCount: report.uploaded,
        failedCount: report.errors.length,
        transferredBytes,
        totalBytes,
        currentPath: action.path,
        detailText: `${actionVerb(action)}: ${action.path}`,
      });

      try {
        if (action.type === "upload" && action.local) {
          let buf: ArrayBuffer;
          try {
            buf = await this.vault.adapter.readBinary(action.path);
          } catch (readErr) {
            throw new SyncError({
              code: "E_FS_READ_FAILED",
              message: `读取本地文件失败: ${readErr instanceof Error ? readErr.message : String(readErr)}`,
            });
          }
          const hash = computeQuickXorHash(new Uint8Array(buf));
          const remoteFullPath = joinRemotePath(remoteRoot, action.path);
          const remoteItem = await this.client.uploadFile(remoteFullPath, buf);
          const stat = await this.vault.adapter.stat(action.path);

          nextSnapshot[action.path.toLowerCase()] = this.buildSnapshotEntry(
            action.path,
            stat?.mtime ?? action.local.mtime,
            buf.byteLength,
            hash,
            remoteItem
          );
          transferredBytes += buf.byteLength;
          report.uploaded++;
        } else if (action.type === "download" && action.remote) {
          const buf = await this.client.downloadFile(action.remote);
          try {
            await this.ensureLocalParentDirs(action.path);
            await this.vault.adapter.writeBinary(action.path, buf);
          } catch (writeErr) {
            throw new SyncError({
              code: "E_FS_WRITE_FAILED",
              message: `写入本地文件失败: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
            });
          }
          const stat = await this.vault.adapter.stat(action.path);
          const hash =
            action.remote.quickXorHash ||
            computeQuickXorHash(new Uint8Array(buf));

          nextSnapshot[action.path.toLowerCase()] = {
            path: action.path,
            localMtime: stat?.mtime ?? Date.now(),
            localSize: buf.byteLength,
            quickXorHash: hash,
            remoteId: action.remote.id,
            remoteETag: action.remote.eTag,
            remoteMtime: action.remote.mtime,
            remoteSize: action.remote.size,
          };
          transferredBytes += buf.byteLength;
          report.downloaded++;
        } else if (action.type === "delete-local") {
          try {
            await this.deleteLocalFile(action.path);
          } catch (delErr) {
            throw new SyncError({
              code: "E_FS_DELETE_FAILED",
              message: `删除本地文件失败: ${delErr instanceof Error ? delErr.message : String(delErr)}`,
            });
          }
          delete nextSnapshot[action.path.toLowerCase()];
          report.deletedLocal++;
        } else if (action.type === "delete-remote" && action.remote) {
          await this.client.deleteItem(action.remote.id);
          delete nextSnapshot[action.path.toLowerCase()];
          report.deletedRemote++;
        } else if (
          action.type === "conflict-keep-both" &&
          action.local &&
          action.remote &&
          action.conflictPath
        ) {
          const remoteBuf = await this.client.downloadFile(action.remote);
          try {
            await this.ensureLocalParentDirs(action.conflictPath);
            await this.vault.adapter.writeBinary(action.conflictPath, remoteBuf);
          } catch (writeErr) {
            throw new SyncError({
              code: "E_FS_WRITE_FAILED",
              message: `写入冲突副本失败: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
            });
          }
          const conflictStat = await this.vault.adapter.stat(action.conflictPath);
          const remoteHash =
            action.remote.quickXorHash ||
            computeQuickXorHash(new Uint8Array(remoteBuf));

          const remoteConflictItem = await this.client.uploadFile(
            joinRemotePath(remoteRoot, action.conflictPath),
            remoteBuf
          );

          const localBuf = await this.vault.adapter.readBinary(action.path);
          const localHash = computeQuickXorHash(new Uint8Array(localBuf));
          const remoteOrigItem = await this.client.uploadFile(
            joinRemotePath(remoteRoot, action.path),
            localBuf
          );
          const localStat = await this.vault.adapter.stat(action.path);

          nextSnapshot[action.path.toLowerCase()] = this.buildSnapshotEntry(
            action.path,
            localStat?.mtime ?? action.local.mtime,
            localBuf.byteLength,
            localHash,
            remoteOrigItem
          );
          nextSnapshot[action.conflictPath.toLowerCase()] =
            this.buildSnapshotEntry(
              action.conflictPath,
              conflictStat?.mtime ?? Date.now(),
              remoteBuf.byteLength,
              remoteHash,
              remoteConflictItem
            );
          transferredBytes += remoteBuf.byteLength + localBuf.byteLength;
          report.conflictsResolved++;
        }
      } catch (err) {
        const fallback =
          action.type === "download"
            ? "E_DL_FAILED"
            : action.type === "upload"
              ? "E_UL_FAILED"
              : action.type === "delete-remote"
                ? "E_DEL_REMOTE_FAILED"
                : "E_UNKNOWN";
        const classified = classifyError(err, fallback);
        latestError = {
          code: classified.code,
          httpStatus: classified.httpStatus,
          graphCode: classified.graphCode,
          hint: classified.hint,
          path: action.path,
          action: action.type,
          message: classified.message,
        };
        report.errors.push(latestError);
      } finally {
        completed++;
        onProgress?.({
          phase: "executing",
          actionType: action.type,
          completed,
          total,
          downloadedCount: report.downloaded,
          uploadedCount: report.uploaded,
          failedCount: report.errors.length,
          transferredBytes,
          totalBytes,
          currentPath: action.path,
          detailText: `${actionVerb(action)} (${completed}/${total}): ${action.path}`,
          latestError,
        });
      }
    };

    await runWithConcurrency(
      executableActions,
      Math.max(1, settings.concurrency || 3),
      executeOne
    );

    await this.saveSnapshot(nextSnapshot);
    report.finishedAt = Date.now();
    onProgress?.({
      phase: "done",
      completed: total,
      total,
      downloadedCount: report.downloaded,
      uploadedCount: report.uploaded,
      failedCount: report.errors.length,
      transferredBytes,
      totalBytes,
    });
    return report;
  }
}

function getSettingsSafe(fn: () => PluginSettings): () => PluginSettings {
  return fn;
}
