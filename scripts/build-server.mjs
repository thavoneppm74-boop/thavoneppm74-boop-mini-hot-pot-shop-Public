import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'dist-server');
const outFile = path.join(outDir, 'server.cjs');

if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

await build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  // Exclude dev-only Vite bundler and optional native addons from the production desktop server bundle.
  external: ['vite', '@vitejs/plugin-react', '@tailwindcss/vite', 'vite-plugin-pwa', 'bufferutil', 'utf-8-validate', 'fsevents'],
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  banner: {
    js: '// Bundled production server for Mini Hot Pot Shop Windows Desktop App\n// GEMINI_API_KEY is never bundled; configure it securely on your backend server or OS environment.\n',
  },
});

const stats = fs.statSync(outFile);
console.log(`Built desktop server bundle: ${outFile} (${(stats.size / 1024).toFixed(1)} KB)`);
