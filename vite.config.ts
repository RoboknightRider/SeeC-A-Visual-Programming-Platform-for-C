import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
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
  server: {
    // DISABLE_HMR=true turns live reload off. Its socket listens on this computer only, like the app.
    hmr: process.env.DISABLE_HMR !== 'true' && { host: '127.0.0.1' },
    watch: {
      // Thousands of files the app never imports (compiler, Python, models): watching them slows the start.
      ignored: ['**/SessionFiles/**', '**/node_modules/**', '**/.venv/**', '**/gcc/**', '**/bin/**', '**/models/**', '**/dist/**', '**/eval/**', '**/thesis/**', '**/rag/knowledge_base/**']
    }
  },
});
