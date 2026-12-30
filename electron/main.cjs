const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { initializeDesktopMasterKey } = require('./keyManager.cjs');
const {
  isLocalAppOriginUrl,
  isSafeExternalHttpsUrl,
} = require('./securityUtils.cjs');

// Unsigned packaged Windows builds fail Chromium's AppContainer GPU/Renderer sandbox checks (0x80000003).
// Keep the OS sandbox enabled on non-Windows hosts and unpacked dev runs where it starts reliably,
// while preventing silent white screens / crashes on packaged unsigned Windows builds.
const isPackagedWindows = Boolean(app && app.isPackaged && process.platform === 'win32');
if (
  (isPackagedWindows && process.env.DEPLOY_STUDIO_ENABLE_SANDBOX !== '1') ||
  process.env.DEPLOY_STUDIO_DISABLE_SANDBOX === '1'
) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

let mainWindow = null;
let httpServer = null;
let serverPort = 5000;
let desktopApiToken = null;
let clearApiTokenFn = null;
let closeBackendDbFn = null;
let clearRuntimeMasterKeyFn = null;
let isQuitting = false;

function resolveServerPaths() {
  if (app.isPackaged) {
    return {
      serverRoot: path.join(process.resourcesPath, 'server'),
      clientDistPath: path.join(process.resourcesPath, 'client', 'dist'),
      iconPath: path.join(process.resourcesPath, 'build', 'icon.ico'),
    };
  }
  const rootDir = path.resolve(__dirname, '..');
  return {
    serverRoot: path.join(rootDir, 'server'),
    clientDistPath: path.join(rootDir, 'client', 'dist'),
    iconPath: path.join(rootDir, 'build', 'icon.ico'),
  };
}

function checkPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, '127.0.0.1');
  });
}

function allocateEphemeralPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 5000;
      srv.close(() => resolve(port));
    });
  });
}

async function choosePort() {
  if (await checkPortFree(5000)) return 5000;
  return allocateEphemeralPort();
}

function readStoredEncryptedPayloads(dataDir) {
  const payloads = [];
  const orgsPath = path.join(dataDir, 'organizations.json');
  if (fs.existsSync(orgsPath)) {
    try {
      const orgs = JSON.parse(fs.readFileSync(orgsPath, 'utf8'));
      if (Array.isArray(orgs)) {
        for (const org of orgs) {
          if (org?.encryptedAccessToken) payloads.push(org.encryptedAccessToken);
          if (org?.encryptedRefreshToken) payloads.push(org.encryptedRefreshToken);
          if (org?.encryptedClientSecret) payloads.push(org.encryptedClientSecret);
        }
      }
    } catch {
      // Malformed JSON handled downstream; ignore here
    }
  }

  const dbPath = path.join(dataDir, 'deploy-studio.db');
  if (fs.existsSync(dbPath)) {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = db
          .prepare("SELECT value_json FROM workspace_settings WHERE key = 'workspace_config'")
          .get();
        if (row?.value_json) {
          const parsed = JSON.parse(row.value_json);
          if (parsed?.encryptedAiApiKey) payloads.push(parsed.encryptedAiApiKey);
        }
      } finally {
        db.close();
      }
    } catch {
      // Table may not exist yet on fresh DB
    }
  }

  return payloads;
}

async function startInProcessBackend() {
  const { serverRoot, clientDistPath } = resolveServerPaths();
  serverPort = await choosePort();
  const userDataDir = path.join(app.getPath('userData'), 'data');

  // Set runtime directories before loading server/src/config/env.js
  process.env.NODE_ENV = 'production';
  process.env.HOST = '127.0.0.1';
  process.env.PORT = String(serverPort);
  process.env.CLIENT_URL = `http://localhost:${serverPort}`;
  process.env.CLIENT_DIST_PATH = clientDistPath;
  process.env.DEPLOY_STUDIO_DATA_DIR = userDataDir;
  process.env.DEPLOY_STUDIO_INSTALL_DIR = app.isPackaged
    ? path.dirname(process.execPath)
    : path.resolve(__dirname, '..');
  process.env.DEPLOY_STUDIO_ARCHIVE_DIR = path.join(app.getPath('userData'), 'archives');
  process.env.DEPLOY_STUDIO_DESKTOP = '1';
  // Desktop mode uses DPAPI-protected device-key.enc exclusively, never plaintext env fallback
  delete process.env.ENCRYPTION_KEY;

  desktopApiToken = crypto.randomBytes(32).toString('hex');
  const apiSecMod = await import(
    pathToFileURL(path.join(serverRoot, 'src', 'config', 'apiSecurity.js')).href
  );
  apiSecMod.setApiAuthToken(desktopApiToken);
  clearApiTokenFn = () => apiSecMod.setApiAuthToken(null);

  const cryptoMod = await import(
    pathToFileURL(path.join(serverRoot, 'src', 'services', 'cryptoService.js')).href
  );
  const {
    setRuntimeMasterKey,
    clearRuntimeMasterKey,
    decryptSecretWithKey,
  } = cryptoMod;
  clearRuntimeMasterKeyFn = clearRuntimeMasterKey;

  // Initialize, load, or migrate device-bound master key protected via Windows DPAPI / safeStorage
  const keyResult = await initializeDesktopMasterKey({
    dataDir: userDataDir,
    safeStorage,
    hasExistingEncryptedDataFn: () => readStoredEncryptedPayloads(userDataDir).length > 0,
    verifyStoredCredentialsFn: (candidateKeyHex) => {
      const payloads = readStoredEncryptedPayloads(userDataDir);
      for (const cipher of payloads) {
        decryptSecretWithKey(cipher, candidateKeyHex);
      }
    },
  });

  // Master key remains exclusively inside Electron main-process memory
  setRuntimeMasterKey(keyResult.masterKeyHex);

  const dbMod = await import(
    pathToFileURL(path.join(serverRoot, 'src', 'config', 'database.js')).href
  );
  closeBackendDbFn = dbMod.closeDatabase;

  const appMod = await import(
    pathToFileURL(path.join(serverRoot, 'src', 'app.js')).href
  );

  httpServer = http.createServer(appMod.default);
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(serverPort, '127.0.0.1', resolve);
  });

  const deployMod = await import(
    pathToFileURL(
      path.join(serverRoot, 'src', 'modules', 'deployments', 'deployment.service.js')
    ).href
  );
  deployMod.resumePendingDeploymentJobs().catch((err) => {
    console.warn('[Deploy Studio] Desktop startup job resume skipped:', err?.message || err);
  });
}

function stopInProcessBackend() {
  desktopApiToken = null;
  if (typeof clearApiTokenFn === 'function') {
    try {
      clearApiTokenFn();
    } catch {
      // Ignore cleanup error
    }
  }
  if (typeof clearRuntimeMasterKeyFn === 'function') {
    try {
      clearRuntimeMasterKeyFn();
    } catch {
      // Ignore cleanup error
    }
  }
  if (httpServer) {
    try {
      httpServer.close();
    } catch {
      // Ignore close error
    }
    httpServer = null;
  }
  if (typeof closeBackendDbFn === 'function') {
    try {
      closeBackendDbFn();
    } catch {
      // Ignore DB close error
    }
  }
}

function createMainWindow() {
  const { iconPath } = resolveServerPaths();
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'Deploy Studio — Salesforce DevOps',
    backgroundColor: '#F5F6F8',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLocalAppOriginUrl(url, serverPort)) {
      return { action: 'allow' };
    }
    if (isSafeExternalHttpsUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isLocalAppOriginUrl(targetUrl, serverPort)) {
      event.preventDefault();
    }
  });

  mainWindow.loadURL(`http://localhost:${serverPort}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  ipcMain.handle('deploy-studio:get-api-token', (event) => {
    const senderUrl = event.senderFrame?.url || '';
    const allowedPrefixLocal = `http://localhost:${serverPort}/`;
    const allowedPrefixLoopback = `http://127.0.0.1:${serverPort}/`;
    if (
      !desktopApiToken ||
      (!senderUrl.startsWith(allowedPrefixLocal) &&
        !senderUrl.startsWith(allowedPrefixLoopback))
    ) {
      return null;
    }
    return desktopApiToken;
  });

  ipcMain.handle('deploy-studio:select-archive-folder', async (event, defaultDir = '') => {
    const senderUrl = event.senderFrame?.url || '';
    const allowedPrefixLocal = `http://localhost:${serverPort}/`;
    const allowedPrefixLoopback = `http://127.0.0.1:${serverPort}/`;
    if (
      !senderUrl.startsWith(allowedPrefixLocal) &&
      !senderUrl.startsWith(allowedPrefixLoopback)
    ) {
      return { canceled: true, folderPath: null };
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Backup Archive Folder',
      defaultPath:
        defaultDir && fs.existsSync(defaultDir)
          ? defaultDir
          : path.join(app.getPath('userData'), 'archives'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths?.length) {
      return { canceled: true, folderPath: null };
    }
    return { canceled: false, folderPath: result.filePaths[0] };
  });

  app.whenReady().then(async () => {
    try {
      await startInProcessBackend();
      createMainWindow();
    } catch (err) {
      stopInProcessBackend();
      dialog.showErrorBox(
        'Deploy Studio Security / Startup Error',
        err?.message || 'Unable to initialize Deploy Studio secure runtime.'
      );
      app.quit();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopInProcessBackend();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      isQuitting = true;
      stopInProcessBackend();
      app.quit();
    }
  });
}
