#!/usr/bin/env node
/**
 * Build both halves into lib/.
 *
 * lib/index.js  — host half, ESM, runs in the dsh Node process
 * lib/client.js — browser half, classic script via window.__ModuleLoader__.load
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import * as esbuild from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(root, '../..')

/** Library deps are bundled from this package's pinned devDependencies; the repo install is the fallback. */
function resolveDepEntry(name) {
  for (const base of [root, repoRoot]) {
    try {
      return createRequire(join(base, 'package.json')).resolve(name)
    } catch {
      // try the next install root
    }
  }
  throw new Error(`[build] cannot resolve ${name} — install the repo root or the plugin devDependencies`)
}
const sqlJsEntry = resolveDepEntry('sql.js')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const watch = process.argv.includes('--watch')
const banner = `/*! ${pkg.name} v${pkg.version} | ${pkg.license} */`

// Must match the shell seed table (dsh-web PLATFORM_MODULES). Anything else
// externalized will throw at materialize() and the Cordis fiber never applies.
const PLATFORM_MODULES = ['react']

/** Host peers must resolve from the running dsh profile, not from this bundle. */
const HOST_EXTERNALS = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/schemastery',
]

/** @type {import('esbuild').BuildOptions} */
const host = {
  entryPoints: { index: join(root, 'src/host/index.ts') },
  outdir: join(root, 'lib'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  charset: 'utf8',
  external: HOST_EXTERNALS,
  alias: { 'sql.js': sqlJsEntry },
  banner: { js: banner },
  logLevel: 'info',
}

/** @type {import('esbuild').BuildOptions} */
const client = {
  entryPoints: { client: join(root, 'src/client/index.ts') },
  outdir: join(root, 'lib'),
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  minify: !watch,
  external: PLATFORM_MODULES,
  loader: { '.css': 'text' },
  charset: 'utf8',
  logOverride: { 'commonjs-variable-in-esm': 'silent' },
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  banner: {
    js: `${banner}\nwindow.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {\nvar module = { exports: {} }; var exports = module.exports;`,
  },
  footer: { js: 'return module.exports; } });' },
  logLevel: 'info',
  plugins: [{
    name: 'client-purity',
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (PLATFORM_MODULES.includes(args.path) || args.kind === 'entry-point') return null
        return {
          errors: [{
            text: `client bundle may only import ${PLATFORM_MODULES.join(', ')} from the host; got "${args.path}"`,
          }],
        }
      })
    },
  }],
}

if (watch) {
  const contexts = await Promise.all([esbuild.context(host), esbuild.context(client)])
  await Promise.all(contexts.map((context) => context.watch()))
  console.log('watching…')
} else {
  await Promise.all([esbuild.build(host), esbuild.build(client)])
}
