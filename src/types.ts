import type { SyncErrorCode } from "./utils/errors";

export type TenantType = "common" | "consumers" | "organizations";

export type ConflictStrategy =
  | "keep-both"
  | "newer-wins"
  | "local-wins"
  | "remote-wins";

export type SyncDirection = "bidirectional" | "pull-only" | "push-only";

export interface PluginSettings {
  clientId: string;
  tenant: TenantType;
  remoteFolderPath: string;
  conflictStrategy: ConflictStrategy;
  syncOnStartup: boolean;
  autoSyncIntervalMinutes: number;
  syncConfigDir: boolean;
  allowLocalDelete: boolean;
  allowRemoteDelete: boolean;
  maxFileSizeMB: number;
  concurrency: number;
  ignorePatterns: string[];
  showNotifications: boolean;
  createNoMediaFile: boolean;
}

export interface AuthState {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountName: string;
  accountEmail: string;
}

export interface SnapshotEntry {
  path: string;
  localMtime: number;
  localSize: number;
  quickXorHash: string;
  remoteId: string;
  remoteETag: string;
  remoteMtime: number;
  remoteSize: number;
}

export interface PluginData {
  settings: PluginSettings;
  auth: AuthState | null;
  snapshot: Record<string, SnapshotEntry>;
  lastSyncTime: number | null;
  lastSyncSummary: string | null;
  initialSyncCompleted: boolean;
}

export interface DriveItem {
  id: string;
  name: string;
  size?: number;
  eTag?: string;
  cTag?: string;
  lastModifiedDateTime?: string;
  file?: {
    mimeType?: string;
    hashes?: {
      quickXorHash?: string;
      sha256Hash?: string;
      sha1Hash?: string;
    };
  };
  folder?: {
    childCount?: number;
  };
  parentReference?: {
    driveId?: string;
    id?: string;
    path?: string;
  };
  "@microsoft.graph.downloadUrl"?: string;
}

export interface LocalFileMeta {
  path: string;
  mtime: number;
  size: number;
  quickXorHash: string;
}

export interface RemoteFileMeta {
  path: string;
  id: string;
  eTag: string;
  mtime: number;
  size: number;
  quickXorHash: string;
  downloadUrl?: string;
}

export type SyncActionType =
  | "upload"
  | "download"
  | "delete-local"
  | "delete-remote"
  | "conflict-keep-both"
  | "skip-unchanged"
  | "skip-too-large"
  | "skip-protected";

export interface SyncAction {
  type: SyncActionType;
  path: string;
  local?: LocalFileMeta;
  remote?: RemoteFileMeta;
  snapshot?: SnapshotEntry;
  conflictPath?: string;
  reason?: string;
}

export interface SyncPlan {
  direction: SyncDirection;
  actions: SyncAction[];
  counts: {
    upload: number;
    download: number;
    deleteLocal: number;
    deleteRemote: number;
    conflictKeepBoth: number;
    skipUnchanged: number;
    skipTooLarge: number;
    skipProtected: number;
  };
}

export interface SyncErrorItem {
  code: SyncErrorCode;
  httpStatus?: number;
  graphCode?: string;
  hint: string;
  path: string;
  action: SyncActionType;
  message: string;
}

export interface SyncReport {
  direction: SyncDirection;
  startedAt: number;
  finishedAt: number;
  uploaded: number;
  downloaded: number;
  deletedLocal: number;
  deletedRemote: number;
  conflictsResolved: number;
  skippedUnchanged: number;
  skippedOther: number;
  errors: SyncErrorItem[];
}

export interface SyncProgress {
  phase: "scanning-local" | "scanning-remote" | "planning" | "executing" | "done";
  actionType?: SyncActionType;
  completed: number;
  total: number;
  downloadedCount?: number;
  uploadedCount?: number;
  failedCount?: number;
  transferredBytes?: number;
  totalBytes?: number;
  currentPath?: string;
  detailText?: string;
  latestError?: SyncErrorItem;
}
