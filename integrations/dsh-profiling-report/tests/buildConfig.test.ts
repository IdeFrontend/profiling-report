import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { buildDep } from '../viewer/vite.config.ts'

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(pluginRoot, '../..')
const packageJson = JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8')) as {
  packageManager?: string
  pnpm?: unknown
  devDependencies?: Record<string, string>
}

describe('build toolchain configuration', () => {
  it('declares the esbuild pin in pnpm-workspace.yaml, where pnpm reads it', () => {
    const workspace = readFileSync(join(pluginRoot, 'pnpm-workspace.yaml'), 'utf8')
    assert.match(workspace, /overrides:\s*\r?\n\s+vite>esbuild:\s*0\.28\.1/)
    assert.equal(packageJson.pnpm, undefined, 'package.json must not repeat the ignored pnpm field')
  })

  it('pins a package manager that reads pnpm-workspace.yaml overrides', () => {
    const packageManager = packageJson.packageManager ?? ''
    const match = /^pnpm@(\d+)\.\d+\.\d+$/.exec(packageManager)
    assert.ok(match, `packageManager must pin an exact pnpm version, got ${packageManager}`)
    assert.ok(
      Number(match[1]) >= 10,
      'pnpm 9 ignores pnpm-workspace.yaml overrides, which would leave the esbuild pin dead',
    )
  })

  it('resolves viewer runtime packages from this install before the repo root', () => {
    assert.equal(resolve(buildDep('vue')), resolve(pluginRoot, 'node_modules/vue'))
    assert.equal(
      resolve(buildDep('not-installed-anywhere')),
      resolve(repoRoot, 'node_modules/not-installed-anywhere'),
    )
  })

  it('resolves sql.js for the shared repo sources from this install, so typecheck runs standalone', () => {
    assert.ok(
      packageJson.devDependencies?.['@types/sql.js'],
      'the type-only sql.js import in the shared src/ chain needs this package to resolve on its own',
    )
    const sharedImporter = join(repoRoot, 'src/adapters/sourceCorrelation/readPcSamplingDb.ts')
    assert.ok(existsSync(sharedImporter), `shared source moved: ${sharedImporter}`)
    const config = ts.readConfigFile(join(pluginRoot, 'tsconfig.json'), ts.sys.readFile)
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, pluginRoot)
    const resolved = ts.resolveModuleName('sql.js', sharedImporter, parsed.options, ts.sys).resolvedModule
    assert.ok(resolved, 'sql.js must resolve for src/host/index.ts -> shared src/ without a repo-root install')
    const resolvedFile = normalize(resolved.resolvedFileName)
    assert.ok(
      resolvedFile.startsWith(normalize(join(pluginRoot, 'node_modules'))),
      `expected this package's @types/sql.js, got ${resolvedFile}`,
    )
  })
})
