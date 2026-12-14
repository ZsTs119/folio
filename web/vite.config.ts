import { cpSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Keep CJK maps, standard fonts and PDF decoders same-origin, including the accompanying licenses.
function pdfResources(): Plugin {
  const home = resolve('node_modules/pdfjs-dist')
  return {
    name: 'folio-pdf-resources',
    apply: 'build',
    writeBundle(options) {
      const out = resolve(options.dir ?? 'dist', 'pdf')
      mkdirSync(out, { recursive: true })
      for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm', 'LICENSE']) {
        cpSync(resolve(home, folder), resolve(out, folder), { recursive: true })
      }
    },
  }
}
export default defineConfig({
  base: process.env.FOLIO_WEB_BASE || './',
  plugins: [react(), pdfResources()],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      maxParallelFileOps: 1,
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/motion') || id.includes('node_modules/framer-motion')) return 'motion'
          if (id.includes('node_modules/@radix-ui')) return 'overlays'
        },
      },
    },
  },
  server: { proxy: { '/folio/api/': { target: 'http://127.0.0.1:18674', changeOrigin: true } } },
})
