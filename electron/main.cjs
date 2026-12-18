const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

let mainWindow = null;
let serverProcess = null;

function startLocalServer() {
  const userDataDir = path.join(app.getPath('userData'), 'gst-recon-data');
  const serverEntry = path.join(__dirname, '..', 'server.ts');
  const tsxBin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');

  serverProcess = spawn(tsxBin, [serverEntry], {
    env: {
      ...process.env,
      PORT: '3000',
      NODE_ENV: 'production',
      GST_DATA_DIR: userDataDir,
    },
    stdio: 'pipe',
  });

  serverProcess.on('error', (err) => {
    dialog.showErrorBox('Server Error', `Failed to start offline GST engine: ${err.message}`);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'GST Recon Pro — Offline GSTR-2B Reconciliation',
    icon: path.join(__dirname, 'icon.svg'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Poll until local Express server is ready
  const loadApp = () => {
    mainWindow.loadURL('http://127.0.0.1:3000').catch(() => {
      setTimeout(loadApp, 300);
    });
  };
  setTimeout(loadApp, 700);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  startLocalServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (serverProcess) serverProcess.kill();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (serverProcess) serverProcess.kill();
});
