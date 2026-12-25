'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  systemPreferences,
} = require('electron');

const APP_NAME = 'Mini Hot Pot Shop';
const APP_ID = 'com.minihotpotshop.pos';
const DEFAULT_LOCAL_PORT = 3000;
const ALLOWED_DISPLAY_MODES = new Set(['customer', 'transfers', 'menu']);

const TRUSTED_OAUTH_HOST_PATTERNS = [
  /^accounts\.google\.com$/i,
  /\.google\.com$/i,
  /\.googleapis\.com$/i,
  /\.gstatic\.com$/i,
  /\.firebaseapp\.com$/i,
];

app.setName(APP_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
}
// Allow Gemini Live 24kHz real-time audio playback without silent autoplay blocking inside Electron.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {Map<string, BrowserWindow>} */
const displayWindows = new Map();
/** @type {import('child_process').ChildProcess | null} */
let localServerProc = null;
let appOrigin = '';
let localPort = 0;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function getIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, 'icon.ico'),
    path.join(__dirname, '..', 'public', 'app-icon.ico'),
    path.join(process.resourcesPath || '', 'icon.ico'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function validateBackendUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return null;
    // Strip trailing slash for clean concatenation
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function readPackagedDefaultBackend() {
  const candidates = [
    path.join(__dirname, '..', 'default-backend.json'),
    path.join(process.resourcesPath || '', 'default-backend.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (filePath && fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        return {
          backendUrl: validateBackendUrl(parsed?.backendUrl || '') || '',
          voiceBackendUrl: validateBackendUrl(parsed?.voiceBackendUrl || '') || '',
        };
      }
    } catch {
      // ignore invalid default file
    }
  }
  return { backendUrl: '', voiceBackendUrl: '' };
}

function readDesktopConfig() {
  const envUrl = validateBackendUrl(process.env.MINI_HOT_POT_BACKEND_URL || '');
  const envVoiceUrl = validateBackendUrl(process.env.MINI_HOT_POT_VOICE_BACKEND_URL || '');
  const defaults = readPackagedDefaultBackend();
  let savedUrl = '';
  let savedVoiceUrl = '';
  try {
    const filePath = getConfigPath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      savedUrl = validateBackendUrl(parsed?.backendUrl || '') || '';
      savedVoiceUrl = validateBackendUrl(parsed?.voiceBackendUrl || '') || '';
    }
  } catch {
    // ignore corrupted config and default safely
  }
  const backendUrl = envUrl || savedUrl || defaults.backendUrl || '';
  const voiceBackendUrl = envVoiceUrl || savedVoiceUrl || defaults.voiceBackendUrl || backendUrl;
  const source =
    envUrl || envVoiceUrl
      ? 'env'
      : savedUrl || savedVoiceUrl
        ? 'config'
        : defaults.backendUrl || defaults.voiceBackendUrl
          ? 'default'
          : 'local';
  return {
    backendUrl,
    voiceBackendUrl,
    source,
  };
}

function saveDesktopConfig(backendUrl, voiceBackendUrl) {
  const current = readDesktopConfig();
  const validatedBackend =
    backendUrl === undefined ? current.backendUrl : validateBackendUrl(backendUrl);
  if (validatedBackend === null) {
    throw new Error('Backend URL ບໍ່ຖືກຕ້ອງ — ກະລຸນາໃຊ້ https:// ຫຼື http://localhost');
  }
  const validatedVoice =
    voiceBackendUrl === undefined
      ? current.voiceBackendUrl
      : validateBackendUrl(voiceBackendUrl);
  if (validatedVoice === null) {
    throw new Error('Voice Backend URL ບໍ່ຖືກຕ້ອງ — ກະລຸນາໃຊ້ https:// ຫຼື http://localhost');
  }
  const userDir = app.getPath('userData');
  if (!fs.existsSync(userDir)) fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(
    getConfigPath(),
    JSON.stringify(
      {
        backendUrl: validatedBackend,
        voiceBackendUrl: validatedVoice,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf-8'
  );
  return {
    backendUrl: validatedBackend,
    voiceBackendUrl: validatedVoice || validatedBackend,
  };
}

function isTrustedOAuthUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    return TRUSTED_OAUTH_HOST_PATTERNS.some((re) => re.test(parsed.hostname));
  } catch {
    return false;
  }
}

function isSameAppOrigin(urlStr) {
  if (!appOrigin) return false;
  try {
    return new URL(urlStr).origin === new URL(appOrigin).origin;
  } catch {
    return false;
  }
}

function isTrustedIpcSender(event) {
  const url = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
  if (!url) return false;
  if (isSameAppOrigin(url)) return true;
  // Allow fallback.html to trigger retry or save backend config
  return url.startsWith('file://') && url.endsWith('/fallback.html');
}

function getSafeExternalUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function findAvailablePort(preferred) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => {
      const fallback = net.createServer();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3001;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, '127.0.0.1', () => {
      server.close(() => resolve(preferred));
    });
  });
}

function requestGet(urlStr, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      reject(err);
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        headers: { Accept: 'application/json' },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Request timeout')));
  });
}

function waitForServer(urlStr, timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      requestGet(`${urlStr}/api/state`, 3000)
        .then((res) => {
          const trimmed = String(res.body || '').trim();
          const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');
          if (res.statusCode >= 200 && res.statusCode < 400 && looksLikeJson) {
            resolve();
          } else if (Date.now() - started > timeoutMs) {
            reject(
              new Error(
                looksLikeJson
                  ? `Server responded with HTTP ${res.statusCode}`
                  : 'Remote URL returned an HTML/login page instead of the POS app API'
              )
            );
          } else {
            setTimeout(check, 300);
          }
        })
        .catch((err) => {
          if (Date.now() - started > timeoutMs) {
            reject(new Error(`Timed out waiting for server (${err?.message || 'unreachable'})`));
          } else {
            setTimeout(check, 300);
          }
        });
    };
    check();
  });
}

async function checkBackendHealth(targetOrigin) {
  const origin = validateBackendUrl(targetOrigin || appOrigin);
  if (!origin) {
    return {
      reachable: false,
      ok: false,
      hasGeminiKey: false,
      liveModel: '',
      requireFirebaseAuth: false,
      statusCode: 0,
      error: 'ຍັງບໍ່ໄດ້ຕັ້ງຄ່າ Backend URL ທີ່ຖືກຕ້ອງ',
    };
  }
  try {
    const res = await requestGet(`${origin}/api/voice/health`, 5000);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const parsed = JSON.parse(res.body || '{}');
      return {
        reachable: true,
        ok: Boolean(parsed.ok),
        hasGeminiKey: Boolean(parsed.hasGeminiKey),
        liveModel: String(parsed.liveModel || ''),
        requireFirebaseAuth: Boolean(parsed.requireFirebaseAuth),
        authMode: String(parsed.authMode || 'optional'),
        statusCode: res.statusCode,
        error: parsed.hasGeminiKey ? undefined : 'Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY',
      };
    }
    return {
      reachable: true,
      ok: false,
      hasGeminiKey: false,
      liveModel: '',
      requireFirebaseAuth: false,
      statusCode: res.statusCode,
      error: `Backend ຕອບ HTTP ${res.statusCode}`,
    };
  } catch (err) {
    return {
      reachable: false,
      ok: false,
      hasGeminiKey: false,
      liveModel: '',
      requireFirebaseAuth: false,
      statusCode: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function stopLocalServer() {
  if (!localServerProc) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(localServerProc.pid), '/f', '/t'], {
        windowsHide: true,
      });
    } else {
      localServerProc.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup error
  }
  localServerProc = null;
}

async function startLocalBackend() {
  const unpackedRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked')
    : path.join(__dirname, '..');
  const serverEntry = path.join(unpackedRoot, 'dist-server', 'server.cjs');
  const distDir = path.join(unpackedRoot, 'dist');
  const dataDir = path.join(app.getPath('userData'), 'data');

  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Missing bundled server file: ${serverEntry}`);
  }
  if (!fs.existsSync(distDir)) {
    throw new Error(`Missing built web bundle: ${distDir}`);
  }
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  localPort = await findAvailablePort(DEFAULT_LOCAL_PORT);
  // Use localhost so Firebase Auth authorized domain matching works seamlessly.
  const targetOrigin = `http://localhost:${localPort}`;

  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    POS_LOCAL_MODE: '1',
    HOST: '127.0.0.1',
    PORT: String(localPort),
    POS_DATA_DIR: dataDir,
    POS_DIST_DIR: distDir,
  };

  localServerProc = spawn(process.execPath, [serverEntry], {
    cwd: app.getPath('userData'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  localServerProc.stdout?.on('data', (chunk) => {
    process.stdout.write(`[POS Server] ${chunk}`);
  });
  localServerProc.stderr?.on('data', (chunk) => {
    process.stderr.write(`[POS Server] ${chunk}`);
  });
  localServerProc.once('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`Local POS server exited unexpectedly with code ${code}`);
    }
    localServerProc = null;
  });

  await waitForServer(`http://127.0.0.1:${localPort}`, 18000);
  return targetOrigin;
}

function getExtendedDisplayBounds(mode) {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const extras = displays.filter((d) => d.id !== primary.id);

  if (mode === 'customer' && extras[0]) return extras[0].workArea;
  if (mode === 'transfers' && extras[1]) return extras[1].workArea;
  if (mode === 'transfers' && extras[0]) return extras[0].workArea;
  if (mode === 'menu' && extras[2]) return extras[2].workArea;
  if (mode === 'menu' && extras[0]) return extras[0].workArea;
  return null;
}

function openDisplayScreenWindow(mode) {
  if (!ALLOWED_DISPLAY_MODES.has(mode) || !appOrigin) return false;
  const existing = displayWindows.get(mode);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return true;
  }

  const targetBounds = getExtendedDisplayBounds(mode);
  const titleMap = {
    customer: `${APP_NAME} — ຈໍທີ 1: ຈໍບິນລູກຄ້າ & QR`,
    transfers: `${APP_NAME} — ຈໍທີ 2: ຈໍເງິນໂອນລຽວທາມ`,
    menu: `${APP_NAME} — ຈໍທີ 3: ຈໍເມນູອອນລາຍ`,
  };

  const win = new BrowserWindow({
    title: titleMap[mode] || APP_NAME,
    icon: getIconPath(),
    width: targetBounds ? targetBounds.width : 1280,
    height: targetBounds ? targetBounds.height : 760,
    x: targetBounds ? targetBounds.x : undefined,
    y: targetBounds ? targetBounds.y : undefined,
    minWidth: 800,
    minHeight: 540,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  if (targetBounds) {
    win.maximize();
  }

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    displayWindows.delete(mode);
  });

  attachWindowGuards(win);
  displayWindows.set(mode, win);
  void win.loadURL(`${appOrigin}/?mode=${mode}`);
  return true;
}

function attachWindowGuards(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    // 1. Extended Display Windows (/?mode=customer|transfers|menu)
    if (isSameAppOrigin(url)) {
      try {
        const parsed = new URL(url);
        const mode = parsed.searchParams.get('mode');
        if (mode && ALLOWED_DISPLAY_MODES.has(mode)) {
          openDisplayScreenWindow(mode);
          return { action: 'deny' };
        }
      } catch {
        // fall through
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          icon: getIconPath(),
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }

    // 2. Google Sign-In / Firebase Auth OAuth Popup
    if (isTrustedOAuthUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          title: 'Google Sign-In — Mini Hot Pot Shop',
          icon: getIconPath(),
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }

    // 3. Any other valid http/https external link opens in default OS browser
    const safeUrl = getSafeExternalUrl(url);
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl.startsWith('file://') && targetUrl.endsWith('/fallback.html')) {
      return;
    }
    if (isSameAppOrigin(targetUrl) || isTrustedOAuthUrl(targetUrl)) {
      return;
    }
    event.preventDefault();
    const safeUrl = getSafeExternalUrl(targetUrl);
    if (safeUrl) void shell.openExternal(safeUrl);
  });
}

function configurePermissions() {
  const ses = session.defaultSession;
  const ALLOWED_PERMS = new Set([
    'media',
    'audioCapture',
    'fullscreen',
    'notifications',
    'clipboard-sanitized-write',
  ]);

  const isAudioOnlyMediaRequest = (permission, details) => {
    if (permission !== 'media') return true;
    const types = details?.mediaTypes;
    if (Array.isArray(types) && types.length > 0) {
      return types.includes('audio') && !types.includes('video');
    }
    const singleType = details?.mediaType;
    if (typeof singleType === 'string' && singleType) {
      return singleType === 'audio';
    }
    return true;
  };

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const reqUrl = details?.requestingUrl || webContents?.getURL?.() || '';
    const allowed =
      ALLOWED_PERMS.has(permission) &&
      isSameAppOrigin(reqUrl) &&
      isAudioOnlyMediaRequest(permission, details);
    callback(allowed);
  });

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const originToCheck = requestingOrigin || webContents?.getURL?.() || '';
    if (!ALLOWED_PERMS.has(permission) || !isSameAppOrigin(originToCheck)) {
      return false;
    }
    return isAudioOnlyMediaRequest(permission, details);
  });

  if (typeof ses.setDevicePermissionHandler === 'function') {
    ses.setDevicePermissionHandler(() => false);
  }
}

function loadFallback(reason) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const cfg = readDesktopConfig();
  const q = new URLSearchParams({
    reason: String(reason || ''),
    backendUrl: cfg.backendUrl || '',
  });
  void mainWindow.loadFile(path.join(__dirname, 'fallback.html'), {
    search: q.toString(),
  });
  if (!mainWindow.isVisible()) mainWindow.show();
}

async function bootAppIntoWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const cfg = readDesktopConfig();

  if (cfg.backendUrl) {
    try {
      await waitForServer(cfg.backendUrl, 6000);
      appOrigin = cfg.backendUrl;
      await mainWindow.loadURL(appOrigin);
      return;
    } catch (err) {
      console.warn(
        `[Electron] Remote backend unreachable (${cfg.backendUrl}); falling back to local POS server:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  try {
    stopLocalServer();
    appOrigin = await startLocalBackend();
    await mainWindow.loadURL(appOrigin);
  } catch (err) {
    loadFallback(
      `ເປີດ Local Server ບໍ່ສຳເລັດ: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function createMainWindow() {
  const iconPath = getIconPath();
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    icon: iconPath,
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow?.setTitle(APP_NAME);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    for (const [, win] of displayWindows) {
      if (!win.isDestroyed()) win.close();
    }
    displayWindows.clear();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // ERR_ABORTED during normal navigation
    if (validatedURL && validatedURL.startsWith('file://') && validatedURL.endsWith('/fallback.html')) {
      return;
    }
    loadFallback(`ໂຫຼດໜ້າແອັບບໍ່ສຳເລັດ (${errorCode}: ${errorDescription || 'network error'})`);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const isReloadKey =
      input.key === 'F5' ||
      ((input.control || input.meta) && input.key.toLowerCase() === 'r');
    if (isReloadKey) {
      event.preventDefault();
      if (input.shift) {
        mainWindow?.webContents.reloadIgnoringCache();
      } else {
        mainWindow?.webContents.reload();
      }
    }
  });

  attachWindowGuards(mainWindow);
  void bootAppIntoWindow();
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:get-info', (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    const cfg = readDesktopConfig();
    return {
      isDesktop: true,
      appName: APP_NAME,
      appId: APP_ID,
      version: app.getVersion(),
      platform: process.platform,
      hasExtendedDisplay: screen.getAllDisplays().length > 1,
      displayCount: screen.getAllDisplays().length,
      backendOrigin: appOrigin,
      voiceBackendUrl: cfg.voiceBackendUrl || appOrigin,
      hasGeminiKeyInOsEnv: Boolean(process.env.GEMINI_API_KEY),
    };
  });

  ipcMain.handle('desktop:get-backend-config', (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    return readDesktopConfig();
  });

  ipcMain.handle('desktop:set-backend-config', async (event, rawUrl, rawVoiceUrl) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    const saved = saveDesktopConfig(rawUrl, rawVoiceUrl);
    await bootAppIntoWindow();
    return { ok: true, backendUrl: saved.backendUrl, voiceBackendUrl: saved.voiceBackendUrl };
  });

  ipcMain.handle('desktop:set-voice-backend-url', (event, rawVoiceUrl) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    const saved = saveDesktopConfig(undefined, rawVoiceUrl);
    return { ok: true, voiceBackendUrl: saved.voiceBackendUrl };
  });

  ipcMain.handle('desktop:retry-connect', async (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    await bootAppIntoWindow();
    return { ok: true };
  });

  ipcMain.handle('desktop:open-display-screen', (event, mode) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    if (typeof mode !== 'string' || !ALLOWED_DISPLAY_MODES.has(mode)) {
      return { ok: false, error: 'Invalid screen mode' };
    }
    const ok = openDisplayScreenWindow(mode);
    return { ok };
  });

  ipcMain.handle('desktop:get-mic-status', async (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    let status = 'unknown';
    try {
      if (typeof systemPreferences.getMediaAccessStatus === 'function') {
        status = systemPreferences.getMediaAccessStatus('microphone');
      }
    } catch {
      status = 'unknown';
    }
    return {
      status,
      platform: process.platform,
      origin: appOrigin,
    };
  });

  ipcMain.handle('desktop:open-mic-settings', async (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:privacy-microphone');
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('desktop:open-sound-settings', async (event) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:sound');
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.sound');
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('desktop:check-backend-health', async (event, targetOrigin) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    return checkBackendHealth(typeof targetOrigin === 'string' ? targetOrigin : appOrigin);
  });

  ipcMain.handle('desktop:window-control', (event, action) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC sender');
    const target = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (!target || target.isDestroyed()) return { ok: false };
    if (action === 'minimize') target.minimize();
    else if (action === 'maximize') {
      if (target.isMaximized()) target.unmaximize();
      else target.maximize();
    } else if (action === 'close') target.close();
    return { ok: true, maximized: target.isMaximized() };
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    configurePermissions();
    registerIpcHandlers();
    createMainWindow();
  });

  app.on('before-quit', () => {
    stopLocalServer();
  });

  app.on('window-all-closed', () => {
    stopLocalServer();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
