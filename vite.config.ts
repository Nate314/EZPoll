import { usersTheme } from '@nathangawith/users/vite';
import { localSignInSwitch } from '@nathangawith/users-local/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { SOCKET_PATH } from './shared/messages.ts';

const SERVER = 'http://localhost:3000'; // started by npm run dev

// The content security policy allows no scripts inside index.html, so the one that applies the theme becomes a file
function inlineScriptsToFiles(): Plugin {
  return {
    name: 'inline-scripts-to-files',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') throw new Error('index.html is not in the build');
      page.source = String(page.source).replace(/<script>([^]*?)<\/script>/g, (_script, source: string) => {
        const file = this.emitFile({ type: 'asset', name: 'theme.js', source });
        return `<script src="/${this.getFileName(file)}"></script>`;
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), usersTheme(), localSignInSwitch(), inlineScriptsToFiles()],
  server: {
    proxy: {
      '/api': SERVER,
      '/config.json': SERVER,
      [SOCKET_PATH]: { target: SERVER, ws: true },
    },
  },
  build: {
    // Keep every asset as a real file, so the content security policy needs no data: for scripts and styles
    assetsInlineLimit: 0,
  },
});
