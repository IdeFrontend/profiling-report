#!/usr/bin/env node
/* global document, getComputedStyle */
// Verifier for the 1230 design batch: static structure checks plus offline browser smoke.
// Usage: node scripts/design-verify-1230.mjs [batchRoot]
import { createHash } from 'node:crypto';
import {
  existsSync, readFileSync, readdirSync, statSync,
} from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argRoot = process.argv.slice(2).find((a) => !a.startsWith('--'));
const batchRoot = argRoot ? resolve(process.cwd(), argRoot) : resolve(ROOT, 'docs/ui/source/1230');

if (!existsSync(batchRoot) || !statSync(batchRoot).isDirectory()) {
  console.error(`error: batch root not found: ${batchRoot}`);
  process.exit(2);
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const RAW_TAGS = new Set(['script', 'style']);
const TEXT_ASSET_EXT = new Set(['.svg', '.html', '.htm', '.css', '.txt', '.xml', '.json']);

function unescapeHtml(text) {
  const named = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    const v = named[body.toLowerCase()];
    return v ?? whole;
  });
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// Balanced-tag check for the stock export HTML. Returns an error string or null.
function checkHtmlWellFormed(html) {
  const stack = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) return `unterminated HTML comment at line ${lineOf(html, lt)}`;
      i = end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9);
      if (end < 0) return `unterminated CDATA at line ${lineOf(html, lt)}`;
      i = end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt + 2);
      if (end < 0) return `unterminated declaration at line ${lineOf(html, lt)}`;
      i = end + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const m = /^<\/([A-Za-z][\w:.-]*)\s*>/.exec(html.slice(lt));
      if (!m) return `malformed closing tag at line ${lineOf(html, lt)}`;
      const tag = m[1].toLowerCase();
      const top = stack.pop();
      if (!top) return `unexpected closing </${tag}> at line ${lineOf(html, lt)}`;
      if (top.tag !== tag) {
        return `mismatched </${tag}> at line ${lineOf(html, lt)} (expected </${top.tag}> from line ${top.line})`;
      }
      i = lt + m[0].length;
      continue;
    }
    if (!/[A-Za-z]/.test(html[lt + 1] ?? '')) {
      return `stray "<" at line ${lineOf(html, lt)}`;
    }
    const nameMatch = /^<([A-Za-z][\w:.-]*)/.exec(html.slice(lt));
    if (!nameMatch) return `malformed opening tag at line ${lineOf(html, lt)}`;
    const tag = nameMatch[1].toLowerCase();
    let j = lt + nameMatch[0].length;
    let quote = null;
    while (j < html.length) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= html.length) return `unterminated <${tag}> at line ${lineOf(html, lt)}`;
    const selfClosing = html[j - 1] === '/';
    i = j + 1;
    if (RAW_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = html.slice(i);
      const close = closeRe.exec(rest);
      if (!close) return `unclosed <${tag}> at line ${lineOf(html, lt)}`;
      i += close.index + close[0].length;
      continue;
    }
    if (!selfClosing && !VOID_TAGS.has(tag)) {
      stack.push({ tag, line: lineOf(html, lt) });
    }
  }
  if (stack.length) {
    const top = stack[stack.length - 1];
    return `unclosed <${top.tag}> opened at line ${top.line}`;
  }
  return null;
}

function extractHtmlRefs(html) {
  const refs = [];
  const imgRe = /<img(?=[\s/>])/gi;
  let m;
  while ((m = imgRe.exec(html))) {
    let i = m.index + m[0].length;
    while (i < html.length) {
      while (i < html.length && /\s/.test(html[i])) i++;
      if (i >= html.length || html[i] === '>' || html[i] === '/') break;
      const nameStart = i;
      while (i < html.length && !/[\s=/>]/.test(html[i])) i++;
      const name = html.slice(nameStart, i).toLowerCase();
      while (i < html.length && /\s/.test(html[i])) i++;
      let value = null;
      if (html[i] === '=') {
        i++;
        while (i < html.length && /\s/.test(html[i])) i++;
        if (html[i] === '"' || html[i] === "'") {
          const q = html[i++];
          const start = i;
          while (i < html.length && html[i] !== q) i++;
          value = html.slice(start, i);
          if (html[i] === q) i++;
        } else {
          const start = i;
          while (i < html.length && !/[\s>]/.test(html[i])) i++;
          value = html.slice(start, i);
        }
      }
      if (name === 'src' && value !== null) {
        refs.push({ ref: unescapeHtml(value).trim(), kind: 'img src' });
      }
    }
    imgRe.lastIndex = i;
  }
  const classRe = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const m of html.matchAll(classRe)) {
    const value = unescapeHtml(m[1] ?? m[2] ?? '');
    const bgRe = /background-image\s*:\s*url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*?))\s*\)/gi;
    for (const u of value.matchAll(bgRe)) {
      refs.push({ ref: (u[1] ?? u[2] ?? u[3] ?? '').trim(), kind: 'background-image url' });
    }
  }
  return refs;
}

function extractJsonSrcRefs(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) extractJsonSrcRefs(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      if (key === 'src' && typeof val === 'string') out.push({ ref: val.trim(), kind: 'arkUIDSL src' });
      else extractJsonSrcRefs(val, out);
    }
  }
  return out;
}

function findExternalUrls(text) {
  const cleaned = text
    // XML namespace URIs, doctype identifiers and inline data URIs are not fetched resources.
    .replace(/xmlns(?::[\w-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/gi, ' ')
    .replace(/<!DOCTYPE[^>]*>/gi, ' ')
    .replace(/\bdata:[^"'\s)]*/gi, 'data:')
    .replace(/\\\//g, '/');
  const urls = new Set();
  for (const m of cleaned.matchAll(/\bhttps?:\/\/[^\s"'<>)\\]*/gi)) urls.add(m[0]);
  // A protocol-relative URL must start at a delimiter, not inside a path or base64 blob.
  for (const m of cleaned.matchAll(/(?<![:\w./-])\/\/(?!\/)(?:\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d+)?(?:\/[^\s"'<>)\\]*)?/gi)) {
    urls.add(m[0]);
  }
  return [...urls];
}

function pngDimensions(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) return null;
  return { width, height };
}

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

const screens = readdirSync(batchRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
  .map((d) => d.name)
  .sort();
if (!screens.length) {
  console.error(`error: no screen folders under ${batchRoot}`);
  process.exit(2);
}

const results = new Map();
const globalErrors = [];

for (const screen of screens) {
  const dir = join(batchRoot, screen);
  const r = {
    screen,
    refs: 0,
    missing: 0,
    external: 0,
    errors: [],
    elements: null,
    shotDims: null,
    browserRan: false,
  };
  results.set(screen, r);
  const addError = (msg) => r.errors.push(msg);

  for (const required of ['index.html', 'arkUIDSL.json', 'screenshot.png']) {
    if (!existsSync(join(dir, required)) || !statSync(join(dir, required)).isFile()) {
      addError(`missing required file ${required}`);
    }
  }

  const htmlPath = join(dir, 'index.html');
  const jsonPath = join(dir, 'arkUIDSL.json');
  const shotPath = join(dir, 'screenshot.png');
  let html = null;
  let jsonText = null;
  let refs = [];

  if (existsSync(htmlPath) && statSync(htmlPath).isFile()) {
    html = readFileSync(htmlPath, 'utf-8');
    const parseError = checkHtmlWellFormed(html);
    if (parseError) addError(`index.html not well formed: ${parseError}`);
    refs.push(...extractHtmlRefs(html));
    const ext = new Set([...findExternalUrls(html), ...findExternalUrls(unescapeHtml(html))]);
    for (const url of ext) {
      r.external++;
      addError(`external URL in index.html: ${url}`);
    }
  }

  if (existsSync(jsonPath) && statSync(jsonPath).isFile()) {
    jsonText = readFileSync(jsonPath, 'utf-8');
    try {
      const parsed = JSON.parse(jsonText);
      refs.push(...extractJsonSrcRefs(parsed));
    } catch (e) {
      addError(`arkUIDSL.json parse error: ${e.message}`);
    }
    for (const url of findExternalUrls(jsonText)) {
      r.external++;
      addError(`external URL in arkUIDSL.json: ${url}`);
    }
  }

  if (existsSync(shotPath) && statSync(shotPath).isFile()) {
    const shot = pngDimensions(readFileSync(shotPath));
    if (!shot) addError('screenshot.png is not a valid PNG');
    else r.shotDims = `${shot.width}x${shot.height}`;
  }

  r.refs = refs.length;
  const assetPaths = new Set();
  for (const { ref, kind } of refs) {
    if (!ref) {
      r.missing++;
      addError(`empty ${kind} reference`);
      continue;
    }
    if (/^(?:https?:)?\/\//i.test(ref)) {
      r.missing++;
      addError(`${kind} points outside batch: ${ref}`);
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      r.missing++;
      addError(`${kind} is not a local file: ${ref}`);
      continue;
    }
    const clean = ref.split(/[?#]/, 1)[0];
    let decoded = clean;
    try { decoded = decodeURIComponent(clean); } catch { /* keep raw path */ }
    const target = resolve(dir, decoded);
    const inside = target.startsWith(batchRoot + sep);
    if (!inside) {
      r.missing++;
      addError(`${kind} escapes batch: ${ref}`);
      continue;
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      r.missing++;
      addError(`${kind} missing file: ${ref}`);
      continue;
    }
    assetPaths.add(target);
  }

  for (const asset of [...assetPaths].sort()) {
    if (!TEXT_ASSET_EXT.has(extname(asset).toLowerCase())) continue;
    let text;
    try { text = readFileSync(asset, 'utf-8'); } catch { continue; }
    for (const url of findExternalUrls(text)) {
      r.external++;
      addError(`external URL in referenced asset ${relative(batchRoot, asset)}: ${url}`);
    }
  }
}

// Check 5: leftover temporary renders anywhere under the batch.
const rebuiltFiles = walkFiles(batchRoot).filter((f) => basename(f) === '_rebuilt.html');
for (const file of rebuiltFiles) {
  const rel = relative(batchRoot, file);
  const owner = rel.split(sep)[0];
  const r = results.get(owner);
  if (r) r.errors.push(`leftover _rebuilt.html: ${rel}`);
  else globalErrors.push(`leftover _rebuilt.html: ${rel}`);
}

// Check 6: shared assets must be content-unique and named <sha1-12>.<ext>.
const sharedDir = join(batchRoot, '_shared', 'assets');
let sharedError = null;
let sharedDupGroups = 0;
let sharedHashMismatch = 0;
if (!existsSync(sharedDir) || !statSync(sharedDir).isDirectory()) {
  sharedError = 'shared assets directory missing: _shared/assets';
  globalErrors.push(sharedError);
} else {
  const files = walkFiles(sharedDir).sort();
  const byHash = new Map();
  const mismatches = [];
  for (const file of files) {
    const hash = createHash('sha1').update(readFileSync(file)).digest('hex');
    const rel = relative(sharedDir, file);
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(rel);
    const ext = extname(rel);
    const stem = basename(rel, ext);
    if (ext.length <= 1 || !/^[0-9a-f]{12}$/.test(stem) || stem !== hash.slice(0, 12)) {
      sharedHashMismatch++;
      mismatches.push(`${rel} does not match sha1-12 ${hash.slice(0, 12)}`);
    }
  }
  const dupGroups = [...byHash.values()].filter((names) => names.length > 1);
  sharedDupGroups = dupGroups.length;
  if (dupGroups.length) {
    const sample = dupGroups.slice(0, 3).map((g) => g.slice(0, 4).join(' == ')).join('; ');
    globalErrors.push(`shared assets have ${dupGroups.length} duplicate content groups (e.g. ${sample})`);
  }
  if (mismatches.length) {
    globalErrors.push(`shared assets have ${mismatches.length} hash/name mismatches (e.g. ${mismatches.slice(0, 3).join('; ')})`);
  }
}

// Check 7: offline browser smoke with the repository Playwright dependency.
let browser = null;
let browserError = null;
let chromium = null;
try {
  ({ chromium } = await import('@playwright/test'));
} catch (e) {
  browserError = e?.message ?? String(e);
}
if (chromium) {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (e) {
    browserError = e?.message ?? String(e);
  }
}

function recordBrowserError(r, msg) {
  r.errors.push(msg);
}

if (browser) {
  const queue = screens.filter((s) => {
    const r = results.get(s);
    return r.shotDims && existsSync(join(batchRoot, s, 'index.html'));
  });
  const lanes = Array.from({ length: Math.min(1, queue.length) }, async () => {
    while (queue.length) {
      const screen = queue.shift();
      const r = results.get(screen);
      const dir = join(batchRoot, screen);
      const consoleErrors = [];
      const pageErrors = [];
      const failedRequests = [];
      const requestUrls = new Set();
      let context = null;
      try {
        const shot = pngDimensions(readFileSync(join(dir, 'screenshot.png')));
        if (!shot) throw new Error('screenshot.png is not a valid PNG');
        context = await browser.newContext({
          viewport: { width: shot.width, height: shot.height },
          deviceScaleFactor: 1,
        });
        const page = await context.newPage();
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });
        page.on('pageerror', (err) => pageErrors.push(err?.message ?? String(err)));
        page.on('request', (req) => requestUrls.add(req.url()));
        page.on('requestfailed', (req) => {
          failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
        });
        await page.goto(pathToFileURL(join(dir, 'index.html')).href, {
          waitUntil: 'networkidle',
          timeout: 30000,
        });
        await page.evaluate(async () => {
          if (document.fonts?.ready) await document.fonts.ready;
        });
        const elements = await page.evaluate(() => {
          const visible = [...document.body.querySelectorAll('*')].filter((el) => {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return rect.width > 0 && rect.height > 0
              && style.display !== 'none' && style.visibility !== 'hidden';
          });
          return visible.length;
        });
        const shotBuf = await page.screenshot({ fullPage: false });
        const got = pngDimensions(shotBuf);
        r.elements = elements;
        r.browserRan = true;
        if (elements < 20) {
          recordBrowserError(r, `rendered elements ${elements} < 20`);
        }
        for (const url of requestUrls) {
          if (!url.startsWith('file:')) recordBrowserError(r, `non-file request URL: ${url}`);
        }
        for (const err of consoleErrors) recordBrowserError(r, `console error: ${err}`);
        for (const err of pageErrors) recordBrowserError(r, `page error: ${err}`);
        for (const err of failedRequests) recordBrowserError(r, `failed request: ${err}`);
        if (!got) {
          recordBrowserError(r, 'browser screenshot is not a valid PNG');
        } else {
          const dw = Math.abs(got.width - shot.width);
          const dh = Math.abs(got.height - shot.height);
          if (dw > 16 || dh > 16) {
            recordBrowserError(
              r,
              `screenshot dimensions ${got.width}x${got.height} differ from ${shot.width}x${shot.height} by more than 16 px`,
            );
          }
        }
      } catch (e) {
        r.browserRan = true;
        recordBrowserError(r, `browser smoke error: ${e?.message ?? String(e)}`);
      } finally {
        if (context) await context.close().catch(() => {});
      }
    }
  });
  await Promise.all(lanes);
  await browser.close().catch(() => {});
} else if (browserError) {
  console.log(`browser error: ${browserError}`);
}

let passCount = 0;
let failCount = 0;
for (const screen of screens) {
  const r = results.get(screen);
  const ok = r.errors.length === 0;
  if (ok) passCount++;
  else failCount++;
  const elements = r.elements == null ? '-' : r.elements;
  const shot = r.shotDims ?? '-';
  const browserState = r.browserRan ? `elements=${elements} shot=${shot}` : 'browser=skipped';
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${screen} refs=${r.refs} missing=${r.missing} external=${r.external} `
    + `${browserState} errors=${r.errors.length}`,
  );
  for (const msg of r.errors.slice(0, 20)) console.log(`  [${screen}] ${msg}`);
  if (r.errors.length > 20) console.log(`  [${screen}] ... ${r.errors.length - 20} more error(s)`);
}

for (const msg of globalErrors) console.log(`FAIL batch: ${msg}`);

const browserFailed = Boolean(browserError);
const failed = failCount > 0 || globalErrors.length > 0 || browserFailed;
const summaryParts = [
  `screens=${screens.length}`,
  `pass=${passCount}`,
  `fail=${failCount}`,
  `shared_duplicate_groups=${sharedDupGroups}`,
  `shared_hash_mismatch=${sharedHashMismatch}`,
  `rebuilt_html=${rebuiltFiles.length}`,
  `browser=${browserFailed ? 'FAILED' : 'OK'}`,
  `exit=${failed ? 1 : 0}`,
];
console.log(`summary: ${summaryParts.join(' ')}`);
process.exitCode = failed ? 1 : 0;
