import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Dedicated local showroom. No application authentication, API, PWA or
// production entrypoint is changed or bypassed by this separate build.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), { name: 'studio-preview-entry', configureServer(server) { server.middlewares.use((request, _response, next) => { if (request.url === '/') request.url = '/salon-studio.html'; next(); }); } }],
  server: { host: '0.0.0.0', port: 4173, strictPort: true, allowedHosts: ['terminal.local'] },
  // The downloadable demo embeds one script, including lazily requested GLB
  // support. The production app keeps its separate on-demand chunks.
  build: { outDir: 'dist-studio', emptyOutDir: true, rolldownOptions: { input: fileURLToPath(new URL('./salon-studio.html', import.meta.url)), output: { codeSplitting: false } } },
});
