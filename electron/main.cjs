const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

let mainWindow = null;
let serverHandle = null;
let stopServerFn = null;
let isQuitting = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getLoadingHtml() {
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Aparna RMC Enterprise</title>
    <style>
      body {
        margin: 0;
        height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #263746;
        color: #ffffff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .card {
        text-align: center;
        padding: 32px 40px;
        border-radius: 14px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .dot {
        width: 34px;
        height: 34px;
        margin: 0 auto 14px;
        border: 3px solid rgba(242, 140, 0, 0.25);
        border-top-color: #F28C00;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
      }
      h1 { margin: 0 0 6px; font-size: 18px; font-weight: 700; }
      p { margin: 0; font-size: 13px; color: #cbd5e1; }
      @keyframes spin { to { transform: rotate(360deg); } }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="dot"></div>
      <h1>Aparna RMC Enterprise</h1>
      <p>Connecting to Server Database &amp; Plant Services...</p>
    </div>
  </body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function bootApp() {
  const appRoot = path.resolve(__dirname, '..');
  const distDir = path.join(appRoot, 'dist');
  const hlsDir = path.join(app.getPath('userData'), 'hls_live');
  const iconPath = path.join(distDir, 'app-icon.ico');

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'Aparna RMC Enterprise',
    backgroundColor: '#263746',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  await mainWindow.loadURL(getLoadingHtml());

  // Configure embedded Express server to connect directly to central Server MySQL DB
  process.env.APARNA_EMBEDDED_SERVER = 'true';
  process.env.IS_CLOUD_SERVER = 'false';
  process.env.NODE_ENV = 'production';
  process.env.DB_HOST = process.env.DB_HOST || '213.210.37.249';
  process.env.DB_PORT = process.env.DB_PORT || '3306';
  process.env.DB_USER = process.env.DB_USER || 'root';
  process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'dharani_db_pass';
  process.env.DB_NAME = process.env.DB_NAME || 'Aparna_RMC_Db';
  process.env.CLOUD_RTMP_TARGET = process.env.CLOUD_RTMP_TARGET || 'rtmp://213.210.37.249:1935';
  process.env.HLS_LIVE_DIR = hlsDir;

  const serverEntry = path.join(appRoot, 'server', 'index.js');
  const serverModule = await import(pathToFileURL(serverEntry).href);
  stopServerFn = serverModule.stopServer;

  const preferredPort = Number(process.env.PORT) || 3001;
  try {
    serverHandle = await serverModule.startServer({ port: preferredPort, distDir, hlsDir });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      serverHandle = await serverModule.startServer({ port: 0, distDir, hlsDir });
    } else {
      throw err;
    }
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}/`);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  bootApp().catch((err) => {
    dialog.showErrorBox('Aparna RMC Startup Error', err?.message || String(err));
    app.quit();
  });
});

app.on('before-quit', async (event) => {
  if (isQuitting) return;
  isQuitting = true;
  if (stopServerFn) {
    event.preventDefault();
    try {
      await stopServerFn();
    } catch {
      // ignore shutdown error
    }
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
