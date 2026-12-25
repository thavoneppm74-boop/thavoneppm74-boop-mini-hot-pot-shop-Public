import fs from 'fs';
import path from 'path';

/**
 * Replaces the Windows Desktop & Web application icon in one step.
 * Usage:
 *   node scripts/set-desktop-icon.mjs path/to/new-icon.ico
 *   node scripts/set-desktop-icon.mjs path/to/new-logo.png
 *
 * Updates:
 *   - build/icon.ico          (Windows Installer, Uninstaller, Window, Taskbar, Shortcuts)
 *   - desktop/electron/icon.ico (when desktop folder is staged)
 *   - public/app-icon.ico     (Web favicon & fallback desktop icon)
 *   - public/pwa-512x512.png & public/favicon.png (only when source is PNG)
 */

const rootDir = process.cwd();
const inputArg = process.argv[2];

if (!inputArg) {
  console.error('Usage: node scripts/set-desktop-icon.mjs <path-to-icon.ico-or-logo.png>');
  process.exit(1);
}

const sourcePath = path.resolve(inputArg);
if (!fs.existsSync(sourcePath)) {
  console.error(`Icon file not found: ${sourcePath}`);
  process.exit(1);
}

const ext = path.extname(sourcePath).toLowerCase();
const srcBuf = fs.readFileSync(sourcePath);

function wrapPngAsIco(pngBuffer) {
  // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A)
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (pngBuffer.length < 24 || !pngBuffer.subarray(0, 8).equals(pngSig)) {
    throw new Error('Selected file is not a valid PNG image.');
  }
  const width = pngBuffer.readUInt32BE(16);
  const height = pngBuffer.readUInt32BE(20);
  // Windows Vista+ supports PNG-compressed frames inside .ico (0 means 256px)
  const icoW = width >= 256 ? 0 : width;
  const icoH = height >= 256 ? 0 : height;

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // image type: 1 = icon
  header.writeUInt16LE(1, 4); // number of images

  const dir = Buffer.alloc(16);
  dir.writeUInt8(icoW, 0);
  dir.writeUInt8(icoH, 1);
  dir.writeUInt8(0, 2); // color palette count
  dir.writeUInt8(0, 3); // reserved
  dir.writeUInt16LE(1, 4); // color planes
  dir.writeUInt16LE(32, 6); // bits per pixel
  dir.writeUInt32LE(pngBuffer.length, 8); // size of image data
  dir.writeUInt32LE(6 + 16, 12); // offset to image data

  return Buffer.concat([header, dir, pngBuffer]);
}

let icoBuffer;
if (ext === '.ico') {
  if (srcBuf.length < 22 || srcBuf.readUInt16LE(0) !== 0 || srcBuf.readUInt16LE(2) !== 1) {
    console.error('Selected .ico file does not have a valid Windows ICO header.');
    process.exit(1);
  }
  icoBuffer = srcBuf;
} else if (ext === '.png') {
  icoBuffer = wrapPngAsIco(srcBuf);
} else {
  console.error('Supported formats: .ico (recommended multi-size) or .png');
  process.exit(1);
}

const buildIco = path.join(rootDir, 'build', 'icon.ico');
const publicIco = path.join(rootDir, 'public', 'app-icon.ico');
const stagedElectronIco = path.join(rootDir, 'desktop', 'electron', 'icon.ico');

fs.mkdirSync(path.dirname(buildIco), { recursive: true });
fs.writeFileSync(buildIco, icoBuffer);
console.log(`Updated: ${path.relative(rootDir, buildIco)} (${icoBuffer.length} bytes)`);

fs.mkdirSync(path.dirname(publicIco), { recursive: true });
fs.writeFileSync(publicIco, icoBuffer);
console.log(`Updated: ${path.relative(rootDir, publicIco)}`);

if (fs.existsSync(path.dirname(stagedElectronIco))) {
  fs.writeFileSync(stagedElectronIco, icoBuffer);
  console.log(`Updated: ${path.relative(rootDir, stagedElectronIco)}`);
}

if (ext === '.png') {
  fs.writeFileSync(path.join(rootDir, 'public', 'pwa-512x512.png'), srcBuf);
  fs.writeFileSync(path.join(rootDir, 'public', 'favicon.png'), srcBuf);
  console.log('Updated: public/pwa-512x512.png & public/favicon.png');
}

console.log('\nIcon updated cleanly! Re-run windows\\Build-Windows-Installer.bat (or npm run desktop:prepare) to apply it everywhere.');
