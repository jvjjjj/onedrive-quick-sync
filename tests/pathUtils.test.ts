import { describe, expect, it } from "vitest";
import {
  buildConflictPath,
  encodeGraphPath,
  getParentDir,
  isHardExcluded,
  joinRemotePath,
  normalizeRemoteRoot,
  normalizeVaultPath,
  shouldIgnorePath,
} from "../src/utils/pathUtils";

describe("pathUtils", () => {
  it("normalizes vault and remote paths", () => {
    expect(normalizeVaultPath("\\folder//sub\\note.md/")).toBe("folder/sub/note.md");
    expect(normalizeRemoteRoot("/")).toBe("");
    expect(normalizeRemoteRoot("/Obsidian/My Vault/")).toBe("Obsidian/My Vault");
    expect(joinRemotePath("/Obsidian", "Daily/2026.md")).toBe("Obsidian/Daily/2026.md");
    expect(joinRemotePath("/", "note.md")).toBe("note.md");
    expect(getParentDir("a/b/c.md")).toBe("a/b");
    expect(getParentDir("root.md")).toBe("");
  });

  it("encodes Graph paths segment-by-segment without encoding slashes", () => {
    expect(encodeGraphPath("Obsidian/My Notes/日记 #1.md")).toBe(
      "Obsidian/My%20Notes/%E6%97%A5%E8%AE%B0%20%231.md"
    );
  });

  it("builds conflict paths cleanly", () => {
    const dt = new Date(2026, 10, 26, 15, 37, 5);
    expect(buildConflictPath("Notes/Test.md", dt)).toBe(
      "Notes/Test.conflict-20261126-153705.md"
    );
    expect(buildConflictPath("README", dt)).toBe(
      "README.conflict-20261126-153705"
    );
  });

  it("hard-excludes plugin credentials and workspace files even when syncConfigDir is true", () => {
    expect(
      isHardExcluded(".obsidian/plugins/onedrive-quick-sync/data.json", ".obsidian")
    ).toBe(true);
    expect(isHardExcluded(".obsidian/workspace.json", ".obsidian")).toBe(true);
    expect(isHardExcluded(".obsidian/workspace-mobile.json", ".obsidian")).toBe(true);
    expect(isHardExcluded(".nomedia", ".obsidian")).toBe(true);
    expect(shouldIgnorePath(".nomedia", [], ".obsidian", false)).toBe(true);
    expect(
      shouldIgnorePath(
        ".obsidian/plugins/onedrive-quick-sync/data.json",
        [],
        ".obsidian",
        true
      )
    ).toBe(true);
    expect(
      shouldIgnorePath(".obsidian/app.json", [], ".obsidian", true)
    ).toBe(false);
    expect(
      shouldIgnorePath(".obsidian/app.json", [], ".obsidian", false)
    ).toBe(true);
  });

  it("matches directory, glob, and exact ignore patterns", () => {
    const patterns = [".git/", ".trash/", "*.tmp", ".DS_Store"];
    expect(shouldIgnorePath(".git/HEAD", patterns, ".obsidian", false)).toBe(true);
    expect(shouldIgnorePath("sub/.trash/old.md", patterns, ".obsidian", false)).toBe(true);
    expect(shouldIgnorePath("notes/draft.tmp", patterns, ".obsidian", false)).toBe(true);
    expect(shouldIgnorePath("notes/.DS_Store", patterns, ".obsidian", false)).toBe(true);
    expect(shouldIgnorePath("notes/daily.md", patterns, ".obsidian", false)).toBe(false);
  });
});
