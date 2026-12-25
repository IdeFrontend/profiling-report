import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Vue's dev build is needed for component mounting in tests, and React tests
// expect the test environment rather than a production shell export.
process.env.NODE_ENV = 'test'

const root = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(root, '../..')
const stylePath = resolve(root, 'src/client/styles.css')
const STYLE_TEXT_ID = '\0dsh-styles-css-text'

/** Mirror the esbuild `text` loader so the client stylesheet is a real string. */
function cssTextPlugin(): Plugin {
  return {
    name: 'dsh-css-text',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === './styles.css' && importer?.endsWith('/src/client/index.ts')) return STYLE_TEXT_ID
      return null
    },
    load(id) {
      if (id !== STYLE_TEXT_ID) return null
      return `export default ${JSON.stringify(readFileSync(stylePath, 'utf8'))}`
    },
  }
}

export default defineConfig({
  plugins: [cssTextPlugin(), vue()],
  resolve: {
    alias: {
      '@profiling-report': resolve(repoRoot, 'src'),
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/vitest/**/*.spec.ts', 'tests/vitest/**/*.spec.tsx'],
    globals: false,
    css: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/client/i18n.ts',
        'src/client/pathBrowser.ts',
        'viewer/main.ts',
        'src/client/NpuRepPreview.tsx',
        'src/client/index.ts',
      ],
      thresholds: {
        'src/client/i18n.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        'src/client/pathBrowser.ts': {
          lines: 100,
          functions: 100,
          // The `|| '/'` fallback in dirname is unreachable: idx > 0 guarantees a non-empty slice.
          branches: 93.75,
          statements: 100,
        },
        'viewer/main.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        'src/client/NpuRepPreview.tsx': {
          lines: 45,
          functions: 40,
          branches: 35,
          statements: 45,
        },
        'src/client/index.ts': {
          lines: 40,
          functions: 35,
          branches: 35,
          statements: 40,
        },
      },
    },
  },
})
