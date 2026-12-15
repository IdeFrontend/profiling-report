#!/usr/bin/env node
/**
 * Guard against vendor drift: rebuild the viewer into a temp dir through
 * build-viewer.mjs and byte-compare it with the committed vendor bundle.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(join(tmpdir(), 'dpr-vendor-check-'))

function runBuild() {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(pluginRoot, 'scripts/build-viewer.mjs')], {
      cwd: pluginRoot,
      stdio: 'inherit',
      env: { ...process.env, DSH_VIEWER_OUT_DIR: outDir },
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`build-viewer.mjs exited ${code}`))
    })
  })
}

function compare(name) {
  const built = readFileSync(join(outDir, name))
  const committed = readFileSync(join(pluginRoot, 'vendor/viewer', name))
  if (!built.equals(committed)) {
    throw new Error(
      `vendor drift: vendor/viewer/${name} does not match a fresh build — run \`pnpm run build:viewer\``,
    )
  }
  console.log(`[vendor-check] ${name} matches (${committed.length} bytes)`)
}

try {
  await runBuild()
  compare('viewer.js')
  compare('viewer.css')
  console.log('[vendor-check] vendor output is up to date')
} catch (error) {
  console.error(`[vendor-check] ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
