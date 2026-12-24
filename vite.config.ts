import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg'],
        manifest: {
          name: 'SeeC',
          short_name: 'SeeC',
          description: 'Visual Logic Flow to C Code Generator',
          theme_color: '#09090b',
          background_color: '#09090b',
          display: 'standalone',
          icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]
        }
      })
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // DISABLE_HMR=true turns live reload off.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: {
        // Thousands of files the app never imports (compiler, Python, models): watching them slows the start.
        ignored: ['**/SessionFiles/**', '**/node_modules/**', '**/.venv/**', '**/gcc/**', '**/bin/**', '**/models/**', '**/dist/**', '**/eval/**', '**/thesis/**', '**/rag/knowledge_base/**']
      }
    },
  };
});
