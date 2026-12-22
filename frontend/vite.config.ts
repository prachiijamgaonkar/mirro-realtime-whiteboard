import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.API_URL ?? 'http://localhost:4000';
const SYNC = process.env.SYNC_URL ?? 'http://localhost:4001';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/sync': { target: SYNC, ws: true },
      // object + version endpoints are served by the sync service (they go through the CRDT)
      '^/api/boards/[0-9a-f-]{36}/(objects|versions|state)': { target: SYNC },
      '/api': { target: API },
    },
  },
});
