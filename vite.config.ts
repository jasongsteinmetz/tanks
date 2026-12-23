import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths let the page run from any folder on any host.
  base: './',
  build: { target: 'esnext', outDir: 'dist/page', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  worker: { format: 'es' },
  server: { watch: { ignored: ['**/shots/**', '**/dist/**'] } },
});
