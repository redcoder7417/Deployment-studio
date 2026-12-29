# Deploy Studio

**Deploy Studio** is a standalone Salesforce Deployment Intelligence and DevOps Management platform with a Windows Desktop application (Electron `.exe`) and web runtime built on React, Vite, Tailwind CSS, Node.js, Express, and Salesforce Metadata/Tooling APIs.

Repository: [github.com/redcoder7417/Deployment-studio](https://github.com/redcoder7417/Deployment-studio)

---

## Core Capabilities

- **Organization Management**: Connect Development, Sandbox, and Production Salesforce orgs via OAuth 2.0 Web Server Flow (PKCE), Access Token + Instance URL, or SFDX Auth URL (`force://`). All tokens remain strictly on the backend and are encrypted at rest using AES-256-GCM.
- **Live Metadata Explorer**: Discover metadata types (`describeMetadata`), browse and search component inventories via Metadata API + Tooling API enrichment, inspect component details, retrieve XML (`retrieve()`), and check cross-org component availability.
- **Org Comparison & Diff Viewer**: Compare metadata inventories and XML between Source and Target orgs (`OIS`, `OIT`, `Modified`, `Unchanged`) with side-by-side line diffs.
- **Package Builder & Versioning**: Build deduplicated `package.xml` manifests manually or from comparison results, import/export manifests, and track saved package versions.
- **Dependency Intelligence & Graph**: Inspect component dependencies using Salesforce Tooling API (`MetadataComponentDependency`) + static Apex/Flow/LWC/PermissionSet XML parsing, visualize layered deployment order, and detect cycles.
- **Risk Analysis, Validation & Deployment Execution**: Assess missing dependencies and destructive risks, execute Salesforce check-only validations and confirmed deployments, monitor live deployment events, and track deployment history.
- **Excel Tracker Export & AI Error Analysis**: Export deployment tracking workbooks (`.xlsx`) via ExcelJS and classify Salesforce deployment errors with optional configurable LLM providers.

---

## Option 1: Download Prebuilt Windows Release (`.exe`)

Download the latest Windows installer or portable executable from the [GitHub Releases](https://github.com/redcoder7417/Deployment-studio/releases) page:
- `Deploy Studio Setup <version>.exe` — Standard Windows NSIS installer (Desktop & Start Menu shortcuts)
- `Deploy-Studio-<version>-Portable-x64.exe` — Standalone portable executable (no installation required)

No Node.js installation or manual `.env` configuration is needed when running the desktop release build.

---

## Option 2: Run from Source (Standalone Web App)

### Prerequisites
- **Node.js 22.13+** (uses built-in `node:sqlite`)
- **npm 10+**

### 1. Clone & Install Dependencies
```powershell
git clone https://github.com/redcoder7417/Deployment-studio.git
cd Deployment-studio
npm run install:all
```

### 2. Configure & Run Standalone Web Mode (Single Process)
Standalone web mode requires an explicit `ENCRYPTION_KEY` in `server/.env` (the server fails securely on startup if omitted; no plaintext key file is ever written to disk):
```powershell
copy server\.env.example server\.env
# Generate a 64-character hex key and paste it into server\.env as ENCRYPTION_KEY=...
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm start
```
Builds the React frontend and starts the Express backend serving both the UI and API on `http://localhost:5000`.

### Development Mode (Hot Reload)
Run backend and frontend in separate terminals (with `ENCRYPTION_KEY` configured in `server/.env`):
```powershell
npm run dev:server
npm run dev:client
```
- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:5000/api`

---

## Windows Desktop App & Release Build (`.exe`)

Launch the desktop window locally:
```powershell
npm run desktop:dev
```

Build the Windows NSIS Installer (`.exe`) and Portable executable into `release/`:
```powershell
npm run release:win
```

### Desktop Installation, Upgrades & Legacy Migration
- Local databases and encrypted credentials are stored under `%APPDATA%\Deploy Studio\data`.
- On first desktop launch, Deploy Studio generates a random 256-bit master key and stores it encrypted via Electron `safeStorage` (Windows DPAPI) in `device-key.enc`.
- **Upgrading from v1.0.0**: Existing installations with a legacy `.device-key` file are automatically migrated on startup—the legacy key is encrypted into `device-key.enc`, verified against stored credentials, and only then securely removed. If migration or decryption fails, the existing key and database are preserved untouched and startup halts safely.

---

## Configuration (Standalone Web Mode)

Copy `server/.env.example` to `server/.env` to configure standalone web mode or OAuth 2.0:
- `ENCRYPTION_KEY` — **Required in standalone web mode.** 64-character hex key for AES-256-GCM encryption.
- `PORT` — Backend HTTP port (default `5000`)
- `SF_CLIENT_ID` / `SF_CLIENT_SECRET` / `SF_CALLBACK_URL` — Salesforce External Client App / Connected App credentials for OAuth 2.0
- `SF_API_VERSION` — Default Salesforce API version (default `62.0`)

---

## Running Tests

```powershell
npm test
```

## Security Architecture & Known Limitations

- **Layer 1 (Key Protection — Desktop):** In the Electron desktop app, the 256-bit master key is protected by Electron `safeStorage` using Windows DPAPI (`device-key.enc`) and decrypted exclusively inside the trusted Electron main process. Plaintext `.device-key` files are no longer created, and decryption errors never trigger silent key regeneration.
- **Layer 2 (Credential Encryption):** Salesforce OAuth tokens, client secrets, and LLM API keys are encrypted at rest with **AES-256-GCM** using unique random 96-bit IVs and authentication tags, and are never exposed to the React renderer, IPC, `localStorage`, or logs.
- **Standalone Web Mode Separation:** When running outside Electron (`npm start`), Electron `safeStorage` is not available; encryption relies strictly on the server-side `ENCRYPTION_KEY` environment variable and refuses to start if missing.
- **DPAPI Threat Model & Limitations:**
  - Windows DPAPI binds `device-key.enc` to the active Windows user account on the same machine. It protects against offline file theft from another account or machine, **but does not protect against malicious processes executing under the same logged-in Windows user account**.
  - Copying `%APPDATA%\Deploy Studio\data` to a different Windows user or computer will not transfer decryption access automatically; key decryption will fail intentionally.
  - Keep appropriate backups of your Salesforce connections and configurations—losing access to the original Windows account makes DPAPI-encrypted credentials unrecoverable without re-authorizing orgs.
- Local `.env`, `.device-key`, `device-key.enc`, `data/`, `server/data/`, and `.sf/` directories are excluded from Git via `.gitignore`.
