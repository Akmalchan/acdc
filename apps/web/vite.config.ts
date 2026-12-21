import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'race-health-availability',
      configureServer(server) {
        // Availability is data, not a browser resource error. Keep /api/race on
        // the proxy below, but return ok:false when no apps/server is listening.
        server.middlewares.use('/api/health', async (_req, res) => {
          let body = { ok: false, mode: 'unavailable' };
          try {
            const response = await fetch('http://127.0.0.1:' + (process.env.ACDC_API_PORT ?? '8788') + '/api/health', { signal: AbortSignal.timeout(1200) });
            const upstream = await response.json() as { ok?: boolean; mode?: string };
            if (response.ok && upstream.ok === true) body = { ok: true, mode: upstream.mode ?? 'unknown' };
          } catch { /* The browser uses its clearly labelled local mock. */ }
          res.statusCode = 200;
          res.setHeader('content-type', 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(JSON.stringify(body));
        });
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:' + (process.env.ACDC_API_PORT ?? '8788') + '', changeOrigin: true } },
  },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1400 },
});
