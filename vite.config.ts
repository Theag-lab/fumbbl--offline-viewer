import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: process.env.BASE_PATH || '/',
  server: {
    // lets https/LAN dev setups use the same /ffb-ws relay path as production
    proxy: {
      '/ffb-ws': { target: 'ws://fumbbl.com:22223', ws: true, changeOrigin: true, rewrite: () => '/command' },
    },
  },
  build: { target: 'es2022' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'FUMBBL Replay',
        short_name: 'FUMBBL',
        description: 'Matchs FUMBBL en replay (hors connexion) et en direct',
        lang: 'fr',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#12161c',
        theme_color: '#0d1015',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/ffb-ws/],
        runtimeCaching: [
          {
            // player icons and team logos (also stored per replay in IndexedDB)
            urlPattern: ({ url }) => url.hostname === 'cdn.fumbbl.com' || url.pathname.startsWith('/i/'),
            handler: 'CacheFirst',
            options: { cacheName: 'fumbbl-images', expiration: { maxEntries: 2000, maxAgeSeconds: 60 * 60 * 24 * 90 }, cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: ({ url }) => url.hostname === 'fumbbl.com' && url.pathname.startsWith('/api/') && !url.pathname.includes('/replay/'),
            handler: 'NetworkFirst',
            options: { cacheName: 'fumbbl-api', networkTimeoutSeconds: 6, expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 7 } },
          },
        ],
      },
    }),
  ],
});
