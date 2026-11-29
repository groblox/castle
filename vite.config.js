import { defineConfig } from 'vite';

// Extra hostnames to answer to (e.g. a Tailscale name); Vite only allows localhost and raw IPs by default.
// Launchpad sets CASTLE_ALLOWED_HOSTS to this PC's Tailscale names.
const allowedHosts = (process.env.CASTLE_ALLOWED_HOSTS ?? '').split(',').map(h => h.trim()).filter(Boolean);

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    // three.js apart from our code: fetched and parsed in parallel, and cached across our own changes
    rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) } },
    chunkSizeWarningLimit: 1500,
  },
  server: { host: true, allowedHosts },
  preview: { host: true, allowedHosts },
});
