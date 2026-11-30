#!/usr/bin/env node
/**
 * Build the Vite Vue viewer IIFE into vendor/viewer/ and copy sql.js WASM +
 * Sudu worker into vendor/assets/.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(pluginRoot, '../..')
const require = createRequire(join(repoRoot, 'package.json'))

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

function copyOptional(from, to, label) {
  if (!existsSync(from)) {
    console.warn(`[build-viewer] skip ${label}: missing ${from}`)
    return false
  }
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  console.log(`[build-viewer] ${label} → ${to}`)
  return true
}

const viteBin = join(repoRoot, 'node_modules/vite/bin/vite.js')
const viteCli = existsSync(viteBin) ? viteBin : null

mkdirSync(join(pluginRoot, 'vendor/viewer'), { recursive: true })
mkdirSync(join(pluginRoot, 'vendor/assets'), { recursive: true })

if (viteCli) {
  await run(process.execPath, [viteCli, 'build', '--config', join(pluginRoot, 'viewer/vite.config.ts')], pluginRoot)
} else {
  await run('npx', ['--yes', 'vite', 'build', '--config', join(pluginRoot, 'viewer/vite.config.ts')], pluginRoot)
}

if (!existsSync(join(pluginRoot, 'vendor/viewer/viewer.js'))) {
  throw new Error('viewer.js missing after Vite build')
}

// Rename default CSS if Vite emitted style.css
const styleCss = join(pluginRoot, 'vendor/viewer/style.css')
const viewerCss = join(pluginRoot, 'vendor/viewer/viewer.css')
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

function resolveDep(...candidates) {
  for (const candidate of candidates) {
    try {
      return require.resolve(candidate)
    } catch {
      // try next
    }
  }
  for (const candidate of candidates) {
    const abs = candidate.startsWith('/') || /^[A-Za-z]:\\/.test(candidate)
      ? candidate
      : join(repoRoot, 'node_modules', candidate)
    if (existsSync(abs)) return abs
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

copyOptional(sqlWasm, join(pluginRoot, 'vendor/assets/sql-wasm.wasm'), 'sql-wasm.wasm')
copyOptional(suduWorker, join(pluginRoot, 'vendor/assets/sudu-worker.js'), 'sudu-worker.js')

console.log('[build-viewer] done')
