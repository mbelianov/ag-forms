import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Story 11 / T14: installable PWA. The service worker precaches the app shell ONLY.
    // There is deliberately no `runtimeCaching`: API responses (PHI) are never cached, and
    // navigations to /api/* are never answered with the cached shell.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto', // external /registerSW.js — compatible with the CSP (script-src 'self')
      manifest: {
        name: 'AG Forms',
        short_name: 'AG Forms',
        description: 'Clinical examination forms and PAP test workflow',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#0f62fe',
        background_color: '#ffffff',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ttf,webmanifest}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/\.auth\//],
      },
    }),
  ],
  server: {
    // `npm run dev` / `dev:hot` (repo root) browse the app on http://127.0.0.1:3000 with HMR.
    // /api/* is proxied to the Functions host; the /api prefix is kept because host.json
    // sets routePrefix "api". The frontend and API are therefore same-origin, which the
    // SameSite=Strict session cookie requires. `npm run dev:swa` puts the SWA CLI (port 4280)
    // in front of this server instead; see docs2/06-local-dev-setup.md.
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:7071',
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
  },
})
