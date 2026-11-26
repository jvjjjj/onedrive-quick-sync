import { describe, expect, it } from "vitest";
import { buildSyncPlan } from "../src/sync/planner";
import type { LocalFileMeta, RemoteFileMeta, SnapshotEntry } from "../src/types";

const localFile = (
  path: string,
  hash: string,
  mtime = 10000,
  size = 100
): LocalFileMeta => ({ path, quickXorHash: hash, mtime, size });

const remoteFile = (
  path: string,
  hash: string,
  mtime = 10000,
  size = 100,
  id = `id-${path}`
): RemoteFileMeta => ({
  path,
  id,
  eTag: `etag-${hash}`,
  mtime,
  size,
  quickXorHash: hash,
});

const snapEntry = (path: string, hash: string, mtime = 10000): SnapshotEntry => ({
  path,
  localMtime: mtime,
  localSize: 100,
  quickXorHash: hash,
  remoteId: `id-${path}`,
  remoteETag: `etag-${hash}`,
  remoteMtime: mtime,
  remoteSize: 100,
});

describe("buildSyncPlan", () => {
  it("uploads new local files and downloads new remote files on initial sync", () => {
    const plan = buildSyncPlan({
      locals: [localFile("a.md", "h1")],
      remotes: [remoteFile("b.md", "h2")],
      snapshot: {},
      direction: "bidirectional",
      conflictStrategy: "keep-both",
      allowLocalDelete: true,
      allowRemoteDelete: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
    });

    expect(plan.counts.upload).toBe(1);
    expect(plan.counts.download).toBe(1);
    expect(plan.actions.find((a) => a.path === "a.md")?.type).toBe("upload");
    expect(plan.actions.find((a) => a.path === "b.md")?.type).toBe("download");
  });

  it("skips unchanged files with matching QuickXorHash", () => {
    const plan = buildSyncPlan({
      locals: [localFile("same.md", "h1")],
      remotes: [remoteFile("same.md", "h1")],
      snapshot: {},
      direction: "bidirectional",
      conflictStrategy: "keep-both",
      allowLocalDelete: true,
      allowRemoteDelete: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
    });

    expect(plan.counts.skipUnchanged).toBe(1);
  });

  it("uploads when only local changed, downloads when only remote changed", () => {
    const plan = buildSyncPlan({
      locals: [localFile("l.md", "h-new"), localFile("r.md", "h-old")],
      remotes: [remoteFile("l.md", "h-old"), remoteFile("r.md", "h-new")],
      snapshot: {
        "l.md": snapEntry("l.md", "h-old"),
        "r.md": snapEntry("r.md", "h-old"),
      },
      direction: "bidirectional",
      conflictStrategy: "keep-both",
      allowLocalDelete: true,
      allowRemoteDelete: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
    });

    expect(plan.actions.find((a) => a.path === "l.md")?.type).toBe("upload");
    expect(plan.actions.find((a) => a.path === "r.md")?.type).toBe("download");
  });

  it("resolves conflicts according to strategy", () => {
    const base = {
      locals: [localFile("c.md", "h-local", 20000)],
      remotes: [remoteFile("c.md", "h-remote", 10000)],
      snapshot: { "c.md": snapEntry("c.md", "h-base") },
      direction: "bidirectional" as const,
      allowLocalDelete: true,
      allowRemoteDelete: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
      now: new Date(2026, 10, 26, 12, 0, 0),
    };

    const keepBoth = buildSyncPlan({ ...base, conflictStrategy: "keep-both" });
    expect(keepBoth.actions[0].type).toBe("conflict-keep-both");
    expect(keepBoth.actions[0].conflictPath).toBe("c.conflict-20261126-120000.md");

    const newer = buildSyncPlan({ ...base, conflictStrategy: "newer-wins" });
    expect(newer.actions[0].type).toBe("upload");

    const remoteWins = buildSyncPlan({ ...base, conflictStrategy: "remote-wins" });
    expect(remoteWins.actions[0].type).toBe("download");

    const localWins = buildSyncPlan({ ...base, conflictStrategy: "local-wins" });
    expect(localWins.actions[0].type).toBe("upload");
  });

  it("propagates deletions when allowed, and protects modified or disallowed files", () => {
    const plan = buildSyncPlan({
      locals: [
        localFile("del-local.md", "h1"),
        localFile("mod-vs-del.md", "h-modified"),
      ],
      remotes: [remoteFile("del-remote.md", "h2")],
      snapshot: {
        "del-local.md": snapEntry("del-local.md", "h1"),
        "mod-vs-del.md": snapEntry("mod-vs-del.md", "h-old"),
        "del-remote.md": snapEntry("del-remote.md", "h2"),
      },
      direction: "bidirectional",
      conflictStrategy: "keep-both",
      allowLocalDelete: true,
      allowRemoteDelete: false,
      maxFileSizeBytes: 50 * 1024 * 1024,
    });

    expect(plan.actions.find((a) => a.path === "del-local.md")?.type).toBe("delete-local");
    expect(plan.actions.find((a) => a.path === "mod-vs-del.md")?.type).toBe("upload");
    expect(plan.actions.find((a) => a.path === "del-remote.md")?.type).toBe("skip-protected");
  });

  it("skips files exceeding maxFileSizeBytes", () => {
    const plan = buildSyncPlan({
      locals: [localFile("huge.bin", "h1", 1000, 60 * 1024 * 1024)],
      remotes: [],
      snapshot: {},
      direction: "bidirectional",
      conflictStrategy: "keep-both",
      allowLocalDelete: true,
      allowRemoteDelete: true,
      maxFileSizeBytes: 50 * 1024 * 1024,
    });

    expect(plan.counts.skipTooLarge).toBe(1);
    expect(plan.actions[0].type).toBe("skip-too-large");
  });
});
