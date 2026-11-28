# OneDrive Quick Sync

**English** | [简体中文](./README_ZH.md)

Synchronize your Obsidian vault with any folder in **Microsoft OneDrive** (Personal or Work/School) across **Mobile (iOS / Android)** and **Desktop (Windows / macOS / Linux)** — zero third-party relays, pure QuickXorHash three-way sync, and OAuth 2.0 Device Code authentication.

---

## Core Features

- **Native Mobile & Desktop Support (`isDesktopOnly: false`)**: Zero Node.js built-in module dependencies. All HTTP requests go through Obsidian's `requestUrl` to avoid mobile WebView CORS restrictions.
- **Works Out of the Box (No Azure Registration Required)**: Pre-configured with Microsoft's official first-party **Microsoft Graph Command Line Tools** public Client ID (`14d82eec-204b-4c2f-b7e8-296a70dab67e`). Existing custom Client IDs are automatically preserved across updates, and you can switch to your own Azure App ID at any time.
- **OAuth 2.0 Device Code Flow**: Sign in seamlessly on phones and desktops without local redirect ports. Supports both personal Microsoft accounts (`@outlook.com`, `@hotmail.com`, etc.) and work/school Entra ID accounts.
- **Three-Way Incremental Sync + QuickXorHash**: Pure TypeScript implementation of Microsoft's 160-bit QuickXorHash compared directly against OneDrive's server hash, combined with local snapshots to accurately detect additions, edits, deletions, and conflicts without unnecessary transfers.
- **Safe Conflict Protection**: Defaults to **Keep Both**, saving a `.conflict-YYYYMMDD-HHmmss` copy whenever both sides edit the same file. Also supports *Newer Wins*, *Local Wins*, and *Remote Wins*.
- **Large File Upload Sessions & OOM Protection**: Files larger than 4 MiB automatically use Microsoft Graph Upload Sessions (320 KiB-aligned chunks), plus a configurable per-file size limit (default 50 MB) to prevent mobile out-of-memory crashes.
- **Mobile-Friendly Experience**:
  - **Automatic `.nomedia` creation**: Creates a local-only `.nomedia` file in the vault root by default so Android gallery apps ignore note attachments (never uploaded to OneDrive).
  - **Clean, non-intrusive notifications**: Displays a detailed live progress modal on the initial full sync; subsequent syncs run quietly and only show a popup/notice when files actually changed or an error occurred (staying silent when already up to date).
  - **Structured error codes & one-tap diagnostic copy**: Errors are grouped by error code with troubleshooting hints. Tap any error group or line to copy details, or copy the full diagnostic log in one click.
- **Strict Credential Isolation**: Even when `.obsidian` config directory sync is enabled, this plugin's `data.json` (OAuth tokens), `workspace.json`, `workspace-mobile.json`, and `.nomedia` are always excluded.
- **Obsidian 1.13+ Declarative Settings & Search**: Implements `getSettingDefinitions()` so all settings appear in Obsidian's global Settings Search on 1.13.0+, while maintaining full backward compatibility down to Obsidian `1.6.6`.

---

## Quick Start

### 1. Installation

#### Option A: Obsidian Community Plugins (Recommended)
1. Open Obsidian **Settings → Community plugins** and disable Restricted Mode.
2. Click **Browse**, search for **OneDrive Quick Sync**.
3. Click **Install**, then **Enable**.

#### Option B: Manual Installation (Mobile & Desktop)
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/jvjjjj/onedrive-quick-sync/releases).
2. Place all three files into `<YourVault>/.obsidian/plugins/onedrive-quick-sync/`.
3. Restart Obsidian and enable **OneDrive Quick Sync** in **Settings → Community plugins**.

### 2. Sign In & Sync (~1 Minute)

1. Open **Settings → OneDrive Quick Sync**.
2. Click **登录 OneDrive** (Sign in) — the default public Client ID is prefilled out of the box.
3. In the Device Code modal, tap **Copy Code**, open `https://microsoft.com/devicelogin`, paste the code, and authorize your Microsoft account.
4. Back in Obsidian, click **Browse** next to **Remote Folder Path** to select or create your OneDrive sync folder (e.g. `/Obsidian/MyVault`).
5. Run **Preview Sync Changes (Dry Run)** first to verify the planned actions, then click **Sync Now (Bidirectional)**.

---

## Sync Modes & Policies

### Available Commands
Accessible via the ribbon icon or Command Palette (`Ctrl/Cmd + P`):
- **Bidirectional Sync**: Compares local vault, OneDrive, and the last snapshot for full two-way sync.
- **Preview Sync Changes (Dry Run)**: Scans and lists planned uploads, downloads, and deletions without modifying any files.
- **Pull Only**: Downloads new or updated files from OneDrive without uploading local changes.
- **Push Only**: Uploads new or updated local files to OneDrive.
- **Reset Sync Snapshot**: Clears the local snapshot cache so the next sync re-hashes all files and displays the full progress modal.

### Conflict Strategies
| Strategy | Behavior | Best For |
| --- | --- | --- |
| **Keep Both (Default)** | Saves a `.conflict-YYYYMMDD-HHmmss` copy when both sides modified the same file | **Safest option — recommended for everyone** |
| **Newer Wins** | Keeps the version with the newer modification timestamp | Editing on one device at a time |
| **Local Wins** | Always overwrites OneDrive with the local file on conflict | Current device is the primary source |
| **Remote Wins** | Always overwrites the local file with OneDrive on conflict | Read-mostly mobile companion device |

### Deletion Safety & Ignore Rules
- **Allow Local Delete**: Moves deleted local files to the system / Obsidian trash via `FileManager.trashFile`.
- **Allow Remote Delete**: Moves deleted remote files to the OneDrive Recycle Bin.
- **Ignore Patterns**: One rule per line; supports folder prefixes (e.g. `.git/`), globs (e.g. `*.tmp`, `*.bak`), or exact file names.

---

## Error Code Reference

When a sync error occurs, the result modal groups issues by error code with actionable hints and click-to-copy support:

| Error Code | Meaning | Troubleshooting |
| --- | --- | --- |
| `E_AUTH_NOT_SIGNED_IN` | Not signed in to OneDrive | Open plugin settings and sign in first |
| `E_AUTH_MISSING_CLIENT_ID` | Client ID is empty | Enter a custom Client ID or restore the default public ID |
| `E_AUTH_DEVICE_CODE` | Failed to request or poll device code | Check network/proxy connectivity or verify your custom Client ID |
| `E_AUTH_EXPIRED` / `E_AUTH_REFRESH_FAILED` | Session expired or token refresh failed | Sign out and sign in again in plugin settings |
| `E_NET_TIMEOUT` | Single HTTP request exceeded 45 seconds | Check proxy stability or switch Wi-Fi / cellular network |
| `E_NET_REQUEST_FAILED` | DNS, proxy, or offline network failure | Check internet connection and proxy settings |
| `E_API_UNAUTHORIZED` | HTTP 401 invalid/expired token | Sign out and re-authorize |
| `E_API_FORBIDDEN` | HTTP 403 insufficient permissions | Confirm `Files.ReadWrite` consent was granted |
| `E_API_NOT_FOUND` | HTTP 404 remote path not found | Re-select the remote sync folder using Browse |
| `E_API_RATE_LIMIT` | HTTP 429 Microsoft Graph throttling | Automatic backoff retry is built in; retry later if persistent |
| `E_API_CONFLICT` / `E_API_SERVER` | HTTP 409 conflict or 5xx transient server error | Temporary OneDrive service issue; retry shortly |
| `E_DL_NO_URL` / `E_DL_FAILED` | Missing download URL or download failure | Check network/proxy stability and retry |
| `E_UL_FAILED` / `E_UL_SESSION_FAILED` | Upload or chunked upload session failed | Check OneDrive quota/network, or lower the max file size limit |
| `E_FS_READ_FAILED` / `E_FS_WRITE_FAILED` | Local file read/write error | Check free storage space, permissions, and invalid filename characters |

---

## Optional: Using Your Own Azure App Client ID

Most users can use the built-in default public Client ID immediately. If you prefer your own Azure App Registration:

1. Open [Azure Portal (portal.azure.com)](https://portal.azure.com/) and sign in with your Microsoft account.
2. Navigate to **Microsoft Entra ID** → **App registrations** → **New registration**.
3. Enter a name (e.g. `OneDrive Quick Sync`).
4. Under **Supported account types**, select **Accounts in any organizational directory and personal Microsoft accounts**.
5. Click **Register**, then copy the **Application (client) ID** from the **Overview** page.
6. **Important**: Open **Authentication** → **Advanced settings** → set **Allow public client flows** to **Yes** → click **Save**.
7. Paste the Client ID into **Settings → OneDrive Quick Sync → Client ID**.

---

## Network, Permissions & Privacy Disclosure

- **Direct Microsoft Endpoints Only**: Zero third-party servers, zero telemetry, zero analytics. Network traffic goes exclusively to:
  - `https://login.microsoftonline.com` (OAuth 2.0 Device Code & Token Refresh)
  - `https://graph.microsoft.com` (Microsoft Graph OneDrive API)
  - Pre-authenticated download and upload session URLs returned directly by Microsoft Graph.
- **Vault Enumeration**: Required to scan vault files, compute QuickXorHash values, and plan incremental sync actions.
- **Clipboard Access (Write-Only)**: `navigator.clipboard.writeText` is called **only** when you explicitly click "Copy Code" or "Copy Error Details / Diagnostic Log". The plugin **never reads** from your system clipboard.
- **Local Token Storage**: OAuth tokens are stored locally in your vault's plugin `data.json` and are hard-excluded from syncing.

---

## Changelog

See [CHANGELOG.md](./CHANGELOG.md) for the full version history.

---

## Development

```bash
npm install        # Install dependencies
npm run typecheck  # Run TypeScript strict typecheck
npm test           # Run Vitest unit tests
npm run build      # Build production main.js
```

## License

[MIT](./LICENSE)
