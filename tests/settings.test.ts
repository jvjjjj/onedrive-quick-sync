import { describe, expect, it } from "vitest";
import {
  DEFAULT_PUBLIC_CLIENT_ID,
  mergePluginSettings,
} from "../src/constants";

describe("mergePluginSettings", () => {
  it("uses DEFAULT_PUBLIC_CLIENT_ID on fresh install or blank clientId", () => {
    expect(mergePluginSettings(undefined).clientId).toBe(
      DEFAULT_PUBLIC_CLIENT_ID
    );
    expect(mergePluginSettings({}).clientId).toBe(DEFAULT_PUBLIC_CLIENT_ID);
    expect(mergePluginSettings({ clientId: "   " }).clientId).toBe(
      DEFAULT_PUBLIC_CLIENT_ID
    );
  });

  it("preserves an already-configured custom Client ID untouched", () => {
    const custom = "d50ca740-c83f-4d1b-b616-12c519384f0c";
    const merged = mergePluginSettings({
      clientId: custom,
      remoteFolderPath: "/MyNotes",
    });
    expect(merged.clientId).toBe(custom);
    expect(merged.remoteFolderPath).toBe("/MyNotes");
  });
});
