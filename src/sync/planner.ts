import type {
  ConflictStrategy,
  LocalFileMeta,
  RemoteFileMeta,
  SnapshotEntry,
  SyncAction,
  SyncDirection,
  SyncPlan,
} from "../types";
import { buildConflictPath } from "../utils/pathUtils";

export interface PlanInput {
  locals: LocalFileMeta[];
  remotes: RemoteFileMeta[];
  snapshot: Record<string, SnapshotEntry>;
  direction: SyncDirection;
  conflictStrategy: ConflictStrategy;
  allowLocalDelete: boolean;
  allowRemoteDelete: boolean;
  maxFileSizeBytes: number;
  now?: Date;
}

const MTIME_TOLERANCE_MS = 2000;

function hasLocalChanged(
  local: LocalFileMeta,
  snap: SnapshotEntry | undefined
): boolean {
  if (!snap) return true;
  if (local.quickXorHash && snap.quickXorHash) {
    return local.quickXorHash !== snap.quickXorHash;
  }
  return local.mtime !== snap.localMtime || local.size !== snap.localSize;
}

function hasRemoteChanged(
  remote: RemoteFileMeta,
  snap: SnapshotEntry | undefined
): boolean {
  if (!snap) return true;
  if (remote.quickXorHash && snap.quickXorHash) {
    return remote.quickXorHash !== snap.quickXorHash;
  }
  if (remote.eTag && snap.remoteETag) {
    return remote.eTag !== snap.remoteETag;
  }
  return remote.mtime !== snap.remoteMtime || remote.size !== snap.remoteSize;
}

function resolveConflictAction(
  path: string,
  local: LocalFileMeta,
  remote: RemoteFileMeta,
  snap: SnapshotEntry | undefined,
  strategy: ConflictStrategy,
  now: Date
): SyncAction {
  if (strategy === "local-wins") {
    return { type: "upload", path, local, remote, snapshot: snap, reason: "冲突策略：本地优先" };
  }
  if (strategy === "remote-wins") {
    return { type: "download", path, local, remote, snapshot: snap, reason: "冲突策略：云端优先" };
  }
  if (strategy === "newer-wins") {
    const diff = local.mtime - remote.mtime;
    if (diff > MTIME_TOLERANCE_MS) {
      return { type: "upload", path, local, remote, snapshot: snap, reason: "冲突策略：本地较新" };
    }
    if (diff < -MTIME_TOLERANCE_MS) {
      return { type: "download", path, local, remote, snapshot: snap, reason: "冲突策略：云端较新" };
    }
  }

  return {
    type: "conflict-keep-both",
    path,
    local,
    remote,
    snapshot: snap,
    conflictPath: buildConflictPath(path, now),
    reason: "双方均有修改，保留两个版本",
  };
}

export function buildSyncPlan(input: PlanInput): SyncPlan {
  const {
    locals,
    remotes,
    snapshot,
    direction,
    conflictStrategy,
    allowLocalDelete,
    allowRemoteDelete,
    maxFileSizeBytes,
    now = new Date(),
  } = input;

  const localMap = new Map<string, LocalFileMeta>();
  for (const item of locals) {
    localMap.set(item.path.toLowerCase(), item);
  }

  const remoteMap = new Map<string, RemoteFileMeta>();
  for (const item of remotes) {
    remoteMap.set(item.path.toLowerCase(), item);
  }

  const allKeys = new Set<string>([
    ...localMap.keys(),
    ...remoteMap.keys(),
  ]);

  const sortedKeys = Array.from(allKeys).sort();
  const rawActions: SyncAction[] = [];

  for (const key of sortedKeys) {
    const local = localMap.get(key);
    const remote = remoteMap.get(key);
    const snap = snapshot[key];

    if (local && remote) {
      if (
        local.quickXorHash &&
        remote.quickXorHash &&
        local.quickXorHash === remote.quickXorHash
      ) {
        rawActions.push({
          type: "skip-unchanged",
          path: local.path,
          local,
          remote,
          snapshot: snap,
        });
        continue;
      }

      if (direction === "pull-only") {
        rawActions.push({
          type: "download",
          path: local.path,
          local,
          remote,
          snapshot: snap,
          reason: "仅拉取云端模式",
        });
        continue;
      }

      if (direction === "push-only") {
        rawActions.push({
          type: "upload",
          path: local.path,
          local,
          remote,
          snapshot: snap,
          reason: "仅推送本地模式",
        });
        continue;
      }

      const localChanged = hasLocalChanged(local, snap);
      const remoteChanged = hasRemoteChanged(remote, snap);

      if (localChanged && !remoteChanged) {
        rawActions.push({
          type: "upload",
          path: local.path,
          local,
          remote,
          snapshot: snap,
          reason: "本地已修改",
        });
      } else if (!localChanged && remoteChanged) {
        rawActions.push({
          type: "download",
          path: local.path,
          local,
          remote,
          snapshot: snap,
          reason: "云端已修改",
        });
      } else {
        rawActions.push(
          resolveConflictAction(
            local.path,
            local,
            remote,
            snap,
            conflictStrategy,
            now
          )
        );
      }
      continue;
    }

    if (local && !remote) {
      if (snap) {
        // Existed before, now missing on remote -> remote deleted
        if (direction === "push-only") {
          rawActions.push({
            type: "upload",
            path: local.path,
            local,
            snapshot: snap,
            reason: "仅推送本地模式",
          });
        } else if (hasLocalChanged(local, snap)) {
          // Local was also modified since last sync -> preserve by uploading
          rawActions.push({
            type: "upload",
            path: local.path,
            local,
            snapshot: snap,
            reason: "云端已删但本地有新修改，保留并上传",
          });
        } else if (allowLocalDelete) {
          rawActions.push({
            type: "delete-local",
            path: local.path,
            local,
            snapshot: snap,
            reason: "云端已删除",
          });
        } else {
          rawActions.push({
            type: "skip-protected",
            path: local.path,
            local,
            snapshot: snap,
            reason: "已关闭“允许删除本地文件”",
          });
        }
      } else {
        // Brand new local file
        if (direction === "pull-only") {
          rawActions.push({
            type: "skip-protected",
            path: local.path,
            local,
            reason: "仅拉取模式下跳过本地新增文件",
          });
        } else {
          rawActions.push({
            type: "upload",
            path: local.path,
            local,
            reason: "本地新增",
          });
        }
      }
      continue;
    }

    if (!local && remote) {
      if (snap) {
        // Existed before, now missing locally -> local deleted
        if (direction === "pull-only") {
          rawActions.push({
            type: "download",
            path: remote.path,
            remote,
            snapshot: snap,
            reason: "仅拉取云端模式",
          });
        } else if (hasRemoteChanged(remote, snap)) {
          // Remote was modified since last sync -> preserve by downloading
          rawActions.push({
            type: "download",
            path: remote.path,
            remote,
            snapshot: snap,
            reason: "本地已删但云端有新修改，保留并下载",
          });
        } else if (allowRemoteDelete) {
          rawActions.push({
            type: "delete-remote",
            path: remote.path,
            remote,
            snapshot: snap,
            reason: "本地已删除",
          });
        } else {
          rawActions.push({
            type: "skip-protected",
            path: remote.path,
            remote,
            snapshot: snap,
            reason: "已关闭“允许删除云端文件”",
          });
        }
      } else {
        // Brand new remote file
        if (direction === "push-only") {
          rawActions.push({
            type: "skip-protected",
            path: remote.path,
            remote,
            reason: "仅推送模式下跳过云端新增文件",
          });
        } else {
          rawActions.push({
            type: "download",
            path: remote.path,
            remote,
            reason: "云端新增",
          });
        }
      }
    }
  }

  // Enforce maxFileSizeBytes
  const actions: SyncAction[] = rawActions.map((action) => {
    if (maxFileSizeBytes <= 0) return action;
    if (
      action.type === "upload" &&
      action.local &&
      action.local.size > maxFileSizeBytes
    ) {
      return {
        type: "skip-too-large",
        path: action.path,
        local: action.local,
        remote: action.remote,
        snapshot: action.snapshot,
        reason: `本地文件超过大小上限 (${Math.round(action.local.size / 1024 / 1024)} MB)`,
      };
    }
    if (
      action.type === "download" &&
      action.remote &&
      action.remote.size > maxFileSizeBytes
    ) {
      return {
        type: "skip-too-large",
        path: action.path,
        local: action.local,
        remote: action.remote,
        snapshot: action.snapshot,
        reason: `云端文件超过大小上限 (${Math.round(action.remote.size / 1024 / 1024)} MB)`,
      };
    }
    if (
      action.type === "conflict-keep-both" &&
      ((action.local && action.local.size > maxFileSizeBytes) ||
        (action.remote && action.remote.size > maxFileSizeBytes))
    ) {
      return {
        type: "skip-too-large",
        path: action.path,
        local: action.local,
        remote: action.remote,
        snapshot: action.snapshot,
        reason: "冲突文件超过大小上限",
      };
    }
    return action;
  });

  const counts = {
    upload: 0,
    download: 0,
    deleteLocal: 0,
    deleteRemote: 0,
    conflictKeepBoth: 0,
    skipUnchanged: 0,
    skipTooLarge: 0,
    skipProtected: 0,
  };

  for (const a of actions) {
    switch (a.type) {
      case "upload":
        counts.upload++;
        break;
      case "download":
        counts.download++;
        break;
      case "delete-local":
        counts.deleteLocal++;
        break;
      case "delete-remote":
        counts.deleteRemote++;
        break;
      case "conflict-keep-both":
        counts.conflictKeepBoth++;
        break;
      case "skip-unchanged":
        counts.skipUnchanged++;
        break;
      case "skip-too-large":
        counts.skipTooLarge++;
        break;
      case "skip-protected":
        counts.skipProtected++;
        break;
    }
  }

  return { direction, actions, counts };
}
