import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(root, '..')
const repoRoot = resolve(pluginRoot, '../..')
const svgPath = resolve(repoRoot, 'src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg')
const outDir = resolve(pluginRoot, 'vendor/viewer')

/** Prefer this package's pinned install; fall back to the repo-root install. */
export function buildDep(name: string): string {
  const pluginDep = resolve(pluginRoot, 'node_modules', name)
  return existsSync(pluginDep) ? pluginDep : resolve(repoRoot, 'node_modules', name)
}

/** Inline topology SVG (same idea as report-shell). */
function inlineMemoryTopologySvg(): Plugin {
  const virtualId = '\0npu-rep-memory-topology-data-url'
  return {
    name: 'inline-memory-topology-svg',
    enforce: 'pre',
    resolveId(id) {
      if (id.includes('memory-topology.svg')) return virtualId
      return null
    },
    load(id) {
      if (id !== virtualId) return null
      const b64 = readFileSync(svgPath).toString('base64')
      return `export default ${JSON.stringify(`data:image/svg+xml;base64,${b64}`)};`
    },
  }
}

/** Drop `:root` from library tokens so Harness chrome is not painted. */
function stripRootCss(): Plugin {
  return {
    name: 'strip-root-css',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'asset' || typeof chunk.source !== 'string') continue
        if (!chunk.fileName.endsWith('.css')) continue
        chunk.source = chunk.source
          .replace(/:root\s*,\s*/g, '')
          .replace(/:root\b/g, '.pr-root')
      }
    },
  }
}

export default defineConfig({
  root,
  plugins: [inlineMemoryTopologySvg(), vue(), stripRootCss()],
  resolve: {
    alias: {
      '@profiling-report': resolve(repoRoot, 'src'),
      vue: buildDep('vue'),
      'sql.js': buildDep('sql.js'),
      '@sudu-ide/code-review': buildDep('@sudu-ide/code-review'),
    },
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir,
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    lib: {
      entry: resolve(root, 'main.ts'),
      name: 'DshNpuRepViewer',
      formats: ['iife'],
      fileName: () => 'viewer.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        assetFileNames: 'viewer[extname]',
      },
    },
  },
})
