/**
 * Host half: model-facing `npu_rep_html` tool + preview routes
 * (`/bytes`, `/html`, `/assets/*`).
 */
import { basename, dirname, isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { generateHtmlReport, type LocaleFlag } from '../shared/generateHtml.ts'
import { PathNotAllowedError } from '../shared/pathAllowlist.ts'
import { ReportTooLargeError, readReportBytes } from '../shared/readReportBytes.ts'
import { ASSET_ROUTE, BYTES_ROUTE, HTML_ROUTE } from '../shared/routes.ts'
import { assetNames, readStaticAsset } from './staticAssets.ts'

export const name = 'dsh-profiling-report'
export const inject = ['tools', 'connection']

interface FetchRoute {
  path: string
  methods: readonly string[]
  requestBody?: 'buffered'
  fetch: (request: Request) => Response | Promise<Response>
}

interface ConnectionFace {
  fetch: { register(route: FetchRoute): unknown }
}

interface HostContext {
  tools: { register(definition: unknown): unknown }
  connection: ConnectionFace
  effect(effect: () => unknown, label?: string): unknown
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json()
    return body !== null && typeof body === 'object' ? body as Record<string, unknown> : null
  } catch {
    return null
  }
}

function asLocale(value: unknown): LocaleFlag | string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  return out.length > 0 ? out : undefined
}

function rootsFromBody(body: Record<string, unknown> | null, input: string, cwd?: string): string[] {
  const explicit = asStringList(body?.roots) ?? []
  const roots = [...explicit]
  if (cwd) roots.push(cwd)
  // Document preview uses absolute host paths; allow the archive directory only then.
  const trimmed = input.trim()
  if (trimmed && isAbsolute(trimmed)) roots.push(dirname(trimmed))
  return [...new Set(roots)]
}

export function apply(ctx: HostContext): void {
  ctx.tools.register(defineTool({
    name: 'npu_rep_html',
    description:
      'Convert an Ascend/CANN .npu-rep (or classic cann-rep) profiling archive into one self-contained interactive HTML report for share/CI. Prefer opening the .npu-rep in the Files sidebar for in-Harness preview (native Vue mount).',
    parameters: {
      input: {
        type: 'string',
        required: true,
        description: 'Path to the .npu-rep archive (absolute or workspace-relative).',
      },
      output: {
        type: 'string',
        description: 'Optional HTML output path. Defaults to <inputBasename>.html beside the archive.',
      },
      locale: {
        type: 'string',
        description: 'Optional locale: en or zh. Omit for the CLI default (Chinese).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          htmlPath: { type: 'string', required: true },
          inputPath: { type: 'string', required: true },
          source: { type: 'string', required: true },
          tag: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Wrote interactive HTML report to ${value.htmlPath}. Open it in a browser or with Coding Tools HTML preview; for in-Harness analysis open the .npu-rep instead.`,
      }],
    },
    presentResult: (_args, result) => ({
      card: 'generic',
      title: 'npu_rep_html',
      content: result.content,
    }),
    async execute(args) {
      const generated = await generateHtmlReport({
        input: args.input,
        output: typeof args.output === 'string' ? args.output : undefined,
        locale: asLocale(args.locale),
        trustInput: true,
      })
      return {
        htmlPath: generated.htmlPath,
        inputPath: generated.inputPath,
        source: generated.source,
        tag: generated.tag ?? '',
      }
    },
  }))

  const bytesRoute = async (request: Request): Promise<Response> => {
    const body = await bodyOf(request)
    const input = body?.input
    if (typeof input !== 'string' || !input.trim()) {
      return json({ ok: false, error: { code: `${name}/bad-request`, message: 'missing input' } }, 400)
    }
    const cwd = typeof body?.cwd === 'string' ? body.cwd : undefined
    const wantJson = body?.format === 'base64'
      || (request.headers.get('accept') ?? '').includes('application/json')
    try {
      const result = await readReportBytes({
        input: input.trim(),
        cwd,
        roots: rootsFromBody(body, input.trim(), cwd),
      })
      if (wantJson) {
        return json({
          ok: true,
          inputPath: result.path,
          name: basename(result.path),
          size: result.size,
          encoding: 'base64',
          data: result.bytes.toString('base64'),
        })
      }
      return new Response(new Uint8Array(result.bytes), {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(result.size),
          'cache-control': 'no-store',
          'x-npu-rep-path': encodeURIComponent(result.path),
          'x-npu-rep-name': encodeURIComponent(basename(result.path)),
        },
      })
    } catch (error) {
      if (error instanceof PathNotAllowedError) {
        return json({ ok: false, error: { code: `${name}/path-not-allowed`, message: error.message } }, 403)
      }
      if (error instanceof ReportTooLargeError) {
        return json({
          ok: false,
          error: { code: `${name}/too-large`, message: error.message, size: error.size, limit: error.limit },
        }, 413)
      }
      return json({
        ok: false,
        error: {
          code: `${name}/bytes-failed`,
          message: error instanceof Error ? error.message : String(error),
        },
      }, 500)
    }
  }

  const convertRoute = async (request: Request): Promise<Response> => {
    const body = await bodyOf(request)
    const input = body?.input
    if (typeof input !== 'string' || !input.trim()) {
      return json({ ok: false, error: { code: `${name}/bad-request`, message: 'missing input' } }, 400)
    }
    const cwd = typeof body?.cwd === 'string' ? body.cwd : undefined
    try {
      const generated = await generateHtmlReport({
        input: input.trim(),
        output: typeof body?.output === 'string' ? body.output : undefined,
        locale: asLocale(body?.locale),
        cwd,
        roots: rootsFromBody(body, input.trim(), cwd),
        trustInput: false,
      })
      const { readFile } = await import('node:fs/promises')
      const html = await readFile(generated.htmlPath, 'utf8')
      return json({
        ok: true,
        htmlPath: generated.htmlPath,
        inputPath: generated.inputPath,
        source: generated.source,
        tag: generated.tag,
        html,
      })
    } catch (error) {
      if (error instanceof PathNotAllowedError) {
        return json({ ok: false, error: { code: `${name}/path-not-allowed`, message: error.message } }, 403)
      }
      return json({
        ok: false,
        error: {
          code: `${name}/convert-failed`,
          message: error instanceof Error ? error.message : String(error),
        },
      }, 500)
    }
  }

  const assetRoute = async (request: Request): Promise<Response> => {
    const body = await bodyOf(request)
    const assetName = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!assetName || !assetNames().includes(assetName)) {
      return json({
        ok: false,
        error: { code: `${name}/bad-asset`, message: `unknown asset: ${assetName || '(empty)'}` },
      }, 400)
    }
    const asset = await readStaticAsset(assetName)
    if (!asset) {
      return json({
        ok: false,
        error: { code: `${name}/missing-asset`, message: `missing vendored asset: ${assetName}` },
      }, 404)
    }
    return new Response(new Uint8Array(asset.body), {
      status: 200,
      headers: {
        'content-type': asset.type,
        'cache-control': 'no-store',
        'x-npu-rep-asset': assetName,
      },
    })
  }

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: `/${BYTES_ROUTE}`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: bytesRoute,
    }),
    `${name}: ${BYTES_ROUTE}`,
  )

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: `/${HTML_ROUTE}`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: convertRoute,
    }),
    `${name}: ${HTML_ROUTE}`,
  )

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: `/${ASSET_ROUTE}`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: assetRoute,
    }),
    `${name}: ${ASSET_ROUTE}`,
  )
}
