import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
      workbox: {
        // 大型 MediaPipe .task 與 .wasm 資產改採執行期按需 CacheFirst，避免首次開啟預載數十 MB 並消除建置上限警告
        globIgnores: ['**/models/*.task', '**/wasm/**'],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.endsWith('.task') ||
              url.pathname.includes('/wasm/') ||
              url.hostname.includes('jsdelivr.net') ||
              url.hostname.includes('googleapis.com'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'mediapipe-assets-cache',
              expiration: {
                maxEntries: 15,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
      manifest: {
        name: 'FORMFLOW — AI Biomechanics Coach',
        short_name: 'FORMFLOW',
        description: '結合 CLAHE / 高斯濾波影像前處理與 MediaPipe Pose 之即時居家健身教練與姿勢糾正系統',
        theme_color: '#0A0A0B',
        background_color: '#0A0A0B',
        display: 'standalone',
        orientation: 'any',
        lang: 'zh-TW',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
});
