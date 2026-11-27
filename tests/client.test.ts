import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  requestUrl: vi.fn(),
}));

import {
  OneDriveAuthManager,
  type HttpRequestOptions,
  type HttpResponse,
} from "../src/onedrive/auth";
import { OneDriveClient } from "../src/onedrive/client";
import type { AuthState } from "../src/types";

function makeRes(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {}
): HttpResponse {
  const isBuffer = body instanceof ArrayBuffer;
  return {
    status,
    headers,
    text: isBuffer ? "" : JSON.stringify(body),
    json: isBuffer ? undefined : body,
    arrayBuffer: isBuffer ? body : new ArrayBuffer(0),
  };
}

describe("OneDriveAuthManager & OneDriveClient", () => {
  it("handles device code polling with authorization_pending and success", async () => {
    let pollCount = 0;
    const requester = vi.fn(async (opts: HttpRequestOptions) => {
      if (opts.url.includes("/devicecode")) {
        return makeRes(200, {
          device_code: "dc-123",
          user_code: "ABCD-1234",
          verification_uri: "https://microsoft.com/devicelogin",
          expires_in: 900,
          interval: 0.01,
        });
      }
      if (opts.url.includes("/token")) {
        pollCount++;
        if (pollCount === 1) {
          return makeRes(400, { error: "authorization_pending" });
        }
        return makeRes(200, {
          access_token: "acc-1",
          refresh_token: "ref-1",
          expires_in: 3600,
        });
      }
      if (opts.url.includes("/me")) {
        return makeRes(200, {
          displayName: "Test User",
          mail: "test@outlook.com",
        });
      }
      return makeRes(404);
    });

    let savedAuth: AuthState | null = null;
    const auth = new OneDriveAuthManager({
      auth: null,
      clientId: "cid-1",
      tenant: "common",
      onAuthChange: async (a) => {
        savedAuth = a;
      },
      requester,
    });

    const dc = await auth.requestDeviceCode("cid-1", "common");
    expect(dc.user_code).toBe("ABCD-1234");

    const resAuth = await auth.pollForToken(
      "cid-1",
      "common",
      dc.device_code,
      0.01,
      60
    );
    expect(resAuth.accessToken).toBe("acc-1");
    expect(resAuth.accountEmail).toBe("test@outlook.com");
    expect(savedAuth).not.toBeNull();
  }, 15000);

  it("downloads via @microsoft.graph.downloadUrl WITHOUT Authorization header", async () => {
    const calls: HttpRequestOptions[] = [];
    const payload = new Uint8Array([1, 2, 3, 4]).buffer;

    const requester = vi.fn(async (opts: HttpRequestOptions) => {
      calls.push(opts);
      if (opts.url === "https://download.example.com/file") {
        return makeRes(200, payload);
      }
      return makeRes(404);
    });

    const auth = new OneDriveAuthManager({
      auth: {
        accessToken: "valid-token",
        refreshToken: "ref",
        expiresAt: Date.now() + 3600_000,
        accountName: "U",
        accountEmail: "u@example.com",
      },
      clientId: "cid",
      tenant: "common",
      onAuthChange: async () => {},
      requester,
    });

    const client = new OneDriveClient(auth, requester);
    const buf = await client.downloadFile({
      path: "test.bin",
      id: "item-1",
      eTag: "e1",
      mtime: 1000,
      size: 4,
      quickXorHash: "h1",
      downloadUrl: "https://download.example.com/file",
    });

    expect(new Uint8Array(buf)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(calls[0].headers?.["Authorization"]).toBeUndefined();
  });

  it("uses chunked upload session (>4 MiB) with 320 KiB chunks and NO Authorization header on chunk PUTs", async () => {
    const calls: HttpRequestOptions[] = [];
    const requester = vi.fn(async (opts: HttpRequestOptions) => {
      calls.push(opts);
      if (opts.url.includes("createUploadSession")) {
        return makeRes(200, {
          uploadUrl: "https://upload.example.com/session-1",
        });
      }
      if (opts.url === "https://upload.example.com/session-1") {
        const range = opts.headers?.["Content-Range"] ?? "";
        if (range.startsWith("bytes 0-")) {
          return makeRes(202, { nextExpectedRanges: ["3276800-"] });
        }
        return makeRes(201, { id: "uploaded-big", name: "big.bin", size: 5 * 1024 * 1024 });
      }
      return makeRes(404);
    });

    const auth = new OneDriveAuthManager({
      auth: {
        accessToken: "valid-token",
        refreshToken: "ref",
        expiresAt: Date.now() + 3600_000,
        accountName: "U",
        accountEmail: "u@example.com",
      },
      clientId: "cid",
      tenant: "common",
      onAuthChange: async () => {},
      requester,
    });

    const client = new OneDriveClient(auth, requester);
    const fiveMB = new ArrayBuffer(5 * 1024 * 1024);
    const item = await client.uploadFile("Obsidian/big.bin", fiveMB);

    expect(item.id).toBe("uploaded-big");
    expect(calls).toHaveLength(3);
    expect(calls[0].headers?.["Authorization"]).toBe("Bearer valid-token");
    expect(calls[1].headers?.["Authorization"]).toBeUndefined();
    expect(calls[1].headers?.["Content-Range"]).toBe("bytes 0-3276799/5242880");
    expect(calls[2].headers?.["Authorization"]).toBeUndefined();
    expect(calls[2].headers?.["Content-Range"]).toBe("bytes 3276800-5242879/5242880");
  });

  it("retries on 429 Too Many Requests respecting Retry-After", async () => {
    let attempts = 0;
    const requester = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        return makeRes(429, { error: { message: "Throttled" } }, { "Retry-After": "0.01" });
      }
      return makeRes(200, { id: "root-id", name: "root", folder: {} });
    });

    const auth = new OneDriveAuthManager({
      auth: {
        accessToken: "valid-token",
        refreshToken: "ref",
        expiresAt: Date.now() + 3600_000,
        accountName: "U",
        accountEmail: "u@example.com",
      },
      clientId: "cid",
      tenant: "common",
      onAuthChange: async () => {},
      requester,
    });

    const client = new OneDriveClient(auth, requester);
    const folder = await client.getFolderByPath("/");
    expect(folder?.id).toBe("root-id");
    expect(attempts).toBe(2);
  });

  it("falls back to /items/{id} without $select and /content when downloadUrl is missing", async () => {
    const calls: HttpRequestOptions[] = [];
    const payload = new Uint8Array([9, 8, 7]).buffer;

    const requester = vi.fn(async (opts: HttpRequestOptions) => {
      calls.push(opts);
      if (opts.url.endsWith("/me/drive/items/item-no-url")) {
        return makeRes(200, { id: "item-no-url", name: "note.md" });
      }
      if (opts.url.endsWith("/me/drive/items/item-no-url/content")) {
        return makeRes(200, payload);
      }
      return makeRes(404);
    });

    const auth = new OneDriveAuthManager({
      auth: {
        accessToken: "valid-token",
        refreshToken: "ref",
        expiresAt: Date.now() + 3600_000,
        accountName: "U",
        accountEmail: "u@example.com",
      },
      clientId: "cid",
      tenant: "common",
      onAuthChange: async () => {},
      requester,
    });

    const client = new OneDriveClient(auth, requester);
    const buf = await client.downloadFile({
      path: "note.md",
      id: "item-no-url",
      eTag: "e1",
      mtime: 1000,
      size: 3,
      quickXorHash: "h1",
    });

    expect(new Uint8Array(buf)).toEqual(new Uint8Array([9, 8, 7]));
    expect(calls[0].url).not.toContain("$select");
    expect(calls[1].url).toContain("/content");
  });
});
