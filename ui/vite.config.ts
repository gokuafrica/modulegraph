import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Reviews are written to ~/.modulegraph/reviews (MODULEGRAPH_HOME moves it), not into this repo. */
const reviewsDir = join(resolve(process.env.MODULEGRAPH_HOME ?? join(homedir(), '.modulegraph')), 'reviews');

/** Dev server (`npm run dev`): /graphs/* comes from your reviews folder, as it does from `mga serve`. */
function userReviews(): Plugin {
  return {
    name: 'modulegraph-user-reviews',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = /^\/graphs\/([^/?#]+)/.exec(req.url ?? '')?.[1];
        if (!name || name.includes('..')) return next();
        const file = join(reviewsDir, name);
        if (!existsSync(file)) return next();
        res.setHeader('content-type', name.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8');
        res.end(readFileSync(file, 'utf8'));
      });
    },
  };
}

// File events are unreliable in synced folders: poll there, or when MODULEGRAPH_POLL is set. On macOS the sync apps
// (OneDrive, Dropbox, Google Drive) live in ~/Library/CloudStorage/ and iCloud Drive in ~/Library/Mobile Documents/.
const poll = !!process.env.MODULEGRAPH_POLL || /onedrive|dropbox|google ?drive|[\\/]CloudStorage[\\/]|[\\/]Mobile Documents[\\/]/i.test(__dirname);

export default defineConfig({
  plugins: [react(), userReviews()],
  // /api goes to a review server (`mga serve <id>`, port 5199 unless it was given another), when one is running.
  server: { fs: { allow: ['..'] }, watch: poll ? { usePolling: true, interval: 300 } : undefined, proxy: { '/api': `http://127.0.0.1:${process.env.MODULEGRAPH_PORT ?? 5199}` } },
});
