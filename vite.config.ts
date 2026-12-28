import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { SOCKET_PATH } from './shared/messages.ts';

const SERVER = 'http://localhost:3000'; // npm run dev:server

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/config.json': SERVER,
      [SOCKET_PATH]: { target: SERVER, ws: true },
    },
  },
  build: {
    // Keep every asset as a real file, so the content security policy needs no data: for scripts and styles
    assetsInlineLimit: 0,
  },
});
