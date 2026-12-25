// Compiles the server programs to plain JavaScript (less memory and faster start than running TypeScript).
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('out', { recursive: true });
await build({
  entryPoints: {
    api: 'backend/api/src/index.ts',
    sync: 'backend/sync/src/index.ts',
    worker: 'backend/worker/src/index.ts',
    migrate: 'shared/src/migrate.ts',
  },
  outdir: 'out', outExtension: { '.js': '.mjs' },
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['pg-native', 'bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
copyFileSync('shared/src/schema.sql', 'out/schema.sql');
