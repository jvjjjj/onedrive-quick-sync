import { requestUrl } from "obsidian";
import { GRAPH_BASE_URL, OAUTH_SCOPES } from "../constants";
import type { AuthState, TenantType } from "../types";
import { sleep } from "../utils/concurrency";
import { SyncError } from "../utils/errors";

export interface HttpRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer;
  throw?: boolean;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  json: unknown;
  arrayBuffer: ArrayBuffer;
}

export type HttpRequester = (options: HttpRequestOptions) => Promise<HttpResponse>;

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
  message?: string;
}

interface TokenResponse {
  token_type?: string;
  scope?: string;
  expires_in?: number;
  access_token?: string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

export function defaultHttpRequester(
  options: HttpRequestOptions
): Promise<HttpResponse> {
  return requestUrl({
    url: options.url,
    method: options.method ?? "GET",
    headers: options.headers,
    body: options.body,
    throw: false,
  }) as Promise<HttpResponse>;
}

function encodeFormBody(params: Record<string, string>): string {
  return Object.entries(params)
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`
    )
    .join("&");
}

function parseJsonSafe<T>(res: HttpResponse): T | null {
  try {
    if (res.json !== undefined && res.json !== null) {
      return res.json as T;
    }
    if (res.text) {
      return JSON.parse(res.text) as T;
    }
  } catch {
    // ignore parse failure
  }
  return null;
}

export class OneDriveAuthManager {
  private auth: AuthState | null;
  private clientId: string;
  private tenant: TenantType;
  private requester: HttpRequester;
  private onAuthChange: (auth: AuthState | null) => Promise<void>;
  private refreshPromise: Promise<string> | null = null;

  constructor(opts: {
    auth: AuthState | null;
    clientId: string;
    tenant: TenantType;
    onAuthChange: (auth: AuthState | null) => Promise<void>;
    requester?: HttpRequester;
  }) {
    this.auth = opts.auth;
    this.clientId = opts.clientId;
    this.tenant = opts.tenant;
    this.onAuthChange = opts.onAuthChange;
    this.requester = opts.requester ?? defaultHttpRequester;
  }

  public updateConfig(clientId: string, tenant: TenantType): void {
    this.clientId = clientId.trim();
    this.tenant = tenant;
  }

  public getAuthState(): AuthState | null {
    return this.auth;
  }

  public isSignedIn(): boolean {
    return Boolean(this.auth?.refreshToken || this.auth?.accessToken);
  }

  public async signOut(): Promise<void> {
    this.auth = null;
    await this.onAuthChange(null);
  }

  public async requestDeviceCode(
    clientId: string,
    tenant: TenantType
  ): Promise<DeviceCodeResponse> {
    const cleanId = clientId.trim();
    if (!cleanId) {
      throw new SyncError({
        code: "E_AUTH_MISSING_CLIENT_ID",
        message: "请先填写 Azure 应用的 Client ID。",
      });
    }

    const url = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/devicecode`;
    const res = await this.requester({
      url,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: encodeFormBody({
        client_id: cleanId,
        scope: OAUTH_SCOPES,
      }),
    });

    const data = parseJsonSafe<DeviceCodeResponse & { error?: string; error_description?: string }>(res);
    if (res.status < 200 || res.status >= 300 || !data?.device_code) {
      const detail = data?.error_description || data?.error || `HTTP ${res.status}`;
      throw new SyncError({
        code: "E_AUTH_DEVICE_CODE",
        httpStatus: res.status,
        graphCode: data?.error,
        message: `获取设备登录码失败: ${detail}`,
      });
    }

    return data;
  }

  public async pollForToken(
    clientId: string,
    tenant: TenantType,
    deviceCode: string,
    intervalSec: number,
    expiresInSec: number,
    signal?: { cancelled: boolean },
    onStatus?: (msg: string) => void
  ): Promise<AuthState> {
    const cleanId = clientId.trim();
    const tokenUrl = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;
    let pollIntervalMs = Math.max(2, intervalSec || 5) * 1000;
    const deadline = Date.now() + Math.max(60, expiresInSec || 900) * 1000;

    while (Date.now() < deadline) {
      if (signal?.cancelled) {
        throw new Error("已取消登录。");
      }

      await sleep(pollIntervalMs);

      if (signal?.cancelled) {
        throw new Error("已取消登录。");
      }

      const res = await this.requester({
        url: tokenUrl,
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: encodeFormBody({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: cleanId,
          device_code: deviceCode,
        }),
      });

      const data = parseJsonSafe<TokenResponse>(res);

      if (res.status >= 200 && res.status < 300 && data?.access_token) {
        const expiresIn = data.expires_in ?? 3600;
        const profile = await this.fetchUserProfile(data.access_token);
        const newAuth: AuthState = {
          accessToken: data.access_token,
          refreshToken: data.refresh_token ?? "",
          expiresAt: Date.now() + expiresIn * 1000,
          accountName: profile.name,
          accountEmail: profile.email,
        };
        this.auth = newAuth;
        this.clientId = cleanId;
        this.tenant = tenant;
        await this.onAuthChange(newAuth);
        return newAuth;
      }

      const err = data?.error;
      if (err === "authorization_pending") {
        onStatus?.("等待您在浏览器中完成微软账号授权...");
        continue;
      }
      if (err === "slow_down") {
        pollIntervalMs += 5000;
        onStatus?.("请求过快，正在自动调整轮询间隔...");
        continue;
      }
      if (err === "expired_token") {
        throw new SyncError({
          code: "E_AUTH_EXPIRED",
          httpStatus: res.status,
          graphCode: err,
          message: "设备登录码已过期，请重新发起登录。",
        });
      }
      if (err === "authorization_declined") {
        throw new SyncError({
          code: "E_AUTH_DEVICE_CODE",
          httpStatus: res.status,
          graphCode: err,
          message: "您已拒绝授权。",
        });
      }

      const detail = data?.error_description || err || `HTTP ${res.status}`;
      throw new SyncError({
        code: "E_AUTH_DEVICE_CODE",
        httpStatus: res.status,
        graphCode: err,
        message: `登录轮询失败: ${detail}`,
      });
    }

    throw new SyncError({
      code: "E_AUTH_EXPIRED",
      message: "设备登录已超时，请重试。",
    });
  }

  public async getValidAccessToken(): Promise<string> {
    if (!this.auth) {
      throw new SyncError({
        code: "E_AUTH_NOT_SIGNED_IN",
        message: "尚未登录 OneDrive，请先在插件设置中登录。",
      });
    }

    // Refresh 2 minutes before expiry
    if (this.auth.accessToken && Date.now() < this.auth.expiresAt - 120_000) {
      return this.auth.accessToken;
    }

    return this.refreshAccessToken();
  }

  public async forceRefreshAccessToken(): Promise<string> {
    return this.refreshAccessToken();
  }

  private async refreshAccessToken(): Promise<string> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      if (!this.auth?.refreshToken) {
        throw new SyncError({
          code: "E_AUTH_EXPIRED",
          message: "缺少 refresh_token，请重新登录 OneDrive。",
        });
      }
      if (!this.clientId) {
        throw new SyncError({
          code: "E_AUTH_MISSING_CLIENT_ID",
          message: "缺少 Client ID，无法刷新令牌。",
        });
      }

      const tokenUrl = `https://login.microsoftonline.com/${this.tenant}/oauth2/v2.0/token`;
      const res = await this.requester({
        url: tokenUrl,
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: encodeFormBody({
          grant_type: "refresh_token",
          client_id: this.clientId,
          refresh_token: this.auth.refreshToken,
          scope: OAUTH_SCOPES,
        }),
      });

      const data = parseJsonSafe<TokenResponse>(res);
      if (res.status < 200 || res.status >= 300 || !data?.access_token) {
        const detail = data?.error_description || data?.error || `HTTP ${res.status}`;
        throw new SyncError({
          code: "E_AUTH_REFRESH_FAILED",
          httpStatus: res.status,
          graphCode: data?.error,
          message: `刷新 OneDrive 登录状态失败，请重新登录: ${detail}`,
        });
      }

      const updated: AuthState = {
        ...this.auth,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || this.auth.refreshToken,
        expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      };
      this.auth = updated;
      await this.onAuthChange(updated);
      return updated.accessToken;
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async fetchUserProfile(
    accessToken: string
  ): Promise<{ name: string; email: string }> {
    try {
      const res = await this.requester({
        url: `${GRAPH_BASE_URL}/me?$select=displayName,mail,userPrincipalName`,
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status >= 200 && res.status < 300) {
        const profile = parseJsonSafe<{
          displayName?: string;
          mail?: string;
          userPrincipalName?: string;
        }>(res);
        return {
          name: profile?.displayName || "OneDrive 用户",
          email: profile?.mail || profile?.userPrincipalName || "",
        };
      }
    } catch {
      // Non-fatal: profile lookup is cosmetic
    }
    return { name: "OneDrive 用户", email: "" };
  }
}
