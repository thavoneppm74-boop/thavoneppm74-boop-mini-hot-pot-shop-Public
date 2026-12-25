import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const desktopDir = path.join(rootDir, 'desktop');

const copies = [
  { from: path.join(rootDir, 'dist'), to: path.join(desktopDir, 'dist'), required: true },
  { from: path.join(rootDir, 'dist-server'), to: path.join(desktopDir, 'dist-server'), required: true },
  { from: path.join(rootDir, 'electron'), to: path.join(desktopDir, 'electron'), required: true },
];

for (const item of copies) {
  if (!fs.existsSync(item.from)) {
    if (item.required) {
      console.error(`Missing required build directory: ${item.from}`);
      console.error('Run "npm run build" and "npm run desktop:server-build" first.');
      process.exit(1);
    }
    continue;
  }
  if (fs.existsSync(item.to)) {
    fs.rmSync(item.to, { recursive: true, force: true });
  }
  fs.cpSync(item.from, item.to, {
    recursive: true,
    force: true,
    filter: (src) => {
      const base = path.basename(src);
      // Never stage env files, keys, or local runtime data into the desktop installer.
      if (base === '.env' || base.startsWith('.env.')) return false;
      if (base === 'data' || base.endsWith('.pem') || base.endsWith('.key')) return false;
      return true;
    },
  });
  console.log(`Staged ${path.relative(rootDir, item.from)} -> ${path.relative(rootDir, item.to)}`);
}

// Verify icon & NSIS script exist for Electron Builder
const iconPath = path.join(rootDir, 'build', 'icon.ico');
const fallbackIcon = path.join(rootDir, 'public', 'app-icon.ico');
if (!fs.existsSync(iconPath) && fs.existsSync(fallbackIcon)) {
  fs.mkdirSync(path.dirname(iconPath), { recursive: true });
  fs.copyFileSync(fallbackIcon, iconPath);
}
if (!fs.existsSync(iconPath)) {
  console.error('Missing build/icon.ico — run "npm run desktop:set-icon -- <file.ico|file.png>" first.');
  process.exit(1);
}

// Stage icon beside electron/main.cjs so Window & Taskbar icons load immediately
const stagedIcon = path.join(desktopDir, 'electron', 'icon.ico');
fs.mkdirSync(path.dirname(stagedIcon), { recursive: true });
fs.copyFileSync(iconPath, stagedIcon);
console.log('Staged build/icon.ico -> desktop/electron/icon.ico');

const nshPath = path.join(rootDir, 'build', 'installer.nsh');
const fallbackNsh = path.join(rootDir, 'windows', 'installer.nsh');
if (!fs.existsSync(nshPath) && fs.existsSync(fallbackNsh)) {
  fs.mkdirSync(path.dirname(nshPath), { recursive: true });
  fs.copyFileSync(fallbackNsh, nshPath);
  console.log('Restored build/installer.nsh from windows/installer.nsh');
}
if (!fs.existsSync(nshPath)) {
  console.error('Missing windows/installer.nsh and build/installer.nsh required by desktop/electron-builder.yml.');
  process.exit(1);
}
console.log('Verified build/installer.nsh is present.');

console.log('Desktop staging complete (secrets, .env*, and runtime data excluded).');
