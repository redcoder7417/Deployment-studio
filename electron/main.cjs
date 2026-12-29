const { app, BrowserWindow, dialog, Menu, shell } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

// Prevent Chromium GPU / Renderer sandbox crashes on newer Windows 11 builds for unsigned builds
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

let mainWindow = null;
let serverProcess = null;
let serverPort = 5000;
let isQuitting = false;

function resolveServerPaths() {
  if (app.isPackaged) {
    return {
      serverEntry: path.join(process.resourcesPath, 'server', 'src', 'server.js'),
      serverCwd: path.join(process.resourcesPath, 'server'),
      clientDistPath: path.join(process.resourcesPath, 'client', 'dist'),
      iconPath: path.join(process.resourcesPath, 'build', 'icon.ico'),
    };
  }
  const rootDir = path.resolve(__dirname, '..');
  return {
    serverEntry: path.join(rootDir, 'server', 'src', 'server.js'),
    serverCwd: path.join(rootDir, 'server'),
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

function waitForBackendHealth(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (Date.now() > deadline) {
        return reject(new Error('Timed out waiting for Deploy Studio backend server to start.'));
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          return resolve();
        }
        setTimeout(attempt, 150);
      });
      req.on('error', () => {
        setTimeout(attempt, 150);
      });
      req.setTimeout(1500, () => {
        req.destroy();
        setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

async function startBackendProcess() {
  const { serverEntry, serverCwd, clientDistPath } = resolveServerPaths();
  serverPort = await choosePort();
  const userDataDir = path.join(app.getPath('userData'), 'data');

  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(serverPort),
    CLIENT_URL: `http://localhost:${serverPort}`,
    CLIENT_DIST_PATH: clientDistPath,
    DEPLOY_STUDIO_DATA_DIR: userDataDir,
    AUTH_REQUIRED: process.env.AUTH_REQUIRED || 'false',
  };

  let stderrTail = '';
  serverProcess = spawn(process.execPath, ['--no-warnings', serverEntry], {
    cwd: serverCwd,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProcess.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
  });

  serverProcess.on('exit', (code) => {
    if (!isQuitting && code !== 0 && code !== null) {
      dialog.showErrorBox(
        'Deploy Studio Backend Error',
        `Local backend server exited unexpectedly (code ${code}).\n\n${stderrTail}`
      );
      app.quit();
    }
  });

  await waitForBackendHealth(serverPort);
}

function stopBackendProcess() {
  if (!serverProcess) return;
  try {
    serverProcess.kill();
  } catch {
    // Ignore already terminated process
  }
  serverProcess = null;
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
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(url)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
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

  app.whenReady().then(async () => {
    try {
      await startBackendProcess();
      createMainWindow();
    } catch (err) {
      dialog.showErrorBox(
        'Deploy Studio Startup Failed',
        err?.message || 'Unable to start Deploy Studio desktop runtime.'
      );
      stopBackendProcess();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopBackendProcess();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      isQuitting = true;
      stopBackendProcess();
      app.quit();
    }
  });
}
