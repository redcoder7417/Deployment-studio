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

### 2. Run Standalone (Single Process)
Builds the React frontend and starts the Express backend serving both the UI and API on `http://localhost:5000`:
```powershell
npm start
```

### Development Mode (Hot Reload)
Run backend and frontend in separate terminals:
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

In packaged desktop builds, local databases and encrypted org credentials are stored safely in your Windows user profile directory (`%APPDATA%\Deploy Studio\data`), and a local AES-256 encryption key is automatically generated on first launch if `ENCRYPTION_KEY` is not supplied.

---

## Configuration (Optional)

By default, Deploy Studio runs in **open-access standalone mode** without requiring manual `.env` edits for token/SFDX connections.

To enable **OAuth 2.0 Web Flow** or custom settings, copy `server/.env.example` to `server/.env`:
- `PORT` — Backend HTTP port (default `5000`)
- `ENCRYPTION_KEY` — 64-character hex key for AES-256-GCM credential encryption (auto-generated in local data dir if omitted)
- `SF_CLIENT_ID` / `SF_CLIENT_SECRET` / `SF_CALLBACK_URL` — Salesforce External Client App / Connected App credentials for OAuth 2.0
- `SF_API_VERSION` — Default Salesforce API version (default `62.0`)
- `AUTH_REQUIRED` — Set `true` only if integrating an external Admin Auth Server (`ADMIN_AUTH_URL`)

---

## Running Tests

```powershell
npm test
```

## Security Notice

- Salesforce access tokens and refresh tokens are never exposed to the React frontend and are never committed to Git.
- Local `.env`, `.device-key`, `data/`, `server/data/`, and `.sf/` directories are excluded via `.gitignore`.
