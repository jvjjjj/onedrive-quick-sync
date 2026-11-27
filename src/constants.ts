import type { PluginData, PluginSettings } from "./types";

export const PLUGIN_ID = "onedrive-quick-sync";
export const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";
export const OAUTH_SCOPES = "Files.ReadWrite offline_access User.Read";
export const DEFAULT_PUBLIC_CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e";

export const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024; // 4 MiB
export const UPLOAD_CHUNK_SIZE = 327680 * 10; // 3,276,800 bytes (exact multiple of 320 KiB)

export const DEFAULT_IGNORE_PATTERNS: string[] = [
  ".git/",
  ".trash/",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  ".nomedia",
];

export const DEFAULT_SETTINGS: PluginSettings = {
  clientId: DEFAULT_PUBLIC_CLIENT_ID,
  tenant: "common",
  remoteFolderPath: "/Obsidian",
  conflictStrategy: "keep-both",
  syncOnStartup: false,
  autoSyncIntervalMinutes: 0,
  syncConfigDir: false,
  allowLocalDelete: true,
  allowRemoteDelete: true,
  maxFileSizeMB: 50,
  concurrency: 3,
  ignorePatterns: [...DEFAULT_IGNORE_PATTERNS],
  showNotifications: true,
  createNoMediaFile: true,
};

export const DEFAULT_PLUGIN_DATA: PluginData = {
  settings: { ...DEFAULT_SETTINGS },
  auth: null,
  snapshot: {},
  lastSyncTime: null,
  lastSyncSummary: null,
  initialSyncCompleted: false,
};

/**
 * Merges saved settings with defaults while preserving any non-empty custom Client ID
 * and falling back to DEFAULT_PUBLIC_CLIENT_ID only when unset or blank.
 */
export function mergePluginSettings(
  saved?: Partial<PluginSettings>
): PluginSettings {
  const savedClientId = saved?.clientId?.trim();
  return {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    clientId:
      savedClientId && savedClientId.length > 0
        ? savedClientId
        : DEFAULT_PUBLIC_CLIENT_ID,
  };
}
