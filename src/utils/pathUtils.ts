import { PLUGIN_ID } from "../constants";

/**
 * Normalizes a vault-relative path to forward slashes without leading/trailing slashes.
 */
export function normalizeVaultPath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

/**
 * Normalizes a remote OneDrive root path. Returns "" for root ("/"), otherwise "Folder/Sub".
 */
export function normalizeRemoteRoot(p: string): string {
  return normalizeVaultPath(p);
}

/**
 * Joins a normalized remote root and a relative vault path.
 */
export function joinRemotePath(root: string, relPath: string): string {
  const cleanRoot = normalizeRemoteRoot(root);
  const cleanRel = normalizeVaultPath(relPath);
  if (!cleanRoot) return cleanRel;
  if (!cleanRel) return cleanRoot;
  return `${cleanRoot}/${cleanRel}`;
}

/**
 * Encodes each path segment with encodeURIComponent for Microsoft Graph path-based URLs.
 */
export function encodeGraphPath(path: string): string {
  const clean = normalizeVaultPath(path);
  if (!clean) return "";
  return clean
    .split("/")
    .filter((seg) => seg.length > 0)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Returns the parent directory path ("" if at vault root).
 */
export function getParentDir(path: string): string {
  const clean = normalizeVaultPath(path);
  const idx = clean.lastIndexOf("/");
  return idx === -1 ? "" : clean.slice(0, idx);
}

/**
 * Generates a conflict copy filename: `dir/note.conflict-20261126-153700.md`.
 */
export function buildConflictPath(path: string, timestamp = new Date()): string {
  const clean = normalizeVaultPath(path);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    timestamp.getFullYear(),
    pad(timestamp.getMonth() + 1),
    pad(timestamp.getDate()),
    "-",
    pad(timestamp.getHours()),
    pad(timestamp.getMinutes()),
    pad(timestamp.getSeconds()),
  ].join("");

  const lastSlash = clean.lastIndexOf("/");
  const dir = lastSlash === -1 ? "" : clean.slice(0, lastSlash + 1);
  const filename = lastSlash === -1 ? clean : clean.slice(lastSlash + 1);
  const dotIdx = filename.lastIndexOf(".");

  if (dotIdx <= 0) {
    return `${dir}${filename}.conflict-${stamp}`;
  }
  const base = filename.slice(0, dotIdx);
  const ext = filename.slice(dotIdx);
  return `${dir}${base}.conflict-${stamp}${ext}`;
}

/**
 * Hard-excludes plugin credentials, device-specific workspace layouts, and local Android .nomedia from ever syncing.
 */
export function isHardExcluded(relPath: string, configDir: string): boolean {
  const cleanPath = normalizeVaultPath(relPath).toLowerCase();
  if (cleanPath === ".nomedia") {
    return true;
  }
  const cleanCfg = normalizeVaultPath(configDir || ".obsidian").toLowerCase();

  const hardBlocked = [
    `${cleanCfg}/plugins/${PLUGIN_ID}/data.json`,
    `${cleanCfg}/workspace.json`,
    `${cleanCfg}/workspace-mobile.json`,
  ];

  return hardBlocked.includes(cleanPath);
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`, "i");
}

/**
 * Evaluates whether a vault-relative path should be excluded from synchronization.
 */
export function shouldIgnorePath(
  relPath: string,
  ignorePatterns: string[],
  configDir: string,
  syncConfigDir: boolean
): boolean {
  const cleanPath = normalizeVaultPath(relPath);
  if (!cleanPath) return true;

  if (isHardExcluded(cleanPath, configDir)) {
    return true;
  }

  const cleanCfg = normalizeVaultPath(configDir || ".obsidian");
  if (!syncConfigDir) {
    if (
      cleanPath === cleanCfg ||
      cleanPath.toLowerCase().startsWith(`${cleanCfg.toLowerCase()}/`)
    ) {
      return true;
    }
  }

  const lowerPath = cleanPath.toLowerCase();
  const segments = cleanPath.split("/");
  const basename = segments[segments.length - 1];

  for (const rawPattern of ignorePatterns) {
    const pattern = rawPattern.trim();
    if (!pattern) continue;

    if (pattern.endsWith("/")) {
      const dirName = normalizeVaultPath(pattern).toLowerCase();
      if (!dirName) continue;
      if (
        lowerPath === dirName ||
        lowerPath.startsWith(`${dirName}/`) ||
        segments.some((seg) => seg.toLowerCase() === dirName)
      ) {
        return true;
      }
      continue;
    }

    if (pattern.includes("*") || pattern.includes("?")) {
      const regex = globToRegex(normalizeVaultPath(pattern));
      if (regex.test(cleanPath) || regex.test(basename)) {
        return true;
      }
      continue;
    }

    const normPat = normalizeVaultPath(pattern).toLowerCase();
    if (
      lowerPath === normPat ||
      basename.toLowerCase() === normPat ||
      lowerPath.startsWith(`${normPat}/`)
    ) {
      return true;
    }
  }

  return false;
}
