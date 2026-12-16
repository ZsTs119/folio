import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Keep CJK maps, standard fonts and PDF decoders same-origin, including the accompanying licenses.
function staticResources(): Plugin {
  const home = resolve('node_modules/pdfjs-dist')
  return {
    name: 'folio-static-resources',
    apply: 'build',
    writeBundle(options, bundle) {
      const dir = resolve(options.dir ?? 'dist')
      // Compress final, fingerprinted program files once. Keep identity
      // alongside gzip for ranges, older servers and non-gzip clients.
      for (const name of Object.keys(bundle)) {
        if (!/^assets\/[\w.-]+\.(css|m?js)$/.test(name)) continue
        const original = readFileSync(resolve(dir, name))
        if (original.length < 1024) continue
        const packed = gzipSync(original, { level: 9 })
        if (packed.length < original.length) writeFileSync(resolve(dir, name + '.gz'), packed)
      }
      const out = resolve(dir, 'pdf')
      mkdirSync(out, { recursive: true })
      for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm', 'LICENSE']) {
        cpSync(resolve(home, folder), resolve(out, folder), { recursive: true })
      }
    },
  }
}
export default defineConfig({
  base: process.env.FOLIO_WEB_BASE || './',
  plugins: [react(), staticResources()],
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
