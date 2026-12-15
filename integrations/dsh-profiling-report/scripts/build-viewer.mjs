#!/usr/bin/env node
/**
 * Build the Vite Vue viewer IIFE into vendor/viewer/ and copy sql.js WASM +
 * Sudu worker into vendor/assets/.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(pluginRoot, '../..')
const require = createRequire(join(pluginRoot, 'package.json'))
/** Defaults to vendor/viewer; vendor:check overrides it to build into a temp dir. */
const viewerOut = process.env.DSH_VIEWER_OUT_DIR
  ? resolve(process.env.DSH_VIEWER_OUT_DIR)
  : join(pluginRoot, 'vendor/viewer')

function run(command, args, cwd) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', env: process.env })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`${command} ${args.join(' ')} exited ${code}`))
    })
  })
}

function copyRequired(from, to, label) {
  if (!existsSync(from)) {
    throw new Error(`[build-viewer] required asset missing: ${label} (${from})`)
  }
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  console.log(`[build-viewer] ${label} → ${to}`)
}

function resolveViteBin() {
  for (const root of [pluginRoot, repoRoot]) {
    const bin = join(root, 'node_modules/vite/bin/vite.js')
    if (existsSync(bin)) return bin
  }
  return null
}

const viteCli = resolveViteBin()
const viteArgs = ['build', '--config', join(pluginRoot, 'viewer/vite.config.ts'), '--outDir', viewerOut]

mkdirSync(viewerOut, { recursive: true })
mkdirSync(join(pluginRoot, 'vendor/assets'), { recursive: true })

if (!viteCli) {
  throw new Error(
    '[build-viewer] vite is not installed — run pnpm install in integrations/dsh-profiling-report',
  )
}
await run(process.execPath, [viteCli, ...viteArgs], pluginRoot)

if (!existsSync(join(viewerOut, 'viewer.js'))) {
  throw new Error('viewer.js missing after Vite build')
}

// Rename default CSS if Vite emitted style.css
const styleCss = join(viewerOut, 'style.css')
const viewerCss = join(viewerOut, 'viewer.css')
if (existsSync(styleCss) && !existsSync(viewerCss)) {
  copyFileSync(styleCss, viewerCss)
  rmSync(styleCss)
}

if (existsSync(viewerCss)) {
  // Library tokens use `:root, .pr-root` — drop `:root` so Harness chrome is untouched.
  const raw = readFileSync(viewerCss, 'utf8')
  const stripped = raw
    .replace(/:root\s*,\s*/g, '')
    .replace(/:root\b/g, '.pr-root')
  writeFileSync(viewerCss, stripped)
  console.log('[build-viewer] stripped :root from viewer.css')
}

/** Resolve from this package's pinned install first; the repo-root install is the fallback. */
function resolveDep(...candidates) {
  for (const candidate of candidates) {
    try {
      return require.resolve(candidate)
    } catch {
      // try next
    }
  }
  for (const candidate of candidates) {
    const isAbsolute = candidate.startsWith('/') || /^[A-Za-z]:\\/.test(candidate)
    for (const nodeModulesRoot of [pluginRoot, repoRoot]) {
      const abs = isAbsolute ? candidate : join(nodeModulesRoot, 'node_modules', candidate)
      if (existsSync(abs)) return abs
    }
  }
  return candidates[candidates.length - 1]
}

const sqlWasm = resolveDep(
  'sql.js/dist/sql-wasm.wasm',
  join(repoRoot, 'playground/public/sqljs/sql-wasm.wasm'),
)
const suduWorker = resolveDep(
  '@sudu-ide/code-review/src/worker.js',
  join(repoRoot, 'node_modules/@sudu-ide/code-review/src/worker.js'),
  join(repoRoot, 'playground/public/sudu/worker.js'),
)

// vendor:check builds into a temp dir and must not touch the committed assets.
if (!process.env.DSH_VIEWER_OUT_DIR) {
  copyRequired(sqlWasm, join(pluginRoot, 'vendor/assets/sql-wasm.wasm'), 'sql-wasm.wasm')
  copyRequired(suduWorker, join(pluginRoot, 'vendor/assets/sudu-worker.js'), 'sudu-worker.js')
}

console.log('[build-viewer] done')
