import { defineConfig } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const isDev = ["development", "local"].includes(mode);

  return {
    plugins: [
      // The React and Tailwind plugins are both required for Make, even if
      // Tailwind is not being actively used – do not remove them
      react(),
      tailwindcss()
    ],
    resolve: {
      alias: {
        // Alias @ to the src directory
        '@': path.resolve(__dirname, './src'),
        '@components': path.resolve(__dirname, './src/app/components'),
        '@assets': path.resolve(__dirname, './src/assets'),
        '@pages': path.resolve(__dirname, './src/app/pages'),
        '@views': path.resolve(__dirname, './src/app/views'),
        '@prisma-client': path.resolve(__dirname, './prisma/generated'),
      },
    },
    // Restrict dependency pre-bundling scan to the app's real HTML entry so Vite
    // does not crawl stray HTML files in docs/, test/, or the local Python venv
    // (which keeps vite:dep-scan running and throws on server.close() / q + enter).
    optimizeDeps: {
      entries: ['index.html'],
    },
    // The reverse proxy and dev tunnel hosts are strictly scoped to development mode
    // and will not be configured during production builds
    ...(isDev && {
      server: {
        watch: {
          ignored: [
            '**/Lib/**',
            '**/Include/**',
            '**/Scripts/**',
            '**/docs/**',
            '**/test/**',
            '**/uploads/**',
            '**/prisma/**',
            '**/api/**',
            '**/.temp-repair/**',
          ],
        },
        allowedHosts: [
          'localhost',
          'winjoe.local',
          'kabob-chasing-zap.ngrok-free.dev',
        ],
        proxy: {
          '/api': {
            target: 'http://localhost:3000',
            changeOrigin: true,
          },
          '/uploads': {
            target: 'http://localhost:3000',
            changeOrigin: true,
          },
          '/images': {
            target: 'http://localhost:3000',
            changeOrigin: true,
          }
        }
      }
    }),

    // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
    assetsInclude: ['**/*.svg', '**/*.csv'],
  };
})
