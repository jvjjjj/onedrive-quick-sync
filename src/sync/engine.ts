import { TFile, type Vault } from "obsidian";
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
  private client: OneDriveClient;
  private getSettings: () => PluginSettings;
  private getSnapshot: () => Record<string, SnapshotEntry>;
  private saveSnapshot: (snapshot: Record<string, SnapshotEntry>) => Promise<void>;

  constructor(opts: {
    vault: Vault;
    client: OneDriveClient;
    getSettings: () => PluginSettings;
    getSnapshot: () => Record<string, SnapshotEntry>;
    saveSnapshot: (snapshot: Record<string, SnapshotEntry>) => Promise<void>;
  }) {
    this.vault = opts.vault;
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
    const configDir = this.vault.configDir || ".obsidian";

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

  public async scanRemoteFiles(): Promise<RemoteFileMeta[]> {
    const settings = this.getSettings();
    const configDir = this.vault.configDir || ".obsidian";
    const remoteRoot = normalizeRemoteRoot(settings.remoteFolderPath);

    const rawRemotes = await this.client.listAllFilesRecursive(
      remoteRoot,
      Math.max(1, settings.concurrency || 3)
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
    onProgress?.({ phase: "scanning", completed: 0, total: 2, currentPath: "扫描本地与云端文件..." });

    const [locals, remotes] = await Promise.all([
      this.scanLocalFiles(),
      this.scanRemoteFiles(),
    ]);

    onProgress?.({ phase: "scanning", completed: 2, total: 2 });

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
      await this.vault.trash(abstract, true);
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
    const total = executableActions.length;

    const executeOne = async (action: SyncAction): Promise<void> => {
      try {
        if (action.type === "upload" && action.local) {
          const buf = await this.vault.adapter.readBinary(action.path);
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
          report.uploaded++;
        } else if (action.type === "download" && action.remote) {
          const buf = await this.client.downloadFile(action.remote);
          await this.ensureLocalParentDirs(action.path);
          await this.vault.adapter.writeBinary(action.path, buf);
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
          report.downloaded++;
        } else if (action.type === "delete-local") {
          await this.deleteLocalFile(action.path);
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
          // 1. Download remote bytes and save locally as conflictPath
          const remoteBuf = await this.client.downloadFile(action.remote);
          await this.ensureLocalParentDirs(action.conflictPath);
          await this.vault.adapter.writeBinary(action.conflictPath, remoteBuf);
          const conflictStat = await this.vault.adapter.stat(action.conflictPath);
          const remoteHash =
            action.remote.quickXorHash ||
            computeQuickXorHash(new Uint8Array(remoteBuf));

          // 2. Upload conflict copy to remote so both devices see both versions
          const remoteConflictItem = await this.client.uploadFile(
            joinRemotePath(remoteRoot, action.conflictPath),
            remoteBuf
          );

          // 3. Upload local version to original remote path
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
          report.conflictsResolved++;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        report.errors.push({
          path: action.path,
          action: action.type,
          message,
        });
      } finally {
        completed++;
        onProgress?.({
          phase: "executing",
          completed,
          total,
          currentPath: action.path,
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
    onProgress?.({ phase: "done", completed: total, total });
    return report;
  }
}

function getSettingsSafe(fn: () => PluginSettings): () => PluginSettings {
  return fn;
}
