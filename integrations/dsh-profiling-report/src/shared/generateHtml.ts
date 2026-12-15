/**
 * Spawn `node npu-rep-html.mjs <input> -o <output> [--en|--zh]`.
 */
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { resolveAllowedPath } from './pathAllowlist.ts'
import { resolveNpuRepHtmlCli } from './resolveCli.ts'

export type LocaleFlag = 'en' | 'zh'

export interface GenerateHtmlInput {
  /** Path to a `.npu-rep` (or classic cann-rep) archive. */
  input: string
  /** HTML output path; default `<inputBasename>.html` beside the archive. */
  output?: string
  /** Locale flag; omit for CLI default (Chinese). */
  locale?: LocaleFlag | string
  /** Working directory for relative paths. */
  cwd?: string
  /** Extra allowlisted roots (with cwd) for path checks. */
  roots?: readonly string[]
  /**
   * When true (default for the model tool), skip the preview allowlist and
   * only require the file to exist — the agent already has filesystem tools.
   * Preview `/html` sets this false.
   */
  trustInput?: boolean
}

export interface GenerateHtmlResult {
  htmlPath: string
  inputPath: string
  scriptPath: string
  tag: string | null
  source: 'env' | 'vendor' | 'cache' | 'download'
  stdout: string
  stderr: string
}

function resolveLocaleFlag(locale: string | undefined): '--en' | '--zh' | null {
  if (!locale) return null
  const n = locale.trim().toLowerCase()
  if (n === 'en' || n.startsWith('en-') || n.startsWith('en_')) return '--en'
  if (n === 'zh' || n.startsWith('zh-') || n.startsWith('zh_')) return '--zh'
  throw new Error(`locale must be en or zh (got ${JSON.stringify(locale)})`)
}

function defaultOutput(inputPath: string): string {
  const base = basename(inputPath)
  const stem = base.replace(/\.npu-rep$/i, '').replace(/\.rep$/i, '') || base
  return join(dirname(inputPath), `${stem}.html`)
}

function abs(path: string, cwd: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path)
}

function runNode(script: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stdout, stderr })
    })
  })
}

/** Generate a self-contained HTML report next to (or at) the requested path. */
export async function generateHtmlReport(input: GenerateHtmlInput): Promise<GenerateHtmlResult> {
  const cwd = input.cwd ? resolve(input.cwd) : process.cwd()
  const inputPath = input.trustInput === false
    ? await resolveAllowedPath({ input: input.input, cwd, roots: input.roots })
    : abs(input.input, cwd)
  try {
    await access(inputPath)
  } catch {
    throw new Error(`input .npu-rep not found: ${inputPath}`)
  }

  const htmlOut = input.output?.trim() || defaultOutput(inputPath)
  const htmlPath = input.trustInput === false
    ? await resolveAllowedPath({ input: htmlOut, cwd, roots: input.roots })
    : abs(htmlOut, cwd)
  const localeFlag = resolveLocaleFlag(input.locale)
  const cli = await resolveNpuRepHtmlCli()
  const args = [inputPath, '-o', htmlPath]
  if (localeFlag) args.push(localeFlag)

  const { code, stdout, stderr } = await runNode(cli.scriptPath, args, cwd)
  if (code !== 0) {
    throw new Error(
      `npu-rep-html exited ${code}${stderr.trim() ? `: ${stderr.trim()}` : stdout.trim() ? `: ${stdout.trim()}` : ''}`,
    )
  }
  try {
    await access(htmlPath)
  } catch {
    throw new Error(`npu-rep-html reported success but output missing: ${htmlPath}`)
  }

  return {
    htmlPath,
    inputPath,
    scriptPath: cli.scriptPath,
    tag: cli.tag,
    source: cli.source,
    stdout,
    stderr,
  }
}
