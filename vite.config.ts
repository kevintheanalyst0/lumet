import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

// UTC build stamp shown in Settings so a redeploy is visible on the device.
const buildId = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD_ID__: JSON.stringify(buildId) },
  build: { target: 'es2022' },
  // The repo lives on a Windows drive mounted in WSL, which does not emit file-change events.
  server: { watch: { usePolling: true, interval: 300 } },
  test: { include: ['src/**/*.test.ts', 'tests/**/*.test.ts'] },
});
