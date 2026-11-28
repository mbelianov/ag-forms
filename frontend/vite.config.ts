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
    // SWA CLI runs on port 4280 and proxies both the frontend and /api/* to
    // the managed function runtime. Do NOT run `vite dev` directly for local
    // SWA testing — use `swa start` instead (see README-SWA.md).
    // The proxy block has been removed: SWA CLI owns that responsibility.
    host: '127.0.0.1',
    port: 3000,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
  },
})
