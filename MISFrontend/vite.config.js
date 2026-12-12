// vite.config.js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveReleaseInfo } from './src/utils/releaseMetadata.js'

const packageJson = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8')
)

const git = (args) => {
  try {
    return execFileSync('git', args, {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

// The squash-merge commit title contains "(#282)", and later merged PRs
// should follow the same convention. The UI shows the SHA instead of lying
// about a PR whenever commit metadata lacks a PR number.
const release = resolveReleaseInfo({
  env: process.env,
  message: git(['log', '-1', '--format=%B']),
  sha: git(['rev-parse', 'HEAD']),
  version: packageJson.version,
})

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'emit-live-release-version',
      apply: 'build',
      generateBundle() {
        // Emit only when bundling succeeds; Rollup writes to Vite's actual output directory.
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ version: release.version, pr: release.pr, sha: release.sha }, null, 2),
        })
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(release.version),
    __APP_RELEASE__: JSON.stringify(release),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setupTests.js',
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Function form: only package code goes into vendor chunks. With the
        // old object form, Vite's own lazy-load helper landed inside
        // vendor-pdf (jsPDF uses dynamic imports), so every first visit
        // downloaded the whole PDF library (~136 KB gzipped) before any page.
        manualChunks(id) {
          // Keep Vite's lazy-load helper out of any library chunk.
          if (id.includes('vite/preload-helper')) return 'preload-helper';
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          if (/[\\/]node_modules[\\/](@mui|@emotion)[\\/]/.test(id)) return 'vendor-mui';
          if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor)[\\/]/.test(id)) return 'vendor-charts';
          if (/[\\/]node_modules[\\/](socket\.io-client|engine\.io-client|socket\.io-parser|engine\.io-parser)[\\/]/.test(id)) return 'vendor-socket';
          if (/[\\/]node_modules[\\/](jspdf|jspdf-autotable)[\\/]/.test(id)) return 'vendor-pdf';
          if (/[\\/]node_modules[\\/]xlsx[\\/]/.test(id)) return 'vendor-xlsx';
          return undefined;
        },
      },
    },
  },
})
