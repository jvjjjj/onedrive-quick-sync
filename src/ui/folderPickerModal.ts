import { App, Modal, Notice, Setting } from "obsidian";
import type { OneDriveClient } from "../onedrive/client";
import { getParentDir, normalizeRemoteRoot } from "../utils/pathUtils";

class CreateFolderModal extends Modal {
  private onSubmit: (name: string) => void;

  constructor(app: App, onSubmit: (name: string) => void) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    new Setting(contentEl).setName("新建 OneDrive 文件夹").setHeading();

    let folderName = "";
    new Setting(contentEl)
      .setName("文件夹名称")
      .setDesc("例如 ObsidianVault")
      .addText((text) => {
        text.setPlaceholder("ObsidianVault").onChange((val) => {
          folderName = val;
        });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && folderName.trim()) {
            e.preventDefault();
            this.close();
            this.onSubmit(folderName.trim());
          }
        });
      });

    const btnRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const createBtn = btnRow.createEl("button", {
      text: "创建",
      cls: "mod-cta",
    });
    createBtn.addEventListener("click", () => {
      if (!folderName.trim()) {
        new Notice("请输入文件夹名称。");
        return;
      }
      this.close();
      this.onSubmit(folderName.trim());
    });

    const cancelBtn = btnRow.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class FolderPickerModal extends Modal {
  private client: OneDriveClient;
  private currentPath: string;
  private onSelect: (folderPath: string) => void;

  constructor(
    app: App,
    opts: {
      client: OneDriveClient;
      initialPath: string;
      onSelect: (folderPath: string) => void;
    }
  ) {
    super(app);
    this.client = opts.client;
    this.currentPath = normalizeRemoteRoot(opts.initialPath);
    this.onSelect = opts.onSelect;
  }

  onOpen(): void {
    void this.render();
  }

  private async render(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "选择 OneDrive 同步目录" });

    const displayPath = this.currentPath ? `/${this.currentPath}` : "/ (OneDrive 根目录)";
    contentEl.createDiv({ cls: "ods-folder-path", text: `当前目录: ${displayPath}` });

    const navRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const upBtn = navRow.createEl("button", { text: "⬆ 返回上级" });
    upBtn.disabled = !this.currentPath;
    upBtn.addEventListener("click", () => {
      this.currentPath = getParentDir(this.currentPath);
      void this.render();
    });

    const newFolderBtn = navRow.createEl("button", { text: "+ 新建文件夹" });
    newFolderBtn.addEventListener("click", () => {
      new CreateFolderModal(this.app, (name) => {
        const cleanName = name.replace(/[\\/]/g, "");
        if (!cleanName) return;
        const target = this.currentPath
          ? `${this.currentPath}/${cleanName}`
          : cleanName;
        void (async () => {
          try {
            await this.client.ensureFolderPath(target);
            this.currentPath = target;
            await this.render();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            new Notice(`创建文件夹失败: ${msg}`);
          }
        })();
      }).open();
    });

    const listEl = contentEl.createDiv({ cls: "ods-folder-list" });
    listEl.createDiv({ cls: "ods-folder-empty", text: "正在加载目录..." });

    try {
      const folders = await this.client.listChildFolders(this.currentPath);
      listEl.empty();

      if (folders.length === 0) {
        listEl.createDiv({
          cls: "ods-folder-empty",
          text: "当前目录下没有子文件夹",
        });
      } else {
        for (const folder of folders) {
          const item = listEl.createDiv({ cls: "ods-folder-item" });
          item.createSpan({ text: `📁 ${folder.name}` });
          item.createSpan({ text: "›", cls: "ods-status-card-sub" });
          item.addEventListener("click", () => {
            this.currentPath = this.currentPath
              ? `${this.currentPath}/${folder.name}`
              : folder.name;
            void this.render();
          });
        }
      }
    } catch (err) {
      listEl.empty();
      const msg = err instanceof Error ? err.message : String(err);
      // If initial folder doesn't exist yet, fall back to root
      if (this.currentPath) {
        listEl.createDiv({
          cls: "ods-folder-empty",
          text: `目录 "${displayPath}" 尚不存在或无法访问（将在首次上传时自动创建）。`,
        });
      } else {
        listEl.createDiv({
          cls: "ods-folder-empty",
          text: `加载失败: ${msg}`,
        });
      }
    }

    const footerRow = contentEl.createDiv({ cls: "ods-btn-row" });
    const selectBtn = footerRow.createEl("button", {
      text: `选择此目录 (${this.currentPath ? `/${this.currentPath}` : "/"})`,
      cls: "mod-cta",
    });
    selectBtn.addEventListener("click", () => {
      this.onSelect(this.currentPath ? `/${this.currentPath}` : "/");
      this.close();
    });

    const cancelBtn = footerRow.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
