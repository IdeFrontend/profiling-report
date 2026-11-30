/**
 * Host half: model-facing `npu_rep_html` tool + POST convert route for the
 * browser previewer. Pure convert logic lives in `../shared`.
 */
import { readFile } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { generateHtmlReport, type LocaleFlag } from '../shared/generateHtml.ts'
import { HTML_ROUTE } from '../shared/routes.ts'

export const name = 'dsh-profiling-report'
export const inject = ['tools']

interface FetchRoute {
  path: string
  methods: readonly string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Response | Promise<Response>
}

interface ConnectionFace {
  fetch?: { register?(route: FetchRoute): unknown }
}

interface HostContext {
  tools: { register(definition: unknown): unknown }
  get(name: string): unknown
  effect(effect: () => unknown, label?: string): unknown
  logger?: { warn?(...args: unknown[]): void }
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

export function apply(ctx: HostContext): void {
  const warn = (message: string): void => { ctx.logger?.warn?.(`${name}: ${message}`) }

  ctx.tools.register(defineTool({
    name: 'npu_rep_html',
    description:
      'Convert an Ascend/CANN .npu-rep (or classic cann-rep) profiling archive into one self-contained interactive HTML report. Open the HTML in the DeepSeek Harness sidebar with Coding Tools interactive HTML preview enabled, or in an external browser (file:// works).',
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
        text: `Wrote interactive HTML report to ${value.htmlPath}. Open it in the sidebar (Coding Tools interactive HTML on) or in a browser.`,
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
      })
      return {
        htmlPath: generated.htmlPath,
        inputPath: generated.inputPath,
        source: generated.source,
        tag: generated.tag ?? '',
      }
    },
  }))

  const connection = ctx.get('connection') as ConnectionFace | undefined
  const register = typeof connection?.fetch?.register === 'function'
    ? connection.fetch.register.bind(connection.fetch)
    : undefined
  if (register === undefined) {
    warn('connection.fetch unavailable; .npu-rep sidebar preview convert API disabled')
    return
  }

  const convertRoute = async (request: Request): Promise<Response> => {
    const body = await bodyOf(request)
    const input = body?.input
    if (typeof input !== 'string' || !input.trim()) {
      return json({ ok: false, error: { code: `${name}/bad-request`, message: 'missing input' } }, 400)
    }
    try {
      const generated = await generateHtmlReport({
        input: input.trim(),
        output: typeof body?.output === 'string' ? body.output : undefined,
        locale: asLocale(body?.locale),
        cwd: typeof body?.cwd === 'string' ? body.cwd : undefined,
      })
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
      return json({
        ok: false,
        error: {
          code: `${name}/convert-failed`,
          message: error instanceof Error ? error.message : String(error),
        },
      }, 500)
    }
  }

  ctx.effect(
    () => register({
      path: `/${HTML_ROUTE}`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: convertRoute,
    }),
    `${name}: ${HTML_ROUTE}`,
  )
}
