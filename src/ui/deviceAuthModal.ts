import { App, Modal, Notice } from "obsidian";
import type { OneDriveAuthManager } from "../onedrive/auth";
import type { AuthState, TenantType } from "../types";

export class DeviceAuthModal extends Modal {
  private authManager: OneDriveAuthManager;
  private clientId: string;
  private tenant: TenantType;
  private onSuccess: (auth: AuthState) => void;
  private signal = { cancelled: false };

  constructor(
    app: App,
    opts: {
      authManager: OneDriveAuthManager;
      clientId: string;
      tenant: TenantType;
      onSuccess: (auth: AuthState) => void;
    }
  ) {
    super(app);
    this.authManager = opts.authManager;
    this.clientId = opts.clientId;
    this.tenant = opts.tenant;
    this.onSuccess = opts.onSuccess;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "登录 Microsoft OneDrive" });

    const statusEl = contentEl.createEl("p", {
      text: "正在向微软申请设备登录验证码...",
    });

    const codeBox = contentEl.createDiv({ cls: "ods-device-code-box" });
    codeBox.hide();
    const codeText = codeBox.createDiv({ cls: "ods-device-code" });
    const hintText = codeBox.createDiv({
      cls: "ods-device-hint",
      text: "点击下方按钮复制验证码，并在浏览器中粘贴完成微软账号授权。",
    });

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const openBtn = btnRow.createEl("button", {
      text: "复制验证码并打开微软登录页",
      cls: "mod-cta",
    });
    openBtn.disabled = true;

    const cancelBtn = btnRow.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => {
      this.signal.cancelled = true;
      this.close();
    });

    void this.startFlow(statusEl, codeBox, codeText, hintText, openBtn);
  }

  private async startFlow(
    statusEl: HTMLElement,
    codeBox: HTMLElement,
    codeText: HTMLElement,
    hintText: HTMLElement,
    openBtn: HTMLButtonElement
  ): Promise<void> {
    try {
      const dc = await this.authManager.requestDeviceCode(
        this.clientId,
        this.tenant
      );
      if (this.signal.cancelled) return;

      codeText.setText(dc.user_code);
      codeBox.show();
      statusEl.setText("等待您在浏览器中完成授权...");
      openBtn.disabled = false;

      openBtn.addEventListener("click", () => {
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(dc.user_code).then(() => {
            new Notice(`已复制验证码: ${dc.user_code}`);
          });
        } else {
          new Notice(`请手动输入验证码: ${dc.user_code}`);
        }
        window.open(dc.verification_uri, "_blank");
      });

      const auth = await this.authManager.pollForToken(
        this.clientId,
        this.tenant,
        dc.device_code,
        dc.interval,
        dc.expires_in,
        this.signal,
        (msg) => {
          if (!this.signal.cancelled) {
            statusEl.setText(msg);
          }
        }
      );

      if (!this.signal.cancelled) {
        hintText.setText("授权成功！");
        new Notice(`已登录 OneDrive: ${auth.accountEmail || auth.accountName}`);
        this.onSuccess(auth);
        this.close();
      }
    } catch (err) {
      if (this.signal.cancelled) return;
      const msg = err instanceof Error ? err.message : String(err);
      statusEl.setText(`登录失败: ${msg}`);
      statusEl.addClass("mod-warning");
    }
  }

  onClose(): void {
    this.signal.cancelled = true;
    this.contentEl.empty();
  }
}
